import { describe, expect, test } from "bun:test";
import { matchOpenRouterCatalogModel } from "./openrouter-catalog";

const entries = [
  { id: "thinkingmachines/inkling-2-mini", canonical_slug: "thinkingmachines/inkling-2-mini-20261120" },
  { id: "other/inkling-2-mini" },
  { id: "provider/gpt-5.2" },
];

describe("OpenRouter catalog matching", () => {
  test("matches exact IDs and dated canonical slugs", () => {
    expect(matchOpenRouterCatalogModel("thinkingmachines/inkling-2-mini", entries)?.id).toBe("thinkingmachines/inkling-2-mini");
    expect(matchOpenRouterCatalogModel("thinkingmachines/inkling-2-mini-20261120", entries)?.id).toBe("thinkingmachines/inkling-2-mini");
  });

  test("strips OpenAI-compatible adapter prefixes before matching", () => {
    const models = [{ id: "anthropic/claude-haiku-5.5", canonical_slug: "anthropic/claude-haiku-5.5-20261007" }];
    expect(matchOpenRouterCatalogModel("openaicompatible(chatcompletions)/axt/claude-haiku-5.5", models)?.id)
      .toBe("anthropic/claude-haiku-5.5");
  });

  test("matches upstream IDs wrapped in known provider namespaces and free suffixes", () => {
    const models = [
      { id: "google/gemini-4-neon", canonical_slug: "google/gemini-4-neon-20261118" },
      { id: "tencent/hy4-flash", canonical_slug: "tencent/hy4-flash-20261116" },
    ];
    expect(matchOpenRouterCatalogModel("openaicompatible(chatcompletions)/googleantigravity/gemini-4-neon", models)?.id)
      .toBe("google/gemini-4-neon");
    expect(matchOpenRouterCatalogModel("openaicompatible(chatcompletions)/nousportal/tencent/hy4-flash:free", models)?.id)
      .toBe("tencent/hy4-flash");
  });

  test("matches arbitrary provider namespace before an OpenRouter model ID", () => {
    const models = [{ id: "anthropic/claude-haiku-5.5", canonical_slug: "anthropic/claude-haiku-5.5-20261007" }];
    expect(matchOpenRouterCatalogModel("openaicompatible(chatcompletions)/axt/claude-haiku-5.5", models)?.id)
      .toBe("anthropic/claude-haiku-5.5");
  });

  test("does not guess between ambiguous model-name matches", () => {
    expect(matchOpenRouterCatalogModel("unrelated/inkling-2-mini", entries)).toBeUndefined();
  });

  test("tolerates provider prefixes while requiring a distinctive suffix", () => {
    expect(matchOpenRouterCatalogModel("custom-provider/openai/gpt-5.2", entries)?.id).toBe("provider/gpt-5.2");
  });
});
