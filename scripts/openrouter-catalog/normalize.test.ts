import { describe, expect, test } from "bun:test";
import { normalizeModel } from "./normalize";

describe("OpenRouter model normalization", () => {
  test("preserves source details and identifies multimodal text chat capabilities", () => {
    const model = normalizeModel({
      id: "thinkingmachines/inkling-2-mini",
      name: "Thinking Machines: Inkling 2 Mini",
      description: "A useful description",
      context_length: 1_048_576,
      architecture: { modality: "text+image->text", input_modalities: ["text", "image"], output_modalities: ["text"] },
      supported_parameters: ["reasoning_effort", "tools"],
      reasoning: { default_enabled: true, supported_efforts: ["high", "low"] },
    }, "2026-01-01T00:00:00.000Z");

    expect(model.model_type).toBe("chat");
    expect(model.input_modalities).toEqual(["text", "image"]);
    expect(model.output_modalities).toEqual(["text"]);
    expect(model.capabilities).toMatchObject({ vision: true, reasoning: true, tools: true });
    expect(model.context_length).toBe(1_048_576);
    expect(model.reasoning?.supported_efforts).toEqual(["high", "low"]);
  });

  test("classifies dedicated modalities", () => {
    const model = normalizeModel({ id: "demo/embedding", architecture: { modality: "text->embedding", input_modalities: ["text"], output_modalities: ["embedding"] } }, "now");
    expect(model.model_type).toBe("embedding");
  });
});
