const API_BASE = "";

export const mcpSettings = {
  status: () => request<{ enabled: boolean }>("/api/settings/mcp/"),
  rotate: () => request<{ enabled: boolean; key: string }>("/api/settings/mcp/", { method: "POST" }),
  revoke: () => request<{ enabled: boolean }>("/api/settings/mcp/", { method: "DELETE" }),
};

export type LocalBackend = "cpu" | "cuda" | "rocm" | "vulkan" | "metal";
export type GgufVariant = { filename: string; quantization: string | null; bytes: number | null };
export type LocalModel = { id: string; name: string; repository: string; filename: string; bytes: number };
export type LocalModelsStatus = {
  hardware: {
    platform: string; arch: string; options: LocalBackend[]; recommended: LocalBackend;
    cpu: number | null; ram: { used: number; total: number };
    gpu: { name: string; usage: number | null; used: number | null; total: number | null }[];
  };
  installed: LocalBackend[];
  job: { kind: string; bytes: number; total: number | null } | null;
  lastError: string | null;
  active: { id: string; backend: LocalBackend } | null;
  models: LocalModel[];
};

export const localModels = {
  status: () => request<LocalModelsStatus>("/api/local-models/"),
  catalog: (search: string, signal: AbortSignal) => request<string[]>(`/api/local-models/catalog?${new URLSearchParams({ search })}`, { signal }),
  variants: (repository: string, signal: AbortSignal) => request<GgufVariant[]>(`/api/local-models/variants?${new URLSearchParams({ repository })}`, { signal }),
  files: (repository: string) => request<string[]>(`/api/local-models/files?${new URLSearchParams({ repository })}`),
  action: (path: string, method: "POST" | "PATCH" | "DELETE", body?: object) => request<{ ok: boolean }>(`/api/local-models/${path}`, {
    method, body: body && JSON.stringify(body),
  }),
};

function getToken(): string | null {
  return localStorage.getItem("saturn_token") || localStorage.getItem("klove_token");
}

export function setToken(token: string) {
  localStorage.setItem("saturn_token", token);
}

export function clearToken() {
  localStorage.removeItem("saturn_token");
  localStorage.removeItem("klove_token");
}

export function isAuthenticated(): boolean {
  return !!getToken();
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    ...(!(options.body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers as Record<string, string>),
  };

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  // Handle streaming responses differently
  const contentType = res.headers.get("content-type");
  if (contentType && contentType.includes("text/event-stream")) {
    return res as unknown as T;
  }

  const data = await res.json().catch(() => null);

  if (!res.ok) {
    const errorObj = typeof data?.error === "object" && data?.error !== null ? data.error : null;
    const message =
      errorObj?.message ||
      (typeof data?.error === "string" ? data.error : null) ||
      data?.message ||
      `HTTP ${res.status}: ${res.statusText}`;
    throw new Error(message);
  }

  return data as T;
}

// Auth
export const setup = {
  status: () => request<{ needs_setup: boolean }>("/api/setup/status"),
  complete: (data: { name: string; password: string; confirm_password: string }) =>
    request<{ success: boolean; needs_setup: boolean }>("/api/setup", {
      method: "POST",
      body: JSON.stringify(data),
    }),
};

export const auth = {
  login: (password: string) =>
    request<{ token: string }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ password }),
    }),
  verify: () => request<{ valid: boolean; role?: string }>("/api/auth/verify"),
};

export type OpenFreeCliStatus = {
  path: string | null;
  source: string | null;
  saved_path: string | null;
  warning: string | null;
  managed_path: string;
  managed_installed: boolean;
  managed_version: string | null;
};

export type OpenFreeCliLoginResult = {
  logged_in: boolean;
  path: string;
  warning: string | null;
};

export const openfreeCli = {
  status: () => request<OpenFreeCliStatus>("/api/settings/openfree-cli"),
  savePath: (path: string) =>
    request<OpenFreeCliStatus>("/api/settings/openfree-cli", {
      method: "PUT",
      body: JSON.stringify({ path }),
    }),
  install: () =>
    request<OpenFreeCliStatus>("/api/settings/openfree-cli/install", {
      method: "POST",
    }),
  login: (api_key: string) =>
    request<OpenFreeCliLoginResult>("/api/settings/openfree-cli/login", {
      method: "POST",
      body: JSON.stringify({ api_key }),
    }),
};

