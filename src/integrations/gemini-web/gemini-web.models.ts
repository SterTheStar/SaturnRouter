import {
  DEFAULT_GEMINI_WEB_BASE_URL,
  fetchGeminiWebViewerStatus,
  normalizeGeminiWebAuth,
} from "./gemini-web.auth";
import type {
  GeminiWebCredentialInput,
  GeminiWebModePolicyConfig,
  GeminiWebModelSpec,
  GeminiWebViewerStatus,
} from "./gemini-web.types";

/**
 * MODE_CATEGORY enum from Gemini Web frontend JS (Nov 2026):
 *   1 = MODE_CATEGORY_FAST (4 Hydrogen)
 *   2 = MODE_CATEGORY_THINKING (legacy)
 *   3 = MODE_CATEGORY_PRO (4 Neon)
 *   4 = MODE_CATEGORY_AUTO (legacy)
 *   5 = MODE_CATEGORY_FAST_DYNAMIC_THINKING (legacy)
 *   6 = MODE_CATEGORY_FLASH_LITE (Auto)
 *   7 = MODE_CATEGORY_FLASH_PLUS (legacy)
 *   8 = MODE_CATEGORY_ULTRA (4 Carbon)
 */
export const DEFAULT_GEMINI_WEB_MODEL = "gemini-auto";

const FREE_MODE_CATEGORIES = new Set([
  "MODE_CATEGORY_FLASH_LITE",
  "MODE_CATEGORY_AUTO",
  "MODE_CATEGORY_FAST",
]);

export const GEMINI_WEB_MODEL_SPECS: readonly GeminiWebModelSpec[] = [
  {
    id: "gemini-auto",
    display_name: "Gemini Auto",
    mode: 6,
    think: 4,
    description: "Auto — adapts automatically to your request",
    context_window: 1_000_000,
    max_output_tokens: 32_768,
    reasoning: false,
    is_free: true,
    billing_type: "free",
  },
  {
    id: "gemini-4-hydrogen",
    display_name: "Gemini 4 Hydrogen",
    mode: 1,
    think: 4,
    description: "Everyday help — 4 Hydrogen",
    context_window: 1_000_000,
    max_output_tokens: 16_384,
    reasoning: false,
    is_free: true,
    billing_type: "free",
    requiresAuth: true,
  },
  {
    id: "gemini-4-neon",
    display_name: "Gemini 4 Neon",
    mode: 3,
    think: 1,
    description: "Deeper analysis — 4 Neon (requires paid Google plan)",
    context_window: 1_000_000,
    max_output_tokens: 32_768,
    reasoning: true,
    is_free: false,
    billing_type: "subscription",
    requiresAuth: true,
  },
  {
    id: "gemini-4-carbon",
    display_name: "Gemini 4 Carbon",
    mode: 8,
    think: 1,
    description: "Coding and complex tasks — 4 Carbon (requires paid Google plan)",
    context_window: 1_000_000,
    max_output_tokens: 32_768,
    reasoning: true,
    is_free: false,
    billing_type: "subscription",
    requiresAuth: true,
  },
];

const MODEL_SPEC_MAP = new Map<string, GeminiWebModelSpec>(
  GEMINI_WEB_MODEL_SPECS.map((spec) => [spec.id, spec]),
);

const LEGACY_MODEL_ALIASES: Record<
  string,
  { targetId: string; modeOverride?: number; extra?: Record<number, unknown> }
> = {
  "gemini-4-argon": { targetId: "gemini-4-carbon", modeOverride: 8 },
  "gemini-4-neon-lite": { targetId: "gemini-4-neon", modeOverride: 5 },
  "gemini-4-flash-lite": { targetId: "gemini-4-hydrogen", modeOverride: 6 },
  "gemini-4-flash-plus": { targetId: "gemini-4-hydrogen", modeOverride: 7 },
  "gemini-3.7-flash": { targetId: "gemini-4-hydrogen" },
  "gemini-3.6-flash": { targetId: "gemini-4-hydrogen" },
  "gemini-3.5-flash": { targetId: "gemini-4-hydrogen" },
  "gemini-3.5-flash-thinking": { targetId: "gemini-4-neon", modeOverride: 2 },
  "gemini-3.5-flash-thinking-lite": { targetId: "gemini-4-neon", modeOverride: 5 },
  "gemini-3.1-pro": { targetId: "gemini-4-neon", modeOverride: 3 },
  "gemini-3.1-pro-enhanced": { targetId: "gemini-4-carbon", modeOverride: 3, extra: { 31: 2, 80: 3 } },
  "gemini-4-carbon-enhanced": { targetId: "gemini-4-carbon", extra: { 31: 2, 80: 3 } },
  "gemini-flash-lite": { targetId: "gemini-auto", modeOverride: 6 },
};

