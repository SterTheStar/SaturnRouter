import { assertSafeRemoteUrl } from "../../services/ssrf";
import { logger } from "../../logger";
import {
  accountPrefix,
  buildGeminiWebHeaders,
  DEFAULT_GEMINI_WEB_BASE_URL,
  getGeminiWebPageTokens,
  invalidateGeminiWebPageTokens,
  normalizeGeminiWebAuth,
  normalizeGeminiWebBaseUrl,
} from "./gemini-web.auth";
import { resolveGeminiWebModel } from "./gemini-web.models";
import { uploadImages } from "./gemini-web.multimodal";
import { messagesToPrompt, parseToolCalls } from "./gemini-web.tools";
import {
  cleanGeminiWebArtifactsText,
  composeSnapshotText,
  parseCandidateFromWrbLine,
  type GeminiWebCandidateSnapshot,
} from "./gemini-web.canvas";
import { GeminiWebToolStreamParser, type GeminiWebStreamDelta } from "./gemini-web.stream";
import type { GeminiWebAuth, GeminiWebCredentialInput, GeminiWebToolCall } from "./gemini-web.types";

const RETRY_ATTEMPTS = 3;
const RETRY_DELAY_MS = 1_500;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new Error("Aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason instanceof Error ? signal.reason : new Error("Aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function cleanGeminiWebText(text: string, strip = true): string {
  const cleaned = cleanGeminiWebArtifactsText(text).replace(
    /http:\/\/googleusercontent\.com\/immersive_entry_chip\/\d+\n?/g,
    "",
  );
  return strip ? cleaned.trim() : cleaned;
}

export function extractTextsFromLine(line: string): string[] {
  const snapshot = parseCandidateFromWrbLine(line);
  if (!snapshot) return [];
  const composed = composeSnapshotText(snapshot, { streaming: false, strip: false });
  return composed ? [composed] : [];
}

export function extractGeminiWebResponseText(raw: string): string {
  const bardErr = raw.match(/BardErrorInfo\s*\[(\d+)\]/);
  if (bardErr) {
    throw new Error(`Gemini upstream rejected request: BardErrorInfo [${bardErr[1]}]`);
  }
  let lastText = "";
  for (const line of raw.split("\n")) {
    const snapshot = parseCandidateFromWrbLine(line);
    if (!snapshot) continue;
    const text = composeSnapshotText(snapshot, { streaming: false, strip: true });
    if (text.length >= lastText.length) {
      lastText = text;
    }
  }
  return lastText.trim();
}

export function buildGeminiWebPayload(
  prompt: string,
  modelId: number,
  thinkMode: number,
  auth: GeminiWebAuth,
  fileRefs?: string[],
  extraFields?: Record<number, unknown>,
): string {
  const inner: unknown[] = new Array(102).fill(null);
  if (fileRefs && fileRefs.length > 0) {
    const refs = fileRefs.map((ref) => [null, null, ref]);
    inner[0] = [prompt, 0, null, refs, null, null, 0];
  } else {
    inner[0] = [prompt, 0, null, null, null, null, 0];
  }
  inner[1] = ["en"];
  inner[2] = ["", "", "", null, null, null, null, null, null, ""];
  inner[6] = [0];
  inner[7] = 1;
  inner[10] = 1;
  inner[11] = 0;
  inner[17] = [[thinkMode]];
  inner[18] = 0;
  inner[27] = 1;
  inner[30] = [4];
  if (auth.temporaryChats) {
    inner[41] = [1];
    inner[45] = 1;
  } else {
    inner[41] = [2];
  }
  inner[53] = 0;
  inner[59] = crypto.randomUUID();
  inner[61] = [];
  inner[68] = 1;
  inner[79] = modelId;

  if (extraFields) {
    for (const [key, value] of Object.entries(extraFields)) {
      inner[Number(key)] = value;
    }
  }

  const outer = [null, JSON.stringify(inner)];
  const params = new URLSearchParams({ "f.req": JSON.stringify(outer) });
  if (auth.xsrfToken) {
    params.set("at", auth.xsrfToken);
  }
  return params.toString();
}

export function buildGeminiWebUrl(
  auth: GeminiWebAuth,
  baseUrl = DEFAULT_GEMINI_WEB_BASE_URL,
): string {
  const normalizedBase = normalizeGeminiWebBaseUrl(baseUrl);
  const reqid = Math.floor(Date.now() / 1000) % 1_000_000;
  const prefix = accountPrefix(auth.authUser);
  const bl = encodeURIComponent(auth.geminiBl);
  return `${normalizedBase}${prefix}/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate?bl=${bl}&hl=en&_reqid=${reqid}&rt=c`;
}

async function resolveAuthWithPageTokens(
  auth: GeminiWebAuth,
  baseUrl: string,
  opts: { forceRefresh?: boolean; signal?: AbortSignal } = {},
): Promise<GeminiWebAuth> {
  const isDefaultOrigin = baseUrl === DEFAULT_GEMINI_WEB_BASE_URL;
  if (!auth.cookie && !isDefaultOrigin && !opts.forceRefresh) return auth;
  if (auth.cookie && !opts.forceRefresh && auth.xsrfToken) return auth;

  const tokens = await getGeminiWebPageTokens(auth, baseUrl, {
    forceRefresh: opts.forceRefresh,
    signal: opts.signal,
  });

  return {
    ...auth,
    xsrfToken: tokens.xsrfToken ?? auth.xsrfToken,
    geminiBl: tokens.geminiBl ?? auth.geminiBl,
  };
}

function estimateUsage(prompt: string, text: string) {
  const promptTokens = Math.max(1, Math.floor(prompt.length / 4));
  const completionTokens = Math.floor((text || "").length / 4);
  return {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: promptTokens + completionTokens,
  };
}

async function openGeminiStream(
  prompt: string,
  modelId: number,
  thinkMode: number,
  initialAuth: GeminiWebAuth,
  baseUrl: string,
  fileRefs?: string[],
  extraFields?: Record<number, unknown>,
  signal?: AbortSignal,
): Promise<Response> {
  let auth = await resolveAuthWithPageTokens(initialAuth, baseUrl, { signal });
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < RETRY_ATTEMPTS; attempt++) {
    if (signal?.aborted) {
      throw signal.reason instanceof Error ? signal.reason : new Error("Request aborted");
    }
    try {
      const url = buildGeminiWebUrl(auth, baseUrl);
      const headers = await buildGeminiWebHeaders(auth, baseUrl, {
        contentType: "application/x-www-form-urlencoded",
      });
      const payload = buildGeminiWebPayload(
        prompt,
        modelId,
        thinkMode,
        auth,
        fileRefs,
        extraFields,
      );

      const response = await fetch(url, {
        method: "POST",
        headers,
        body: payload,
        signal,
      });

      if (!response.ok) {
        const bodyText = await response.text().catch(() => "");
        if (response.status === 400 || response.status === 405) {
          invalidateGeminiWebPageTokens(auth, baseUrl);
          auth = await resolveAuthWithPageTokens(initialAuth, baseUrl, {
            forceRefresh: true,
            signal,
          });
        }
        throw Object.assign(
          new Error(
            `Gemini Web returned HTTP ${response.status}${bodyText ? `: ${bodyText.slice(0, 200)}` : ""}`,
          ),
          { status: response.status },
        );
      }

      return response;
    } catch (error) {
      if (signal?.aborted) throw error;
      lastError = error instanceof Error ? error : new Error(String(error));
      const status = (error as { status?: number })?.status;
      if (status === 401 || status === 403) {
        throw lastError;
      }
      if (attempt < RETRY_ATTEMPTS - 1) {
        logger.debug("Gemini Web request retry", {
          attempt: attempt + 1,
          error: lastError.message,
        });
        await sleep(RETRY_DELAY_MS, signal);
      }
    }
  }

  throw lastError ?? new Error("Gemini Web request failed");
}

