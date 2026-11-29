export type GeminiWebCredentialInput = {
  id?: string;
  secret?: string | null;
  account_id?: string | null;
};

export type GeminiWebAuth = {
  anonymous: boolean;
  cookie: string;
  sapisid: string | null;
  authUser: string | null;
  xsrfToken: string | null;
  geminiBl: string;
  temporaryChats: boolean;
};

export type GeminiWebPageTokens = {
  xsrfToken?: string;
  geminiBl?: string;
  pushId?: string;
  pctx?: string;
};

export type GeminiWebModePolicyConfig = {
  hosts?: string[];
  implicitThinkingLevel?: string;
  modeConfig?: {
    id?: string | null;
    modeCategory?: string | null;
    modeVariantId?: string | null;
    title?: string | null;
    titleForPicker?: string | null;
    description?: string | null;
    isDisabled?: boolean | null;
    thinkingLevelMenuDisplayStyle?: string | null;
    upsellConfig?: { _isPresent?: boolean | null } | null;
  } | null;
  thinkingLevelConfigs?: Array<{
    thinkingLevel?: string | null;
    title?: string | null;
    description?: string | null;
    isDisabled?: boolean | null;
  }>;
};

export type GeminiWebBardModeConfig = {
  id?: string | null;
  modeCategory?: string | null;
  title?: string | null;
  titleForPicker?: string | null;
  fullModeName?: string | null;
  modeName?: string | null;
  description?: string | null;
};

export type GeminiWebViewerStatus = {
  geminiModePolicy?: {
    configs?: GeminiWebModePolicyConfig[];
  } | null;
  bardModeConfigs?: GeminiWebBardModeConfig[];
  accountAttributes?: Record<string, boolean | null | undefined>;
  featureGates?: Record<string, boolean | null | undefined>;
};

export type GeminiWebModelSpec = {
  id: string;
  display_name: string;
  mode: number;
  think: number;
  extra?: Record<number, unknown>;
  description: string;
  context_window: number;
  max_output_tokens: number;
  reasoning: boolean;
  is_free: boolean;
  billing_type: "free" | "subscription";
  requiresAuth?: boolean;
};

export type GeminiWebImageRef = {
  data: Uint8Array | string;
  mimeType: string;
};

export type GeminiWebToolCall = {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
};
