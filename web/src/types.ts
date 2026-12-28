export type ProviderBillingType = "pay_as_you_go" | "subscription" | "free";
export type ModelBillingType = "inherit" | "subscription" | "pay_as_you_go" | "free";

export interface Provider {
  id: string;
  name: string;
  base_url: string;
  avatar: string | null;
  avatar_sources: string[];
  avatar_override?: string | null;
  protocol: "openai" | "openai-responses" | "anthropic" | "codex" | "chatgpt" | "antigravity" | "freebuff" | "qwen" | "atomesus" | "conol" | "perch" | "openfree" | "claude-agent" | "deepai" | "gemini-web"
  | "deveco"
  | "junie" | "ccode" | "capy";
  is_active: number;
  billing_type?: ProviderBillingType;
  created_at: string;
  updated_at: string;
  api_key?: string;
  credential_mode?: "fixed" | "sticky" | "round_robin" | "failover";
  fixed_credential_id?: string | null;
}

export interface ProviderDetail extends Provider {
  api_key: string;
  custom_headers: Record<string, string>;
}

export interface ProviderCredential {
  id: string;
  provider_id: string;
  label: string;
  kind: "api_key" | "codex" | "chatgpt" | "antigravity" | "freebuff" | "qwen" | "atomesus" | "conol" | "perch" | "openfree" | "claude-agent" | "gemini-web"
  | "junie" | "deveco" | "capy";
  account_id: string | null;
  email?: string | null;
  project_id?: string | null;
  masked_secret: string | null;
  budget_limit_usd?: number | null;
  budget_period?: "onetime" | "monthly";
  budget_spent_usd?: number;
  budget_period_start?: string | null;
  budget_exceeded_at?: string | null;
  is_active: number;
  last_used_at: string | null;
  last_error: string | null;
  created_at: string;
}

export type ThinkOpeningTagMode = "off" | "detect" | "force";
export type MaxOutputTokensSource = "auto" | "api" | "manual";

export interface CatalogPricingRate {
  field: string;
  label: string;
  unit: string;
  usd_per_unit: number;
  display_usd: number;
  display_unit: string;
}

export type CatalogPricing =
  | { billing_unit: "token"; input_per_million: number; output_per_million: number; cache_read_per_million: number; cache_write_per_million: number; rates: CatalogPricingRate[] }
  | { billing_unit: "second" | "character" | "other" | "mixed"; input_per_unit: number | null; output_per_unit: number | null; rates: CatalogPricingRate[] };

export type ModelType = "chat" | "image" | "tts" | "stt" | "video" | "embedding" | "systemone";

export interface Model {
  id: string;
  provider_id: string;
  model_id: string;
  pretty_id: string | null;
  display_name: string | null;
  model_type?: ModelType;
  input_modalities?: string[];
  output_modalities?: string[];
  is_manual: number;
  is_active: number;
  billing_type?: ModelBillingType;
  effective_billing_type?: ProviderBillingType;
  use_litellm_pricing: number;
  created_at: string;
  context_window: number | null;
  max_output_tokens: number | null;
  max_output_tokens_source: MaxOutputTokensSource;
  max_output_tokens_is_default: boolean;
  think_opening_tag_mode: ThinkOpeningTagMode;
  fix_missing_think_opening_tag: boolean;
  capabilities: ModelCapabilities;
  reasoning_efforts: ReasoningEffort[];
  pricing_tiers?: PricingTier[];
  pricing_source?: "custom" | "litellm" | null;
  catalog_pricing?: CatalogPricing | null;
  media_settings?: MediaModelSettings;
  metadata_source?: MetadataSource | null;
}

export type MetadataSourceTag = "provider" | "litellm" | "manual";
export interface MetadataSource {
  context_window?: MetadataSourceTag | "unknown";
  max_output_tokens?: MetadataSourceTag | "unknown";
  capabilities?: Partial<Record<keyof ModelCapabilities, MetadataSourceTag>>;
  reasoning_efforts?: MetadataSourceTag | "unknown";
}

export interface ModelCapabilities {
  reasoning: boolean | null;
  tools: boolean | null;
  vision: boolean | null;
  audio_input: boolean | null;
  audio_output: boolean | null;
  video: boolean | null;
  image_generation?: boolean | null;
  text_to_speech?: boolean | null;
  video_generation?: boolean | null;
  attachments: boolean | null;
  streaming: boolean | null;
  non_streaming: boolean | null;
}

