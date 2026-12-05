import { getDb } from "../db/connection";
import {
  isBlockedAntigravityModel,
  parseAntigravityModelEffort,
} from "../integrations/antigravity/antigravity.models";
import { generateDisplayName } from "./model-name";
import type { ProviderProtocol } from "./provider-appearance";
import { publicAvatar } from "./avatar.service";
import { defaultBillingTypeForProvider, type ProviderBillingType } from "./provider.service";
import { getLiteLLMPricing } from "./litellm-pricing";
import type { LiteLLMPricing } from "./litellm-pricing";
import type { ModelMetadataSource, MetadataSourceTag } from "./model-metadata";
import { isFreeModel } from "./model-billing.helper";
import {
  type ModelType,
  type Modality,
  VALID_MODEL_TYPES,
  MODEL_TYPE_INFO,
  classifyModel,
} from "./model-type";

export { isFreeModel, type ModelType, type Modality, VALID_MODEL_TYPES, MODEL_TYPE_INFO };

export type ModelBillingType = "inherit" | "subscription" | "pay_as_you_go" | "free";

export type ThinkOpeningTagMode = "off" | "detect" | "force";
export type MaxOutputTokensSource = "auto" | "api" | "manual";

const thinkOpeningTagModes: ThinkOpeningTagMode[] = ["off", "detect", "force"];

export interface Model {
  id: string;
  provider_id: string;
  model_id: string;
  pretty_id: string | null;
  display_name: string | null;
  is_manual: number;
  is_active: number;
  use_litellm_pricing: number;
  billing_type: ModelBillingType;
  effective_billing_type?: ProviderBillingType;
  created_at: string;
  updated_at: string;
  context_window: number | null;
  max_output_tokens: number | null;
  max_output_tokens_source: MaxOutputTokensSource;
  max_output_tokens_is_default: boolean;
  model_type: ModelType;
  input_modalities: Modality[];
  output_modalities: Modality[];
  think_opening_tag_mode: ThinkOpeningTagMode;
  fix_missing_think_opening_tag: boolean;
  capabilities: ModelCapabilities;
  reasoning_efforts: ReasoningEffort[];
  metadata_source?: ModelMetadataSource | null;
  pricing_tiers?: PricingTier[];
  pricing_source?: "custom" | "litellm" | null;
  catalog_pricing?: LiteLLMPricing | null;
  media_settings?: MediaModelSettings;
}

export interface MediaModelSettings {
  image?: { size?: string; quality?: string; output_format?: string };
  text_to_speech?: { voice?: string; response_format?: string; speed?: number };
  video?: { size?: string; seconds?: number };
}

export const capabilityKeys = [
  "reasoning",
  "tools",
  "vision",
  "audio_input",
  "audio_output",
  "video",
  "image_generation",
  "text_to_speech",
  "video_generation",
  "attachments",
  "streaming",
  "non_streaming",
] as const;

export type ModelCapabilities = Record<Exclude<(typeof capabilityKeys)[number], "image_generation" | "text_to_speech" | "video_generation">, boolean | null>
  & Partial<Record<"image_generation" | "text_to_speech" | "video_generation", boolean | null>>;

export interface ReasoningEffort {
  effort: string;
  display_name: string;
  upstream_value: string;
  sort_order: number;
  is_default: boolean;
}

export interface ModelMetadataInput {
  catalog_source?: string;
  use_litellm_pricing?: boolean;
  billing_type?: ModelBillingType;
  context_window?: number | null;
  max_output_tokens?: number | null;
  max_output_tokens_source?: MaxOutputTokensSource;
  model_type?: ModelType;
  input_modalities?: Modality[];
  output_modalities?: Modality[];
  think_opening_tag_mode?: ThinkOpeningTagMode;
  fix_missing_think_opening_tag?: boolean;
  capabilities?: Partial<ModelCapabilities>;
  reasoning_efforts?: ReasoningEffort[];
  media_settings?: MediaModelSettings;
  metadata_source?: ModelMetadataSource;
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
  provider_is_active: number;
  provider_avatar: string | null;
  provider_avatar_sources: string[];
  effective_billing_type: ProviderBillingType;
}

export type CreateModelInput = ModelMetadataInput & {
  provider_id: string;
  model_id: string;
  pretty_id?: string | null;
  display_name?: string;
  is_manual?: number;
  is_active?: number;
  pricing_tiers?: PricingTier[];
};

export class InvalidModelMetadataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidModelMetadataError";
  }
}

export class DuplicateProviderModelError extends Error {
  constructor(public readonly modelId: string) {
    super(
      `The model "${modelId}" already exists for this provider. Choose another model ID or edit the existing model.`,
    );
    this.name = "DuplicateProviderModelError";
  }
}

export class DuplicatePrettyModelIdError extends Error {
  constructor(public readonly prettyId: string) {
    super(`The public model ID "${prettyId}" already exists for this provider.`);
    this.name = "DuplicatePrettyModelIdError";
  }
}

export function validatePrettyId(value: string | null | undefined): string | null {
  if (value == null || value.trim() === "") return null;
  const normalized = value.trim();
  if (normalized.length > 80 || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(normalized))
    throw new InvalidModelMetadataError("pretty_id must use 1-80 letters, numbers, dots, hyphens, or underscores");
  return normalized;
}