// Providers
export const providers = {
  validateCredential: (data: {
    base_url: string;
    protocol?: "openai" | "openai-responses" | "anthropic" | "codex" | "chatgpt" | "antigravity" | "freebuff" | "qwen" | "atomesus" | "conol" | "perch" | "openfree" | "claude-agent" | "deepai" | "gemini-web"
  | "deveco" | "junie" | "ccode" | "capy";
    api_key?: string;
    auth_code?: string;
    secret?: string;
    account_id?: string;
    model?: string;
  }) => request<{ valid: boolean; verified: boolean; message?: string }>("/api/providers/validate-credential", {
    method: "POST",
    body: JSON.stringify(data),
  }),
  list: () => request<import("../types").Provider[]>("/api/providers"),
  get: (id: string) =>
    request<import("../types").ProviderDetail>(`/api/providers/${id}`),
  create: (data: {
    name: string;
    base_url: string;
    api_key?: string;
    auth_code?: string;
    secret?: string;
    account_id?: string;
    avatar?: string;
    custom_headers?: unknown;
    billing_type?: import("../types").ProviderBillingType;
    protocol?: "openai" | "openai-responses" | "anthropic" | "codex" | "chatgpt" | "antigravity" | "freebuff" | "qwen" | "atomesus" | "conol" | "perch" | "openfree" | "claude-agent" | "deepai" | "gemini-web"
  | "deveco" | "junie" | "ccode" | "capy";
   }) =>
     request<import("../types").Provider>("/api/providers", {
       method: "POST",
       body: JSON.stringify(data),
     }),
   update: (
     id: string,
     data: {
       name?: string;
       base_url?: string;
       api_key?: string;
       avatar?: string | null;
       custom_headers?: unknown;
       billing_type?: import("../types").ProviderBillingType;
       protocol?: "openai" | "openai-responses" | "anthropic" | "codex" | "chatgpt" | "antigravity" | "freebuff" | "qwen" | "atomesus" | "conol" | "perch" | "openfree" | "claude-agent" | "deepai" | "gemini-web"
  | "deveco" | "junie" | "ccode" | "capy";
      credential_mode?: "fixed" | "sticky" | "round_robin" | "failover";
      fixed_credential_id?: string | null;
      is_active?: number;
    },
  ) =>
    request<import("../types").ProviderDetail>(`/api/providers/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  remove: (id: string) =>
    request<{ success: boolean }>(`/api/providers/${id}`, {
      method: "DELETE",
    }),
  toggle: (id: string) =>
    request<import("../types").Provider>(`/api/providers/${id}/toggle`, {
      method: "POST",
    }),
  credentials: (id: string) =>
    request<import("../types").ProviderCredential[]>(
      `/api/providers/${id}/credentials`,
    ),
  uploadCookies: (id: string, file: File, label = "ChatGPT cookies") => {
    const form = new FormData();
    form.append("file", file);
    form.append("label", label);
    return request<import("../types").ProviderCredential>(`/api/providers/${id}/credentials/cookies`, {
      method: "POST",
      body: form,
    });
  },
  addCredential: (
    id: string,
    data: {
      label: string;
       kind?: "api_key" | "codex" | "chatgpt" | "antigravity" | "freebuff" | "qwen" | "atomesus" | "conol" | "perch" | "openfree" | "claude-agent" | "gemini-web"
  | "deveco" | "junie" | "ccode" | "capy";
      secret?: string;
      access_token?: string;
      refresh_token?: string;
      id_token?: string;
      account_id?: string;
      budget_limit_usd?: number | null;
      budget_period?: "onetime" | "monthly";
    },
  ) =>
    request<import("../types").ProviderCredential>(
      `/api/providers/${id}/credentials`,
      { method: "POST", body: JSON.stringify(data) },
    ),
  updateCredential: (
    id: string,
    credentialId: string,
    data: {
      label?: string;
      secret?: string;
      is_active?: number;
      budget_limit_usd?: number | null;
      budget_period?: "onetime" | "monthly";
      reset_budget?: boolean;
    },
  ) =>
    request<import("../types").ProviderCredential>(
      `/api/providers/${id}/credentials/${credentialId}`,
      { method: "PUT", body: JSON.stringify(data) },
    ),
  resetCredentialBudget: (id: string, credentialId: string) =>
    request<import("../types").ProviderCredential>(
      `/api/providers/${id}/credentials/${credentialId}/reset-budget`,
      { method: "POST" },
    ),
  removeCredential: (id: string, credentialId: string) =>
    request<{ success: boolean }>(
      `/api/providers/${id}/credentials/${credentialId}`,
      { method: "DELETE" },
    ),
  credentialStatus: (id: string, credentialId: string) =>
    request<{
      authenticated: boolean;
      account_id: string | null;
      email?: string | null;
      project_id?: string | null;
    }>(`/api/providers/${id}/credentials/${credentialId}/status`),
  credentialSecret: (id: string, credentialId: string) =>
    request<{ secret: string | null }>(
      `/api/providers/${id}/credentials/${credentialId}/secret`,
    ),
  disconnectCredential: (id: string, credentialId: string) =>
    request<import("../types").ProviderCredential>(
      `/api/providers/${id}/credentials/${credentialId}/disconnect`,
      { method: "POST" },
    ),
  importLegacyCredential: (id: string, credentialId: string) =>
    request<import("../types").ProviderCredential>(
      `/api/providers/${id}/credentials/${credentialId}/import-legacy`,
      { method: "POST" },
    ),
};

export const codex = {
  status: () =>
    request<{
      authenticated: boolean;
      account_id: string | null;
      auth_path: string;
      last_refresh: string | null;
      warning: string;
    }>("/api/codex/status"),
  login: (credential_id: string) =>
    request<{ auth_url: string; warning: string }>("/api/codex/login", {
      method: "POST",
      body: JSON.stringify({ credential_id }),
    }),
  completeLogin: (callback_url: string, credential_id: string) =>
    request<{
      authenticated: boolean;
      account_id?: string | null;
      email?: string | null;
      project_id?: string | null;
    }>("/api/codex/login/complete", {
      method: "POST",
      body: JSON.stringify({ callback_url, credential_id }),
    }),
  logout: () =>
    request<{ authenticated: boolean }>("/api/codex/logout", {
      method: "POST",
    }),
  refresh: () =>
    request<{ authenticated: boolean }>("/api/codex/refresh", {
      method: "POST",
    }),
  models: () =>
    request<{ id: string; object: string; owned_by: string }[]>(
      "/api/codex/models",
    ),
  usage: (credential_id: string) =>
    request<import("../types").CodexUsage>(
      `/api/codex/usage?credential_id=${encodeURIComponent(credential_id)}`,
    ),
  resetCredits: (credential_id: string) =>
    request<unknown>(
      `/api/codex/reset-credits?credential_id=${encodeURIComponent(credential_id)}`,
    ),
  consumeResetCredit: (credential_id: string, credit_id?: string) =>
    request<unknown>("/api/codex/reset-credits/consume", {
      method: "POST",
      body: JSON.stringify({ credential_id, credit_id }),
    }),
};
export const antigravity = {
  login: (credential_id: string) =>
    request<{ auth_url: string; warning: string }>("/api/antigravity/login", {
      method: "POST",
      body: JSON.stringify({ credential_id }),
    }),
  completeLogin: (callback_url: string, credential_id: string) =>
    request<{
      authenticated: boolean;
      account_id?: string | null;
      email?: string | null;
      project_id?: string | null;
    }>("/api/antigravity/login/complete", {
      method: "POST",
      body: JSON.stringify({ callback_url, credential_id }),
    }),
  usage: (credential_id: string) =>
    request<import("../types").AntigravityUsage>(
      `/api/antigravity/usage?credential_id=${encodeURIComponent(credential_id)}`,
    ),
};

export const freebuff = {
  usage: (credential_id: string, model?: string) =>
    request<any>(
      `/api/freebuff/usage?credential_id=${encodeURIComponent(credential_id)}${model ? `&model=${encodeURIComponent(model)}` : ""}`,
    ),
  unlock: (credential_id: string) =>
    request<{ unlocked: boolean }>("/api/freebuff/unlock", {
      method: "POST",
      body: JSON.stringify({ credential_id }),
    }),
};

export const perch = {
  usage: (credential_id: string) =>
    request<import("../types").PerchUsage>(
      `/api/perch/usage?credential_id=${encodeURIComponent(credential_id)}`,
    ),
};

export const ccode = {
  usage: (credential_id: string) =>
    request<import("../types").CcodeUsage>(
      `/api/ccode/usage?credential_id=${encodeURIComponent(credential_id)}`,
    ),
};

export const deepai = {
  login: (credential_id: string) =>
    request<{ auth_url: string; expires_at: string }>("/api/deepai/login", {
      method: "POST",
      body: JSON.stringify({ credential_id }),
    }),
  completeLogin: (credential_id: string, code: string, state: string) =>
    request<{ authenticated: boolean; username: string; is_pro: boolean }>("/api/deepai/login/complete", {
      method: "POST",
      body: JSON.stringify({ credential_id, code, state }),
    }),
  usage: (credential_id: string) =>
    request<{ allowance: any; summary: any; allowance_checked_at: string | null }>(
      `/api/deepai/usage?credential_id=${encodeURIComponent(credential_id)}`,
    ),
};

export const deveco = { login: (credential_id: string) => request<{ auth_url: string }>("/api/deveco/login", { method: "POST", body: JSON.stringify({ credential_id }) }) };

// Models
export const models = {
  listAll: () => request<Array<import("../types").ModelWithProvider & { model_pool?: boolean; pool_id?: string; strategy?: import("../types").ModelPoolStrategy; members?: Array<{ id: string; display_name: string | null; provider_name: string; priority: number }> }>>("/api/models"),
  listByProvider: (providerId: string) =>
    request<import("../types").Model[]>(`/api/providers/${providerId}/models`),
  create: (
    providerId: string,
    data: {
      model_id: string;
      pretty_id?: string | null;
      display_name?: string;
      fix_missing_think_opening_tag?: boolean;
      think_opening_tag_mode?: import("../types").ThinkOpeningTagMode;
      pricing_tiers?: import("../types").PricingTier[];
    } & import("../types").ModelMetadataInput,
  ) =>
    request<import("../types").Model>(`/api/providers/${providerId}/models`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  sync: (
    providerId: string,
    options: {
      preview?: boolean;
      modelIds?: string[];
      freeOnly?: boolean;
      resetExisting?: boolean;
      useLiteLLMPricing?: boolean;
    } = {},
  ) =>
    request<{
      preview?: boolean;
      success?: boolean;
      models?: { id: string; display_name: string; is_free: boolean; is_existing: boolean; pricing?: import("../types").CatalogPricing | null }[];
      items?: { id: string; display_name: string; model_type?: import("../types").ModelType; input_modalities?: string[]; output_modalities?: string[]; context_window?: number | null; max_output_tokens?: number | null; capabilities?: Partial<import("../types").ModelCapabilities>; is_free: boolean; is_existing: boolean; pricing?: import("../types").CatalogPricing | null; catalog_source?: string | null }[];
      models_found: number;
      existing_models?: number;
      models_to_add?: number;
      free_models_found?: number;
      free_existing_models?: number;
      free_models_to_add?: number;
      message?: string;
    }>(`/api/providers/${providerId}/sync${options.preview ? "?preview=true" : ""}`, {
      method: "POST",
      body: JSON.stringify({
        ...(options.modelIds ? { model_ids: options.modelIds } : {}),
        ...(options.freeOnly ? { free_only: true } : {}),
        ...(options.resetExisting ? { reset_existing: true } : {}),
        ...(options.useLiteLLMPricing === false ? { use_litellm_pricing: false } : {}),
      }),
    }),
  toggle: (id: string) =>
    request<import("../types").Model>(`/api/models/${id}/toggle`, {
      method: "PUT",
    }),
  update: (
    id: string,
    data: {
      model_id?: string;
      pretty_id?: string | null;
      display_name?: string | null;
      fix_missing_think_opening_tag?: boolean;
      think_opening_tag_mode?: import("../types").ThinkOpeningTagMode;
      pricing_tiers?: import("../types").PricingTier[];
    } & Partial<import("../types").ModelMetadataInput>,
  ) =>
    request<import("../types").Model>(`/api/models/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  remove: (id: string) =>
    request<{ success: boolean }>(`/api/models/${id}`, {
      method: "DELETE",
    }),
  deleteAll: (providerId: string) =>
    request<{ success: boolean; removed: number }>(
      `/api/providers/${providerId}/models`,
      {
        method: "DELETE",
      },
    ),
  test: (id: string) =>
    request<{
      success: boolean;
      duration_ms?: number;
      reply?: string;
      error?: string;
    }>(`/api/models/${id}/test`, {
      method: "POST",
    }),
};

export const modelPools = {
  list: () => request<import("../types").ModelPool[]>("/api/model-pools"),
  models: () => request<import("../types").ModelWithProvider[]>("/api/model-pools/models"),
  create: (data: Pick<import("../types").ModelPool, "name" | "slug" | "strategy" | "hide_members" | "is_active"> & {
    members: Array<{ model_id: string; priority: number; fallback?: boolean }>;
    max_input_tokens?: number | null;
    max_output_tokens?: number | null;
  }) => request<import("../types").ModelPool>("/api/model-pools", { method: "POST", body: JSON.stringify(data) }),
  update: (id: string, data: Pick<import("../types").ModelPool, "name" | "slug" | "strategy" | "hide_members" | "is_active"> & {
    members: Array<{ model_id: string; priority: number; fallback?: boolean }>;
    max_input_tokens?: number | null;
    max_output_tokens?: number | null;
  }) => request<import("../types").ModelPool>(`/api/model-pools/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(data) }),
  remove: (id: string) => request<{ success: boolean }>(`/api/model-pools/${encodeURIComponent(id)}`, { method: "DELETE" }),
  test: (id: string) => request<{ success: boolean; model?: string; duration_ms: number; error?: string }>(`/api/model-pools/${encodeURIComponent(id)}/test`, { method: "POST" }),
};

// API Keys
export const apiKeys = {
  list: () => request<import("../types").ApiKey[]>("/api/keys"),
  create: (name: string) =>
    request<import("../types").ApiKeyWithSecret>("/api/keys", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  secret: (id: string) => request<{ secret: string }>(`/api/keys/${id}/secret`),
  remove: (id: string) =>
    request<{ success: boolean }>(`/api/keys/${id}`, {
      method: "DELETE",
    }),
};

// Stats
export const stats = {
  overview: (days: number | null = 30) =>
    request<import("../types").StatsOverview>(
      `/api/stats/overview?days=${days ?? 0}`,
    ),
  byProvider: (days: number | null = 30) =>
    request<import("../types").StatsByProvider[]>(
      `/api/stats/by-provider?days=${days ?? 0}`,
    ),
  byModel: (days: number | null = 30) =>
    request<import("../types").StatsByModel[]>(
      `/api/stats/by-model?days=${days ?? 0}`,
    ),
  daily: (days: number | null = 30) =>
    request<import("../types").DailyStats[]>(
      `/api/stats/daily?days=${days ?? 0}`,
    ),
  tps: () =>
    request<{ model_id: string; tps: number | null }[]>("/api/stats/tps"),
  uptime: (days: number | null = 0) =>
    request<import("../types").StatsUptime>(`/api/stats/uptime?days=${days ?? 0}`),
  health: (days: number | null = 0) =>
    request<import("../types").StatsHealth>(`/api/stats/health?days=${days ?? 0}`),
};

export type RequestLogStreamEvent =
  | { type: "created"; log: import("../types").RequestLog }
  | { type: "updated"; id: string; log: import("../types").RequestLog }
  | { type: "cleared" };

export const requestLogs = {
  list: (
    params: {
      limit?: number;
      offset?: number;
      status?: string;
      provider?: string;
      search?: string;
      guardrails?: string;
      billing_type?: string;
      before?: string;
      withTotal?: boolean;
    } = {},
  ) => {
    const query = new URLSearchParams(
      Object.entries(params)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => [key, String(value)]),
    );
    return request<{
      data: import("../types").RequestLog[];
      total?: number;
      limit: number;
      offset: number;
    }>(`/api/request-logs?${query}`);
  },
  /**
   * Subscribes to live log events. EventSource cannot carry an Authorization
   * header, so this uses fetch + a streaming body reader instead.
   */
  stream: async (signal: AbortSignal, onEvent: (event: RequestLogStreamEvent) => void) => {
    const res = await fetch(`${API_BASE}/api/request-logs/stream`, {
      headers: { Accept: "text/event-stream", Authorization: `Bearer ${getToken() ?? ""}` },
      signal,
    });
    if (!res.ok || !res.body) throw new Error(`Log stream failed: HTTP ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";
      for (const frame of frames) {
        let event = "message";
        const data: string[] = [];
        for (const line of frame.split("\n")) {
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
        }
        if (!data.length) continue;
        try {
          onEvent({ type: event, ...JSON.parse(data.join("\n")) });
        } catch {
          // Ignore malformed frames rather than dropping the connection.
        }
      }
    }
  },
  get: (id: string) =>
    request<import("../types").RequestLogDetails>(`/api/request-logs/${encodeURIComponent(id)}`),
  clear: () =>
    request<{ success: boolean; removed: number }>("/api/request-logs", {
      method: "DELETE",
    }),
};

