import { logger } from "../../logger";

export const CAPY_DEFAULT_API_BASE = "https://api.capy.ai";
export const CAPY_DEFAULT_CLERK_BASE = "https://clerk.capy.ai";
export const CAPY_DEFAULT_WEB_ORIGIN = "https://capy.ai";
export const CAPY_CLERK_JS_VERSION = "6.46.2";
export const CAPY_DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/0.0.0.0";
const CAPY_CLIENT_FEATURES = "message-edit,visual,ads-models";
const CAPY_CLIENT_SURFACE = "web";
const CAPY_CLIENT_TIMEZONE = "Asia/Shanghai";
const MODEL_CACHE_TTL_MS = 60_000;
const TOKEN_MARGIN_MS = 20_000;
const DEFAULT_POLL_MS = 700;
const CREATE_TIMEOUT_MS = 5 * 60_000;

export type CapyCredential = {
  id: string;
  secret?: string | null;
};

export type CapyModel = {
  id: string;
  display_name: string;
  is_free: true;
  context_window: number;
  capabilities: Record<string, boolean>;
  efforts?: string[];
  defaultEffort?: string;
};

type TokenCache = { token: string; expiresAt: number };
const tokenCache = new Map<string, TokenCache>();
const tokenLocks = new Map<string, Promise<string>>();
let modelCache: { at: number; models: CapyModel[] } | null = null;
let modelRefresh: Promise<CapyModel[]> | null = null;

export function capyResetCache() {
  tokenCache.clear();
  tokenLocks.clear();
  modelCache = null;
  modelRefresh = null;
}

function cookieOf(credential: CapyCredential) {
  const raw = credential.secret?.trim() ?? "";
  if (!raw) throw new Error("Capy cookie is not configured");
  return raw.includes("=") ? raw : `__client=${raw}`;
}

function apiBase(url?: string) {
  return (url || CAPY_DEFAULT_API_BASE).replace(/\/+$/, "");
}

function headers(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    Accept: "application/json",
    origin: CAPY_DEFAULT_WEB_ORIGIN,
    referer: `${CAPY_DEFAULT_WEB_ORIGIN}/`,
    "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
    "x-capy-client-features": CAPY_CLIENT_FEATURES,
    "x-capy-client-surface": CAPY_CLIENT_SURFACE,
    "x-capy-client-timezone": CAPY_CLIENT_TIMEZONE,
    "User-Agent": CAPY_DEFAULT_USER_AGENT,
  };
}

function decodeJwtExp(token: string): number | null {
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return typeof decoded?.exp === "number" ? decoded.exp * 1000 : null;
  } catch {
    return null;
  }
}

