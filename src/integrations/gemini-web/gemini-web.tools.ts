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

export function messagesToPrompt(
  messages: any[],
  tools?: any[],
  toolChoice?: unknown,
): { prompt: string; images: GeminiWebImageRef[] } {
  const parts: string[] = [];
  const images: GeminiWebImageRef[] = [];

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
          "You can call the following tools. Call format:\n" +
          '```tool_call\n{"name": "func_name", "arguments": {...}}\n```\n' +
          "When calling tools, output ONLY the tool_call block(s).\n\n" +
          `Available tools:\n${JSON.stringify(toolDefs, null, 2)}` +
          constraint,
      );
    }
  }

  for (const msg of messages ?? []) {
    if (!msg || typeof msg !== "object") continue;
    const role = msg.role ?? "user";
    let content: unknown = msg.content ?? "";

    if (Array.isArray(content)) {
      const textParts: string[] = [];
      for (const item of content) {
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
      content = textParts.join(" ");
    }

    const textContent = typeof content === "string" ? content : String(content ?? "");

    if (role === "system" || role === "developer") {
      if (textContent) parts.push(`[System instruction]: ${textContent}`);
    } else if (role === "assistant") {
      if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
        const tcStrings = msg.tool_calls.map((tc: any) => {
          const fn = tc?.function ?? {};
          return (
            "```tool_call\n" +
            `{"name": ${JSON.stringify(fn.name ?? "")}, "arguments": ${fn.arguments ?? "{}"}}\n` +
            "```"
          );
        });
        parts.push(`[Assistant]: ${textContent}\n${tcStrings.join("\n")}`);
      } else if (textContent) {
        parts.push(`[Assistant]: ${textContent}`);
      }
    } else if (role === "tool") {
      parts.push(`[Tool result for ${msg.name ?? ""}]: ${textContent}`);
    } else if (textContent) {
      parts.push(textContent);
    }
  }

  return {
    prompt: parts.filter(Boolean).join("\n\n"),
    images,
  };
}

export function parseToolCalls(text: string): {
  cleanText: string;
  toolCalls: GeminiWebToolCall[];
} {
  const toolCalls: GeminiWebToolCall[] = [];
  const pattern = /```tool_call\s*\n([\s\S]*?)\n```/g;
  const cleanParts: string[] = [];
  let lastEnd = 0;

  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    cleanParts.push(text.slice(lastEnd, start));
    lastEnd = start + match[0].length;
    try {
      const parsed = JSON.parse(match[1].trim());
      if (parsed && typeof parsed.name === "string" && parsed.name) {
        toolCalls.push({
          id: `call_${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`,
          type: "function",
          function: {
            name: parsed.name,
            arguments: JSON.stringify(parsed.arguments ?? {}),
          },
        });
      }
    } catch {
      // Ignore malformed tool_call blocks and drop them from clean output.
    }
  }

  cleanParts.push(text.slice(lastEnd));
  return {
    cleanText: cleanParts.join("").trim(),
    toolCalls,
  };
}