export function providerModelPublicId(providerName: string, model: Pick<Model, "model_id" | "pretty_id">): string {
  const prefix = providerName.toLowerCase().replace(/\s+/g, "");
  return `${prefix}/${model.pretty_id ?? model.model_id}`;
}

export function generatePrettyId(source: string): string {
  const value = source.trim().toLowerCase()
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return (value || "model").slice(0, 80).replace(/-+$/g, "") || "model";
}

function savePricing(modelId: string, tiers?: PricingTier[]) {
  if (!tiers) return;
  const db = getDb();
  db.query("DELETE FROM model_pricing_tiers WHERE model_id = ?").run(modelId);
  const unique = new Map<number, PricingTier>();
  for (const tier of tiers)
    unique.set(
      Math.max(0, Math.floor(Number(tier.threshold_tokens) || 0)),
      tier,
    );
  for (const tier of [...unique.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, tier]) => tier)) {
    db.query(
      "INSERT INTO model_pricing_tiers (id, model_id, threshold_tokens, input_per_million, output_per_million, cache_read_per_million, cache_write_per_million) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(
      crypto.randomUUID(),
      modelId,
      Math.max(0, Math.floor(Number(tier.threshold_tokens) || 0)),
      Number(tier.input_per_million) || 0,
      Number(tier.output_per_million) || 0,
      Number(tier.cache_read_per_million) || 0,
      Number(tier.cache_write_per_million) || 0,
    );
  }
}

function validateMetadata(input: ModelMetadataInput): void {
  for (const [kind, settings] of Object.entries(input.media_settings ?? {})) {
    if (!["image", "text_to_speech", "video"].includes(kind) || !settings || typeof settings !== "object")
      throw new InvalidModelMetadataError(`Invalid media settings: ${kind}`);
    for (const [key, value] of Object.entries(settings)) {
      if (typeof value === "string" && value.length > 100) throw new InvalidModelMetadataError(`${kind}.${key} is too long`);
      if (typeof value === "number" && (!Number.isFinite(value) || value <= 0)) throw new InvalidModelMetadataError(`${kind}.${key} must be a positive number`);
    }
  }
  if (
    input.think_opening_tag_mode !== undefined &&
    !thinkOpeningTagModes.includes(input.think_opening_tag_mode)
  )
    throw new InvalidModelMetadataError(
      "think_opening_tag_mode must be off, detect, or force",
    );
  if (
    input.model_type !== undefined &&
    !VALID_MODEL_TYPES.includes(input.model_type)
  )
    throw new InvalidModelMetadataError(
      `Unknown model_type: ${input.model_type}`,
    );
  for (const [name, value] of [
    ["context_window", input.context_window],
    ["max_output_tokens", input.max_output_tokens],
  ] as const) {
    if (value !== undefined && value !== null && (!Number.isInteger(value) || value <= 0))
      throw new InvalidModelMetadataError(`${name} must be a positive integer or null`);
  }
  if (input.capabilities) {
    for (const key of Object.keys(input.capabilities)) {
      if (!capabilityKeys.includes(key as (typeof capabilityKeys)[number]))
        throw new InvalidModelMetadataError(`Unknown capability: ${key}`);
      const value = input.capabilities[key as keyof ModelCapabilities];
      if (value !== undefined && value !== null && typeof value !== "boolean")
        throw new InvalidModelMetadataError(`${key} capability must be boolean or null`);
    }
  }
  if (input.reasoning_efforts) {
    const names = new Set<string>();
    let defaults = 0;
    for (const effort of input.reasoning_efforts) {
      if (!effort.effort.trim() || !effort.display_name.trim() || !effort.upstream_value.trim())
        throw new InvalidModelMetadataError("Reasoning effort fields cannot be empty");
      if (!Number.isInteger(effort.sort_order))
        throw new InvalidModelMetadataError("Reasoning effort sort_order must be an integer");
      if (names.has(effort.effort))
        throw new InvalidModelMetadataError(`Duplicate reasoning effort: ${effort.effort}`);
      names.add(effort.effort);
      if (effort.is_default) defaults++;
    }
    if (defaults > 1)
      throw new InvalidModelMetadataError("Only one reasoning effort can be default");
  }
}

const tagRank = (tag: MetadataSourceTag | "unknown" | undefined): number =>
  tag === "manual" ? 100 : tag === "provider" ? 80 : tag === "litellm" ? 40 : 0;

/** provider/manual always win; the catalog fallback only fills absent values or refreshes its own. */
const keepExistingScalar = (
  incomingValue: number | null | undefined,
  incomingTag: MetadataSourceTag | "unknown" | undefined,
  existingTag: MetadataSourceTag | "unknown" | undefined,
) => incomingValue !== undefined && incomingTag === "litellm" && tagRank(existingTag) > tagRank("litellm");

const keepExistingCapability = (
  incomingValue: boolean | null | undefined,
  incomingTag: MetadataSourceTag | undefined,
  existingTag: MetadataSourceTag | undefined,
) => incomingValue !== undefined && incomingTag === "litellm" && tagRank(existingTag) > tagRank("litellm");