function createOpenAISseStream(
  upstream: Response,
  modelName: string,
  prompt: string,
  signal?: AbortSignal,
  declaredToolNames?: string[],
): Response {
  const reader = upstream.body?.getReader();
  if (!reader) {
    throw new Error("Gemini Web returned an empty stream body");
  }

  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const cid = `chatcmpl-${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const created = Math.floor(Date.now() / 1000);
  const toolParser = declaredToolNames
    ? new GeminiWebToolStreamParser(declaredToolNames)
    : null;

  return new Response(
    new ReadableStream<Uint8Array>({
      async start(controller) {
        const sendChunk = (data: unknown) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
        };

        let buffer = "";
        let emittedText = "";
        let emittedOutputChars = 0;
        let lastSnapshot: GeminiWebCandidateSnapshot | null = null;
        let lastActivityAt = Date.now();

        const keepaliveTimer = setInterval(() => {
          if (Date.now() - lastActivityAt >= 3_500) {
            try {
              controller.enqueue(encoder.encode(": keepalive\n\n"));
              lastActivityAt = Date.now();
            } catch {
              // Stream already closed.
            }
          }
        }, 4_000);
        keepaliveTimer.unref?.();

        const emitStreamEvents = (events: GeminiWebStreamDelta[]) => {
          for (const ev of events) {
            lastActivityAt = Date.now();
            if (ev.type === "text") {
              emittedOutputChars += ev.text.length;
              sendChunk({
                id: cid,
                object: "chat.completion.chunk",
                created,
                model: modelName,
                choices: [{ index: 0, delta: { content: ev.text }, finish_reason: null }],
              });
            } else if (ev.type === "tool_start") {
              emittedOutputChars += ev.name.length;
              sendChunk({
                id: cid,
                object: "chat.completion.chunk",
                created,
                model: modelName,
                choices: [
                  {
                    index: 0,
                    delta: {
                      tool_calls: [
                        {
                          index: ev.index,
                          id: ev.id,
                          type: "function",
                          function: { name: ev.name, arguments: "" },
                        },
                      ],
                    },
                    finish_reason: null,
                  },
                ],
              });
            } else if (ev.type === "tool_args") {
              emittedOutputChars += ev.delta.length;
              sendChunk({
                id: cid,
                object: "chat.completion.chunk",
                created,
                model: modelName,
                choices: [
                  {
                    index: 0,
                    delta: {
                      tool_calls: [
                        {
                          index: ev.index,
                          function: { arguments: ev.delta },
                        },
                      ],
                    },
                    finish_reason: null,
                  },
                ],
              });
            }
          }
        };

        const emitDelta = (delta: string) => {
          if (!delta) return;
          if (toolParser) {
            emitStreamEvents(toolParser.push(delta));
            return;
          }
          lastActivityAt = Date.now();
          emittedOutputChars += delta.length;
          sendChunk({
            id: cid,
            object: "chat.completion.chunk",
            created,
            model: modelName,
            choices: [{ index: 0, delta: { content: delta }, finish_reason: null }],
          });
        };

        const handleLine = (line: string) => {
          const snapshot = parseCandidateFromWrbLine(line);
          if (!snapshot) return;
          lastSnapshot = snapshot;
          const composed = composeSnapshotText(snapshot, { streaming: true, strip: false });
          if (!composed || composed === emittedText || emittedText.startsWith(composed)) return;
          if (composed.startsWith(emittedText)) {
            const delta = composed.slice(emittedText.length);
            emittedText = composed;
            emitDelta(delta);
          }
        };

        try {
          sendChunk({
            id: cid,
            object: "chat.completion.chunk",
            created,
            model: modelName,
            choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }],
          });

          while (true) {
            if (signal?.aborted) break;
            const { done, value } = await reader.read();
            buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done });

            const bardErr = buffer.match(/BardErrorInfo\s*\[(\d+)\]/);
            if (bardErr) {
              throw new Error(`Gemini upstream rejected request: BardErrorInfo [${bardErr[1]}]`);
            }

            let nlIndex = buffer.indexOf("\n");
            while (nlIndex !== -1) {
              const line = buffer.slice(0, nlIndex);
              buffer = buffer.slice(nlIndex + 1);
              handleLine(line);
              nlIndex = buffer.indexOf("\n");
            }

            if (done) {
              if (buffer.trim()) handleLine(buffer);
              break;
            }
          }

          if (lastSnapshot) {
            const finalFull = composeSnapshotText(lastSnapshot, { streaming: false, strip: false });
            if (finalFull.startsWith(emittedText) && finalFull.length > emittedText.length) {
              emitDelta(finalFull.slice(emittedText.length));
              emittedText = finalFull;
            } else if (finalFull.length > emittedText.length) {
              let common = 0;
              const limit = Math.min(finalFull.length, emittedText.length);
              while (common < limit && finalFull[common] === emittedText[common]) {
                common++;
              }
              if (common > 0 && finalFull.length > common) {
                emitDelta(finalFull.slice(common));
                emittedText = finalFull;
              }
            }
          }

          if (toolParser) {
            emitStreamEvents(toolParser.finish());
          }

          const finishReason = toolParser?.sawToolCall ? "tool_calls" : "stop";
          sendChunk({
            id: cid,
            object: "chat.completion.chunk",
            created,
            model: modelName,
            choices: [{ index: 0, delta: {}, finish_reason: finishReason }],
            usage: estimateUsage(prompt, "x".repeat(emittedOutputChars)),
          });
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        } catch (error) {
          if (!signal?.aborted) {
            controller.error(error);
            return;
          }
        } finally {
          clearInterval(keepaliveTimer);
          reader.releaseLock();
          try {
            controller.close();
          } catch {
            // Stream already closed.
          }
        }
      },
      cancel() {
        void reader.cancel();
      },
    }),
    {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
      },
    },
  );
}

export async function geminiWebResponses(
  body: any,
  model: string,
  credential?: GeminiWebCredentialInput | null,
  baseUrl?: string,
  signal?: AbortSignal,
): Promise<Response> {
  const normalizedBase = normalizeGeminiWebBaseUrl(baseUrl);
  const auth = normalizeGeminiWebAuth(credential);
  const effort =
    body?.__saturn_reasoning?.effort ??
    body?.reasoning_effort ??
    body?.reasoning?.effort;
  const { modelName, modeId, thinkMode, extraFields } = resolveGeminiWebModel(
    model,
    typeof effort === "string" ? effort : null,
  );

  const tools = Array.isArray(body?.tools) ? body.tools : undefined;
  const toolChoice = body?.tool_choice ?? "auto";
  const { prompt, images } = messagesToPrompt(body?.messages ?? [], tools, toolChoice);
  if (!prompt.trim()) {
    throw new Error("Gemini Web request produced an empty prompt");
  }

  const resolvedAuth = await resolveAuthWithPageTokens(auth, normalizedBase, { signal });
  const fileRefs = images.length
    ? await uploadImages(images, resolvedAuth, normalizedBase, signal)
    : undefined;

  const stream = Boolean(body?.stream);
  const hasActiveTools = Boolean(tools?.length) && toolChoice !== "none";

  const upstream = await openGeminiStream(
    prompt,
    modeId,
    thinkMode,
    resolvedAuth,
    normalizedBase,
    fileRefs,
    extraFields,
    signal,
  );

  if (stream) {
    const declaredToolNames = hasActiveTools
      ? tools!
          .map((tool: any) => (tool?.type === "function" ? tool.function?.name : tool?.name))
          .filter((name: unknown): name is string => typeof name === "string" && Boolean(name))
      : undefined;
    return createOpenAISseStream(upstream, modelName, prompt, signal, declaredToolNames);
  }

  const rawText = await upstream.text();
  let text = extractGeminiWebResponseText(rawText);
  let toolCalls: GeminiWebToolCall[] | undefined;
  if (hasActiveTools && text) {
    const declaredToolNames = tools!
      .map((tool: any) => (tool?.type === "function" ? tool.function?.name : tool?.name))
      .filter((name: unknown): name is string => typeof name === "string" && Boolean(name));
    const parsed = parseToolCalls(text, declaredToolNames);
    text = parsed.cleanText;
    if (parsed.toolCalls.length > 0) {
      toolCalls = parsed.toolCalls;
    }
  }

  const message: Record<string, unknown> = {
    role: "assistant",
    content: text || null,
  };
  if (toolCalls) {
    message.tool_calls = toolCalls;
  }

  const finishReason = toolCalls ? "tool_calls" : "stop";
  const cid = `chatcmpl-${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const created = Math.floor(Date.now() / 1000);
  const usage = estimateUsage(
    prompt,
    text + (toolCalls ? JSON.stringify(toolCalls) : ""),
  );

  return Response.json({
    id: cid,
    object: "chat.completion",
    created,
    model: modelName,
    choices: [{ index: 0, message, finish_reason: finishReason }],
    usage,
  });
}

export async function geminiWebTest(
  model: string,
  credential?: GeminiWebCredentialInput | null,
  baseUrl?: string,
) {
  const response = await geminiWebResponses(
    {
      model,
      messages: [{ role: "user", content: "Say 'ok' and nothing else." }],
      stream: false,
    },
    model,
    credential,
    baseUrl,
  );
  const completion: any = await response.json();
  const content = completion?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("Gemini Web returned an empty response");
  }
  return completion;
}
