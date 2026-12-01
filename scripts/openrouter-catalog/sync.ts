import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { normalizeModel } from "./normalize";
import type { OpenRouterCatalog, OpenRouterModel } from "./types";

const endpoint = "https://openrouter.ai/api/v1/models";
const output = resolve(process.env.OPENROUTER_CATALOG_PATH ?? "data/openrouter-models.json");

export async function syncOpenRouterCatalog(): Promise<OpenRouterCatalog> {
  const response = await fetch(endpoint, {
    headers: { Accept: "application/json", "User-Agent": "SaturnRouter-model-catalog/1.0" },
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`OpenRouter catalog request failed: HTTP ${response.status}`);
  const payload: unknown = await response.json();
  if (!payload || typeof payload !== "object" || !Array.isArray((payload as { data?: unknown }).data)) {
    throw new Error("OpenRouter returned an unexpected model catalog format");
  }
  const rows = (payload as { data: OpenRouterModel[] }).data;
  if (!rows.length || rows.some((model) => !model || typeof model.id !== "string")) {
    throw new Error("OpenRouter returned an empty or invalid model catalog; existing data was not changed");
  }
  const fetchedAt = new Date().toISOString();
  const catalog: OpenRouterCatalog = {
    source: endpoint,
    fetched_at: fetchedAt,
    model_count: rows.length,
    models: rows.map((model) => normalizeModel(model, fetchedAt)),
  };
  await mkdir(dirname(output), { recursive: true });
  const temporary = `${output}.tmp`;
  await writeFile(temporary, `${JSON.stringify(catalog, null, 2)}\n`, "utf8");
  await rename(temporary, output);
  return catalog;
}

if (import.meta.main) {
  try {
    const catalog = await syncOpenRouterCatalog();
    console.log(`Saved ${catalog.model_count} OpenRouter models to ${output}`);
  } catch (error) {
    console.error(`OpenRouter catalog sync failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
