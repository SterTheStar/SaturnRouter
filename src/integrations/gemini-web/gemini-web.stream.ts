import { parseToolCalls } from "./gemini-web.tools";

export type GeminiWebStreamDelta =
  | { type: "text"; text: string }
  | { type: "tool_start"; index: number; id: string; name: string }
  | { type: "tool_args"; index: number; delta: string };

type ParserState = "text" | "tool_header" | "tool_args" | "tool_tail";

const OPEN_TAG_PATTERN =
  /```(?:tool_call|tool_calls|function_call|json)(?=[ \t\r\n{\[])|```(?=[ \t\r\n]*[\{\[])|<tool_call>/;

function trailingPartialOpenTagLength(text: string): number {
  const maxCheck = Math.min(text.length, 20);
  const tail = text.slice(-maxCheck);

  const candidates = [
    "```tool_call",
    "```tool_calls",
    "```function_call",
    "```json",
    "```",
    "<tool_call>",
  ];

  let longest = 0;
  for (let start = 0; start < tail.length; start++) {
    const sub = tail.slice(start);
    for (const prefix of candidates) {
      if (prefix.startsWith(sub) && sub.length > longest) {
        longest = sub.length;
      }
    }
    if (/^```(?:tool_call|tool_calls|function_call|json)$/.test(sub) && sub.length > longest) {
      longest = sub.length;
    }
  }
  return longest;
}

export class GeminiWebToolStreamParser {
  private readonly allowedToolNames: Set<string>;
  private state: ParserState = "text";
  private buffer = "";
  private nextToolIndex = 0;
  private activeToolIndex = -1;
  private activeCloseTag = "```";
  private jsonDepth = 0;
  private inString = false;
  private escaped = false;
  public sawToolCall = false;

  constructor(declaredToolNames?: Iterable<string>) {
    this.allowedToolNames = new Set(declaredToolNames ?? []);
  }

  push(chunk: string): GeminiWebStreamDelta[] {
    if (!chunk) return [];
    this.buffer += chunk;
    return this.drain(false);
  }

  finish(): GeminiWebStreamDelta[] {
    return this.drain(true);
  }

  private nextCallId(): string {
    return `call_${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`;
  }

  private drain(final: boolean): GeminiWebStreamDelta[] {
    const events: GeminiWebStreamDelta[] = [];

    while (this.buffer.length > 0) {
      if (this.state === "text") {
        const match = OPEN_TAG_PATTERN.exec(this.buffer);
        if (!match) {
          const hold = final ? 0 : trailingPartialOpenTagLength(this.buffer);
          const emitLen = this.buffer.length - hold;
          if (emitLen > 0) {
            events.push({ type: "text", text: this.buffer.slice(0, emitLen) });
            this.buffer = this.buffer.slice(emitLen);
          }
          break;
        }

        const idx = match.index;
        if (idx > 0) {
          events.push({ type: "text", text: this.buffer.slice(0, idx) });
        }
        const tag = match[0];
        this.activeCloseTag = tag === "<tool_call>" ? "</tool_call>" : "```";
        if (tag === "```" && this.allowedToolNames.size === 0) {
          events.push({ type: "text", text: tag });
          this.buffer = this.buffer.slice(idx + tag.length);
          continue;
        }
        if ((tag === "```json" || tag === "```") && this.allowedToolNames.size === 0) {
          events.push({ type: "text", text: tag });
          this.buffer = this.buffer.slice(idx + tag.length);
          continue;
        }

        this.buffer = this.buffer.slice(idx);
        this.state = "tool_header";
        continue;
      }

      if (this.state === "tool_header") {
        const closeTag = this.activeCloseTag;
        const openHeaderLen = this.buffer.startsWith("<tool_call>")
          ? "<tool_call>".length
          : (this.buffer.match(/^```[a-z_]*/)?.[0].length ?? 3);
        const body = this.buffer.slice(openHeaderLen);

        // Try fast incremental streaming when block has `"name": "<fn>"` followed by `"arguments": {`
        const headerMatch = body.match(
          /^\s*\{\s*"name"\s*:\s*"([^"]+)"\s*,\s*"arguments"\s*:\s*\{/,
        );
        if (headerMatch) {
          const toolName = headerMatch[1];
          const isExplicitToolTag = !/^```(?:json)?(?:\s|$)/.test(this.buffer);
          if (isExplicitToolTag || this.allowedToolNames.has(toolName)) {
            const argsBraceOffset = openHeaderLen + headerMatch[0].length - 1;
            const index = this.nextToolIndex++;
            this.activeToolIndex = index;
            this.sawToolCall = true;
            this.jsonDepth = 0;
            this.inString = false;
            this.escaped = false;
            events.push({
              type: "tool_start",
              index,
              id: this.nextCallId(),
              name: toolName,
            });
            this.buffer = this.buffer.slice(argsBraceOffset);
            this.state = "tool_args";
            continue;
          }
        }

        const closeIdx = body.indexOf(closeTag);
        if (closeIdx !== -1) {
          const fullBlock = this.buffer.slice(0, openHeaderLen + closeIdx + closeTag.length);
          const { cleanText, toolCalls } = parseToolCalls(fullBlock, this.allowedToolNames);
          if (toolCalls.length > 0) {
            for (const tc of toolCalls) {
              const index = this.nextToolIndex++;
              this.sawToolCall = true;
              events.push({
                type: "tool_start",
                index,
                id: tc.id,
                name: tc.function.name,
              });
              events.push({
                type: "tool_args",
                index,
                delta: tc.function.arguments,
              });
            }
            if (cleanText) {
              events.push({ type: "text", text: cleanText });
            }
          } else {
            events.push({ type: "text", text: fullBlock });
          }
          this.buffer = this.buffer.slice(openHeaderLen + closeIdx + closeTag.length);
          this.state = "text";
          continue;
        }

        if (final) {
          const { cleanText, toolCalls } = parseToolCalls(this.buffer, this.allowedToolNames);
          if (toolCalls.length > 0) {
            for (const tc of toolCalls) {
              const index = this.nextToolIndex++;
              this.sawToolCall = true;
              events.push({
                type: "tool_start",
                index,
                id: tc.id,
                name: tc.function.name,
              });
              events.push({
                type: "tool_args",
                index,
                delta: tc.function.arguments,
              });
            }
            if (cleanText) events.push({ type: "text", text: cleanText });
          } else {
            events.push({ type: "text", text: this.buffer });
          }
          this.buffer = "";
          this.state = "text";
        }
        break;
      }

      if (this.state === "tool_args") {
        let emitted = "";
        let i = 0;
        let closedArgs = false;

        for (; i < this.buffer.length; i++) {
          const ch = this.buffer[i];
          emitted += ch;
          if (this.escaped) {
            this.escaped = false;
            continue;
          }
          if (this.inString) {
            if (ch === "\\") {
              this.escaped = true;
            } else if (ch === '"') {
              this.inString = false;
            }
            continue;
          }
          if (ch === '"') {
            this.inString = true;
          } else if (ch === "{") {
            this.jsonDepth++;
          } else if (ch === "}") {
            this.jsonDepth--;
            if (this.jsonDepth <= 0) {
              i++;
              closedArgs = true;
              break;
            }
          }
        }

        if (emitted) {
          events.push({
            type: "tool_args",
            index: this.activeToolIndex,
            delta: emitted,
          });
        }
        this.buffer = this.buffer.slice(i);
        if (closedArgs) {
          this.state = "tool_tail";
          continue;
        }
        if (final) {
          this.buffer = "";
        }
        break;
      }

      if (this.state === "tool_tail") {
        const closeIdx = this.buffer.indexOf(this.activeCloseTag);
        if (closeIdx !== -1) {
          this.buffer = this.buffer.slice(closeIdx + this.activeCloseTag.length);
          this.state = "text";
          continue;
        }
        if (final) {
          this.buffer = "";
          this.state = "text";
        }
        break;
      }
    }

    return events;
  }
}