const REASONING_EFFORT_THINK_MAP: Record<string, number> = {
  none: 4,
  off: 4,
  disabled: 4,
  minimal: 4,
  min: 4,
  low: 3,
  medium: 2,
  normal: 2,
  high: 1,
  xhigh: 0,
  max: 0,
};

const THINKING_EFFORT_PRESETS = [
  { effort: "none", display_name: "None", upstream_value: "none", sort_order: 0, is_default: false },
  { effort: "medium", display_name: "Medium", upstream_value: "medium", sort_order: 1, is_default: false },
  { effort: "high", display_name: "High", upstream_value: "high", sort_order: 2, is_default: false },
  { effort: "xhigh", display_name: "XHigh", upstream_value: "xhigh", sort_order: 3, is_default: false },
];

const GOOGLE_THINKING_LEVEL_TO_EFFORT: Record<string, string> = {
  THINKING_LEVEL_STANDARD: "none",
  THINKING_LEVEL_MEDIUM: "medium",
  THINKING_LEVEL_EXTENDED: "high",
  THINKING_LEVEL_DEEP_THINK: "xhigh",
};

const MODEL_FALLBACK_EFFORTS: Record<string, { efforts: string[]; defaultEffort: string }> = {
  "gemini-4-neon": { efforts: ["none", "medium", "high", "xhigh"], defaultEffort: "high" },
  "gemini-4-carbon": { efforts: ["medium", "high", "xhigh"], defaultEffort: "high" },
};

export type GeminiWebPublicModel = {
  id: string;
  display_name: string;
  description: string;
  context_window: number;
  max_output_tokens: number;
  is_free: boolean;
  billing_type: "free" | "subscription";
  capabilities: {
    reasoning: boolean;
    tools: boolean;
    vision: boolean;
    streaming: boolean;
    non_streaming: boolean;
  };
  default_reasoning_effort?: string;
  reasoning_efforts?: typeof THINKING_EFFORT_PRESETS;
};

function buildEffortsFromNames(names: string[], defaultEffort: string) {
  const unique = [...new Set(names)];
  return unique.map((effort, index) => ({
    effort,
    display_name: effort === "xhigh" ? "XHigh" : effort[0].toUpperCase() + effort.slice(1),
    upstream_value: effort,
    sort_order: index,
    is_default: effort === defaultEffort,
  }));
}

function defaultEffortForThink(think: number): string {
  if (think <= 0) return "xhigh";
  if (think === 1) return "high";
  if (think === 2) return "medium";
  if (think === 3) return "low";
  return "none";
}

function resolvePolicyEfforts(cfg: GeminiWebModePolicyConfig, modelId: string): {
  reasoning: boolean;
  default_reasoning_effort?: string;
  reasoning_efforts?: typeof THINKING_EFFORT_PRESETS;
} | null {
  const configs = cfg.thinkingLevelConfigs ?? [];
  const enabledNames = configs
    .filter((item) => !item?.isDisabled && item?.thinkingLevel && item.thinkingLevel in GOOGLE_THINKING_LEVEL_TO_EFFORT)
    .map((item) => GOOGLE_THINKING_LEVEL_TO_EFFORT[item.thinkingLevel!]);

  if (enabledNames.length >= 2) {
    const implicit = cfg.implicitThinkingLevel
      ? GOOGLE_THINKING_LEVEL_TO_EFFORT[cfg.implicitThinkingLevel]
      : undefined;
    const defaultEffort = implicit && enabledNames.includes(implicit) ? implicit : enabledNames[0];
    return {
      reasoning: true,
      default_reasoning_effort: defaultEffort,
      reasoning_efforts: buildEffortsFromNames(enabledNames, defaultEffort),
    };
  }

  if (cfg.modeConfig?.thinkingLevelMenuDisplayStyle === "THINKING_LEVEL_MENU_DISPLAY_STYLE_FLAT") {
    return { reasoning: false };
  }

  if (configs.length > 0 && enabledNames.length <= 1) {
    return { reasoning: false };
  }

  const fallback = MODEL_FALLBACK_EFFORTS[modelId];
  if (fallback) {
    return {
      reasoning: true,
      default_reasoning_effort: fallback.defaultEffort,
      reasoning_efforts: buildEffortsFromNames(fallback.efforts, fallback.defaultEffort),
    };
  }

  return null;
}

