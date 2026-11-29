export type GeminiWebArtifact = {
  id: string;
  title: string;
  content: string;
  filename?: string;
};

export type GeminiWebCandidateSnapshot = {
  mainText: string;
  artifacts: GeminiWebArtifact[];
  chipTargets: Map<string, string>;
};

const IMMERSIVE_CHIP_REGEX = /http:\/\/googleusercontent\.com\/immersive_entry_chip\/(\d+)/g;
const CARD_CONTENT_REGEX = /http:\/\/googleusercontent\.com\/card_content\/\d+\n?/g;
const CODE_ARTIFACT_REGEX =
  /```(?:python|javascript|text)\?code_(?:reference|stdout)&code_event_index=\d+\n[\s\S]*?```\n?/g;

const POTENTIAL_GOOGLE_URL_PREFIX = "http://googleusercontent.com/";

export function cleanGeminiWebArtifactsText(text: string): string {
  return text
    .replace(CODE_ARTIFACT_REGEX, "")
    .replace(CARD_CONTENT_REGEX, "");
}

function stripTrailingGooglePartialUrl(text: string): string {
  const httpIdx = text.lastIndexOf("http://");
  if (httpIdx === -1) return text;
  const tail = text.slice(httpIdx);
  if (
    POTENTIAL_GOOGLE_URL_PREFIX.startsWith(tail) ||
    /^http:\/\/googleusercontent\.com\/(?:immersive_entry_chip|card_content)(?:\/\d*)?$/.test(tail)
  ) {
    return text.slice(0, httpIdx);
  }
  return text;
}

function stripProvisionalCodeFence(content: string): string {
  const trimmedEnd = content.replace(/[ \t]+$/, "");
  const match = trimmedEnd.match(/^(```[^\n]*\n[\s\S]*?)\n```$/);
  if (match) {
    // Hold back any incomplete trailing line before the provisional closing fence
    // so mid-line token updates from Gemini (e.g. `<html lang="en"` -> `<html lang="en">`)
    // never break prefix monotonicity during streaming.
    const body = match[1];
    const lastNewline = body.lastIndexOf("\n");
    if (lastNewline !== -1) {
      return body.slice(0, lastNewline + 1);
    }
    return body;
  }
  return content;
}

export function parseCandidateFromWrbLine(line: string): GeminiWebCandidateSnapshot | null {
  if (!line.includes('"wrb.fr"')) return null;
  try {
    const arr = JSON.parse(line);
    const innerStr = arr?.[0]?.[2];
    if (typeof innerStr !== "string" || !innerStr) return null;
    const inner = JSON.parse(innerStr);
    if (!Array.isArray(inner) || inner.length <= 4 || !Array.isArray(inner[4])) {
      return null;
    }

    const textParts: string[] = [];
    const artifacts: GeminiWebArtifact[] = [];
    const chipTargets = new Map<string, string>();

    for (const candidate of inner[4]) {
      if (!Array.isArray(candidate)) continue;
      if (Array.isArray(candidate[1])) {
        for (const item of candidate[1]) {
          if (typeof item === "string" && item) {
            textParts.push(item);
          }
        }
      }

      const meta12 = candidate[12];
      if (Array.isArray(meta12)) {
        for (const entry of meta12) {
          const chips = entry?.["57"];
          if (Array.isArray(chips)) {
            for (const chip of chips) {
              const chipUrl = Array.isArray(chip?.[0]) ? chip[0][0] : null;
              const artifactId = typeof chip?.[1] === "string" ? chip[1] : null;
              if (typeof chipUrl === "string" && artifactId) {
                chipTargets.set(chipUrl, artifactId);
              }
            }
          }
        }
      }

      const rawArtifacts = candidate[30];
      if (Array.isArray(rawArtifacts)) {
        for (const rawArtifact of rawArtifacts) {
          if (!Array.isArray(rawArtifact)) continue;
          const id = typeof rawArtifact[0] === "string" ? rawArtifact[0] : "";
          const title = typeof rawArtifact[2] === "string" ? rawArtifact[2] : "";
          const content =
            typeof rawArtifact[4] === "string"
              ? rawArtifact[4]
              : typeof rawArtifact[14]?.[0] === "string"
                ? rawArtifact[14][0]
                : "";
          const filename = typeof rawArtifact[9] === "string" ? rawArtifact[9] : undefined;
          if (id || content) {
            artifacts.push({ id, title, content, filename });
          }
        }
      }
    }

    if (!textParts.length && !artifacts.length) return null;

    return {
      mainText: textParts.join("\n"),
      artifacts,
      chipTargets,
    };
  } catch {
    return null;
  }
}

export function composeSnapshotText(
  snapshot: GeminiWebCandidateSnapshot,
  opts: { streaming?: boolean; strip?: boolean } = {},
): string {
  let text = cleanGeminiWebArtifactsText(snapshot.mainText);
  if (opts.streaming) {
    text = stripTrailingGooglePartialUrl(text);
  }

  const usedArtifactIndices = new Set<number>();
  const chipMatches = [...text.matchAll(IMMERSIVE_CHIP_REGEX)];
  const lastChipMatch = chipMatches.at(-1);
  const textAfterLastChip = lastChipMatch
    ? text.slice((lastChipMatch.index ?? 0) + lastChipMatch[0].length).trim()
    : "";

  text = text.replace(IMMERSIVE_CHIP_REGEX, (fullUrl, idxStr, offset) => {
    const idx = Number(idxStr);
    const targetId = snapshot.chipTargets.get(fullUrl);
    let artifactIndex = targetId
      ? snapshot.artifacts.findIndex((a) => a.id === targetId)
      : -1;
    if (artifactIndex === -1 && Number.isInteger(idx) && idx >= 0 && idx < snapshot.artifacts.length) {
      artifactIndex = idx;
    }
    if (artifactIndex === -1) return "";

    usedArtifactIndices.add(artifactIndex);
    let content = snapshot.artifacts[artifactIndex]?.content ?? "";
    const isTrailingArtifact =
      opts.streaming === true &&
      lastChipMatch?.index === offset &&
      textAfterLastChip.length === 0;
    if (isTrailingArtifact) {
      content = stripProvisionalCodeFence(content);
    }
    return content;
  });

  const unusedArtifacts = snapshot.artifacts.filter((_, index) => !usedArtifactIndices.has(index));
  if (unusedArtifacts.length > 0) {
    const rendered = unusedArtifacts.map((artifact, index) => {
      const isLast = opts.streaming === true && index === unusedArtifacts.length - 1;
      return isLast ? stripProvisionalCodeFence(artifact.content) : artifact.content;
    });
    text = [text.trimEnd(), ...rendered].filter(Boolean).join("\n\n");
  }

  return opts.strip ? text.trim() : text;
}
