import { logger } from "../../logger";
import { convertRequest, convertResponse, convertStream, type Protocol } from "../../sdk/protocol-converter";
import {
  ensureJunieToken,
  resolveJunieToken,
  type JunieTokenSource,
  jwtExpiry,
  emailFromJwt,
} from "./junie-auth.service";
import {
  JUNIE_ANTHROPIC_PATH,
  JUNIE_CHAT_PATH,
  JUNIE_DEFAULT_BASE_URL,
  JUNIE_DISCOVERY_VENDORS,
  JUNIE_RESPONSES_PATH,
  inferJunieVendor,
  isJunieJwt,
  junieAgentHeader,
  junieModelSpec,
} from "./junie.constants";

export interface JunieCredential extends JunieTokenSource {
  id: string;
}

export interface JunieAuthInfo {
  authenticated: boolean;
  status: string;
  active: boolean;
  licenseType: string | null;
  authType: string | null;
  balanceLeft: number | null;
  balanceUnit: string | null;
}

export function junieBaseUrl(endpoint?: string): string {
  return (endpoint?.trim() || JUNIE_DEFAULT_BASE_URL).replace(/\/+$/, "");
}

/**
 * Managed headers are applied after user-configured custom headers so that the
 * routing/license headers cannot be broken by provider configuration.
 * Only the free Junie Lite model uses the forced-free license header; paid
 * models rely on the active JetBrains AI license attached to the account.
 */
export function junieHeaders(
  token: string,
  customHeaders: Record<string, string> = {},
  model = "gpt-6-luna",
): Record<string, string> {
  const spec = junieModelSpec(model);
  return {
    ...customHeaders,
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    Accept: "application/json",
    "Accept-Encoding": "identity",
    "Grazie-Agent": junieAgentHeader(),
    "X-LLM-Model": spec.vendor,
    "X-Keep-Path": "true",
    "X-Accept-EAP-License": "false",
    ...(spec.is_free ? { "X-Forced-License-Free": "2" } : {}),
  };
}

/**
 * Fields accepted by the Ingrazzio gateway. Saturn's generic chat payload
 * builder forwards provider-specific and internal fields verbatim (e.g.
 * `attachments`), which the gateway rejects with `unknown_parameter`.
 */
const JUNIE_CHAT_FIELDS = new Set([
  "model",
  "messages",
  "stream",
  "temperature",
  "top_p",
  "stop",
  "tools",
  "tool_choice",
  "parallel_tool_calls",
  "response_format",
  "reasoning",
  "reasoning_effort",
  "effort",
  "max_tokens",
  "max_completion_tokens",
  "max_output_tokens",
  "stream_options",
]);

/** The gateway rejects streaming requests that do not ask for usage. */
function junieStreamOptions(value: unknown): Record<string, any> {
  return { ...(value && typeof value === "object" ? value : {}), include_usage: true };
}

function junieProtocolForVendor(vendor: string): Protocol {
  return vendor === "anthropic" ? "anthropic" : vendor === "grok" ? "responses" : "chat_completions";
}

/**
 * OpenAI models cannot combine function tools with a reasoning effort on
 * `/v1/chat/completions`; the gateway requires `/v1/responses` in that case.
 */
export function junieRequiresResponses(body: Record<string, any>): boolean {
  const tools = Array.isArray(body?.tools) && body.tools.length > 0;
  if (!tools) return false;
  const effort = body?.reasoning_effort ?? body?.reasoning?.effort ?? body?.effort;
  return typeof effort === "string" && effort.trim().toLowerCase() !== "none";
}

/** Choose the upstream endpoint and wire protocol for a request. */
export function junieRoute(
  body: Record<string, any>,
  model: string,
): { path: string; protocol: Protocol } {
  const vendor = junieModelSpec(model).vendor;
  if (vendor === "anthropic") return { path: JUNIE_ANTHROPIC_PATH, protocol: "anthropic" };
  if (vendor === "grok" || junieRequiresResponses(body))
    return { path: JUNIE_RESPONSES_PATH, protocol: "responses" };
  return { path: JUNIE_CHAT_PATH, protocol: "chat_completions" };
}

/** Build the upstream payload for the model's wire protocol. */
export function juniePayload(
  body: Record<string, any>,
  model: string,
  vendor = junieModelSpec(model).vendor,
  protocol = junieProtocolForVendor(vendor),
): Record<string, any> {
  const rest: Record<string, any> = Object.fromEntries(
    Object.entries(body ?? {}).filter(
      ([key]) => JUNIE_CHAT_FIELDS.has(key) && !key.startsWith("__saturn_"),
    ),
  );
  const withModel: Record<string, any> = { ...rest, model };
  if (protocol === "chat_completions") {
    // The free tier rejects `max_tokens`; it uses `max_completion_tokens`.
    const { max_tokens, ...openaiRest } = withModel;
    const payload: Record<string, any> =
      typeof max_tokens === "number"
        ? { ...openaiRest, max_completion_tokens: max_tokens }
        : openaiRest;
    // The gateway only streams when usage reporting is requested.
    if (payload.stream === true) payload.stream_options = junieStreamOptions(payload.stream_options);
    return payload;
  }
  // Responses/Messages have no `stream_options`; usage is implicit.
  delete withModel.stream_options;
  return convertRequest("chat_completions", protocol, withModel);
}

async function throwUpstream(response: Response, action: string): Promise<never> {
  const text = await response.text().catch(() => "");
  throw new Error(`${action} failed (${response.status}): ${text.slice(0, 1000)}`);
}

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

