import type { ModelWithProvider } from "../types";
import { isFreeModelId, modelDisplayId, modelPublicId } from "./model-id";

export type ModelPickerGrouping = "provider" | "none";

export type ModelPickerGroup = {
  /** Stable key for React and for the rail/group jump targets. */
  id: string;
  label: string;
  kind: "featured" | "provider";
  models: ModelWithProvider[];
  /** Index of the first row of this group in the flattened row list. */
  offset: number;
};

export const COMPOUND_PROVIDER_LABEL = "Compound models";
export const FEATURED_GROUP_LABEL = "Featured";

/** The provider bucket a model belongs to in the picker. */
export function modelProviderLabel(model: ModelWithProvider): string {
  return model.model_pool ? COMPOUND_PROVIDER_LABEL : model.provider_name;
}

/** Primary label for a model row: display name, falling back to the id. */
export function modelPickerTitle(model: ModelWithProvider): string {
  return model.display_name || modelDisplayId(model);
}

/** Free models get the green "Free" badge in the picker. */
export function isFreeModel(model: ModelWithProvider): boolean {
  if (model.effective_billing_type === "free" || model.billing_type === "free") return true;
  return isFreeModelId(modelDisplayId(model)) || isFreeModelId(model.display_name ?? "");
}

function searchableText(model: ModelWithProvider): string {
  return [
    model.provider_name,
    model.display_name ?? "",
    modelDisplayId(model),
    modelPublicId(model),
    ...(model.members ?? []).flatMap((member) => [member.provider_name, member.display_name ?? ""]),
  ]
    .join(" ")
    .toLowerCase();
}

export function matchesModelQuery(model: ModelWithProvider, query: string): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return true;
  return normalized.split(/\s+/).every((term) => searchableText(model).includes(term));
}

/**
 * Builds the ordered groups rendered by the picker: an optional featured
 * group (favorites) followed by either one flat list or one group per
 * provider, preserving catalog order.
 */
export function buildModelGroups({
  models,
  query,
  grouping,
  favoriteIds,
}: {
  models: ModelWithProvider[];
  query: string;
  grouping: ModelPickerGrouping;
  favoriteIds: string[];
}): ModelPickerGroup[] {
  const visible = models.filter((model) => matchesModelQuery(model, query));
  const groups: Omit<ModelPickerGroup, "offset">[] = [];

  if (grouping === "provider" && favoriteIds.length > 0) {
    const byPublicId = new Map(visible.map((model) => [modelPublicId(model), model]));
    const featured = favoriteIds
      .map((id) => byPublicId.get(id))
      .filter((model): model is ModelWithProvider => Boolean(model));
    if (featured.length > 0) {
      groups.push({ id: "featured", label: FEATURED_GROUP_LABEL, kind: "featured", models: featured });
    }
  }

  if (grouping === "none") {
    groups.push({ id: "all", label: "All models", kind: "provider", models: visible });
  } else {
    const grouped = new Map<string, ModelWithProvider[]>();
    for (const model of visible) {
      const provider = modelProviderLabel(model);
      const bucket = grouped.get(provider);
      if (bucket) bucket.push(model);
      else grouped.set(provider, [model]);
    }
    for (const [provider, providerModels] of grouped) {
      groups.push({ id: `provider:${provider}`, label: provider, kind: "provider", models: providerModels });
    }
  }

  let offset = 0;
  return groups.map((group) => {
    const withOffset = { ...group, offset };
    offset += group.models.length;
    return withOffset;
  });
}

/** "1M", "128K", "512" — compact context/output counts. */
export function formatTokenCount(value: number | null | undefined): string {
  if (value == null || value <= 0) return "—";
  if (value >= 1_000_000) {
    const millions = value / 1_000_000;
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`;
  }
  if (value >= 1_000) {
    const thousands = value / 1_000;
    return `${Number.isInteger(thousands) ? thousands : thousands.toFixed(1)}K`;
  }
  return value.toLocaleString();
}

/** Human labels for every capability enabled on the model. */
export function modelCapabilityLabels(model: ModelWithProvider): string[] {
  return Object.entries(model.capabilities)
    .filter(([, enabled]) => enabled === true)
    .map(([capability]) => capability.replaceAll("_", " ").replace("non streaming", "non-streaming"));
}