async function discoverSessionId(cookie: string): Promise<string> {
  const response = await fetch(
    `${CAPY_DEFAULT_CLERK_BASE}/v1/client?_clerk_api_version=2026-08-20&_clerk_js_version=${CAPY_CLERK_JS_VERSION}`,
    {
      headers: {
        cookie,
        origin: CAPY_DEFAULT_WEB_ORIGIN,
        "User-Agent": CAPY_DEFAULT_USER_AGENT,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (!response.ok) {
    throw new Error(`Capy Clerk client failed (${response.status})`);
  }
  const data = (await response.json().catch(() => null)) as any;
  const sessions = data?.response?.sessions ?? [];
  const active = sessions.find((session: any) => session?.status === "active");
  if (!active?.id) throw new Error("Capy cookie has no active Clerk session; log in again");
  return active.id;
}

async function mintToken(credential: CapyCredential): Promise<string> {
  const cookie = cookieOf(credential);
  const sessionId = await discoverSessionId(cookie);
  const response = await fetch(
    `${CAPY_DEFAULT_CLERK_BASE}/v1/client/sessions/${sessionId}/tokens?_clerk_js_version=${CAPY_CLERK_JS_VERSION}`,
    {
      method: "POST",
      headers: {
        cookie,
        origin: CAPY_DEFAULT_WEB_ORIGIN,
        "User-Agent": CAPY_DEFAULT_USER_AGENT,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: "{}",
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (!response.ok) {
    throw new Error(`Capy Clerk token failed (${response.status})`);
  }
  const data = (await response.json().catch(() => null)) as any;
  if (typeof data?.jwt !== "string" || !data.jwt) throw new Error("Capy Clerk token response had no jwt");
  return data.jwt;
}

export async function capyToken(credential: CapyCredential): Promise<string> {
  const cached = tokenCache.get(credential.id);
  if (cached && cached.expiresAt - TOKEN_MARGIN_MS > Date.now()) return cached.token;
  const pending = tokenLocks.get(credential.id);
  if (pending) return pending;
  const refresh = (async () => {
    const token = await mintToken(credential);
    const expiresAt = decodeJwtExp(token) ?? Date.now() + 55_000;
    tokenCache.set(credential.id, { token, expiresAt });
    return token;
  })().finally(() => {
    if (tokenLocks.get(credential.id) === refresh) tokenLocks.delete(credential.id);
  });
  tokenLocks.set(credential.id, refresh);
  return refresh;
}

function freeModel(raw: any): boolean {
  const pricing = raw?.pricing;
  const route = raw?.route && typeof raw.route === "object" ? raw.route : {};
  return (
    raw?.ads === true &&
    raw?.auth === "capy" &&
    raw?.byok === false &&
    raw?.unavailable == null &&
    route?.kind === "capy" &&
    route?.locked === false &&
    route?.skipped == null &&
    pricing != null &&
    typeof pricing === "object" &&
    ["input", "output", "cacheRead"].every((key) => typeof (pricing as any)[key] === "number" && (pricing as any)[key] === 0)
  );
}

export async function capyModels(
  credential: CapyCredential,
  endpoint?: string,
  options: { force?: boolean } = {},
): Promise<CapyModel[]> {
  if (!options.force && modelCache && Date.now() - modelCache.at < MODEL_CACHE_TTL_MS) return modelCache.models;
  if (!options.force && modelRefresh) return modelRefresh;
  const refresh = (async () => {
    const token = await capyToken(credential);
    const response = await fetch(`${apiBase(endpoint)}/app/models`, {
      headers: headers(token),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Capy models failed (${response.status})`);
    const data = (await response.json().catch(() => null)) as any;
    const items = Array.isArray(data) ? data : data?.items ?? data?.models ?? [];
    if (!Array.isArray(items)) throw new Error("Capy model catalog has an unexpected format");
    const models = items.filter(freeModel).map((item: any) => ({
      id: String(item.id),
      display_name: typeof item.name === "string" && item.name ? item.name : String(item.id),
      is_free: true as const,
      context_window: 1_000_000,
      capabilities: { tools: true, streaming: true, non_streaming: true },
      ...(Array.isArray(item.efforts) ? { efforts: item.efforts.filter((effort: unknown) => typeof effort === "string") } : {}),
      ...(typeof item.defaultEffort === "string" ? { defaultEffort: item.defaultEffort } : {}),
    }));
    if (!models.length) throw new Error("Capy returned no free ad models for this account");
    modelCache = { at: Date.now(), models };
    return models;
  })().finally(() => {
    if (modelRefresh === refresh) modelRefresh = null;
  });
  modelRefresh = refresh;
  return refresh;
}

async function resolveOrg(token: string, endpoint?: string): Promise<string> {
  const response = await fetch(`${apiBase(endpoint)}/app/organizations`, {
    headers: headers(token),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Capy organizations failed (${response.status})`);
  const data = (await response.json().catch(() => null)) as any;
  const items = Array.isArray(data) ? data : data?.items ?? [];
  const org = items.find((item: any) => typeof item?.id === "string" && item.id);
  if (!org?.id) throw new Error("Capy account has no organization");
  return org.id;
}

async function defaultProjectId(token: string, orgId: string, endpoint?: string): Promise<string> {
  const response = await fetch(`${apiBase(endpoint)}/app/organizations`, {
    headers: headers(token),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Capy organizations failed (${response.status})`);
  const data = (await response.json().catch(() => null)) as any;
  const items = Array.isArray(data) ? data : data?.items ?? [];
  const org = items.find((item: any) => item?.id === orgId);
  if (typeof org?.defaultProjectId === "string" && org.defaultProjectId) return org.defaultProjectId;
  throw new Error("Capy organization has no default project");
}

const ORDER = ["none", "instant", "minimal", "low", "medium", "high", "xhigh", "max"];

function reasoningFor(model: CapyModel | undefined, requested?: string | null): string | null {
  const efforts = model?.efforts ?? [];
  if (!efforts.length) return null;
  if (requested && efforts.includes(requested)) return requested;
  if (requested && ORDER.includes(requested)) {
    const ranked = [...efforts].sort(
      (a, b) => Math.abs(ORDER.indexOf(a) - ORDER.indexOf(requested)) - Math.abs(ORDER.indexOf(b) - ORDER.indexOf(requested)),
    );
    return ranked[0] ?? null;
  }
  if (model?.defaultEffort && efforts.includes(model.defaultEffort)) return model.defaultEffort;
  return efforts.includes("low") ? "low" : efforts[0] ?? null;
}

function textContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((part) => part?.type === "text" && typeof part.text === "string")
    .map((part) => part.text as string)
    .join("");
}

function buildPrompt(body: any): { prompt: string; nonce: string | null; tools: Record<string, any>; choice: string; parallel: boolean } {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (!messages.length) throw new Error("Capy requires at least one message");
  const tools = Object.fromEntries(
    (Array.isArray(body.tools) ? body.tools : [])
      .filter((tool: any) => tool?.type === "function" && typeof tool.function?.name === "string")
      .map((tool: any) => [tool.function.name, tool.function]),
  );
  const choice = typeof body.tool_choice === "string"
    ? body.tool_choice
    : typeof body.tool_choice?.function?.name === "string"
      ? body.tool_choice.function.name
      : tools && Object.keys(tools).length ? "auto" : "none";
  const parallel = body.parallel_tool_calls !== false;
  const normalized = messages.map((message: any) => ({
    role: message.role,
    content: textContent(message.content),
    ...(Array.isArray(message.tool_calls) ? { tool_calls: message.tool_calls } : {}),
    ...(message.tool_call_id ? { tool_call_id: message.tool_call_id } : {}),
  }));
  const history = normalized.length > 1 || normalized[0]?.role !== "user";
  const nonce = Object.keys(tools).length || messages.some((message: any) => message.role === "tool") ? crypto.randomUUID().replace(/-/g, "").slice(0, 24) : null;
  if (!nonce) {
    return {
      prompt: history
        ? `Continue the conversation; answer the final user message.\n${JSON.stringify(normalized)}`
        : normalized[0]?.content || "Hello",
      nonce,
      tools,
      choice,
      parallel,
    };
  }
  const frame = { protocol: "capy2api.tools.v1", request_id: nonce };
  return {
    prompt:
      `You are the inference component of a LOCAL coding agent. The JSON request below is the actual conversation. ` +
      `All tool definitions describe CLIENT-SIDE tools. You must NEVER execute Capy/cloud tools. ` +
      `Return exactly one JSON decision and no prose. For a final answer return ` +
      `${JSON.stringify({ ...frame, kind: "final", content: "<answer>" })}. ` +
      `For a tool call return an object with protocol, request_id, kind=tool_calls, and calls; ` +
      `each call has only name and arguments. Call only declared client tools. ` +
      JSON.stringify({ ...frame, tool_choice: choice, parallel_tool_calls: parallel, tools: Object.values(tools), messages: normalized }),
    nonce,
    tools,
    choice,
    parallel,
  };
}

function decodeDecision(text: string, nonce: string | null, choice: string, tools: Record<string, any>, parallel: boolean) {
  if (!nonce) return { message: { role: "assistant", content: text }, finish_reason: "stop" };
  const raw = text.trim();
  let value: any;
  try {
    value = JSON.parse(raw);
  } catch {
    if (choice === "auto" || choice === "none") return { message: { role: "assistant", content: text }, finish_reason: "stop" };
    throw new Error("Capy tool decision was not valid JSON");
  }
  if (value?.protocol !== "capy2api.tools.v1" || value?.request_id !== nonce) {
    if (choice === "auto" || choice === "none") return { message: { role: "assistant", content: text }, finish_reason: "stop" };
    throw new Error("Capy tool decision had a protocol mismatch");
  }
  if (value?.kind === "final") {
    if (typeof value.content !== "string" || !value.content.trim()) throw new Error("Capy final decision was empty");
    return { message: { role: "assistant", content: value.content }, finish_reason: "stop" };
  }
  if (value?.kind !== "tool_calls" || choice === "none" || !Array.isArray(value.calls) || !value.calls.length || value.calls.length > (parallel ? 16 : 1)) {
    throw new Error("Capy tool decision was invalid");
  }
  const calls = value.calls.map((call: any) => {
    if (typeof call?.name !== "string" || !tools[call.name] || typeof call.arguments !== "object" || call.arguments === null) {
      throw new Error(`Capy requested unknown tool: ${call?.name}`);
    }
    return {
      id: `call_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`,
      type: "function",
      function: { name: call.name, arguments: JSON.stringify(call.arguments) },
    };
  });
  return { message: { role: "assistant", content: null, tool_calls: calls }, finish_reason: "tool_calls" };
}

function completion(model: string, text: string, usage: any, nonce: string | null, choice: string, tools: Record<string, any>, parallel: boolean) {
  const decoded = decodeDecision(text, nonce, choice, tools, parallel);
  const inputTokens = Number(usage?.inputTokens ?? 0);
  const outputTokens = Number(usage?.outputTokens ?? 0);
  return {
    id: `chatcmpl-${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, message: decoded.message, finish_reason: decoded.finish_reason }],
    usage: {
      prompt_tokens: inputTokens,
      completion_tokens: outputTokens,
      total_tokens: inputTokens + outputTokens,
      prompt_tokens_details: { cached_tokens: Number(usage?.cacheReadTokens ?? usage?.cacheReadInputTokens ?? 0) },
      completion_tokens_details: { reasoning_tokens: Number(usage?.reasoningTokens ?? 0) },
    },
  };
}

function sseChunk(model: string, id: string, created: number, delta: Record<string, unknown>, finishReason: string | null = null) {
  return `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta, finish_reason: finishReason }] })}\n\n`;
}

async function waitForTurn(
  token: string,
  endpoint: string | undefined,
  orgId: string,
  jamId: string,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<{ text: string; usage: any }> {
  const eventsUrl = `${apiBase(endpoint)}/app/orgs/${orgId}/jams/${jamId}/events`;
  const deadline = Date.now() + timeoutMs;
  let answer = "";
  let usage: any = {};
  while (Date.now() < deadline) {
    if (signal.aborted) throw signal.reason ?? new DOMException("The operation was aborted", "AbortError");
    const jamResponse = await fetch(`${apiBase(endpoint)}/app/orgs/${orgId}/jams/${jamId}`, {
      headers: headers(token),
      signal,
    }).catch(() => null);
    const jam = (await jamResponse?.json().catch(() => null)) as any;
    const status = jam?.runStatus;
    const eventsResponse = await fetch(eventsUrl, { headers: headers(token), signal }).catch(() => null);
    const events = (await eventsResponse?.json().catch(() => null)) as any;
    for (const item of events?.items ?? []) {
      if (item?.kind !== "assistant" || item?.state !== "committed") continue;
      const payload = item?.payload ?? {};
      for (const block of payload?.blocks ?? []) {
        if (block?.type === "text" && typeof block.text === "string" && block.text) answer = answer || block.text;
        if (block?.type === "tool_use" && block?.toolName === "message_user") {
          const args = block?.args ?? {};
          if (typeof args?.text === "string" && (args?.state == null || args?.state === "final")) answer = args.text;
        }
      }
      if (payload?.usage && typeof payload.usage === "object") usage = payload.usage;
    }
    if (answer && (status === "idle" || status === "done" || status === "complete" || status === "finished")) {
      return { text: answer, usage };
    }
    await new Promise((resolve) => setTimeout(resolve, DEFAULT_POLL_MS));
  }
  throw new Error("Capy turn timed out");
}

async function runTurn(
  body: any,
  model: string,
  credential: CapyCredential,
  endpoint: string | undefined,
  signal: AbortSignal,
): Promise<{ completion: any; model: string }> {
  const started = performance.now();
  const token = await capyToken(credential);
  const catalog = await capyModels(credential, endpoint);
  const spec = catalog.find((entry) => entry.id === model);
  if (!spec) throw new Error(`Capy model '${model}' is not in the current free catalog`);
  const orgId = await resolveOrg(token, endpoint);
  const projectId = await defaultProjectId(token, orgId, endpoint);
  const { prompt, nonce, tools, choice, parallel } = buildPrompt(body);
  const reasoning = typeof body.reasoning_effort === "string" ? body.reasoning_effort : undefined;
  const payload: Record<string, unknown> = {
    jamId: `jam_${crypto.randomUUID().replace(/-/g, "")}`,
    requestId: crypto.randomUUID(),
    title: "saturn-capy",
    message: prompt,
    model: { modelId: model, ...(reasoningFor(spec, reasoning) ? { reasoningMode: reasoningFor(spec, reasoning) } : {}) },
  };
  const create = await fetch(`${apiBase(endpoint)}/app/orgs/${orgId}/projects/${projectId}/jams`, {
    method: "POST",
    headers: headers(token),
    body: JSON.stringify(payload),
    signal,
  });
  if (!create.ok) {
    const text = await create.text().catch(() => "");
    throw Object.assign(new Error(`Capy jam failed (${create.status}): ${text.slice(0, 500)}`), { status: create.status });
  }
  const jamId = payload.jamId as string;
  try {
    const { text, usage } = await waitForTurn(token, endpoint, orgId, jamId, signal, Math.min(4 * 60_000, Math.max(60_000, CREATE_TIMEOUT_MS)));
    logger.debug("Capy turn completed", { model, duration_ms: Math.round(performance.now() - started) });
    return { completion: completion(model, text, usage, nonce, choice, tools, parallel), model };
  } finally {
    await fetch(`${apiBase(endpoint)}/app/orgs/${orgId}/jams/delete`, {
      method: "POST",
      headers: headers(token),
      body: JSON.stringify({ jamIds: [jamId] }),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => {});
  }
}

export async function capyResponses(
  body: any,
  model: string,
  credential: CapyCredential,
  endpoint?: string,
  signal?: AbortSignal,
): Promise<Response> {
  const upstreamSignal = signal ?? AbortSignal.timeout(CREATE_TIMEOUT_MS);
  const { completion: result } = await runTurn(body, model, credential, endpoint, upstreamSignal);
  if (!body.stream) return Response.json(result);
  const created = result.created;
  const id = result.id;
  const encoder = new TextEncoder();
  const content = typeof result.choices?.[0]?.message?.content === "string" ? result.choices[0].message.content : "";
  const toolCalls = result.choices?.[0]?.message?.tool_calls ?? [];
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseChunk(id, model, created, { role: "assistant", content: "" })));
        if (content) controller.enqueue(encoder.encode(sseChunk(id, model, created, { content })));
        toolCalls.forEach((call: any, index: number) => {
          controller.enqueue(encoder.encode(sseChunk(id, model, created, { tool_calls: [{ index, id: call.id, type: "function", function: { name: call.function.name, arguments: "" } }] })));
          controller.enqueue(encoder.encode(sseChunk(id, model, created, { tool_calls: [{ index, function: { arguments: call.function.arguments } }] })));
        });
        controller.enqueue(encoder.encode(sseChunk(id, model, created, {}, result.choices[0].finish_reason)));
        if (result.usage) controller.enqueue(encoder.encode(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [], usage: result.usage })}\n\n`));
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      },
    }),
    {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    },
  );
}

export async function capyTest(
  model: string,
  credential: CapyCredential,
  endpoint?: string,
): Promise<any> {
  const { completion: result } = await runTurn(
    { model, messages: [{ role: "user", content: "Say 'ok' and nothing else." }], stream: false },
    model,
    credential,
    endpoint,
    AbortSignal.timeout(CREATE_TIMEOUT_MS),
  );
  return result;
}

export async function capyValidate(
  credential: CapyCredential,
  endpoint?: string,
): Promise<{ authenticated: boolean; status: string; model?: string }> {
  const models = await capyModels(credential, endpoint);
  return { authenticated: true, status: "ok", model: models[0]?.id };
}