// Attachment payloads are not part of chat listings; they load on demand.
export const attachments = {
  get: (chatId: string, messageId: string, attachmentId: string) =>
    request<{
      id: string;
      kind: string;
      name: string | null;
      mimeType: string | null;
      version: string | null;
      data_url: string | null;
      preview: string | null;
    }>(
      `/api/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
    ),
};

// Panel chat (streams OpenAI-compatible SSE via the panel JWT)
export const chat = {
  completions: (
    body: {
      model: string;
      chat_id?: string;
      attachments?: unknown[];
      regenerate?: boolean;
      assistant_message_id?: string;
      reasoning_effort?: string;
      messages: { role: string; content: unknown }[];
    },
    signal?: AbortSignal,
  ) =>
    request<Response>("/api/chat/completions", {
      method: "POST",
      body: JSON.stringify(body),
      signal,
    }),
  resume: (chatId: string, messageId: string, signal?: AbortSignal) =>
    request<Response>(
      `/api/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/stream`,
      { method: "GET", headers: { Accept: "text/event-stream" }, signal },
    ),
};

export const chats = {
  list: () => request<import("../types").ChatSession[]>("/api/chats"),
  /** Sidebar listing: sessions plus message counts, without message bodies. */
  listSummaries: () =>
    request<import("../types").ChatSummary[]>("/api/chats?fields=summary"),
  /** Model/updated_at of every chat, for resolving models without loading chats. */
  hints: () => request<import("../types").ChatSessionHint[]>("/api/chats/hints"),
  /** Models with a response currently streaming on the server. */
  streaming: () =>
    request<{ models: string[] }>("/api/chats/streaming"),
  create: (data: { title?: string; model?: string } = {}) =>
    request<import("../types").ChatSession>("/api/chats", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  get: (id: string, options: { since?: number } = {}) =>
    request<{
      session: import("../types").ChatSession;
      messages: import("../types").PersistedChatMessage[];
    }>(
      `/api/chats/${id}${options.since === undefined ? "" : `?since=${options.since}`}`,
    ),
  update: (id: string, data: { title?: string; model?: string }) =>
    request<import("../types").ChatSession>(`/api/chats/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),
  remove: (id: string) =>
    request<{ success: boolean }>(`/api/chats/${id}`, { method: "DELETE" }),
  removeAll: () =>
    request<{ success: boolean; removed: number }>("/api/chats", { method: "DELETE" }),
  search: (query: string) =>
    request<import("../types").ChatSearchResult[]>(
      `/api/chats/search?q=${encodeURIComponent(query)}`,
    ),
  updateMessage: (
    chatId: string,
    messageId: string,
    data: { content: unknown; attachments?: unknown[]; truncate_after?: boolean; reasoning?: string },
  ) =>
    request<import("../types").PersistedChatMessage>(
      `/api/chats/${chatId}/messages/${messageId}`,
      { method: "PATCH", body: JSON.stringify(data) },
    ),
  deleteMessage: (chatId: string, messageId: string) =>
    request<{ success: boolean }>(
      `/api/chats/${chatId}/messages/${messageId}`,
      { method: "DELETE" },
    ),
  stopGeneration: (chatId: string, messageId: string) =>
    request<{ success: boolean }>(
      `/api/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/stop`,
      { method: "POST" },
    ),
};