function toPublicModel(spec: GeminiWebModelSpec): GeminiWebPublicModel {
  const fallback = MODEL_FALLBACK_EFFORTS[spec.id];
  const defaultEffort = fallback?.defaultEffort ?? defaultEffortForThink(spec.think);
  const effortNames = fallback?.efforts ?? ["none", "medium", "high", "xhigh"];
  return {
    id: spec.id,
    display_name: spec.display_name,
    description: spec.description,
    context_window: spec.context_window,
    max_output_tokens: spec.max_output_tokens,
    is_free: spec.is_free,
    billing_type: spec.billing_type,
    capabilities: {
      reasoning: spec.reasoning,
      tools: true,
      vision: true,
      streaming: true,
      non_streaming: true,
    },
    ...(spec.reasoning
      ? {
          default_reasoning_effort: defaultEffort,
          reasoning_efforts: buildEffortsFromNames(effortNames, defaultEffort),
        }
      : {}),
  };
}

function knownIdForPolicyConfig(cfg: GeminiWebModePolicyConfig): string | null {
  const mode = cfg.modeConfig;
  if (!mode) return null;
  const hay = `${mode.title ?? ""} ${mode.description ?? ""} ${mode.titleForPicker ?? ""}`.toLowerCase();
  if (/\bauto\b/.test(hay)) return "gemini-auto";
  if (/\bhydrogen\b/.test(hay)) return "gemini-4-hydrogen";
  if (/\bneon\b/.test(hay)) return "gemini-4-neon";
  if (/\bcarbon\b/.test(hay)) return "gemini-4-carbon";
  if (/\bargon\b/.test(hay)) return "gemini-4-argon";
  return null;
}

function slugifyPolicyModelId(cfg: GeminiWebModePolicyConfig): string | null {
  const known = knownIdForPolicyConfig(cfg);
  if (known) return known;
  const raw = (cfg.modeConfig?.description || cfg.modeConfig?.title || "").trim().toLowerCase();
  if (!raw) return null;
  const slug = raw.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!slug) return null;
  return slug.startsWith("gemini-") ? slug : `gemini-${slug}`;
}

export function extractUnlockedModelsFromViewerStatus(
  status: GeminiWebViewerStatus,
): GeminiWebPublicModel[] {
  const configs = status.geminiModePolicy?.configs ?? [];
  const bardConfigs = status.bardModeConfigs ?? [];
  const results: GeminiWebPublicModel[] = [];
  const seen = new Set<string>();

  for (const cfg of configs) {
    const mode = cfg.modeConfig;
    if (!mode) continue;
    if (Array.isArray(cfg.hosts) && cfg.hosts.length > 0 && !cfg.hosts.includes("MODE_PICKER_HOST_CHAT")) {
      continue;
    }
    if (mode.isDisabled === true || mode.upsellConfig?._isPresent === true) {
      continue;
    }

    const modeCategory = mode.modeCategory ?? undefined;
    const modeId = mode.id?.trim() || undefined;
    const variantId = mode.modeVariantId?.trim() || undefined;
    const matchedBard = modeId
      ? bardConfigs.find((b) => b.id?.trim() === modeId)
      : !variantId
        ? bardConfigs.find((b) => modeCategory && b.modeCategory === modeCategory && Boolean(b.id?.trim()))
        : undefined;

    if (!variantId && !matchedBard) {
      continue;
    }

    const modelId = slugifyPolicyModelId(cfg);
    if (!modelId || seen.has(modelId)) continue;
    seen.add(modelId);

    const policyEfforts = resolvePolicyEfforts(cfg, modelId);
    const spec = MODEL_SPEC_MAP.get(modelId);
    if (spec) {
      const base = toPublicModel(spec);
      if (policyEfforts) {
        base.capabilities.reasoning = policyEfforts.reasoning;
        if (policyEfforts.reasoning) {
          base.default_reasoning_effort = policyEfforts.default_reasoning_effort;
          base.reasoning_efforts = policyEfforts.reasoning_efforts;
        } else {
          delete base.default_reasoning_effort;
          delete base.reasoning_efforts;
        }
      }
      results.push(base);
      continue;
    }

    const isFreeTier = Boolean(modeCategory && FREE_MODE_CATEGORIES.has(modeCategory));
    const displayTitle = (mode.description || mode.title || modelId).trim();
    const displayName = /^gemini\b/i.test(displayTitle) ? displayTitle : `Gemini ${displayTitle}`;
    const pickerDesc = [mode.titleForPicker, mode.description].filter(Boolean).join(" — ");
    const hasReasoning = policyEfforts ? policyEfforts.reasoning : !isFreeTier;

    results.push({
      id: modelId,
      display_name: displayName,
      description: pickerDesc || displayName,
      context_window: 1_000_000,
      max_output_tokens: 32_768,
      is_free: isFreeTier,
      billing_type: isFreeTier ? "free" : "subscription",
      capabilities: {
        reasoning: hasReasoning,
        tools: true,
        vision: true,
        streaming: true,
        non_streaming: true,
      },
      ...(hasReasoning
        ? {
            default_reasoning_effort: policyEfforts?.default_reasoning_effort ?? "high",
            reasoning_efforts:
              policyEfforts?.reasoning_efforts ??
              buildEffortsFromNames(["none", "medium", "high", "xhigh"], "high"),
          }
        : {}),
    });
  }

  return results;
}