export interface ReasoningEffort {
  effort: string;
  display_name: string;
  upstream_value: string;
  sort_order: number;
  is_default: boolean;
}

export interface ModelMetadataInput {
  use_litellm_pricing?: boolean;
  billing_type?: ModelBillingType;
  model_type?: ModelType;
  input_modalities?: string[];
  output_modalities?: string[];
  context_window: number | null;
  max_output_tokens: number | null;
  think_opening_tag_mode?: ThinkOpeningTagMode;
  capabilities: ModelCapabilities;
  reasoning_efforts: ReasoningEffort[];
  media_settings?: MediaModelSettings;
}

export interface MediaModelSettings {
  image?: { size?: string; quality?: string; output_format?: string };
  text_to_speech?: { voice?: string; response_format?: string; speed?: number };
  video?: { size?: string; seconds?: number };
}

export interface PricingTier {
  id?: string;
  threshold_tokens: number;
  input_per_million: number;
  output_per_million: number;
  cache_read_per_million: number;
  cache_write_per_million: number;
}

export interface ModelWithProvider extends Model {
  provider_name: string;
  provider_is_active?: number;
  provider_avatar: string | null;
  provider_avatar_sources: string[];
  effective_billing_type?: ProviderBillingType;
  model_pool?: boolean;
  pool_id?: string;
  strategy?: ModelPoolStrategy;
  members?: Array<{ id: string; display_name: string | null; provider_name: string; priority: number; fallback?: boolean }>;
  pool_member_of?: string[];
}

export type ModelPoolStrategy = "priority" | "random";

export interface ModelPoolMember extends ModelWithProvider {
  priority: number;
  fallback: boolean;
}

export interface ModelPool {
  id: string;
  name: string;
  slug: string;
  public_id: string;
  strategy: ModelPoolStrategy;
  hide_members: boolean;
  is_active: boolean;
  max_input_tokens: number | null;
  max_output_tokens: number | null;
  member_input_limit: number | null;
  member_output_limit: number | null;
  input_limiter_ids: string[];
  output_limiter_ids: string[];
  effective_input_limit: number | null;
  effective_output_limit: number | null;
  created_at: string;
  updated_at: string;
  members: ModelPoolMember[];
}

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  is_active: number;
  created_at: string;
}

export interface ApiKeyWithSecret extends ApiKey {
  raw_key: string;
  warning: string;
}

export interface StatsOverview {
  total_requests: number;
  total_tokens: number;
  total_tokens_prompt: number;
  total_tokens_completion: number;
  avg_tokens_per_request: number;
  avg_duration_ms: number;
  estimated_cost_usd: number;
  total_tokens_cache: number;
  tokens_subscription?: number;
  tokens_pay_as_you_go?: number;
  requests_subscription?: number;
  requests_pay_as_you_go?: number;
}

export interface StatsByProvider {
  provider_id: string;
  provider_name: string;
  requests: number;
  tokens_total: number;
  estimated_cost_usd: number;
  billing_type?: ProviderBillingType;
  tokens_subscription?: number;
  tokens_pay_as_you_go?: number;
}

export interface StatsByModel {
  model_id: string;
  model_name: string;
  provider_id: string;
  provider_name: string;
  requests: number;
  tokens_total: number;
  tokens_prompt: number;
  tokens_completion: number;
  avg_duration_ms: number;
  tps: number | null;
  tokens_cache_read: number;
  estimated_cost_usd: number;
  billing_type?: ModelBillingType;
  effective_billing_type?: ProviderBillingType;
  tokens_subscription?: number;
  tokens_pay_as_you_go?: number;
}

export interface DailyStats {
  date: string;
  requests: number;
  tokens_total: number;
  tokens_prompt?: number;
  tokens_completion?: number;
  tokens_cache_read?: number;
  estimated_cost_usd: number;
  tokens_subscription?: number;
  tokens_pay_as_you_go?: number;
}

export interface StatsUptimeGroup {
  provider_id: string | null;
  provider_name: string;
  avatar: string | null;
  avatar_sources: string[];
  model_name: string;
  total_requests: number;
  success_count: number;
  error_count: number;
  success_rate: number;
  uptime_percent: number;
  avg_latency_ms: number;
  p95_latency_ms: number;
  last_used_at: string | null;
  last_error_at: string | null;
  last_error: string | null;
}

