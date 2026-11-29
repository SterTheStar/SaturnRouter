import type { GeminiWebImageRef, GeminiWebToolCall } from "./gemini-web.types";

function buildToolChoiceInstruction(toolChoice: unknown): string {
  if (toolChoice === "none") {
    return "\n\nIMPORTANT: Do NOT call any tools. Respond with text only.";
  }
  if (toolChoice === "required") {
    return "\n\nIMPORTANT: You MUST call at least one tool. Do not respond with text only.";
  }
  if (toolChoice && typeof toolChoice === "object") {
    const fnName = (toolChoice as Record<string, any>).function?.name;
    if (typeof fnName === "string" && fnName) {
      return `\n\nIMPORTANT: You MUST call the tool "${fnName}". Do not call other tools.`;
    }
  }
  return "";
}

function decodeDataUrl(url: string): GeminiWebImageRef | null {
  const match = url.match(/^data:([^;,]+)?(;base64)?,(.*)$/s);
  if (!match) return null;
  const mimeType = match[1] || "image/png";
  const isBase64 = Boolean(match[2]);
  const raw = match[3] ?? "";
  try {
    if (isBase64) {
      const bytes = new Uint8Array(Buffer.from(raw, "base64"));
      return bytes.byteLength ? { data: bytes, mimeType } : null;
    }
    const bytes = new TextEncoder().encode(decodeURIComponent(raw));
    return bytes.byteLength ? { data: bytes, mimeType } : null;
  } catch {
    return null;
  }
}

function imageFromUrl(url: unknown, mime?: string): GeminiWebImageRef | null {
  if (typeof url !== "string" || !url) return null;
  if (url.startsWith("data:")) return decodeDataUrl(url);
  return { data: url, mimeType: mime || "image/png" };
}

function imageFromPart(part: Record<string, any>): GeminiWebImageRef | null {
  const partType = part?.type;
  if (partType === "image_url") {
    const imageUrl = part.image_url;
    if (imageUrl && typeof imageUrl === "object") {
      return imageFromUrl(imageUrl.url, imageUrl.mime_type);
    }
    return imageFromUrl(imageUrl);
  }
  if (partType === "input_image" || partType === "image") {
    const imageUrl = part.image_url ?? part.url;
    if (imageUrl && typeof imageUrl === "object") {
      return imageFromUrl(imageUrl.url, imageUrl.mime_type);
    }
    if (imageUrl) {
      return imageFromUrl(imageUrl, part.mime_type);
    }
    const imageData = part.data ?? part.base64;
    if (typeof imageData === "string") {
      const mimeType = part.mime_type || part.media_type || "image/png";
      if (imageData.startsWith("data:")) return decodeDataUrl(imageData);
      try {
        const bytes = new Uint8Array(Buffer.from(imageData, "base64"));
        return bytes.byteLength ? { data: bytes, mimeType } : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

function formatMessageText(content: unknown, images: GeminiWebImageRef[]): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    const textParts: string[] = [];
    for (const item of content) {
      if (typeof item === "string") {
        textParts.push(item);
        continue;
      }
      if (!item || typeof item !== "object") continue;
      if (item.type === "text" || item.type === "input_text") {
        textParts.push(typeof item.text === "string" ? item.text : "");
      } else {
        const image = imageFromPart(item);
        if (image) {
          images.push(image);
          textParts.push("[Image attached]");
        }
      }
    }
    return textParts.join(" ");
  }
  if (content && typeof content === "object") {
    return JSON.stringify(content);
  }
  return content == null ? "" : String(content);
}

function normalizeStoredArguments(rawArgs: unknown): string {
  if (rawArgs === undefined || rawArgs === null) return "{}";
  if (typeof rawArgs === "object") return JSON.stringify(rawArgs);
  if (typeof rawArgs === "string") {
    const trimmed = rawArgs.trim();
    if (!trimmed) return "{}";
    try {
      JSON.parse(trimmed);
      return trimmed;
    } catch {
      return JSON.stringify({ raw: trimmed });
    }
  }
  return "{}";
}

export function messagesToPrompt(
  messages: any[],
  tools?: any[],
  toolChoice?: unknown,
): { prompt: string; images: GeminiWebImageRef[] } {
  const parts: string[] = [];
  const images: GeminiWebImageRef[] = [];
  const toolNamesById = new Map<string, string>();

  if (Array.isArray(tools) && tools.length > 0 && toolChoice !== "none") {
    const toolDefs = tools.map((tool) => {
      const fn = tool?.type === "function" ? (tool.function ?? tool) : tool;
      return {
        name: fn?.name ?? tool?.name ?? "",
        description: fn?.description ?? tool?.description ?? "",
        parameters: fn?.parameters ?? tool?.parameters ?? {},
      };
    });
    if (toolDefs.length > 0) {
      const constraint = buildToolChoiceInstruction(toolChoice);
      parts.push(
        "# Tool Use\n\n" +
          "You have access to the following tools. To invoke a tool, you MUST emit a fenced ```tool_call JSON block:\n" +
          '```tool_call\n{"name": "func_name", "arguments": {...}}\n```\n' +
          "Rules:\n" +
          "- When calling tools, output ONLY the ```tool_call block(s).\n" +
          "- Never output plain-text tool syntax like `func arg=val` without a ```tool_call JSON block.\n" +
          "- `arguments` must be a JSON object.\n\n" +
          `Available tools:\n${JSON.stringify(toolDefs, null, 2)}` +
          constraint,
      );
    }
  }

  for (const msg of messages ?? []) {
    if (!msg || typeof msg !== "object") continue;
    const role = msg.role ?? "user";
    const textContent = formatMessageText(msg.content ?? "", images);

    if (role === "system" || role === "developer") {
      if (textContent) parts.push(`[System instruction]: ${textContent}`);
    } else if (role === "assistant") {
      if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
        const tcStrings = msg.tool_calls.map((tc: any) => {
          const fn = tc?.function ?? {};
          const name = typeof fn.name === "string" ? fn.name : "";
          if (typeof tc?.id === "string" && tc.id && name) {
            toolNamesById.set(tc.id, name);
          }
          return (
            "```tool_call\n" +
            `{"name": ${JSON.stringify(name)}, "arguments": ${normalizeStoredArguments(fn.arguments)}}\n` +
            "```"
          );
        });
        parts.push(`[Assistant]: ${textContent}\n${tcStrings.join("\n")}`.trim());
      } else if (textContent) {
        parts.push(`[Assistant]: ${textContent}`);
      }
    } else if (role === "tool") {
      const resolvedName =
        (typeof msg.name === "string" && msg.name.trim()) ||
        (typeof msg.tool_call_id === "string" ? toolNamesById.get(msg.tool_call_id) : undefined) ||
        "tool";
      parts.push(`[Tool result for ${resolvedName}]: ${textContent}`);
    } else if (textContent) {
      parts.push(textContent);
    }
  }

  return {
    prompt: parts.filter(Boolean).join("\n\n"),
    images,
  };
}

function normalizeParsedArguments(rawArgs: unknown): string {
  if (rawArgs === undefined || rawArgs === null) return "{}";
  if (typeof rawArgs === "string") {
    const trimmed = rawArgs.trim();
    if (!trimmed) return "{}";
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object") {
        return JSON.stringify(parsed);
      }
    } catch {
      // Keep as raw object fallback below.
    }
    return JSON.stringify({ raw: trimmed });
  }
  return JSON.stringify(rawArgs);
}