// RTK
export const rtk = {
  status: () =>
    request<import("../types").RtkStatus>("/api/rtk/status"),
  enable: () =>
    request<{ success: boolean; message: string }>("/api/rtk/enable", {
      method: "POST",
    }),
  disable: () =>
    request<{ success: boolean; message: string }>("/api/rtk/disable", {
      method: "POST",
    }),
  install: () =>
    request<{ success: boolean; binaryPath?: string; message?: string }>(
      "/api/rtk/install",
      { method: "POST" },
    ),
  update: () =>
    request<{ success: boolean; binaryPath?: string; message?: string }>(
      "/api/rtk/update",
      { method: "POST" },
    ),
};

// Caveman
export const caveman = {
  status: () =>
    request<import("../types").CavemanStatus>("/api/caveman/status"),
  enable: () =>
    request<{ success: boolean; message: string; level: string }>(
      "/api/caveman/enable",
      { method: "POST" },
    ),
  disable: () =>
    request<{ success: boolean; message: string }>("/api/caveman/disable", {
      method: "POST",
    }),
  setLevel: (level: string) =>
    request<{ success: boolean; message: string; level: string }>(
      "/api/caveman/level",
      { method: "POST", body: JSON.stringify({ level }) },
    ),
  install: () =>
    request<{ success: boolean; skillPath?: string; message?: string }>(
      "/api/caveman/install",
      { method: "POST" },
    ),
  uninstall: () =>
    request<{ success: boolean; message: string }>("/api/caveman/uninstall", {
      method: "POST",
    }),
  update: () =>
    request<{ success: boolean; skillPath?: string; message?: string }>(
      "/api/caveman/update",
      { method: "POST" },
    ),
};