export interface StatsUptimeSummary {
  total_requests: number;
  success_count: number;
  error_count: number;
  uptime_percent: number;
  avg_latency_ms: number;
  p95_latency_ms: number;
  last_used_at: string | null;
  last_error_at: string | null;
  last_error: string | null;
}

export interface StatsUptime {
  days: number;
  summary: StatsUptimeSummary;
  global: StatsUptimeSummary;
  groups: StatsUptimeGroup[];
}

export interface StatsCooldownDetail {
  credential_id: string;
  credential_label: string | null;
  remaining_requests: number;
  cooldown_until_sequence: number;
  reason: string | null;
  updated_at: string;
}

export interface StatsProviderHealth {
  provider_id: string;
  provider_name: string;
  avatar: string | null;
  avatar_sources: string[];
  is_active: boolean;
  active_credential_count: number;
  status: "online" | "degraded" | "offline";
  requests: number;
  success_count: number;
  error_count: number;
  uptime_percent: number;
  avg_latency_ms: number;
  p95_latency_ms: number;
  cooldown_count: number;
  cooldowns: number;
  cooldown_details: StatsCooldownDetail[];
  last_used_at: string | null;
  last_error_at: string | null;
  last_error: string | null;
  last_test_at: string | null;
  last_test_success: boolean | null;
  last_test_error: string | null;
  last_test_duration_ms: number | null;
}

export interface StatsHealth {
  days: number;
  providers: StatsProviderHealth[];
}

export interface CodexUsageWindow {
  used_percent?: number;
  limit_window_seconds?: number;
  reset_after_seconds?: number;
  reset_at?: number;
}

export interface CodexUsage {
  plan_type?: string;
  rate_limit?: {
    allowed?: boolean;
    limit_reached?: boolean;
    primary_window?: CodexUsageWindow | null;
    secondary_window?: CodexUsageWindow | null;
  };
  credits?: {
    has_credits?: boolean;
    unlimited?: boolean;
    balance?: string | number;
  };
}

export interface PerchUsageWindow {
  points: number | null;
  usd: number | null;
  tokens: number | null;
  calls: number | null;
}

export interface PerchUsage {
  ok: boolean;
  source: "perch" | "local";
  cached: boolean;
  fetched_at: string;
  warning?: string;
  profile: {
    id: string | null;
    email: string | null;
    name: string | null;
  } | null;
  plan: {
    code: string | null;
    name: string | null;
    membership_role: string | null;
    entitlements: Array<{ key: string; value: unknown }>;
  } | null;
  usage: {
    daily: PerchUsageWindow;
    weekly: PerchUsageWindow;
    monthly: PerchUsageWindow & { manual_points: number | null };
    rolling: {
      enabled: boolean;
      window_5h_usd: number | null;
      cap_5h_usd: number | null;
      next_free_5h: string | null;
      window_7d_usd: number | null;
      cap_7d_usd: number | null;
      next_free_7d: string | null;
    } | null;
  };
  credits: {
    balance_points: number | null;
    enabled: boolean | null;
  };
  billing: unknown | null;
}

export interface AntigravityQuotaBucket {
  bucket_id: string;
  label: string;
  window: string;
  remaining_fraction: number | null;
  remaining_amount: number | null;
  used_percent: number | null;
  disabled: boolean;
  unlimited: boolean;
  reset_at: string | null;
  reset_in: string | null;
}

export interface AntigravityQuotaGroup {
  id: string;
  group_name: string;
  description: string | null;
  available: boolean;
  buckets: AntigravityQuotaBucket[];
}

export interface AntigravityUsage {
  fetched_at: string;
  plan: string | null;
  groups: AntigravityQuotaGroup[];
  models: {
    model_id: string;
    display_name: string | null;
    group_id: string | null;
    remaining_fraction: number | null;
    used_percent: number | null;
    reset_at: string | null;
    reset_in: string | null;
  }[];
}

export interface CcodeLimitWindow {
  scope: string;
  label: string;
  limit_usd: number | null;
  used_usd: number | null;
  remaining_usd: number | null;
  used_percent: number | null;
  reset_at: string | null;
  reset_in: string | null;
}

export interface CcodeUsage {
  fetched_at: string;
  plan: string | null;
  credits_remaining_usd: number | null;
  limits: CcodeLimitWindow[];
  claude_cap: CcodeLimitWindow | null;
}

