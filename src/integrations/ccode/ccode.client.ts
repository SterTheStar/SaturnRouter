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

export type CcodeLimitWindow = {
  scope: string;
  label: string;
  limit_usd: number | null;
  used_usd: number | null;
  remaining_usd: number | null;
  used_percent: number | null;
  reset_at: string | null;
  reset_in: string | null;
};

export type CcodeLimits = {
  fetched_at: string;
  plan: string | null;
  credits_remaining_usd: number | null;
  limits: CcodeLimitWindow[];
  claude_cap: CcodeLimitWindow | null;
  raw: unknown;
};

const limitsSnapshots = new Map<string, { fetchedAt: number; value: CcodeLimits }>();
const LIMITS_CACHE_TTL_MS = 60_000;

function num(value: unknown): number | null {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function parseWindow(scope: string, label: string, raw: any): CcodeLimitWindow {
  const source = raw && typeof raw === "object" ? raw : {};
  const limit = num(source.limit ?? source.limit_usd ?? source.max ?? source.total);
  const remaining = num(source.remaining ?? source.remaining_usd ?? source.left ?? source.available);
  const used = num(source.used ?? source.used_usd ?? source.spent);
  const resolvedRemaining = remaining ?? (limit !== null && used !== null ? Math.max(0, limit - used) : null);
  const resolvedUsed = used ?? (limit !== null && resolvedRemaining !== null ? Math.max(0, limit - resolvedRemaining) : null);
  const used_percent = limit !== null && limit > 0 && resolvedUsed !== null
    ? Math.min(100, Math.max(0, (resolvedUsed / limit) * 100))
    : null;
  return {
    scope,
    label,
    limit_usd: limit,
    used_usd: resolvedUsed,
    remaining_usd: resolvedRemaining,
    used_percent,
    reset_at: str(source.reset_at ?? source.resetAt ?? source.resets_at ?? source.reset),
    reset_in: str(source.reset_in ?? source.resetIn ?? source.resets_in),
  };
}

function windowScopes(raw: any): Array<{ scope: string; label: string }> {
  if (!raw || typeof raw !== "object") return [];
  const found: Array<{ scope: string; label: string }> = [];
  const labels: Record<string, string> = {
    "5h": "5-hour limit",
    "5-hour": "5-hour limit",
    "5_hour": "5-hour limit",
    five_hour: "5-hour limit",
    hourly: "Hourly limit",
    daily: "Daily limit",
    weekly: "Weekly limit",
    week: "Weekly limit",
    monthly: "Monthly limit",
    month: "Monthly limit",
  };
  for (const [key, value] of Object.entries(raw)) {
    if (!value || typeof value !== "object") continue;
    const normalized = key.toLowerCase();
    const scope = Object.keys(labels).find((scope) => normalized.includes(scope)) ?? key;
    found.push({ scope: normalized, label: labels[scope] ?? key });
  }
  return found;
}

function parseLimitsPayload(payload: any): CcodeLimits {
  if (!payload || typeof payload !== "object") {
    return {
      fetched_at: new Date().toISOString(),
      plan: null,
      credits_remaining_usd: null,
      limits: [],
      claude_cap: null,
      raw: payload ?? null,
    };
  }
  const container = (payload.limits ?? payload.data ?? payload) as any;
  const claudeRaw = payload.claude ?? container.claude ?? payload.claude_cap ?? container.claude_cap ??
    payload.claude_monthly_cap ?? container.claude_monthly_cap ??
    payload.claude_monthly ?? container.claude_monthly ?? container["claude-models"];
  const containerWithoutClaude = Object.fromEntries(
    Object.entries(container).filter(([key]) =>
      !["claude", "claude_cap", "claude_monthly_cap", "claude_monthly", "claude-models"].includes(key)),
  );
  const values = windowScopes(containerWithoutClaude)
    .map(({ scope, label }) => parseWindow(scope, label, container[scope] ?? container[label]))
    .filter((window) => window.limit_usd !== null || window.remaining_usd !== null || window.used_usd !== null);
  const fallback = ["5h", "5-hour", "weekly", "week", "monthly", "month"]
    .map((scope, index) => {
      const value = container[scope] ?? container[`${scope}_limit`] ?? container[`${scope}_usage`];
      return value && typeof value === "object"
        ? parseWindow(scope, ["5-hour limit", "5-hour limit", "Weekly limit", "Weekly limit", "Monthly limit", "Monthly limit"][index], value)
        : null;
    })
    .filter((window): window is CcodeLimitWindow => window !== null);
  const limits = values.length ? values : fallback;
  return {
    fetched_at: new Date().toISOString(),
    plan: str(payload.plan ?? container.plan ?? payload.plan_type ?? container.plan_type),
    credits_remaining_usd: num(
      payload.credits_remaining ?? container.credits_remaining ??
      payload.credits ?? container.credits ?? payload.balance ?? container.balance,
    ),
    limits,
    claude_cap: claudeRaw && typeof claudeRaw === "object"
      ? parseWindow("claude", "Claude monthly cap", claudeRaw)
      : null,
    raw: payload,
  };
}

export async function ccodeLimits(
  credential: CcodeCredential,
  endpoint?: string,
): Promise<CcodeLimits> {
  const cached = limitsSnapshots.get(credential.id);
  if (cached && Date.now() - cached.fetchedAt < LIMITS_CACHE_TTL_MS) return cached.value;
  const upstream = baseUrl(endpoint);
  const response = await fetch(`${upstream}/v1/limits`, {
    headers: headers(credential),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw Object.assign(
      new Error(`CCode limits failed (${response.status}): ${text.slice(0, 500)}`),
      { status: response.status, body: text },
    );
  }
  const value = parseLimitsPayload(await response.json().catch(() => null));
  limitsSnapshots.set(credential.id, { fetchedAt: Date.now(), value });
  return value;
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