// Custom Skills & Marketplace
export const customSkills = {
  list: () =>
    request<import("../types").CustomSkill[]>("/api/custom-skills"),
  listMarketplace: (params?: { search?: string; category?: string; page?: number; limit?: number }) => {
    const sp = new URLSearchParams();
    if (params?.search) sp.set("search", params.search);
    if (params?.category && params.category !== "All") sp.set("category", params.category);
    if (params?.page) sp.set("page", String(params.page));
    if (params?.limit) sp.set("limit", String(params.limit));
    const qs = sp.toString();
    return request<import("../types").MarketplaceResponse>(`/api/custom-skills/marketplace${qs ? `?${qs}` : ""}`);
  },
  getMarketplace: (slug: string) =>
    request<import("../types").MarketplaceSkill>(`/api/custom-skills/marketplace/${encodeURIComponent(slug)}`),
  installMarketplace: (slug: string) =>
    request<import("../types").CustomSkill>(`/api/custom-skills/marketplace/${encodeURIComponent(slug)}/install`, {
      method: "POST",
    }),
  uninstallMarketplace: (slug: string) =>
    request<{ success: boolean }>(`/api/custom-skills/marketplace/${encodeURIComponent(slug)}/uninstall`, {
      method: "POST",
    }),
  listDesigns: (forceRefresh?: boolean) =>
    request<import("../types").DesignSkill[]>(
      `/api/custom-skills/designs${forceRefresh ? "?refresh=true" : ""}`,
    ),
  refreshDesigns: () =>
    request<import("../types").DesignSkill[]>("/api/custom-skills/designs/refresh", {
      method: "POST",
    }),
  getDesign: (slug: string) =>
    request<import("../types").DesignSkill>(`/api/custom-skills/designs/${encodeURIComponent(slug)}`),
  activateDesign: (slug: string) =>
    request<import("../types").CustomSkill>(`/api/custom-skills/designs/${encodeURIComponent(slug)}/activate`, {
      method: "POST",
    }),
  deactivateDesign: (slug: string) =>
    request<{ success: boolean }>(`/api/custom-skills/designs/${encodeURIComponent(slug)}/deactivate`, {
      method: "POST",
    }),
  get: (id: string) =>
    request<import("../types").CustomSkill>(`/api/custom-skills/${id}`),
  create: (data: {
    name: string;
    content: string;
    description?: string;
    category?: string;
    slug?: string;
    author?: string;
  }) =>
    request<import("../types").CustomSkill>("/api/custom-skills", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  update: (
    id: string,
    data: {
      name?: string;
      content?: string;
      description?: string;
      category?: string;
      is_active?: boolean;
    },
  ) =>
    request<import("../types").CustomSkill>(`/api/custom-skills/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  remove: (id: string) =>
    request<{ success: boolean }>(`/api/custom-skills/${id}`, {
      method: "DELETE",
    }),
  toggle: (id: string) =>
    request<import("../types").CustomSkill>(`/api/custom-skills/${id}/toggle`, {
      method: "POST",
    }),
};

// Settings
export const settings = {
  chat: () => request<import("../types").ChatSettings>("/api/settings/chat"),
  updateChat: (data: import("../types").ChatSettings) =>
    request<import("../types").ChatSettings>("/api/settings/chat", {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  profile: () =>
    request<{ name: string; avatar: string | null }>("/api/settings/profile"),
  updateProfile: (data: { name: string; avatar: string | null }) =>
    request<{ name: string; avatar: string | null }>("/api/settings/profile", {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  changePassword: (current_password: string, new_password: string) =>
    request<{ success: boolean; message: string }>("/api/settings/password", {
      method: "PUT",
      body: JSON.stringify({ current_password, new_password }),
    }),
};

// Guardrails & AI Firewall
export const guardrails = {
  settings: () =>
    request<import("../types").GuardrailsSettings>("/api/guardrails/settings"),
  updateSettings: (data: Partial<import("../types").GuardrailsSettings>) =>
    request<{ success: boolean; settings: import("../types").GuardrailsSettings }>("/api/guardrails/settings", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  stats: () =>
    request<import("../types").GuardrailsStats>("/api/guardrails/stats"),
  test: (text: string, customSettings?: any) =>
    request<{
      hasViolations: boolean;
      shouldBlock: boolean;
      actionTaken: string;
      violations: import("../types").GuardrailViolation[];
      sanitizedText: string;
    }>("/api/guardrails/test", {
      method: "POST",
      body: JSON.stringify({ text, settings: customSettings }),
    }),
};

// System Updates
export const updates = {
  status: () => request<import("../types").AppUpdateStatusResponse>("/api/updates/status"),
  check: () => request<import("../types").CheckUpdateResponse>("/api/updates/check", { method: "POST" }),
  releases: () =>
    request<{
      repo: string;
      currentVersion: string;
      releases: import("../types").GitHubReleaseInfo[];
    }>("/api/updates/releases"),
  progress: () => request<import("../types").UpdateProgressState>("/api/updates/progress"),
  reset: () => request<import("../types").UpdateProgressState>("/api/updates/reset", { method: "POST" }),
  apply: (releaseTag?: string) =>
    request<{ success: boolean; message: string; progress: import("../types").UpdateProgressState }>(
      "/api/updates/apply",
      {
        method: "POST",
        body: JSON.stringify({ releaseTag }),
      },
    ),
  restart: () => request<{ success: boolean; message: string }>("/api/updates/restart", { method: "POST" }),
  getSettings: () => request<import("../types").UpdateSettings>("/api/updates/settings"),
  updateSettings: (data: Partial<import("../types").UpdateSettings>) =>
    request<import("../types").UpdateSettings>("/api/updates/settings", {
      method: "PUT",
      body: JSON.stringify(data),
    }),
};

// Media Hub
export const mediaApi = {
  models: () =>
    request<{ data: import("../types").MediaModelItem[] }>("/api/media/models"),
  generateImage: (data: {
    model: string;
    prompt: string;
    size?: string;
    quality?: string;
    style?: string;
    n?: number;
    response_format?: "url" | "b64_json";
  }) =>
    request<{ created: number; data: Array<{ url?: string; b64_json?: string; revised_prompt?: string }> }>(
      "/v1/images/generations",
      {
        method: "POST",
        body: JSON.stringify(data),
      },
    ),
  editImage: (formData: FormData) => {
    const token = getToken();
    return fetch(`${API_BASE}/v1/images/edits`, {
      method: "POST",
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: formData,
    }).then(async (res) => {
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error?.message || `HTTP ${res.status}`);
      }
      return res.json();
    });
  },
  varyImage: (formData: FormData) => {
    const token = getToken();
    return fetch(`${API_BASE}/v1/images/variations`, {
      method: "POST",
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: formData,
    }).then(async (res) => {
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error?.message || `HTTP ${res.status}`);
      }
      return res.json();
    });
  },
  speech: async (data: {
    model: string;
    input: string;
    voice?: string;
    response_format?: string;
    speed?: number;
  }): Promise<Blob> => {
    const token = getToken();
    const res = await fetch(`${API_BASE}/v1/audio/speech`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.error?.message || `HTTP ${res.status}: Failed to synthesize audio`);
    }
    return res.blob();
  },
  createVideo: (data: {
    model: string;
    prompt: string;
    mode?: string;
    seconds?: number;
    size?: string;
  }) =>
    request<import("../types").VideoJobItem>("/v1/videos", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  listVideos: (params?: { limit?: number; after?: string }) => {
    const sp = new URLSearchParams();
    if (params?.limit) sp.set("limit", String(params.limit));
    if (params?.after) sp.set("after", params.after);
    const qs = sp.toString();
    return request<{ object: string; data: import("../types").VideoJobItem[]; has_more: boolean }>(
      `/v1/videos${qs ? `?${qs}` : ""}`,
    );
  },
  getVideo: (id: string) =>
    request<import("../types").VideoJobItem>(`/v1/videos/${encodeURIComponent(id)}`),
  getVideoContentUrl: (id: string) => `${API_BASE}/v1/videos/${encodeURIComponent(id)}/content`,
  cancelVideo: (id: string) =>
    request<import("../types").VideoJobItem>(`/v1/videos/${encodeURIComponent(id)}/cancel`, {
      method: "POST",
    }),
  deleteVideo: (id: string) =>
    request<{ id: string; object: string; deleted: boolean }>(`/v1/videos/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
};