export type Page =
  | "dashboard"
  | "chat"
  | "models"
  | "local-models"
  | "model-pools"
  | "skills"
  | "stats"
  | "usage"
  | "request-logs"
  | "keys"
  | "settings"
  | "docs"
  | "login"
  | "provider-detail";

export interface MediaModelItem {
  id: string;
  public_id: string;
  model_id: string;
  pretty_id?: string | null;
  display_name?: string | null;
  provider_id: string;
  provider_name: string;
  capabilities?: ModelCapabilities;
  media_settings?: MediaModelSettings;
}

export interface VideoJobItem {
  id: string;
  object?: string;
  model?: string;
  status: "queued" | "in_progress" | "processing" | "completed" | "failed" | "cancelled" | string;
  created_at?: number | string;
  finished_at?: number | string;
  expires_at?: number | string;
  error?: { message: string; code?: string } | null;
}

export interface RequestLog {
  id: string;
  provider_id: string | null;
  provider_name: string;
  model_name: string;
  client_ip: string | null;
  requester_name: string | null;
  api_key_prefix?: string | null;
  credential_label: string | null;
  credential_identity: string | null;
  credential_kind?: string | null;
  status: "pending" | "success" | "error";
  status_code: number | null;
  tokens_prompt: number;
  tokens_completion: number;
  tokens_cache_read: number;
  tokens_cache_write: number;
  tokens_total: number;
  estimated_cost_usd: number;
  tps: number | null;
  duration_ms: number | null;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
  streaming: boolean;
  streamed_chars: number;
  streamed_bytes?: number;
  request_kind?: string | null;
  output_bytes?: number | null;
  billing_type?: ProviderBillingType;
  guardrails_status?: "blocked" | "redacted" | "audited" | null;
}

export interface RequestLogDetails extends RequestLog {
  request_details: unknown;
  response_details: unknown;
  error_details: unknown;
  guardrails_details?: any;
}

export interface UserProfile {
  name: string;
  avatar: string | null;
}

export interface ChatSettings {
  chat_title_model: string;
  persist_model_per_chat: boolean;
}

export interface ChatSession {
  id: string;
  title: string;
  model: string;
  created_at: string;
  updated_at: string;
}

export interface ChatSearchResult {
  chat_id: string;
  message_id: string;
  title: string;
  role: "user" | "assistant";
  snippet: string;
  updated_at: string;
}

export interface PersistedChatMessage extends ChatMessage {
  chat_id: string;
  sequence: number;
  created_at: string;
}

export interface ChatStats {
  model: string | null;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cache_read_tokens?: number;
  cache_write_tokens?: number;
  duration_ms: number;
  tps: number;
}

export interface ChatContentPart {
  type: "text" | "image_url" | "input_audio" | "input_video" | "input_file";
  text?: string;
  image_url?: { url: string; detail?: string };
  input_audio?: { data: string; format: string };
  video_url?: { url: string };
  file_data?: string;
  file_id?: string;
  filename?: string;
}

export interface ChatAttachmentPreview {
  id: string;
  name: string;
  kind: "image" | "text" | "audio" | "video" | "file";
  mimeType: string;
  data: string;
  preview?: string;
}

/**
 * Attachment as returned by the server: metadata plus a small thumbnail for
 * images. Heavy payloads are fetched on demand (see `attachments` API).
 */
export interface ChatAttachmentMeta {
  id: string;
  name?: string;
  kind: "image" | "text" | "audio" | "video" | "file";
  mimeType?: string;
  thumbnail?: string;
  version?: string;
  size?: number;
  /** Inline payload for small text attachments. */
  data_url?: string;
}

/** Loaded payload of one attachment, cached client-side by `version`. */
export interface ChatAttachmentPayload {
  data_url: string | null;
  preview: string | null;
  mimeType?: string | null;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string | ChatContentPart[];
  attachments?: (ChatAttachmentPreview | ChatAttachmentMeta)[];
  reasoning?: string;
  stats?: ChatStats | null;
  error?: string | null;
  /** ISO timestamp; persisted rows carry it, optimistic rows set it locally. */
  created_at?: string;
}

/** Sidebar listing row (no message bodies). */
export interface ChatSummary extends ChatSession {
  message_count: number;
}

export interface ChatSessionHint {
  id: string;
  model: string;
  updated_at: string;
}