function toToolCall(entry: unknown): GeminiWebToolCall | null {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const record = entry as Record<string, unknown>;
  if (typeof record.name !== "string" || !record.name.trim()) return null;
  const rawArgs =
    "arguments" in record
      ? record.arguments
      : "args" in record
        ? record.args
        : "parameters" in record
          ? record.parameters
          : {};
  return {
    id: `call_${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`,
    type: "function",
    function: {
      name: record.name.trim(),
      arguments: normalizeParsedArguments(rawArgs),
    },
  };
}

function parseToolCallsJsonPayload(
  raw: string,
  allowedToolNames?: Set<string>,
  requireDeclaredName = false,
): GeminiWebToolCall[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const results: GeminiWebToolCall[] = [];

  const pushEntry = (entry: unknown) => {
    const tc = toToolCall(entry);
    if (!tc) return;
    if (requireDeclaredName && allowedToolNames && !allowedToolNames.has(tc.function.name)) {
      return;
    }
    results.push(tc);
  };

  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      for (const item of parsed) pushEntry(item);
    } else {
      pushEntry(parsed);
    }
    return results;
  } catch {
    // Support multiple newline-separated JSON objects inside one fenced block.
    for (const line of trimmed.split(/\r?\n/)) {
      const lineTrimmed = line.trim();
      if (!lineTrimmed.startsWith("{")) continue;
      try {
        pushEntry(JSON.parse(lineTrimmed));
      } catch {
        // Ignore non-JSON lines.
      }
    }
    return results;
  }
}

export function parseToolCalls(
  text: string,
  declaredToolNames?: Iterable<string>,
): {
  cleanText: string;
  toolCalls: GeminiWebToolCall[];
} {
  const allowed = declaredToolNames ? new Set(declaredToolNames) : undefined;
  const toolCalls: GeminiWebToolCall[] = [];

  const extractBlocks = (
    input: string,
    pattern: RegExp,
    requireDeclaredName = false,
  ): string => {
    const cleanParts: string[] = [];
    let lastEnd = 0;
    for (const match of input.matchAll(pattern)) {
      const start = match.index ?? 0;
      const extracted = parseToolCallsJsonPayload(
        match[1] ?? "",
        allowed,
        requireDeclaredName,
      );
      if (requireDeclaredName && extracted.length === 0) {
        continue;
      }
      cleanParts.push(input.slice(lastEnd, start));
      lastEnd = start + match[0].length;
      toolCalls.push(...extracted);
    }
    cleanParts.push(input.slice(lastEnd));
    return cleanParts.join("");
  };

  let clean = text;
  clean = extractBlocks(clean, /```(?:tool_call|tool_calls|function_call)\s*([\s\S]*?)```/g, false);
  clean = extractBlocks(clean, /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g, false);
  if (allowed && allowed.size > 0) {
    clean = extractBlocks(clean, /```(?:json)?\s*([\s\S]*?)```/g, true);
  }

  clean = clean.trim();
  if (toolCalls.length === 0 && allowed && allowed.size > 0 && clean.startsWith("{")) {
    const direct = parseToolCallsJsonPayload(clean, allowed, true);
    if (direct.length > 0) {
      toolCalls.push(...direct);
      clean = "";
    }
  }

  return {
    cleanText: clean,
    toolCalls,
  };
}
