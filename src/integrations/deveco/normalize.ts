// Adapted from opencode-deveco, Copyright 2026 Wenyin Root, Apache-2.0.
export function normalizeDevecoRequest(body: Record<string, unknown>, model: string): Record<string, unknown> {
  const result: Record<string, unknown> = { ...body, model };
  for (const key of Object.keys(result)) if (key.startsWith("__saturn_")) delete result[key];
  if (Array.isArray(result.messages)) result.messages = result.messages.map((entry: unknown) => {
    if (!entry || typeof entry !== "object") return entry;
    const message = entry as Record<string, unknown>;
    return message.role === "developer" ? { ...message, role: "system" } : message;
  });
  if ("max_completion_tokens" in result) {
    if (result.max_tokens === undefined && typeof result.max_completion_tokens === "number") result.max_tokens = result.max_completion_tokens;
    delete result.max_completion_tokens;
  }
  if (/^GLM-5\.[13]$/.test(model) && typeof result.max_tokens === "number") result.max_tokens = Math.min(result.max_tokens, 32000);
  const choice = result.tool_choice;
  if (choice && typeof choice === "object") {
    const value = choice as Record<string, unknown>;
    if (value.type === "auto" || value.type === "none" || value.type === "required") result.tool_choice = value.type;
    else {
      const fn = value.function as Record<string, unknown> | undefined;
      const name = typeof fn?.name === "string" ? fn.name : value.name;
      const tools = Array.isArray(result.tools) ? result.tools.filter(tool => tool && typeof tool === "object" && (tool as { function?: { name?: unknown } }).function?.name === name) : [];
      result.tool_choice = tools.length ? "required" : "auto";
      if (tools.length) result.tools = tools;
    }
  }
  return result;
}