export interface RtkStatus {
  installed: boolean;
  enabled: boolean;
  version: string | null;
  binaryPath: string | null;
  platform: string | null;
  arch: string | null;
  downloadUrl: string | null;
  latestVersion: string | null;
  updateAvailable: boolean;
}

export interface CavemanStatus {
  enabled: boolean;
  level:
    | "caveman"
    | "ultracave"
    | "megacave"
    | "ultra"
    | "wenyan"
    | "lite"
    | "full"
    | "wenyan-lite"
    | "wenyan-full"
    | "wenyan-ultra";
  installed: boolean;
  version: string | null;
  skillPath: string | null;
  latestVersion: string | null;
  updateAvailable: boolean;
}

export interface CustomSkill {
  id: string;
  name: string;
  content: string;
  description?: string;
  category?: string;
  slug?: string;
  source?: "custom" | "marketplace" | "design";
  author?: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface DesignTokens {
  fontFamily: string;
  borderRadius: string;
  spacing: string;
  shadow: string;
  borderWidth: string;
}

export interface DesignPalette {
  primary: string;
  background: string;
  surface: string;
  text: string;
  accent: string;
  border: string;
}

export interface DesignSkill {
  slug: string;
  name: string;
  subtitle: string;
  description: string;
  category: "UI Design";
  aesthetic: string;
  author: string;
  version: string;
  source_url: string;
  image_url?: string;
  palette: DesignPalette;
  tokens: DesignTokens;
  rules: string[];
  content: string;
  is_installed?: boolean;
  installed_id?: string;
  is_active?: boolean;
}

export interface MarketplaceSkill {
  slug: string;
  name: string;
  title?: string;
  description: string;
  category: string;
  framework?: string;
  verification?: string;
  source_url?: string;
  author?: string;
  tags?: string[];
  content?: string;
  version?: string;
  is_installed?: boolean;
  installed_id?: string;
  is_active?: boolean;
}

export interface MarketplaceResponse {
  total: number;
  /** Unfiltered catalog size; unaffected by search or category. */
  catalog_total: number;
  categories: string[];
  skills: MarketplaceSkill[];
}

export interface GuardrailsSettings {
  enabled: boolean;
  action: "block" | "redact" | "audit";
  protectSecrets: boolean;
  protectEnvVars: boolean;
  protectPii: boolean;
  protectPromptInjection: boolean;
  protectSystemPromptLeak: boolean;
  protectCookies: boolean;
  protectCrypto: boolean;
  scanInbound: boolean;
  scanOutbound: boolean;
}

export interface GuardrailViolation {
  category: string;
  description: string;
  matchedTextPreview: string;
}

export interface GuardrailsStats {
  scannedRequests: number;
  blockedRequests: number;
  redactedRequests: number;
  violationsCount: Record<string, number>;
}

export type UpdateStatus =
  | "idle"
  | "checking"
  | "downloading"
  | "installing_deps"
  | "building"
  | "ready_restart"
  | "error";

export interface GitHubReleaseAsset {
  name: string;
  size: number;
  downloadUrl: string;
  contentType: string;
}

export interface GitHubReleaseInfo {
  id: number;
  tag: string;
  version: string;
  name: string;
  body: string;
  publishedAt: string;
  prerelease: boolean;
  draft: boolean;
  htmlUrl: string;
  tarballUrl: string;
  zipballUrl: string;
  assets: GitHubReleaseAsset[];
}

export interface UpdateProgressState {
  status: UpdateStatus;
  step: string;
  progress: number;
  error: string | null;
  targetVersion: string | null;
  targetTag: string | null;
  startedAt: string | null;
  completedAt: string | null;
  logs: string[];
}

export interface UpdateSettings {
  autoCheck: boolean;
  includePrerelease: boolean;
  includePrereleaseLocked: boolean;
  lastCheck: string | null;
}

export interface AppUpdateStatusResponse {
  currentVersion: string;
  hasUpdate: boolean;
  latestRelease: GitHubReleaseInfo | null;
  lastCheck: string | null;
  repo: string;
  progress: UpdateProgressState;
  settings: UpdateSettings;
}

export interface CheckUpdateResponse {
  currentVersion: string;
  hasUpdate: boolean;
  latestRelease: GitHubReleaseInfo | null;
  releases: GitHubReleaseInfo[];
  checkedAt: string;
  repo: string;
  settings: UpdateSettings;
}

