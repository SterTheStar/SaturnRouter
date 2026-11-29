import type { ModelCapabilities, ModelType } from "../types";

export type ModelCategory = "chat" | "image" | "tts" | "stt" | "video" | "embedding" | "systemone";

export type CategorizedModel = {
  model_id?: string;
  id?: string;
  display_name?: string | null;
  /** Canonical Saturn model type. Capabilities and modalities are separate metadata. */
  model_type?: ModelType;
  input_modalities?: string[];
  output_modalities?: string[];
  capabilities?: Partial<ModelCapabilities>;
  media_settings?: unknown;
};

const modelCategoriesSet = new Set<ModelCategory>([
  "chat",
  "image",
  "tts",
  "stt",
  "video",
  "embedding",
  "systemone",
]);

const categoryInfo: Record<ModelCategory, { label: string; shortLabel: string }> = {
  chat: { label: "Chat & LLM", shortLabel: "Chat" },
  image: { label: "Image Generation", shortLabel: "Image" },
  tts: { label: "Text to speech", shortLabel: "TTS" },
  stt: { label: "Speech to text", shortLabel: "STT" },
  video: { label: "Video Generation", shortLabel: "Video" },
  embedding: { label: "Text Embedding", shortLabel: "Embedding" },
  systemone: { label: "SystemOne Decision", shortLabel: "System1" },
};

const imagePattern = /(?:[-_ ]image[-_ ]|\bimage[-_ ]?(?:gen|generation|create|edit|variation|\d)|text[-_ ]?to[-_ ]?image|t2i|dall[-_ ]?e|gpt[-_ ]?image|\bimagen(?:[-_ ]?\d)?\b|\bflux\b|stable[-_ ]?diffusion|sdxl|sd[-_ ]?3|ideogram|recraft|midjourney|bria|aura[-_ ]?flow)/i;
const ttsPattern = /(?:text[-_ ]?to[-_ ]?speech|\btts\b|speech[-_ ]?(?:generation|synthesis)|voice[-_ ]?(?:gen|generation)|voxtral(?:[-_ ]?.*)?tts|eleven(?:labs)?|cartesia|playht|kokoro|chatterbox)/i;
const sttPattern = /(?:speech[-_ ]?to[-_ ]?text|\bstt\b|audio[-_ ]?(?:transcription|transcribe)|audio[-_ ]?translation|\bwhisper\b|\bnova[-_ ]?2\b)/i;
const videoPattern = /(?:[-_ ]video[-_ ]|\bvideo[-_ ]?(?:gen|generation|create|\d)|text[-_ ]?to[-_ ]?video|t2v|image[-_ ]?to[-_ ]?video|i2v|\bsora\b|\bveo\b|runway|kling|seedance|hailuo|wan[-_ ]?video|luma|cogvideo|pika|gen-3|hunyuan[-_ ]?video)/i;
const embeddingPattern = /(?:text[-_ ]?embedding|dense[-_ ]?vector|\bembedding\b|\bembeddings\b|\bbge\b|\bvoyage\b|nomic[-_ ]?embed|cohere[-_ ]?embed)/i;
const systemOnePattern = /\b(?:jev(?:[-_ ]?\d.*)?|systemone|system[-_ ]?1)\b|(?:[-_ ]decision(?:[-_ ]?\d)?)\b/i;

function isModelCategory(value: unknown): value is ModelCategory {
  return typeof value === "string" && modelCategoriesSet.has(value as ModelCategory);
}

function hasModality(modalities: string[] | undefined, modality: string): boolean {
  return Boolean(modalities?.some((item) => item.toLowerCase() === modality));
}

/**
 * Categories used by administrative filters and previews.
 *
 * `model_type` is the canonical primary type, but it is not a replacement for
 * capabilities: a chat model can also generate images, and explicit `false`
 * capability flags make a declared media type unusable.
 */
export function modelCategories(model: CategorizedModel): ModelCategory[] {
  const capabilities = model.capabilities ?? {};
  const result = new Set<ModelCategory>();

  if (isModelCategory(model.model_type)) result.add(model.model_type);

  if (capabilities.image_generation === true) result.add("image");
  if (capabilities.text_to_speech === true) result.add("tts");
  if (capabilities.video_generation === true) result.add("video");

  if (capabilities.image_generation === false) result.delete("image");
  if (capabilities.text_to_speech === false) result.delete("tts");
  if (capabilities.video_generation === false) result.delete("video");

  // Output modalities provide a fallback only when no canonical type exists.
  // Explicit capabilities always win.
  if (model.model_type) return [...result];
  if (hasModality(model.output_modalities, "embedding")) result.add("embedding");
  if (hasModality(model.output_modalities, "image") && capabilities.image_generation !== false) result.add("image");
  if (hasModality(model.output_modalities, "video") && capabilities.video_generation !== false) result.add("video");
  if (model.output_modalities?.length === 1 && hasModality(model.output_modalities, "audio") && capabilities.text_to_speech !== false) result.add("tts");

  if (result.size) return [...result];

  const identity = `${model.model_id ?? model.id ?? ""} ${model.display_name ?? ""}`.toLowerCase();
  const isChatModel = capabilities.reasoning === true || capabilities.tools === true || capabilities.streaming === true;
  const systemone = systemOnePattern.test(identity);
  if (systemone) return ["systemone"];

  const image = capabilities.image_generation === true || (capabilities.image_generation !== false && !isChatModel && imagePattern.test(identity));
  const tts = capabilities.text_to_speech === true || (capabilities.text_to_speech !== false && !isChatModel && ttsPattern.test(identity));
  const video = capabilities.video_generation === true || (capabilities.video_generation !== false && !isChatModel && videoPattern.test(identity));
  const stt = !isChatModel && sttPattern.test(identity);
  const embedding = !isChatModel && embeddingPattern.test(identity);

  const fallback = new Set<ModelCategory>();
  if (image) fallback.add("image");
  if (tts) fallback.add("tts");
  if (video) fallback.add("video");
  if (stt) fallback.add("stt");
  if (embedding) fallback.add("embedding");
  if (!fallback.size || isChatModel || capabilities.vision === true) fallback.add("chat");

  return [...fallback];
}

export function modelCategoryLabel(category: ModelCategory) {
  return categoryInfo[category]?.label ?? category;
}

export function modelCategoryBadge(category: ModelCategory) {
  return categoryInfo[category]?.shortLabel ?? category;
}