function saveMetadata(modelId: string, input: ModelMetadataInput): void {
  const db = getDb();
  validateMetadata(input);

  // Provenance of the existing row drives the provider > manual > litellm precedence
  // for values the catalog fills but never overwrites.
  const existingSourceRow = db.query("SELECT metadata_source FROM models WHERE id = ?").get(modelId) as { metadata_source: string | null } | null;
  let existingSource: ModelMetadataSource | null = null;
  try {
    existingSource = existingSourceRow?.metadata_source ? JSON.parse(existingSourceRow.metadata_source) : null;
  } catch {
    existingSource = null;
  }
  const incomingSource = input.metadata_source ?? {};
  const existingCapsRow = db.query("SELECT " + capabilityKeys.join(", ") + " FROM model_capabilities WHERE model_id = ?").get(modelId) as Record<(typeof capabilityKeys)[number], number | null> | null;

  const scalarUpdates: string[] = [];
  const scalarValues: Array<number | null | string> = [];
  if (input.context_window !== undefined && !keepExistingScalar(input.context_window, incomingSource.context_window, existingSource?.context_window)) {
    scalarUpdates.push("context_window = ?");
    scalarValues.push(input.context_window);
  }
  if (input.max_output_tokens !== undefined && !keepExistingScalar(input.max_output_tokens, incomingSource.max_output_tokens, existingSource?.max_output_tokens)) {
    // Never fabricated: a missing limit stays unknown (NULL) instead of a made-up number.
    scalarUpdates.push("max_output_tokens = ?");
    scalarValues.push(input.max_output_tokens);
    scalarUpdates.push("max_output_tokens_source = ?");
    scalarValues.push(input.max_output_tokens == null ? "auto" : input.max_output_tokens_source ?? "manual");
  }
  if (input.media_settings !== undefined) {
    scalarUpdates.push("media_settings = ?");
    scalarValues.push(JSON.stringify(input.media_settings));
  }
  if (input.model_type !== undefined) {
    scalarUpdates.push("model_type = ?");
    scalarValues.push(input.model_type);
  }
  if (input.input_modalities !== undefined) {
    scalarUpdates.push("input_modalities = ?");
    scalarValues.push(JSON.stringify(input.input_modalities));
  }
  if (input.output_modalities !== undefined) {
    scalarUpdates.push("output_modalities = ?");
    scalarValues.push(JSON.stringify(input.output_modalities));
  }
  if (input.model_type === undefined) {
    const existingRow = db.query("SELECT model_id, display_name, model_type, media_settings FROM models WHERE id = ?").get(modelId) as { model_id: string; display_name: string | null; model_type: string; media_settings: string | null } | null;
    if (existingRow && (!existingRow.model_type || existingRow.model_type === "chat")) {
      let existingSettings: any = undefined;
      try { existingSettings = existingRow.media_settings ? JSON.parse(existingRow.media_settings) : undefined; } catch {}
      const classified = classifyModel({
        modelId: existingRow.model_id,
        displayName: existingRow.display_name,
        capabilities: input.capabilities as any,
        mediaSettings: input.media_settings ?? existingSettings,
      });
      if (classified.modelType !== "chat") {
        scalarUpdates.push("model_type = ?");
        scalarValues.push(classified.modelType);
        if (input.input_modalities === undefined) {
          scalarUpdates.push("input_modalities = ?");
          scalarValues.push(JSON.stringify(classified.inputModalities));
        }
        if (input.output_modalities === undefined) {
          scalarUpdates.push("output_modalities = ?");
          scalarValues.push(JSON.stringify(classified.outputModalities));
        }
      }
    }
  }
  if (scalarUpdates.length)
    db.query(`UPDATE models SET ${scalarUpdates.join(", ")} WHERE id = ?`).run(...scalarValues, modelId);

  // Merge recorded provenance with whatever the caller provides. Tags for a key
  // survive when its stored value is deliberately kept (catalog losing to manual/provider).
  const mergedSource: ModelMetadataSource = { capabilities: { ...(existingSource?.capabilities ?? {}) } };
  if (incomingSource.context_window !== undefined)
    mergedSource.context_window = keepExistingScalar(input.context_window, incomingSource.context_window, existingSource?.context_window) ? existingSource?.context_window : incomingSource.context_window;
  if (incomingSource.max_output_tokens !== undefined)
    mergedSource.max_output_tokens = keepExistingScalar(input.max_output_tokens, incomingSource.max_output_tokens, existingSource?.max_output_tokens) ? existingSource?.max_output_tokens : incomingSource.max_output_tokens;
  if (incomingSource.reasoning_efforts !== undefined)
    mergedSource.reasoning_efforts = incomingSource.reasoning_efforts;

  if (input.capabilities !== undefined) {
    const incomingCaps = incomingSource.capabilities ?? {};
    const mergedCapSources = { ...(existingSource?.capabilities ?? {}) };
    const values = capabilityKeys.map((key) => {
      const value = input.capabilities?.[key];
      if (value === undefined) return existingCapsRow?.[key] ?? null;
      const incomingTag = incomingCaps[key];
      if (keepExistingCapability(value, incomingTag, existingSource?.capabilities?.[key])) {
        mergedCapSources[key] = existingSource!.capabilities![key];
        return existingCapsRow?.[key] ?? null;
      }
      mergedCapSources[key] = incomingTag ?? "manual";
      return value === null ? null : value ? 1 : 0;
    });
    for (const key of capabilityKeys) {
      if (input.capabilities?.[key] !== undefined) mergedSource.capabilities![key] = mergedCapSources[key];
    }
    db.query(`INSERT INTO model_capabilities (model_id, ${capabilityKeys.join(", ")})
      VALUES (${Array(capabilityKeys.length + 1).fill("?").join(", ")})
      ON CONFLICT(model_id) DO UPDATE SET ${capabilityKeys.map((key) => `${key} = excluded.${key}`).join(", ")}`)
      .run(modelId, ...values);
  }
  if (input.reasoning_efforts !== undefined) {
    // Efforts only get replaced wholesale; the catalog provides none of its own.
    mergedSource.reasoning_efforts = incomingSource.reasoning_efforts ?? "manual";
    db.query("DELETE FROM model_reasoning_efforts WHERE model_id = ?").run(modelId);
    for (const effort of input.reasoning_efforts)
      db.query("INSERT INTO model_reasoning_efforts (id, model_id, effort, display_name, upstream_value, sort_order, is_default) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(crypto.randomUUID(), modelId, effort.effort.trim(), effort.display_name.trim(), effort.upstream_value.trim(), effort.sort_order, effort.is_default ? 1 : 0);
  }
  if (input.metadata_source !== undefined || input.capabilities !== undefined || input.reasoning_efforts !== undefined)
    db.query("UPDATE models SET metadata_source = ? WHERE id = ?").run(JSON.stringify(mergedSource), modelId);
}

function seedMissingMetadata(modelId: string, input: ModelMetadataInput): void {
  const db = getDb();
  const model = db
    .query("SELECT context_window, max_output_tokens FROM models WHERE id = ?")
    .get(modelId) as { context_window: number | null; max_output_tokens: number | null };
  const capabilities = db
    .query("SELECT reasoning, tools, vision, audio_input, audio_output, video, image_generation, text_to_speech, video_generation, attachments, streaming, non_streaming FROM model_capabilities WHERE model_id = ?")
    .get(modelId) as Record<(typeof capabilityKeys)[number], number | null> | null;
  const seededCapabilities = input.capabilities
    ? Object.fromEntries(
        capabilityKeys.map((key) => [
          key,
          capabilities?.[key] == null ? input.capabilities?.[key] : undefined,
        ]),
      ) as Partial<ModelCapabilities>
    : undefined;
  const hasEfforts = Boolean(
    db.query("SELECT 1 FROM model_reasoning_efforts WHERE model_id = ? LIMIT 1").get(modelId),
  );
  saveMetadata(modelId, {
    context_window: model.context_window == null ? input.context_window : undefined,
    max_output_tokens: model.max_output_tokens == null ? input.max_output_tokens : undefined,
    capabilities: seededCapabilities,
    reasoning_efforts: hasEfforts ? undefined : input.reasoning_efforts,
  });
}

function refreshSyncedMetadata(modelId: string, input: ModelMetadataInput): void {
  const db = getDb();
  const existing = db.query("SELECT max_output_tokens_source FROM models WHERE id = ?").get(modelId) as { max_output_tokens_source: MaxOutputTokensSource };
  if (existing.max_output_tokens_source === "manual") {
    saveMetadata(modelId, { ...input, max_output_tokens: undefined });
    return;
  }
  saveMetadata(modelId, {
    ...input,
    max_output_tokens: input.max_output_tokens ?? undefined,
    max_output_tokens_source: input.max_output_tokens != null ? "api" : undefined,
  });
}

function resolveThinkOpeningTagMode(
  input: ModelMetadataInput,
  existingMode: ThinkOpeningTagMode = "off",
): ThinkOpeningTagMode {
  if (input.think_opening_tag_mode !== undefined)
    return input.think_opening_tag_mode;
  if (input.fix_missing_think_opening_tag === false) return "off";
  if (input.fix_missing_think_opening_tag === true)
    return existingMode === "force" ? "force" : "detect";
  return existingMode;
}

type ProviderJoinedModelRow = Model & {
  provider_name: string;
  provider_avatar: string | null;
  provider_base_url: string;
  provider_protocol: ProviderProtocol;
  provider_is_active: number;
};

/** Drops provider-only columns, hydrates the model, and attaches the resolved provider avatar. */
function mapModelsWithProvider(rows: ProviderJoinedModelRow[]): ModelWithProvider[] {
  return rows
    .filter((row) => !(row.provider_protocol === "antigravity" && isBlockedAntigravityModel(row.model_id)))
    .map(({ provider_base_url, provider_protocol, provider_avatar, provider_is_active, ...model }) => {
      const avatar = publicAvatar({
        id: model.provider_id ?? "",
        avatar: provider_avatar,
        protocol: provider_protocol,
        baseUrl: provider_base_url,
      });
      const hydrated = hydrate(model as Model)!;
      return {
        ...hydrated,
        provider_is_active,
        provider_avatar: avatar.avatar,
        provider_avatar_sources: avatar.sources,
        effective_billing_type: hydrated.effective_billing_type ?? "pay_as_you_go",
      } as ModelWithProvider;
    });
}

function hydrate(model: Model | null): Model | null {
  if (!model) return null;
  const db = getDb();
  const storedPricing = db
    .query("SELECT id, threshold_tokens, input_per_million, output_per_million, cache_read_per_million, cache_write_per_million FROM model_pricing_tiers WHERE model_id = ? ORDER BY threshold_tokens ASC")
    .all(model.id) as PricingTier[];
  const provider = db
    .query("SELECT protocol, name, base_url, billing_type FROM providers WHERE id = ?")
    .get(model.provider_id) as { protocol: ProviderProtocol; name: string; base_url: string; billing_type?: ProviderBillingType } | null;

  const rawBilling = model.billing_type as ModelBillingType | undefined;
  const effectiveBillingType: ProviderBillingType =
    rawBilling && rawBilling !== "inherit"
      ? (rawBilling as ProviderBillingType)
      : (provider?.billing_type ?? defaultBillingTypeForProvider(provider?.protocol ?? "openai", provider?.name, provider?.base_url));

  const isSubscriptionOrFree = effectiveBillingType === "subscription" || effectiveBillingType === "free";
  const allowLiteLLM = !isSubscriptionOrFree && Boolean(model.use_litellm_pricing) && !storedPricing.length;
  const externalPricing = allowLiteLLM && provider ? getLiteLLMPricing(provider.protocol, model.model_id, `${provider.name} ${provider.base_url}`) : null;
  const capabilities = db
    .query("SELECT reasoning, tools, vision, audio_input, audio_output, video, image_generation, text_to_speech, video_generation, attachments, streaming, non_streaming FROM model_capabilities WHERE model_id = ?")
    .get(model.id) as Record<(typeof capabilityKeys)[number], number | null> | null;
  const source = model.max_output_tokens_source ?? (model.is_manual ? "manual" : "api");
  let metadata_source: ModelMetadataSource | null = null;
  try {
    metadata_source = (model as Model & { metadata_source?: string | null }).metadata_source
      ? JSON.parse((model as Model & { metadata_source?: string | null }).metadata_source!) as ModelMetadataSource
      : null;
  } catch {
    metadata_source = null;
  }
  const resolvedModelType: ModelType = (model as any).model_type || "chat";
  const defaultModalities = MODEL_TYPE_INFO[resolvedModelType] ?? MODEL_TYPE_INFO.chat;
  const inputModalities: Modality[] = (() => {
    try {
      const parsed = (model as any).input_modalities ? JSON.parse((model as any).input_modalities) : null;
      if (Array.isArray(parsed) && parsed.length) return parsed;
    } catch {}
    return [...defaultModalities.defaultInputModalities];
  })();
  const outputModalities: Modality[] = (() => {
    try {
      const parsed = (model as any).output_modalities ? JSON.parse((model as any).output_modalities) : null;
      if (Array.isArray(parsed) && parsed.length) return parsed;
    } catch {}
    return [...defaultModalities.defaultOutputModalities];
  })();

  return {
    ...model,
    model_type: resolvedModelType,
    input_modalities: inputModalities,
    output_modalities: outputModalities,
    billing_type: model.billing_type ?? "inherit",
    effective_billing_type: effectiveBillingType,
    media_settings: (() => { try { return model.media_settings ? JSON.parse(model.media_settings as unknown as string) : {}; } catch { return {}; } })(),
    context_window: model.context_window ?? null,
    max_output_tokens: model.max_output_tokens,
    max_output_tokens_source: source,
    metadata_source,
    max_output_tokens_is_default: source === "auto",
    think_opening_tag_mode: model.think_opening_tag_mode,
    fix_missing_think_opening_tag: model.think_opening_tag_mode !== "off",
    capabilities: Object.fromEntries(
      capabilityKeys.map((key) => {
        const value = capabilities?.[key];
        return [key, value == null ? null : Boolean(value)];
      }),
    ) as ModelCapabilities,
    reasoning_efforts: (db.query("SELECT effort, display_name, upstream_value, sort_order, is_default FROM model_reasoning_efforts WHERE model_id = ? ORDER BY sort_order ASC, effort ASC").all(model.id) as Array<Omit<ReasoningEffort, "is_default"> & { is_default: number }>).map((effort) => ({ ...effort, is_default: Boolean(effort.is_default) })),
    pricing_tiers: storedPricing.length
      ? storedPricing
      : externalPricing?.billing_unit === "token" ? [{ threshold_tokens: 0, ...externalPricing }] : [],
    pricing_source: storedPricing.length ? "custom" : externalPricing ? "litellm" : null,
    catalog_pricing: externalPricing,
  };
}

export const modelService = {
  findByProviderAndModel(providerId: string, modelId: string): Model | null {
    const db = getDb();
    return hydrate(
      db
        .query("SELECT * FROM models WHERE provider_id = ? AND model_id = ?")
        .get(providerId, modelId) as Model | null,
    );
  },

  findByPublicId(providerId: string, publicId: string): Model | null {
    const db = getDb();
    const model = db.query("SELECT * FROM models WHERE provider_id = ? AND (pretty_id = ? OR (pretty_id IS NULL AND model_id = ?))").get(providerId, publicId, publicId) as Model | null;
    if (model) return hydrate(model);

    // Fallback for Antigravity effort variant IDs (e.g. claude-sonnet-5-5-high resolving to claude-sonnet-5-5)
    const parsedEffort = parseAntigravityModelEffort(publicId);
    if (parsedEffort) {
      const baseModel = db
        .query(
          "SELECT * FROM models WHERE provider_id = ? AND (pretty_id = ? OR (pretty_id IS NULL AND model_id = ?))",
        )
        .get(providerId, parsedEffort.baseId, parsedEffort.baseId) as Model | null;
      if (baseModel) return hydrate(baseModel);
    }

    return null;
  },

  generateUniquePrettyId(providerId: string, source: string): string {
    const base = generatePrettyId(source);
    const db = getDb();
    let candidate = base;
    let suffix = 2;
    while (db.query("SELECT 1 FROM models WHERE provider_id = ? AND pretty_id = ? LIMIT 1").get(providerId, candidate)) {
      candidate = `${base.slice(0, Math.max(1, 80 - String(suffix).length - 1))}-${suffix++}`;
    }
    return candidate;
  },

  findByProvider(providerId: string): Model[] {
    const db = getDb();
    return db
      .query(
        `SELECT m.* FROM models m
       JOIN providers p ON p.id = m.provider_id
       WHERE m.provider_id = ?
         AND NOT (p.protocol = 'antigravity' AND lower(m.model_id) IN ('chat_20706', 'chat_23310', 'tab_flash_lite_preview', 'tab_jump_flash_lite_preview', 'tab_flash_lite_previewtab_jump_flash_lite_preview'))
         AND NOT (p.protocol = 'antigravity' AND lower(m.model_id) LIKE 'gemini-%' AND lower(m.model_id) LIKE '%-flash-tiered')
       ORDER BY m.model_id ASC`,
      )
      .all(providerId)
      .map((model) => hydrate(model as Model)!) as Model[];
  },

  findAllActive(): Model[] {
    const db = getDb();
    return db
      .query(
        `SELECT m.* FROM models m
         JOIN providers p ON p.id = m.provider_id
         WHERE m.is_active = 1 AND p.is_active = 1
           AND NOT (p.protocol = 'antigravity' AND lower(m.model_id) IN ('chat_20706', 'chat_23310', 'tab_flash_lite_preview', 'tab_jump_flash_lite_preview', 'tab_flash_lite_previewtab_jump_flash_lite_preview'))
           AND NOT (p.protocol = 'antigravity' AND lower(m.model_id) LIKE 'gemini-%' AND lower(m.model_id) LIKE '%-flash-tiered')
         ORDER BY m.model_id ASC`,
      )
      .all()
      .map((model) => hydrate(model as Model)!) as Model[];
  },

  findAllActiveWithProvider(): ModelWithProvider[] {
    const db = getDb();
    return mapModelsWithProvider(
      db
        .query(
          `SELECT m.*, p.name as provider_name, p.avatar as provider_avatar,
                  p.base_url as provider_base_url, p.protocol as provider_protocol,
                  p.is_active as provider_is_active
           FROM models m JOIN providers p ON p.id = m.provider_id
           WHERE m.is_active = 1 AND p.is_active = 1
           ORDER BY p.name ASC, m.model_id ASC`,
        )
        .all() as ProviderJoinedModelRow[],
    );
  },

  findAllWithProvider(): ModelWithProvider[] {
    const db = getDb();
    return mapModelsWithProvider(
      db
        .query(
          `SELECT m.*, p.name as provider_name, p.avatar as provider_avatar,
                  p.base_url as provider_base_url, p.protocol as provider_protocol,
                  p.is_active as provider_is_active
           FROM models m JOIN providers p ON p.id = m.provider_id
           ORDER BY p.name COLLATE NOCASE ASC, m.model_id COLLATE NOCASE ASC`,
        )
        .all() as ProviderJoinedModelRow[],
    );
  },

  findById(id: string): Model | null {
    const db = getDb();
    return hydrate(
      db.query("SELECT * FROM models WHERE id = ?").get(id) as Model | null,
    );
  },

  findProviderProtocol(providerId: string): ProviderProtocol | null {
    const row = getDb().query("SELECT protocol FROM providers WHERE id = ?").get(providerId) as { protocol: ProviderProtocol } | null;
    return row?.protocol ?? null;
  },

  upsert(input: CreateModelInput): Model {
    const db = getDb();
    validateMetadata(input);
    const requestedPrettyId = validatePrettyId(input.pretty_id);
    const pricingTiers = input.pricing_tiers;
    const metadataInput: ModelMetadataInput = {
      ...input,
      ...(input.max_output_tokens != null
        ? { max_output_tokens_source: input.is_manual === 1 ? "manual" : "api" }
        : { max_output_tokens_source: "auto" }),
    };
    const existing = db
      .query("SELECT * FROM models WHERE provider_id = ? AND model_id = ?")
      .get(input.provider_id, input.model_id) as Model | null;

    const isFree = isFreeModel({ model_id: input.model_id, is_free: (input as any).is_free });
    const defaultBillingType = isFree ? "free" : "inherit";

    if (requestedPrettyId) {
      const duplicate = db.query("SELECT id FROM models WHERE provider_id = ? AND pretty_id = ? AND id != ?").get(input.provider_id, requestedPrettyId, existing?.id ?? "") as { id: string } | null;
      if (duplicate) throw new DuplicatePrettyModelIdError(requestedPrettyId);
    }
    if (existing) {
      db.transaction(() => {
        const syncingManualModel = Boolean(existing.is_manual && input.is_manual === 0);
        const prettyId = requestedPrettyId ?? existing.pretty_id;

        const displayName = syncingManualModel
          ? existing.display_name
          : input.display_name?.trim() || generateDisplayName(input.model_id);
         const resolvedMode = resolveThinkOpeningTagMode(
          input,
          existing.think_opening_tag_mode,
        );
        const resolvedBillingType = input.billing_type !== undefined
          ? input.billing_type
          : (isFree && existing.billing_type === "inherit" ? "free" : null);
        const resolvedLiteLLM = input.use_litellm_pricing !== undefined
          ? (input.use_litellm_pricing ? 1 : 0)
          : (isFree && existing.billing_type === "inherit" ? 0 : null);
        db.query("UPDATE models SET pretty_id = ?, display_name = ?, is_active = ?, think_opening_tag_mode = ?, fix_missing_think_opening_tag = ?, use_litellm_pricing = COALESCE(?, use_litellm_pricing), billing_type = COALESCE(?, billing_type), updated_at = datetime('now') WHERE id = ?").run(
          prettyId,
          displayName,
          syncingManualModel ? existing.is_active : input.is_active ?? existing.is_active,
          resolvedMode,
          resolvedMode !== "off" ? 1 : 0,
          resolvedLiteLLM,
          resolvedBillingType,
          existing.id,
        );
        const hasPricing = Boolean(
          db.query("SELECT 1 FROM model_pricing_tiers WHERE model_id = ? LIMIT 1").get(existing.id),
        );
        if (!syncingManualModel && (input.pricing_tiers || !hasPricing))
          savePricing(existing.id, pricingTiers);
        if (syncingManualModel) seedMissingMetadata(existing.id, metadataInput);
        else refreshSyncedMetadata(existing.id, metadataInput);
      })();
      return this.findById(existing.id)!;
    }

    const id = crypto.randomUUID();
    db.transaction(() => {
      const resolvedMode = resolveThinkOpeningTagMode(input);
      db.query(
        "INSERT INTO models (id, provider_id, model_id, pretty_id, display_name, fix_missing_think_opening_tag, think_opening_tag_mode, is_manual, is_active, use_litellm_pricing, billing_type, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))",
      ).run(
        id,
        input.provider_id,
        input.model_id,
        requestedPrettyId,
        input.display_name?.trim() || generateDisplayName(input.model_id),
        resolvedMode !== "off" ? 1 : 0,
        resolvedMode,
        input.is_manual ?? 0,
        input.is_active ?? 1,
        input.use_litellm_pricing === undefined ? (isFree ? 0 : 0) : (input.use_litellm_pricing ? 1 : 0),
        input.billing_type ?? defaultBillingType,
      );
      savePricing(id, pricingTiers);
      saveMetadata(id, metadataInput);
    })();
    return this.findById(id)!;
  },

  resetExisting(input: CreateModelInput): Model | null {
    const db = getDb();
    validateMetadata(input);
    const requestedPrettyId = validatePrettyId(input.pretty_id);
    const existing = db
      .query("SELECT * FROM models WHERE provider_id = ? AND model_id = ?")
      .get(input.provider_id, input.model_id) as Model | null;
    if (!existing) return null;
    if (requestedPrettyId) {
      const duplicate = db.query("SELECT id FROM models WHERE provider_id = ? AND pretty_id = ? AND id != ?").get(input.provider_id, requestedPrettyId, existing.id) as { id: string } | null;
      if (duplicate) throw new DuplicatePrettyModelIdError(requestedPrettyId);
    }
    const isFree = isFreeModel({ model_id: input.model_id, is_free: (input as any).is_free });
    const defaultBillingType = isFree ? "free" : null;
    const pricingTiers = input.pricing_tiers;
    db.transaction(() => {
      db.query(
        "UPDATE models SET pretty_id = ?, display_name = ?, is_manual = 0, is_active = ?, use_litellm_pricing = ?, billing_type = COALESCE(?, ?, billing_type), context_window = NULL, max_output_tokens = NULL, max_output_tokens_source = 'auto', media_settings = NULL, metadata_source = '{}', updated_at = datetime('now') WHERE id = ?",
      ).run(
        requestedPrettyId ?? existing.pretty_id,
        input.display_name?.trim() || generateDisplayName(input.model_id),
        input.is_active ?? existing.is_active,
        input.use_litellm_pricing === undefined ? (isFree ? 0 : existing.use_litellm_pricing) : (input.use_litellm_pricing ? 1 : 0),
        input.billing_type ?? null,
        defaultBillingType,
        existing.id,
      );
      db.query("DELETE FROM model_capabilities WHERE model_id = ?").run(existing.id);
      db.query("DELETE FROM model_reasoning_efforts WHERE model_id = ?").run(existing.id);
      savePricing(existing.id, pricingTiers ?? []);
      saveMetadata(existing.id, {
        model_type: input.model_type,
        input_modalities: input.input_modalities,
        output_modalities: input.output_modalities,
        context_window: input.context_window ?? null,
        max_output_tokens: input.max_output_tokens ?? null,
        capabilities: Object.fromEntries(
          capabilityKeys.map((key) => [key, input.capabilities?.[key] ?? null]),
        ) as ModelCapabilities,
        reasoning_efforts: input.reasoning_efforts ?? [],
        media_settings: input.media_settings ?? {},
      });
    })();
    return this.findById(existing.id);
  },

  create(input: CreateModelInput): Model {
    const existing = getDb()
      .query("SELECT id FROM models WHERE provider_id = ? AND model_id = ?")
      .get(input.provider_id, input.model_id) as { id: string } | null;
    if (existing) throw new DuplicateProviderModelError(input.model_id);
    return this.upsert(input);
  },

  toggleActive(id: string): Model | null {
    const db = getDb();
    const model = this.findById(id);
    if (!model) return null;
    const newActive = model.is_active ? 0 : 1;
    db.query("UPDATE models SET is_active = ?, updated_at = datetime('now') WHERE id = ?").run(newActive, id);
    return this.findById(id);
  },

  update(
    id: string,
    input: ModelMetadataInput & {
      model_id?: string;
      pretty_id?: string | null;
      display_name?: string | null;
      pricing_tiers?: PricingTier[];
      is_active?: boolean;
    },
  ): Model | null {
    const db = getDb();
    validateMetadata(input);
    const existing = this.findById(id);
    if (!existing) return null;
    const requestedPrettyId = input.pretty_id === undefined ? existing.pretty_id : validatePrettyId(input.pretty_id);
    if (requestedPrettyId) {
      const duplicate = db.query("SELECT id FROM models WHERE provider_id = ? AND pretty_id = ? AND id != ?").get(existing.provider_id, requestedPrettyId, id) as { id: string } | null;
      if (duplicate) throw new DuplicatePrettyModelIdError(requestedPrettyId);
    }

    const updates: string[] = [];
    const values: any[] = [];

    if (input.is_active !== undefined) {
      updates.push("is_active = ?");
      values.push(Number(input.is_active));
    }

    if (input.pretty_id !== undefined) {
      updates.push("pretty_id = ?");
      values.push(requestedPrettyId);
    }
    if (input.model_id !== undefined) {
      const duplicate = db
        .query(
          "SELECT id FROM models WHERE provider_id = ? AND model_id = ? AND id != ?",
        )
        .get(existing.provider_id, input.model_id, id) as { id: string } | null;
      if (duplicate) throw new DuplicateProviderModelError(input.model_id);
      updates.push("model_id = ?");
      values.push(input.model_id);
    }
    if (input.display_name !== undefined) {
      updates.push("display_name = ?");
      values.push(
        input.display_name?.trim() ||
          generateDisplayName(input.model_id ?? existing.model_id),
      );
    }
    if (input.use_litellm_pricing !== undefined) {
      updates.push("use_litellm_pricing = ?");
      values.push(input.use_litellm_pricing ? 1 : 0);
    }
    if (input.billing_type !== undefined) {
      updates.push("billing_type = ?");
      values.push(input.billing_type);
    }
    if (input.fix_missing_think_opening_tag !== undefined) {
      updates.push("fix_missing_think_opening_tag = ?");
      values.push(input.fix_missing_think_opening_tag ? 1 : 0);
    }
    const resolvedMode = resolveThinkOpeningTagMode(
      input,
      existing.think_opening_tag_mode,
    );
    if (
      input.think_opening_tag_mode !== undefined ||
      input.fix_missing_think_opening_tag !== undefined
    ) {
      updates.push("think_opening_tag_mode = ?");
      values.push(resolvedMode);
      updates.push("fix_missing_think_opening_tag = ?");
      values.push(resolvedMode !== "off" ? 1 : 0);
    }
    db.transaction(() => {
      savePricing(id, input.pricing_tiers);
      const source: ModelMetadataSource = {};
      const capabilitySources: Partial<Record<keyof Model["capabilities"], "manual">> = {};
      if (input.context_window !== undefined) source.context_window = "manual";
      if (input.max_output_tokens !== undefined) source.max_output_tokens = "manual";
      if (input.reasoning_efforts !== undefined) source.reasoning_efforts = "manual";
      if (input.capabilities) {
        for (const key of Object.keys(input.capabilities)) {
          if (input.capabilities[key as keyof Model["capabilities"]] !== undefined)
            capabilitySources[key as keyof Model["capabilities"]] = "manual";
        }
        if (Object.keys(capabilitySources).length) source.capabilities = capabilitySources;
      }
      saveMetadata(id, { ...input, ...(Object.keys(source).length ? { metadata_source: source } : {}) });
      if (updates.length) {
        values.push(id);
        db.query(`UPDATE models SET ${updates.join(", ")} WHERE id = ?`).run(...values);
      }
      db.query("UPDATE models SET updated_at = datetime('now') WHERE id = ?").run(id);
    })();

    return this.findById(id);
  },

  remove(id: string): boolean {
    const db = getDb();
    const result = db.query("DELETE FROM models WHERE id = ?").run(id);
    return result.changes > 0;
  },

  removeByProvider(providerId: string): number {
    const db = getDb();
    const result = db
      .query("DELETE FROM models WHERE provider_id = ?")
      .run(providerId);
    return result.changes;
  },
};
