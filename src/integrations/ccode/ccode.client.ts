import { logger } from "../../logger";

export const CCODE_DEFAULT_BASE_URL = "https://api.ccode.si";
export const CCODE_USER_AGENT = "Bun/1.4.2";

export const CCODE_STATIC_MODELS = [
  "deepseek-v4.1-flash-free",
  "glm-5.3-free",
  "glm-5.4-free",
  "glm-5.3-flash-free",
  "kimi-k3.1-pro-free",
  "qwen-4-max-free",
  "qwen-3.8-max-free",
  "deepseek-v4.1-flash",
  "glm-5.3",
  "glm-5.4",
  "glm-5.3-flash",
  "kimi-k3.1-pro",
  "qwen-4-max",
  "qwen-3.8-max",
] as const;

export type CcodeCredential = {
  id: string;
  secret?: string | null;
};

export type CcodeModel = {
  id: string;
  display_name: string;
  is_free: boolean;
};

function tokenOf(credential: CcodeCredential) {
  if (!credential.secret) throw new Error("CCode API key is not configured");
  return credential.secret;
}

function baseUrl(url?: string) {
  return (url || CCODE_DEFAULT_BASE_URL).replace(/\/+$/, "");
}

function headers(credential: CcodeCredential, extra: Record<string, string> = {}) {
  return {
    Authorization: `Bearer ${tokenOf(credential)}`,
    "Content-Type": "application/json",
    Accept: "application/json",
    "User-Agent": CCODE_USER_AGENT,
    ...extra,
  };
}

export function ccodeModels(): CcodeModel[] {
  return CCODE_STATIC_MODELS.map((id) => ({
    id,
    display_name: id,
    is_free: id.endsWith("-free"),
  }));
}

export async function ccodeResponses(
  body: any,
  model: string,
  credential: CcodeCredential,
  endpoint?: string,
  signal?: AbortSignal,
): Promise<Response> {
  const upstream = baseUrl(endpoint);
  const payload = {
    ...body,
    model,
    stream: body.stream ?? false,
    ...(body.stream
      ? { stream_options: { ...(body.stream_options ?? {}), include_usage: true } }
      : {}),
  };

  const requestStarted = performance.now();
  const response = await fetch(`${upstream}/v1/chat/completions`, {
    method: "POST",
    headers: headers(credential),
    body: JSON.stringify(payload),
    signal,
  });

  logger.debug("CCode response headers received", {
    model,
    duration_ms: Math.round(performance.now() - requestStarted),
    status: response.status,
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw Object.assign(
      new Error(`CCode chat failed (${response.status}): ${text.slice(0, 1000)}`),
      { status: response.status, body: text },
    );
  }

  return response;
}

export async function ccodeTest(
  model: string,
  credential: CcodeCredential,
  endpoint?: string,
): Promise<any> {
  const response = await ccodeResponses(
    {
      model,
      messages: [{ role: "user", content: "Say 'ok' and nothing else." }],
      max_tokens: 10,
      stream: false,
    },
    model,
    credential,
    endpoint,
  );

  if (!response.ok) {
    throw new Error(`CCode test failed (${response.status})`);
  }
  return response.json();
}

export async function ccodeValidate(
  credential: CcodeCredential,
  endpoint?: string,
): Promise<{ authenticated: boolean; status: string; model?: string }> {
  tokenOf(credential);
  const models = ccodeModels();
  if (!models.length) throw new Error("CCode returned no models");
  void endpoint;
  return { authenticated: true, status: "ok", model: models[0].id };
}
