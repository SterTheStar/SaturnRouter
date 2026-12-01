import type { CatalogModel, OpenRouterModel } from "./types";

type Type = CatalogModel["model_type"];

function normalizedType(model: OpenRouterModel, inputs: string[], outputs: string[]): Type {
  const id = model.id.toLowerCase();
  const modality = model.architecture?.modality?.toLowerCase() ?? "";
  if (outputs.includes("embedding") || modality.includes("embedding")) return "embedding";
  if (outputs.includes("video") || modality.endsWith("->video") || /video[-_ ]?(gen|generation)/.test(id)) return "video";
  if (outputs.includes("audio") || /text[-_ ]?to[-_ ]?speech|\btts\b/.test(id)) return "tts";
  if (inputs.includes("audio") && outputs.includes("text") && /whisper|transcri|speech[-_ ]?to[-_ ]?text|\bstt\b/.test(id)) return "stt";
  if (outputs.includes("image") || modality.endsWith("->image") || /image[-_ ]?(gen|generation)/.test(id)) return "image";
  if (/\bjev(?:[-_ ]?\d.*)?\b|systemone|system[-_ ]?1|[-_ ]decision(?:[-_ ]?\d)?\b/.test(id)) return "systemone";
  return "chat";
}

export function normalizeModel(model: OpenRouterModel, fetchedAt: string): CatalogModel {
  const inputs = model.architecture?.input_modalities ?? [];
  const outputs = model.architecture?.output_modalities ?? [];
  const params = new Set(model.supported_parameters ?? []);
  const type = normalizedType(model, inputs, outputs);
  const inputModalities = inputs.length ? inputs : ["text"];
  const outputModalities = outputs.length ? outputs : ["text"];
  const reasoning = Boolean(model.reasoning?.mandatory || model.reasoning?.default_enabled || params.has("reasoning") || params.has("reasoning_effort") || params.has("include_reasoning"));
  const tools = params.has("tools") || params.has("tool_choice") || params.has("function_call");
  return {
    ...model,
    model_type: type,
    input_modalities: inputModalities,
    output_modalities: outputModalities,
    capabilities: {
      reasoning,
      tools,
      vision: inputModalities.includes("image"),
      audio_input: inputModalities.includes("audio"),
      audio_output: outputModalities.includes("audio"),
      video: inputModalities.includes("video"),
      attachments: inputModalities.includes("file"),
      image_generation: type === "image",
      text_to_speech: type === "tts",
      video_generation: type === "video",
    },
    catalog_source: "openrouter",
    fetched_at: fetchedAt,
  };
}
