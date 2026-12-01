export interface OpenRouterModel {
  id: string;
  canonical_slug?: string;
  name?: string;
  created?: number;
  description?: string;
  context_length?: number;
  architecture?: {
    modality?: string;
    input_modalities?: string[];
    output_modalities?: string[];
    tokenizer?: string;
    instruct_type?: string | null;
  };
  pricing?: Record<string, string | number | undefined>;
  top_provider?: {
    context_length?: number;
    max_completion_tokens?: number;
    is_moderated?: boolean;
  };
  per_request_limits?: Record<string, number> | null;
  supported_parameters?: string[];
  default_parameters?: Record<string, unknown>;
  supported_voices?: string[] | null;
  knowledge_cutoff?: string | null;
  expiration_date?: string | null;
  links?: Record<string, string>;
  endpoints?: string[];
  reasoning?: {
    mandatory?: boolean;
    default_enabled?: boolean;
    supported_efforts?: string[];
    default_effort?: string;
  };
  [key: string]: unknown;
}

export interface CatalogModel extends OpenRouterModel {
  model_type: string;
  input_modalities: string[];
  output_modalities: string[];
  capabilities: {
    reasoning: boolean;
    tools: boolean;
    vision: boolean;
    audio_input: boolean;
    audio_output: boolean;
    video: boolean;
    attachments: boolean;
    image_generation: boolean;
    text_to_speech: boolean;
    video_generation: boolean;
  };
  catalog_source: "openrouter";
  fetched_at: string;
}

export interface OpenRouterCatalog {
  source: string;
  fetched_at: string;
  model_count: number;
  models: CatalogModel[];
}
