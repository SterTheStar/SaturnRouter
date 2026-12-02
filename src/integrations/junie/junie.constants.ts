/** JetBrains Junie (Grazie / Ingrazzio) integration constants. */
export const JUNIE_DEFAULT_BASE_URL = "https://ingrazzio-cloud-prod.labs.jb.gg";
export const JUNIE_TOKEN_ENDPOINT = "https://oauth.account.jetbrains.com/oauth2/token";
export const JUNIE_CLIENT_ID = "junie-cli";
export const JUNIE_REFRESH_MARGIN_MS = 60_000;

export type JunieVendor = "openai" | "anthropic" | "grok";

const OPENAI_PATH = "/v1/chat/completions";
const ANTHROPIC_PATH = "/v1/messages";
const GROK_PATH = "/v1/responses";

/** Wire endpoints exposed by the Ingrazzio gateway. */
export const JUNIE_CHAT_PATH = OPENAI_PATH;
export const JUNIE_ANTHROPIC_PATH = ANTHROPIC_PATH;
export const JUNIE_RESPONSES_PATH = GROK_PATH;

/** Model families exposed by the integration. Others (e.g. Gemini) are ignored. */
export const JUNIE_DISCOVERY_VENDORS: readonly JunieVendor[] = ["openai", "anthropic", "grok"];

/** The gateway uses the CLI identity header to route and attribute requests. */
export function junieAgentHeader(): string {
  const version = process.env.JUNIE_AGENT_VERSION?.trim() || "4231.3";
  return JSON.stringify({ name: "junie:cli", version });
}

export interface JunieModelSpec {
  id: string;
  display_name: string;
  vendor: JunieVendor;
  path: string;
  context_window: number;
  max_output_tokens: number | null;
  reasoning: boolean;
  is_free: boolean;
}

/** Infer the upstream family from a model id returned by /v1/models. */
export function inferJunieVendor(model: string): JunieVendor | null {
  const id = model.toLowerCase();
  if (id.startsWith("claude-")) return "anthropic";
  if (id.startsWith("grok-")) return "grok";
  if (id.startsWith("gemini-") || id.startsWith("veo-")) return null;
  if (id.startsWith("gpt-") || id.startsWith("o1") || id.startsWith("o3") || id.startsWith("o4")) return "openai";
  return id.includes("junie") || id.includes("lite") ? "openai" : null;
}

export function isJunieFreeModel(model: string): boolean {
  const id = model.toLowerCase();
  return id === "gpt-6-luna" || id.startsWith("junie-lite/") || id === "junie-lite";
}

/** Resolve routing metadata for a discovered model id. */
export function junieModelSpec(model: string): JunieModelSpec {
  const vendor = inferJunieVendor(model) ?? "openai";
  return {
    id: model,
    display_name: model,
    vendor,
    path: vendor === "anthropic" ? ANTHROPIC_PATH : vendor === "grok" ? GROK_PATH : OPENAI_PATH,
    context_window: 1_000_000,
    max_output_tokens: null,
    reasoning: true,
    is_free: isJunieFreeModel(model),
  };
}

export function isJunieJwt(value: string | null | undefined): boolean {
  return typeof value === "string" && /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value.trim());
}