export async function junieResponses(
  body: Record<string, any>,
  model: string,
  credential: JunieCredential,
  endpoint?: string,
  signal?: AbortSignal,
  customHeaders: Record<string, string> = {},
): Promise<Response> {
  const auth = await ensureJunieToken(credential.id);
  const spec = junieModelSpec(model);
  const route = junieRoute(body, model);
  const started = performance.now();
  const response = await fetch(`${junieBaseUrl(endpoint)}${route.path}`, {
    method: "POST",
    headers: junieHeaders(auth.id_token!, customHeaders, model),
    body: JSON.stringify(juniePayload(body, model, spec.vendor, route.protocol)),
    signal,
  });
  logger.debug("Junie response received", {
    model,
    vendor: spec.vendor,
    path: route.path,
    status: response.status,
    duration_ms: Math.round(performance.now() - started),
  });
  if (!response.ok) await throwUpstream(response, "Junie chat");

  if (route.protocol === "chat_completions") return response;
  if (body.stream) return convertStream(route.protocol, "chat_completions", response, model);
  const upstream = await response.json().catch(() => null);
  return jsonResponse(convertResponse(route.protocol, "chat_completions", upstream ?? {}));
}

export async function junieModels(
  credential?: JunieCredential,
  endpoint?: string,
): Promise<
  Array<{ id: string; display_name: string; capabilities: Record<string, unknown>; [key: string]: any }>
> {
  let token: string | null = null;
  if (credential?.id) {
    try {
      token = (await ensureJunieToken(credential.id)).id_token ?? null;
    } catch {
      token = null;
    }
  }
  if (!token && credential?.id_token) token = credential.id_token;
  if (!token && isJunieJwt(credential?.secret)) token = credential!.secret!.trim();
  if (!token) throw new Error("A Junie credential is required to discover models");

  const discovered = new Map<string, Record<string, any>>();
  const failures: string[] = [];
  // The listing is vendor-scoped: each X-LLM-Model tag returns its own catalog.
  await Promise.all(
    JUNIE_DISCOVERY_VENDORS.map(async (vendor) => {
      try {
        const headers = junieHeaders(token!, {}, "gpt-6-luna");
        headers["X-LLM-Model"] = vendor;
        const response = await fetch(`${junieBaseUrl(endpoint)}/v1/models`, { headers });
        if (!response.ok) {
          failures.push(`${vendor}: HTTP ${response.status}`);
          return;
        }
        const data = (await response.json()) as Record<string, any>;
        const entries = data?.data ?? data?.models ?? [];
        for (const entry of entries) {
          if (typeof entry?.id === "string" && entry.id) discovered.set(entry.id, entry);
        }
      } catch (error: any) {
        failures.push(`${vendor}: ${error.message}`);
        logger.warn("Junie model discovery failed for vendor", { vendor, error: error.message });
      }
    }),
  );

  if (!discovered.size)
    throw new Error(`Junie model discovery returned no models${failures.length ? ` (${failures[0]})` : ""}`);

  return Array.from(discovered.values())
    .filter((entry) => inferJunieVendor(entry.id) !== null)
    .map((entry) => {
      const spec = junieModelSpec(entry.id);
      const raw = entry as Record<string, any>;
      return {
        id: spec.id,
        display_name: typeof raw.display_name === "string" ? raw.display_name : spec.display_name,
        context_window: spec.context_window,
        max_output_tokens: spec.max_output_tokens,
        vendor: spec.vendor,
        is_free: spec.is_free,
        capabilities: { reasoning: spec.reasoning, streaming: true, non_streaming: true },
      };
    });
}

export async function junieValidate(
  credential: JunieTokenSource,
  endpoint?: string,
): Promise<JunieAuthInfo> {
  const token = await resolveJunieToken(credential);
  const headers = junieHeaders(token);
  // The license check is not a model request; the free-tier switch is irrelevant here.
  delete headers["X-Forced-License-Free"];
  const response = await fetch(`${junieBaseUrl(endpoint)}/auth/test`, { headers });
  if (!response.ok) await throwUpstream(response, "Junie auth/test");
  const data = (await response.json().catch(() => null)) as Record<string, any> | null;
  return {
    authenticated: Boolean(data?.active),
    status: data?.active ? "ok" : "no_active_license",
    active: Boolean(data?.active),
    licenseType: typeof data?.licenseType === "string" ? data.licenseType : null,
    authType: typeof data?.authType === "string" ? data.authType : null,
    balanceLeft: typeof data?.balanceLeft === "number" ? data.balanceLeft : null,
    balanceUnit: typeof data?.balanceUnit === "string" ? data.balanceUnit : null,
  };
}

export async function junieUsage(
  credential: JunieTokenSource,
  endpoint?: string,
): Promise<JunieAuthInfo> {
  return junieValidate(credential, endpoint);
}

export async function junieTest(
  model: string,
  credential: JunieCredential,
  endpoint?: string,
): Promise<any> {
  const response = await junieResponses(
    {
      model,
      messages: [{ role: "user", content: "Say 'ok' and nothing else." }],
      stream: false,
    },
    model,
    credential,
    endpoint,
  );
  return response.json();
}

export function junieTokenMetadata(token: string | null | undefined): {
  expires_at: number | null;
  email: string | null;
} {
  return {
    expires_at: token ? jwtExpiry(token) : null,
    email: token ? emailFromJwt(token) : null,
  };
}