export async function geminiWebModels(
  credential?: GeminiWebCredentialInput | null,
  baseUrl = DEFAULT_GEMINI_WEB_BASE_URL,
  opts: { live?: boolean; signal?: AbortSignal } = {},
): Promise<GeminiWebPublicModel[]> {
  if (credential === undefined && !opts.live) {
    return GEMINI_WEB_MODEL_SPECS.map(toPublicModel);
  }

  const auth = normalizeGeminiWebAuth(credential);
  if (opts.live !== false) {
    const status = await fetchGeminiWebViewerStatus(auth, baseUrl, opts.signal);
    if (status) {
      const unlocked = extractUnlockedModelsFromViewerStatus(status);
      if (unlocked.length > 0) {
        return unlocked;
      }
    }
  }

  return GEMINI_WEB_MODEL_SPECS
    .filter((spec) => !auth.anonymous || !spec.requiresAuth)
    .map(toPublicModel);
}

export function resolveGeminiWebModel(
  rawModelName: string,
  reasoningEffort?: string | null,
): {
  modelName: string;
  modeId: number;
  thinkMode: number;
  extraFields?: Record<number, unknown>;
} {
  let modelName = (rawModelName || DEFAULT_GEMINI_WEB_MODEL).trim();
  let thinkOverride: number | null = null;

  const thinkIndex = modelName.lastIndexOf("@think=");
  if (thinkIndex !== -1) {
    const thinkStr = modelName.slice(thinkIndex + "@think=".length).trim();
    modelName = modelName.slice(0, thinkIndex).trim();
    const parsed = Number(thinkStr);
    if (!Number.isInteger(parsed) || thinkStr === "") {
      throw new Error(`Invalid think level: ${thinkStr}`);
    }
    thinkOverride = parsed;
  }

  const alias = LEGACY_MODEL_ALIASES[modelName];
  const spec =
    MODEL_SPEC_MAP.get(alias?.targetId ?? modelName) ??
    MODEL_SPEC_MAP.get(DEFAULT_GEMINI_WEB_MODEL)!;
  let thinkMode = spec.think;

  if (thinkOverride !== null) {
    thinkMode = thinkOverride;
  } else if (reasoningEffort) {
    const normalized = reasoningEffort.trim().toLowerCase();
    if (/^[0-4]$/.test(normalized)) {
      thinkMode = Number(normalized);
    } else if (normalized in REASONING_EFFORT_THINK_MAP) {
      thinkMode = REASONING_EFFORT_THINK_MAP[normalized];
    }
  }

  return {
    modelName: spec.id,
    modeId: alias?.modeOverride ?? spec.mode,
    thinkMode,
    extraFields: alias?.extra ?? spec.extra,
  };
}
