import type { ModelMetadataInput, ModelCapabilities, ReasoningEffort } from "./model.service";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const CATALOG_PATH = new URL("../../data/openrouter-models.json", import.meta.url);
let catalogEntries: Record<string, any>[] = [];
let loading: Promise<void> | undefined;

function normalizedId(value: string): string {
  return value.trim().toLowerCase()
    .replace(/^models\//, "")
    // Some OpenAI-compatible providers prepend their adapter/protocol name to IDs.
    .replace(/^[a-z0-9_-]+\([^)]*\)\//, "")
    .replace(/:free$/, "")
    .replace(/\s+/g, "");
}

async function loadCatalog(): Promise<void> {
  if (!loading) loading = (async () => {
    try {
      const parsed = JSON.parse(await readFile(fileURLToPath(CATALOG_PATH), "utf8")) as { models?: Record<string, any>[] };
      catalogEntries = [...new Map((parsed.models ?? []).filter((model) => typeof model.id === "string").map((model) => [model.id, model])).values()];
    } catch { /* Optional local enrichment catalog. */ }
  })();
  await loading;
}

function tokens(value: string): string[] {
  return normalizedId(value).split(/[/:._-]+/).filter(Boolean);
}

export function matchOpenRouterCatalogModel(modelId: string, entries: Record<string, any>[]): Record<string, any> | undefined {
  const requested = normalizedId(modelId);
  const requestedVariants = [requested, requested.split("/").slice(1).join("/")];
  const exact = entries.find((model) => [model.id, model.canonical_slug, model.slug, model.alias_target?.slug]
    .some((key) => typeof key === "string" && requestedVariants.includes(normalizedId(key))));
  if (exact) return exact;
  const needle = tokens(modelId);
  if (!needle.length) return undefined;
  const grouped = new Map<string, { score: number; model: Record<string, any> }>();
  for (const model of entries) {
    const candidate = tokens(model.id ?? "");
    const canonical = tokens(model.canonical_slug ?? "");
    // Match model-name suffixes only when distinctive tokens overlap; do not use a raw
    // substring because names such as "mini" or "pro" create many false positives.
    const suffixOverlap = (a: string[], b: string[]) => {
      let common = 0;
      for (let i = 1; i <= Math.min(a.length, b.length); i++) { if (a[a.length - i] !== b[b.length - i]) break; common++; }
      return common;
    };
    const common = Math.max(
      suffixOverlap(needle, candidate), suffixOverlap(needle, canonical),
      suffixOverlap(tokens(requested), candidate), suffixOverlap(tokens(requested), canonical),
    );
    const distinctive = needle.filter((part) => part.length >= 3).length;
    if (!distinctive || common < Math.min(2, distinctive)) continue;
    const score = common / Math.max(1, Math.min(tokens(requested).length, candidate.length));
    // OpenRouter can publish aliases/batch variants with the same canonical model.
    // Treat those as one candidate, preferring the non-batch model record.
    const group = normalizedId(model.canonical_slug ?? model.id ?? "");
    const previous = grouped.get(group);
    if (!previous || score > previous.score || (score === previous.score && String(previous.model.id).includes(":batch") && !String(model.id).includes(":batch"))) {
      grouped.set(group, { score, model });
    }
  }
  const ranked = [...grouped.values()].sort((a, b) => b.score - a.score);
  const best = ranked[0];
  const nextScore = ranked[1]?.score ?? 0;
  return best && best.score >= 0.62 && best.score - nextScore >= 0.12 ? best.model : undefined;
}

export async function getOpenRouterCatalogMetadata(modelId: string): Promise<ModelMetadataInput | undefined> {
  await loadCatalog();
  const model = matchOpenRouterCatalogModel(modelId, catalogEntries);
  if (!model) return undefined;
  const capabilities = model.capabilities as Partial<ModelCapabilities> | undefined;
  const efforts = model.reasoning?.supported_efforts;
  const reasoningEfforts: ReasoningEffort[] | undefined = Array.isArray(efforts) ? efforts.map((effort: string, sort_order: number) => ({
    effort, display_name: effort.toLowerCase() === "xhigh" ? "XHigh" : effort[0].toUpperCase() + effort.slice(1),
    upstream_value: effort, sort_order, is_default: effort === model.reasoning?.default_effort,
  })) : undefined;
  const maxOutput = model.top_provider?.max_completion_tokens;
  return {
    model_type: model.model_type,
    input_modalities: model.input_modalities,
    output_modalities: model.output_modalities,
    context_window: model.context_length ?? undefined,
    max_output_tokens: typeof maxOutput === "number" ? maxOutput : undefined,
    capabilities,
    reasoning_efforts: reasoningEfforts,
    catalog_source: model.catalog_source ?? "openrouter",
  };
}
