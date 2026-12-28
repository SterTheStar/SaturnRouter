export type ProviderProtocol =
  | "openai"
  | "openai-responses"
  | "anthropic"
  | "codex"
  | "chatgpt"
  | "antigravity"
  | "freebuff"
  | "qwen"
  | "atomesus"
  | "conol"
  | "perch"
  | "openfree"
  | "claude-agent"
  | "deepai"
  | "gemini-web"
  | "deveco"
  | "junie"
  | "ccode"
  | "capy";

export function isOpenAICompatibleProtocol(protocol: ProviderProtocol | string): boolean {
  return protocol === "openai" || protocol === "openai-responses";
}

export function isStandardApiProtocol(protocol: ProviderProtocol | string): boolean {
  return protocol === "openai" || protocol === "openai-responses" || protocol === "anthropic";
}

export const openCodeProviderIds = new Set(["opencode", "opencodezen", "opencodezengo"]);

export function isOpenCodeProvider(name: string): boolean {
  return openCodeProviderIds.has(name.toLowerCase().replace(/[\s_-]+/g, ""));
}
