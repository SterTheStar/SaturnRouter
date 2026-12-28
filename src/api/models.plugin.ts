import { Elysia, t } from "elysia";
import {
  DuplicateProviderModelError,
  DuplicatePrettyModelIdError,
  InvalidModelMetadataError,
  type ModelMetadataInput,
  modelService,
} from "../services/model.service";
import { providerService } from "../services/provider.service";
import { createOpenAIClient, openAIEndpoint } from "../clients/openai";
import {
  createAnthropicMessage,
  toOpenAICompletion,
} from "../clients/anthropic";
import { codexModels, codexTest } from "../integrations/codex";
import { credentialService, fallbackCredentialMode } from "../services/credential.service";
import {
  antigravityModels,
  antigravityTest,
  isBlockedAntigravityModel,
} from "../integrations/antigravity";
import { logger } from "../logger";
import { generateDisplayName } from "../services/model-name";
import { freebuffModels, freebuffResponses } from "../integrations/freebuff";
import { openfreeModels, openfreeResponses } from "../integrations/openfree";
import { claudeAgentModels, claudeAgentTest } from "../integrations/claude-agent";
import { qwenModels, qwenResponses } from "../integrations/qwen";
import { atomesusModels, atomesusTest } from "../integrations/atomesus";
import { conolModels, conolResponses } from "../integrations/conol";
import { perchModels, perchTest } from "../integrations/perch";
import {
  chatgptModels,
  chatgptTest,
} from "../integrations/chatgpt";
import { parseRawModelMetadata, resolveModelMetadata, applyLiteLLMMetadata } from "../services/model-metadata";
import { assertSafeRemoteUrl } from "../services/ssrf";
import { anthropicEndpoint } from "../clients/anthropic";
import { healthService } from "../services/health.service";
import { serializeModel, serializeModelWithProvider } from "./serializers";
import { modelPoolService } from "../services/model-pool.service";
import { getDb } from "../db/connection";
import { convertResponse } from "../sdk/protocol-converter";
import { upstreamProviderHeaders } from "../services/provider-headers";
import { getLiteLLMPricing, refreshLiteLLMPricing, getLiteLLMModelInfo } from "../services/litellm-pricing";
import { deepaiModels, deepaiTest } from "../integrations/deepai";
import { geminiWebModels, geminiWebTest } from "../integrations/gemini-web";
import { devecoModels, devecoTest } from "../integrations/deveco/client";
import { junieModels, junieTest } from "../integrations/junie";
import { ccodeModels, ccodeTest } from "../integrations/ccode";
import { capyModels, capyTest } from "../integrations/capy";
import { isFreeModel } from "../services/model-billing.helper";
import { isMediaOnlyModel, testMediaModel } from "../services/media-test.service";

const nullableBoolean = t.Union([t.Boolean(), t.Null()]);
const capabilitiesSchema = t.Object({
  reasoning: nullableBoolean,
  tools: nullableBoolean,
  vision: nullableBoolean,
  audio_input: nullableBoolean,
  audio_output: nullableBoolean,
  video: nullableBoolean,
  image_generation: nullableBoolean,
  text_to_speech: nullableBoolean,
  video_generation: nullableBoolean,
  attachments: nullableBoolean,
  streaming: nullableBoolean,
  non_streaming: nullableBoolean,
});
const reasoningEffortsSchema = t.Array(
  t.Object({
    effort: t.String({ minLength: 1 }),
    display_name: t.String({ minLength: 1 }),
    upstream_value: t.String({ minLength: 1 }),
    sort_order: t.Integer(),
    is_default: t.Boolean(),
  }),
);
const mediaSettingsSchema = t.Object({
  image: t.Optional(t.Object({ size: t.Optional(t.String({ maxLength: 100 })), quality: t.Optional(t.String({ maxLength: 100 })), output_format: t.Optional(t.String({ maxLength: 100 })) })),
  text_to_speech: t.Optional(t.Object({ voice: t.Optional(t.String({ maxLength: 100 })), response_format: t.Optional(t.String({ maxLength: 100 })), speed: t.Optional(t.Number({ exclusiveMinimum: 0 })) })),
  video: t.Optional(t.Object({ size: t.Optional(t.String({ maxLength: 100 })), seconds: t.Optional(t.Number({ exclusiveMinimum: 0 })) })),
});
const modelTypeSchema = t.Union([
  t.Literal("chat"),
  t.Literal("image"),
  t.Literal("tts"),
  t.Literal("stt"),
  t.Literal("video"),
  t.Literal("embedding"),
  t.Literal("systemone"),
]);

export const parseGenericModelMetadata = parseRawModelMetadata;

function publicModel(model: any) {
  if (model.model_pool) return model;
  return "provider_name" in model
    ? serializeModelWithProvider(model)
    : serializeModel(model);
}

async function freebuffTest(
  model: string,
  credential: { id: string; secret?: string | null },
  endpoint: string,
) {
  const response = await freebuffResponses(
    {
      model,
      messages: [{ role: "user", content: "Say 'ok' and nothing else." }],
      max_tokens: 10,
      stream: false,
    },
    model,
    credential,
    endpoint,
  );
  if (!response.ok) {
    throw new Error(`Freebuff test failed (${response.status})`);
  }
  return response.json();
}

async function openfreeTest(model: string, credential: { id: string; secret?: string | null }) {
  const response = await openfreeResponses({
    model,
    messages: [{ role: "user", content: "Say 'ok' and nothing else." }],
    max_tokens: 10,
    stream: false,
  }, model, undefined, credential);
  return response.json();
}

async function conolTest(
  model: string,
  credential: { id: string; secret?: string | null; account_id?: string | null },
  endpoint: string,
) {
  const result = await conolResponses({ messages: [{ role: "user", content: "Say 'ok' and nothing else." }], stream: false }, model, credential, endpoint);
  return result instanceof Response ? result.json() : result;
}

async function qwenTest(
  model: string,
  credential: { id: string; secret?: string | null },
  endpoint: string,
) {
  const response = await qwenResponses(
    {
      model,
      messages: [{ role: "user", content: "Say 'ok' and nothing else." }],
      max_tokens: 10,
      stream: false,
    },
    model,
    credential,
    endpoint,
  );
  if (!response.ok) {
    throw new Error(`Qwen test failed (${response.status})`);
  }
  return response.json();
}

export const modelsPlugin = (app: Elysia) =>
  app
    .get("/api/models", () => {
      const hiddenMembers = modelPoolService.memberModelIdsHiddenFromCatalog();
      return [
        ...modelService.findAllActiveWithProvider()
          .filter((model) => !hiddenMembers.has(model.id))
          .map(publicModel),
        ...modelPoolService.publicModels(),
      ];
    })
    .get("/api/providers/:id/models", ({ params: { id }, set }) => {
      const provider = providerService.findById(id);
      if (!provider) {
        set.status = 404;
        return { error: "Provider not found" };
      }
      return modelService.findByProvider(id).map(publicModel);
    })
    .post(
      "/api/providers/:id/models",
      ({ params: { id }, body, set }) => {
        const provider = providerService.findById(id);
        if (!provider) {
          set.status = 404;
          return { error: "Provider not found" };
        }
        if (
          provider.protocol === "antigravity" &&
          isBlockedAntigravityModel(body.model_id)
        ) {
          set.status = 400;
          return { error: "This model is blocked for Antigravity" };
        }
        try {
          // Anything the admin leaves unset is recovered from the LiteLLM
          // catalog (tagged accordingly); explicit input always wins.
          const liteLLMHint = `${provider.name} ${provider.base_url}`;
          const enriched = applyLiteLLMMetadata({
            context_window: body.context_window,
            max_output_tokens: body.max_output_tokens,
            capabilities: body.capabilities,
            reasoning_efforts: body.reasoning_efforts,
          }, getLiteLLMModelInfo(provider.protocol, body.model_id, liteLLMHint), "manual");
          const isFree = isFreeModel({ model_id: body.model_id });
          const model = modelService.create({
            provider_id: id,
            model_id: body.model_id,
            pretty_id: body.pretty_id,
            display_name: body.display_name || generateDisplayName(body.model_id),
            model_type: body.model_type ?? enriched.model_type,
            pricing_tiers: isFree && !body.pricing_tiers?.length ? [] : body.pricing_tiers,
            use_litellm_pricing: isFree && body.use_litellm_pricing === undefined ? false : body.use_litellm_pricing,
            billing_type: body.billing_type && body.billing_type !== "inherit" ? body.billing_type : (isFree ? "free" : (body.billing_type ?? "inherit")),
            context_window: enriched.context_window,
            max_output_tokens: enriched.max_output_tokens,
            fix_missing_think_opening_tag: body.fix_missing_think_opening_tag,
            think_opening_tag_mode: body.think_opening_tag_mode,
            capabilities: enriched.capabilities,
            reasoning_efforts: enriched.reasoning_efforts,
            metadata_source: enriched.metadata_source,
            media_settings: body.media_settings,
            is_manual: 1,
          });
          return publicModel(model);
        } catch (error) {
          if (error instanceof DuplicatePrettyModelIdError) {
            set.status = 409;
            return { error: "Duplicate public model ID", message: error.message, pretty_id: error.prettyId };
          }
          if (error instanceof DuplicateProviderModelError) {
            set.status = 409;
            return { error: "Duplicate model", message: error.message, model_id: error.modelId };
          }
          if (error instanceof InvalidModelMetadataError) {
            set.status = 400;
            return { error: "Invalid model metadata", message: error.message };
          }
          throw error;
        }
      },
      {
        body: t.Object({
          model_id: t.String({ minLength: 1 }),
          pretty_id: t.Optional(t.Union([t.String({ minLength: 1, maxLength: 80 }), t.Null()])),
          display_name: t.Optional(t.String()),
          model_type: t.Optional(modelTypeSchema),
          context_window: t.Optional(t.Union([t.Integer({ minimum: 1 }), t.Null()])),
          max_output_tokens: t.Optional(t.Union([t.Integer({ minimum: 1 }), t.Null()])),
          max_output_tokens_source: t.Optional(t.Union([t.Literal("auto"), t.Literal("api"), t.Literal("manual")])),
          think_opening_tag_mode: t.Optional(t.Union([t.Literal("off"), t.Literal("detect"), t.Literal("force")])),
          fix_missing_think_opening_tag: t.Optional(t.Boolean()),
          capabilities: t.Optional(capabilitiesSchema),
          reasoning_efforts: t.Optional(reasoningEffortsSchema),
          media_settings: t.Optional(mediaSettingsSchema),
          pricing_tiers: t.Optional(
            t.Array(
              t.Object({
                threshold_tokens: t.Number({ minimum: 0 }),
                input_per_million: t.Number({ minimum: 0 }),
                output_per_million: t.Number({ minimum: 0 }),
                cache_read_per_million: t.Number({ minimum: 0 }),
                cache_write_per_million: t.Number({ minimum: 0 }),
              }),
            ),
          ),
          use_litellm_pricing: t.Optional(t.Boolean()),
          billing_type: t.Optional(t.Union([t.Literal("inherit"), t.Literal("subscription"), t.Literal("pay_as_you_go"), t.Literal("free")])),
        }),
      },
    )
    .post(
      "/api/providers/:id/sync",
      async ({ params: { id }, query, body, set }) => {
        const provider = providerService.findById(id);
        if (!provider) {
          set.status = 404;
          return { error: "Provider not found" };
        }

        const requestedIds = body?.model_ids;
        const liteLLMHint = `${provider.name} ${provider.base_url}`;
        // Recovers declared limits/capabilities from the public LiteLLM catalog
        // for anything the provider does not declare. Provider-declared values
        // always win; LiteLLM output is tagged in metadata_source.
        const enrichWithLiteLLM = <T extends Record<string, unknown>>(input: T): T =>
          typeof input.model_id === "string"
            ? (applyLiteLLMMetadata(input as any, getLiteLLMModelInfo(provider.protocol, input.model_id, liteLLMHint)) as any)
            : input;
        const freeOnly = body?.free_only === true || query.free_only === true;
        const existingOnly = query.existing_only === true;
        const resetExisting = body?.reset_existing === true || query.reset_existing === true;
        const isSubscriptionOrFreeProvider = provider.billing_type === "subscription" || provider.billing_type === "free";
        const useLiteLLMPricing = body?.use_litellm_pricing !== undefined
          ? body.use_litellm_pricing
          : !isSubscriptionOrFreeProvider;
        if (useLiteLLMPricing && provider.protocol !== "openfree") await refreshLiteLLMPricing();
        const existingIds = new Set(
          modelService.findByProvider(id).map((model) => model.model_id),
        );
        const saveSyncedModel = (input: Parameters<typeof modelService.upsert>[0]) => {
          const enriched = enrichWithLiteLLM(input as any);
          const isFree = isFreeModel({ id: input.model_id, model_id: input.model_id, is_free: (input as any).is_free });
          const withPricingOption = {
            ...enriched,
            use_litellm_pricing: isFree ? false : useLiteLLMPricing,
            billing_type: (enriched as any).billing_type && (enriched as any).billing_type !== "inherit"
              ? (enriched as any).billing_type
              : (isFree ? "free" : "inherit"),
          };
          return resetExisting ? modelService.resetExisting(withPricingOption) : modelService.upsert(withPricingOption);
        };
        const selectModels = <T extends { id: string; is_free?: boolean }>(available: T[]) => {
          const catalog = requestedIds
            ? available.filter((model) => requestedIds.includes(model.id))
            : available;
          const freeSelected = freeOnly ? catalog.filter(isFreeModel) : catalog;
          return existingOnly
            ? freeSelected.filter((model) => existingIds.has(model.id))
            : freeSelected;
        };
        const preview = async (available: { id: string; display_name?: string; is_free?: boolean }[]) => {
          const catalog = requestedIds
            ? available.filter((model) => requestedIds.includes(model.id))
            : available;
          const freeModels = catalog.filter(isFreeModel);
          const selected = freeOnly ? freeModels : catalog;
          const items = await Promise.all(selected.map(async (model) => {
            const rawMeta = await resolveModelMetadata(provider.protocol, model.id, model);
            const enriched = enrichWithLiteLLM({ ...model, model_id: model.id, ...rawMeta } as any);
            const isFree = isFreeModel(model);
            return {
              id: model.id,
              display_name: model.display_name || generateDisplayName(model.id),
              model_type: (enriched as any).model_type || rawMeta.model_type || "chat",
              input_modalities: (enriched as any).input_modalities || rawMeta.input_modalities,
              output_modalities: (enriched as any).output_modalities || rawMeta.output_modalities,
              context_window: (enriched as any).context_window,
              max_output_tokens: (enriched as any).max_output_tokens,
              capabilities: (enriched as any).capabilities,
              catalog_source: (rawMeta as any).catalog_source ?? null,
              is_free: isFree,
              is_existing: existingIds.has(model.id),
              pricing: !isFree && useLiteLLMPricing && !isSubscriptionOrFreeProvider ? getLiteLLMPricing(provider.protocol, model.id, `${provider.name} ${provider.base_url}`) : null,
            };
          }));
          const existingModels = items.filter((model) => model.is_existing).length;
          return {
            preview: true,
            models: items,
            items,
            models_found: selected.length,
            existing_models: existingModels,
            models_to_add: selected.length - existingModels,
            free_models_found: freeModels.length,
            free_existing_models: freeModels.filter((model) => existingIds.has(model.id)).length,
            free_models_to_add: freeModels.filter((model) => !existingIds.has(model.id)).length,
            free_only: freeOnly,
            existing_only: existingOnly,
          };
        };
        try {
          if (provider.protocol === "codex") {
            const credential =
              credentialService.select(
                provider.id,
                provider.credential_mode,
                provider.fixed_credential_id,
              ) || credentialService.select(provider.id, fallbackCredentialMode(provider.credential_mode));
            if (!credential) {
              set.status = 503;
              return { error: "No active Codex account" };
            }
            const available = await codexModels(credential);
            if (query.preview === true) return await preview(available);
            const selected = selectModels(available);
            for (const model of selected) {
              saveSyncedModel({
                provider_id: id,
                model_id: model.id,
                display_name: model.display_name,
                is_manual: 0,
                ...await resolveModelMetadata(provider.protocol, model.id, model),
              });
            }
            return {
              success: true,
              models_found: selected.length,
              message: `Synced ${selected.length} Codex models from ${provider.name}`,
            };
          }

          if (provider.protocol === "antigravity") {
            const credential =
              credentialService.select(
                provider.id,
                provider.credential_mode,
                provider.fixed_credential_id,
              ) || credentialService.select(provider.id, fallbackCredentialMode(provider.credential_mode));
            if (!credential) {
              set.status = 503;
              return { error: "No active Antigravity account" };
            }
            const available = await antigravityModels(credential);
            if (query.preview === true) return await preview(available);
            const selected = selectModels(available);
            for (const model of selected)
              saveSyncedModel({
                provider_id: id,
                model_id: model.id,
                display_name: model.display_name,
                is_manual: 0,
                ...await resolveModelMetadata(provider.protocol, model.id, model),
              });
            return {
              success: true,
              models_found: selected.length,
              message: `Synced ${selected.length} Antigravity models from ${provider.name}`,
            };
          }

          if (provider.protocol === "openfree") {
            const available = await openfreeModels();
            if (query.preview === true) return await preview(available);
            const selected = selectModels(available);
            for (const model of selected)
              saveSyncedModel({
                provider_id: id,
                model_id: model.id,
                display_name: model.display_name,
                is_manual: 0,
                ...await resolveModelMetadata(provider.protocol, model.id, model),
              });
            return { success: true, models_found: selected.length, message: `Synced ${selected.length} OpenFREE models from ${provider.name}` };
          }

          if (provider.protocol === "claude-agent") {
            const available = await claudeAgentModels();
            if (query.preview === true) return await preview(available);
            const selected = selectModels(available);
            for (const model of selected)
              saveSyncedModel({
                provider_id: id,
                model_id: model.id,
                display_name: model.display_name,
                is_manual: 0,
                ...(await resolveModelMetadata(provider.protocol, model.id, model)),
              });
            return {
              success: true,
              models_found: selected.length,
              message: `Synced ${selected.length} Claude Agent models from ${provider.name}`,
            };
          }

          if (provider.protocol === "deepai") {
            const credential =
              credentialService.select(
                provider.id,
                provider.credential_mode,
                provider.fixed_credential_id,
              ) || credentialService.select(provider.id, fallbackCredentialMode(provider.credential_mode));
            if (!credential?.secret) {
              set.status = 503;
              return { error: "No active DeepAI Code account" };
            }
            // A model is free when the lane 4 catalog prices it at 0 Theos:
            // per-request "0", all per-second tiers "0", or not premier when
            // the catalog carries no price fields (same rule as the app).
            const available = (await deepaiModels(credential.secret)).map((model) => ({
              ...model,
              id: model.id,
              display_name: model.name,
              is_free:
                model.theosPerRequest !== undefined
                  ? Number(model.theosPerRequest) === 0
                  : model.theosPerSecond
                    ? Object.values(model.theosPerSecond).every((rate) => Number(rate) === 0)
                    : model.premier !== true,
            }));
            if (query.preview === true) return await preview(available);
            const selected = selectModels(available);
            for (const model of selected) {
              saveSyncedModel({
                provider_id: id,
                model_id: model.id,
                display_name: model.name,
                is_manual: 0,
                ...await resolveModelMetadata(provider.protocol, model.id, {
                  context_window: model.contextWindow,
                  max_output_tokens: model.maxTokens,
                  capabilities: { reasoning: model.reasoning, vision: model.input.includes("image") },
                }),
              });
            }
            return { success: true, models_found: selected.length, message: `Synced ${selected.length} DeepAI models from ${provider.name}` };
          }

           if (provider.protocol === "freebuff") {
            const available = (await freebuffModels()).map((model) => ({ ...model, is_free: true }));
            if (query.preview === true) return await preview(available);
            const selected = selectModels(available);
            for (const model of selected)
              saveSyncedModel({
                provider_id: id,
                model_id: model.id,
                display_name: model.display_name,
                is_manual: 0,
                ...await resolveModelMetadata(provider.protocol, model.id, model),
              });
            return { success: true, models_found: selected.length, message: `Synced ${selected.length} Freebuff models from ${provider.name}` };
          }

          if (provider.protocol === "qwen") {
            const credential =
              credentialService.select(
                provider.id,
                provider.credential_mode,
                provider.fixed_credential_id,
              ) || credentialService.select(provider.id, fallbackCredentialMode(provider.credential_mode));
            if (!credential) {
              set.status = 503;
              return { error: "No active Qwen credential" };
            }
            const available = await qwenModels(credential, provider.base_url);
            if (query.preview === true) return await preview(available);
            const selected = selectModels(available);
            for (const model of selected)
              saveSyncedModel({
                provider_id: id,
                model_id: model.id,
                display_name: model.display_name,
                is_manual: 0,
                is_active: 1,
                ...await resolveModelMetadata(provider.protocol, model.id, model),
              });
            return { success: true, models_found: selected.length, message: `Synced ${selected.length} Qwen models from ${provider.name}` };
          }

          if (provider.protocol === "deveco") {
            const credential =
              credentialService.select(provider.id, provider.credential_mode, provider.fixed_credential_id)
              || credentialService.select(provider.id, fallbackCredentialMode(provider.credential_mode));
            if (!credential) throw new Error("Sign in to your DevEco account first");
            const available = await devecoModels(credential);
            if (query.preview === true) return await preview(available);
            const selected = selectModels(available);
            for (const model of selected)
              saveSyncedModel({
                provider_id: id,
                model_id: model.id,
                display_name: model.display_name,
                is_manual: 0,
                is_active: 1,
                ...await resolveModelMetadata(provider.protocol, model.id, model),
              });
            return { success: true, models_found: selected.length, message: `Synced ${selected.length} DevEco models from ${provider.name}` };
          }

          if (provider.protocol === "junie") {
            const credential =
              credentialService.select(provider.id, provider.credential_mode, provider.fixed_credential_id)
              || credentialService.select(provider.id, fallbackCredentialMode(provider.credential_mode));
            const available = await junieModels(credential ?? undefined, provider.base_url);
            if (query.preview === true) return await preview(available);
            const selected = selectModels(available);
            for (const model of selected)
              saveSyncedModel({
                provider_id: id,
                model_id: model.id,
                display_name: model.display_name,
                is_manual: 0,
                is_active: 1,
                ...await resolveModelMetadata(provider.protocol, model.id, model),
              });
            return { success: true, models_found: selected.length, message: `Synced ${selected.length} Junie models from ${provider.name}` };
          }

          if (provider.protocol === "atomesus") {
            const available = atomesusModels();
            if (query.preview === true) return await preview(available);
            const selected = selectModels(available);
            for (const model of selected)
              saveSyncedModel({
                provider_id: id,
                model_id: model.id,
                display_name: model.display_name,
                is_manual: 0,
                ...await resolveModelMetadata(provider.protocol, model.id, model),
              });
            return { success: true, models_found: selected.length, message: `Synced ${selected.length} Atomesus models from ${provider.name}` };
          }

          if (provider.protocol === "perch") {
            const available = perchModels();
            if (query.preview === true) return await preview(available);
            const selected = selectModels(available);
            for (const model of selected)
              saveSyncedModel({
                provider_id: id,
                model_id: model.id,
                display_name: model.display_name,
                is_manual: 0,
                ...await resolveModelMetadata(provider.protocol, model.id, model),
              });
            return { success: true, models_found: selected.length, message: `Synced ${selected.length} Perch models from ${provider.name}` };
          }

          if (provider.protocol === "gemini-web") {
            const credential =
              credentialService.select(
                provider.id,
                provider.credential_mode,
                provider.fixed_credential_id,
              ) || credentialService.select(provider.id, fallbackCredentialMode(provider.credential_mode));
            const available = await geminiWebModels(credential, provider.base_url);
            if (query.preview === true) return await preview(available);
            const selected = selectModels(available);
            for (const model of selected)
              saveSyncedModel({
                provider_id: id,
                model_id: model.id,
                display_name: model.display_name,
                is_manual: 0,
                ...await resolveModelMetadata(provider.protocol, model.id, model),
              });
            return { success: true, models_found: selected.length, message: `Synced ${selected.length} Gemini Web models from ${provider.name}` };
          }

          if (provider.protocol === "conol") {
            const credential =
              credentialService.select(
                provider.id,
                provider.credential_mode,
                provider.fixed_credential_id,
              ) || credentialService.select(provider.id, fallbackCredentialMode(provider.credential_mode));
            if (!credential) {
              set.status = 503;
              return { error: "No active Conol credential" };
            }
            const available = await conolModels(credential, provider.base_url);
            if (query.preview === true) return await preview(available);
            const selected = selectModels(available);
            for (const model of selected)
              saveSyncedModel({
                provider_id: id,
                model_id: model.id,
                pretty_id: modelService.findByProviderAndModel(id, model.id)?.pretty_id ?? modelService.generateUniquePrettyId(id, model.agentModel || model.modelPreset || model.agentName || model.display_name || model.id),
                display_name: model.display_name || generateDisplayName(model.id),
                is_manual: 0,
                ...await resolveModelMetadata(provider.protocol, model.id, model),
              });
            return { success: true, models_found: selected.length, message: `Synced ${selected.length} Conol models from ${provider.name}` };
          }

          if (provider.protocol === "capy") {
            const credential =
              credentialService.select(provider.id, provider.credential_mode, provider.fixed_credential_id)
              || credentialService.select(provider.id, fallbackCredentialMode(provider.credential_mode));
            if (!credential) {
              set.status = 503;
              return { error: "No active Capy credential" };
            }
            const available = await capyModels(credential, provider.base_url);
            if (query.preview === true) return await preview(available);
            const selected = selectModels(available);
            for (const model of selected)
              saveSyncedModel({
                provider_id: id,
                model_id: model.id,
                display_name: model.display_name,
                is_manual: 0,
                is_active: 1,
                ...await resolveModelMetadata(provider.protocol, model.id, model),
              });
            return { success: true, models_found: selected.length, message: `Synced ${selected.length} Capy models from ${provider.name}` };
          }

          if (provider.protocol === "ccode") {
            const available = ccodeModels();
            if (query.preview === true) return await preview(available);
            const selected = selectModels(available);
            for (const model of selected)
              saveSyncedModel({
                provider_id: id,
                model_id: model.id,
                display_name: model.display_name,
                is_manual: 0,
                is_active: 1,
                ...await resolveModelMetadata(provider.protocol, model.id, model),
              });
            return { success: true, models_found: selected.length, message: `Synced ${selected.length} CCode models from ${provider.name}` };
          }

          if (provider.protocol === "chatgpt") {
            const credential =
              credentialService.select(
                provider.id,
                provider.credential_mode,
                provider.fixed_credential_id,
              ) || credentialService.select(provider.id, fallbackCredentialMode(provider.credential_mode));
            if (!credential) {
              set.status = 503;
              return { error: "No active ChatGPT credential" };
            }
            const available = await chatgptModels(credential, { baseUrl: provider.base_url });
            if (query.preview === true) return await preview(available);
            const selected = selectModels(available);
            for (const model of selected)
              saveSyncedModel({
                provider_id: id,
                model_id: model.id,
                display_name: model.display_name || generateDisplayName(model.id),
                is_manual: 0,
                ...await resolveModelMetadata(provider.protocol, model.id, model),
              });
            return { success: true, models_found: selected.length, message: `Synced ${selected.length} ChatGPT models from ${provider.name}` };
          }

          const credential =
            credentialService.select(
              provider.id,
              provider.credential_mode,
              provider.fixed_credential_id,
            ) || credentialService.select(provider.id, fallbackCredentialMode(provider.credential_mode));
          const normalizedBase = provider.base_url.replace(/\/+$/, "");
          const url = provider.protocol === "anthropic"
            ? anthropicEndpoint(provider, "models")
            : `${normalizedBase}${normalizedBase.endsWith("/v1") ? "" : "/v1"}/models`;
          await assertSafeRemoteUrl(url);
            const standardHeaders: Record<string, string> = credential?.secret
              ? provider.protocol === "anthropic"
                ? { "x-api-key": credential.secret, "anthropic-version": "2023-06-01" }
                : { Authorization: `Bearer ${credential.secret}` }
              : {};
            const authHeaders: Record<string, string> = upstreamProviderHeaders(provider, standardHeaders);
          const res = await fetch(url, {
            headers: {
              Accept: "application/json",
              "Content-Type": "application/json",
              ...authHeaders,
            },
          });

          if (!res.ok) {
            const text = await res.text().catch(() => "");
            set.status = 502;
            return {
              error: "Provider returned an error",
              message: `HTTP ${res.status}: ${text || res.statusText}`,
            };
          }

          const body = await res.json();

          // Handle multiple response formats:
          // OpenAI: { data: [{ id, object, created, owned_by }] }
          // Others: [{ id, ... }] or { models: [{ id, ... }] } or { data: [...] }
          let models: { id: string; display_name?: string }[] = [];

          if (Array.isArray(body)) {
            models = body;
          } else if (Array.isArray(body.data)) {
            models = body.data;
          } else if (Array.isArray(body.models)) {
            models = body.models;
          }

          if (query.preview === true) return await preview(models);
          models = selectModels(models);

          let added = 0;
          for (const model of models) {
            if (model.id) {
              saveSyncedModel({
                provider_id: id,
                model_id: model.id,
                display_name:
                  model.display_name || generateDisplayName(model.id),
                is_manual: 0,
                ...await resolveModelMetadata(provider.protocol, model.id, model),
              });
              added++;
            }
          }

          return {
            success: true,
            models_found: added,
            message: `Synced ${added} models from ${provider.name}`,
          };
        } catch (error: any) {
          logger.error("Model sync failed", {
            provider: provider.name,
            protocol: provider.protocol,
            error: error.message,
          });
          set.status = 502;
          return {
            error: "Failed to sync models",
            message: error.message || "Unknown error",
          };
        }
      },
      {
        body: t.Optional(t.Object({
          model_ids: t.Optional(t.Array(t.String({ minLength: 1 }))),
          free_only: t.Optional(t.Boolean()),
          reset_existing: t.Optional(t.Boolean()),
          use_litellm_pricing: t.Optional(t.Boolean()),
        })),
        query: t.Object({
          preview: t.Optional(t.Boolean()),
          free_only: t.Optional(t.Boolean()),
          existing_only: t.Optional(t.Boolean()),
          reset_existing: t.Optional(t.Boolean()),
        }),
      },
    )
    .post("/api/models/:id/test", async ({ params: { id }, set }) => {
      const model = modelService.findById(id);
      if (!model) {
        set.status = 404;
        return { error: "Model not found" };
      }
      const provider = providerService.findById(model.provider_id);
      if (!provider || !provider.is_active) {
        set.status = 400;
        return { error: "Provider not found or inactive" };
      }

      let credential: ReturnType<typeof credentialService.select> = null;
      const start = performance.now();
      try {
        credential =
          credentialService.select(
            provider.id,
            provider.credential_mode,
            provider.fixed_credential_id,
          ) || credentialService.select(provider.id, fallbackCredentialMode(provider.credential_mode));
        if (!credential) {
          set.status = 503;
          return { success: false, error: "No active provider credential" };
        }
        const credentialProvider = {
          ...provider,
          api_key: credential.secret ?? "",
        };

        const mediaModality = isMediaOnlyModel(model);
        if (mediaModality) {
          const mediaResult = await testMediaModel(
            provider,
            model,
            credential.secret ?? "",
            mediaModality,
          );
          const durationMs = Math.round(performance.now() - start);
          healthService.recordTest(provider.id, true, durationMs);
          return {
            success: true,
            duration_ms: durationMs,
            reply: mediaResult.reply,
            usage: null,
          };
        }

        if (
          provider.protocol === "antigravity" &&
          isBlockedAntigravityModel(model.model_id)
        ) {
          set.status = 400;
          return {
            success: false,
            error: "This model is blocked for Antigravity",
          };
        }
        const completion =
          provider.protocol === "codex"
            ? {
                choices: [
                  {
                    message: {
                      content: await codexTest(model.model_id, credential),
                    },
                  },
                ],
                usage: null,
              }
            : provider.protocol === "antigravity"
              ? {
                  choices: [
                    {
                      message: {
                        content: await antigravityTest(
                          model.model_id,
                          credential,
                        ),
                      },
                    },
                  ],
                  usage: null,
                }
              : provider.protocol === "anthropic"
                ? toOpenAICompletion(
                    await createAnthropicMessage(
                      credentialProvider,
                      {
                        model: model.model_id,
                        max_tokens: 10,
                        messages: [
                          {
                            role: "user",
                            content: "Say 'ok' and nothing else.",
                          },
                        ],
                      },
                      credential.secret ?? undefined,
                    ),
                  )
              : provider.protocol === "openfree"
              ? await openfreeTest(model.model_id, credential)
              : provider.protocol === "claude-agent"
              ? await claudeAgentTest(model.model_id, credential, provider)
              : provider.protocol === "freebuff"
                   ? await freebuffTest(model.model_id, credential, provider.base_url)
                 : provider.protocol === "qwen"
                   ? await qwenTest(model.model_id, credential, provider.base_url)
                   : provider.protocol === "atomesus"
                     ? await atomesusTest(model.model_id, credential, provider.base_url)
                   : provider.protocol === "conol"
                     ? await conolTest(model.model_id, credential, provider.base_url)
                   : provider.protocol === "perch"
                     ? await perchTest(model.model_id, credential, provider.base_url)
                   : provider.protocol === "gemini-web"
                     ? await geminiWebTest(model.model_id, credential, provider.base_url)
                   : provider.protocol === "deveco"
                       ? await devecoTest(model.model_id, credential)
                   : provider.protocol === "junie"
                       ? await junieTest(model.model_id, credential, provider.base_url)
                   : provider.protocol === "ccode"
                       ? await ccodeTest(model.model_id, credential, provider.base_url)
                     : provider.protocol === "capy"
                       ? await capyTest(model.model_id, credential, provider.base_url)
                   : provider.protocol === "deepai"
                     ? await deepaiTest(model.model_id, credential.secret ?? "")
              : provider.protocol === "chatgpt"
                      ? {
                         choices: [
                           {
                             message: {
                               content: await chatgptTest(model.model_id, credential, provider.base_url),
                             },
                           },
                          ],
                          usage: null,
                        }
                    : provider.protocol === "openai-responses"
                      ? await (async () => {
                          await assertSafeRemoteUrl(openAIEndpoint(provider, "responses"));
                          const response = await fetch(openAIEndpoint(provider, "responses"), {
                            method: "POST",
                            headers: upstreamProviderHeaders(provider, {
                              Authorization: `Bearer ${credential.secret ?? ""}`,
                              "Content-Type": "application/json",
                              Accept: "application/json",
                            }),
                            body: JSON.stringify({
                              model: model.model_id,
                              input: "Say 'ok' and nothing else.",
                              max_output_tokens: 10,
                            }),
                          });
                          const data = await response.json().catch(() => null);
                          if (!response.ok) throw new Error(data?.error?.message ?? `Responses API returned HTTP ${response.status}`);
                          return convertResponse("responses", "chat_completions", data);
                        })()
                    : await createOpenAIClient(
                    credentialProvider,
                  ).chat.completions.create({
                    model: model.model_id,
                    messages: [
                      { role: "user", content: "Say 'ok' and nothing else." },
                    ],
                    max_tokens: 10,
                  });
        const durationMs = Math.round(performance.now() - start);
        const reply =
          typeof completion.choices?.[0]?.message?.content === "string"
            ? completion.choices[0].message.content.trim()
            : "";

        healthService.recordTest(provider.id, true, durationMs);
        return {
          success: true,
          duration_ms: durationMs,
          reply,
          usage: completion.usage ?? null,
        };
      } catch (error: any) {
        if (credential) {
          const message = error.message || "Test failed";
          credentialService.markError(credential.id, message);
          healthService.recordTest(provider.id, false, Math.round(performance.now() - start), message);
        }
        set.status = 502;
        return {
          success: false,
          error: error.message || "Test failed",
        };
      }
    })
    .put("/api/models/:id/toggle", ({ params: { id }, set }) => {
      const model = modelService.toggleActive(id);
      if (!model) {
        set.status = 404;
        return { error: "Model not found" };
      }
      return publicModel(model);
    })
    .put(
      "/api/models/:id",
      ({ params: { id }, body, set }) => {
        try {
          const model = modelService.update(id, body);
          if (!model) {
            set.status = 404;
            return { error: "Model not found" };
          }
          return publicModel(model);
        } catch (error) {
          if (error instanceof DuplicatePrettyModelIdError) {
            set.status = 409;
            return { error: "Duplicate public model ID", message: error.message, pretty_id: error.prettyId };
          }
          if (error instanceof DuplicateProviderModelError) {
            set.status = 409;
            return {
              error: "Duplicate model",
              message: error.message,
              model_id: error.modelId,
            };
          }
          if (error instanceof InvalidModelMetadataError) {
            set.status = 400;
            return { error: "Invalid model metadata", message: error.message };
          }
          throw error;
        }
      },
      {
        body: t.Object({
          model_id: t.Optional(t.String({ minLength: 1 })),
          is_active: t.Optional(t.Boolean()),
          pretty_id: t.Optional(t.Union([t.String({ minLength: 1, maxLength: 80 }), t.Null()])),
          display_name: t.Optional(t.Union([t.String(), t.Null()])),
          model_type: t.Optional(modelTypeSchema),
          context_window: t.Optional(t.Union([t.Integer({ minimum: 1 }), t.Null()])),
          max_output_tokens: t.Optional(t.Union([t.Integer({ minimum: 1 }), t.Null()])),
          max_output_tokens_source: t.Optional(t.Union([t.Literal("auto"), t.Literal("api"), t.Literal("manual")])),
          think_opening_tag_mode: t.Optional(t.Union([t.Literal("off"), t.Literal("detect"), t.Literal("force")])),
          fix_missing_think_opening_tag: t.Optional(t.Boolean()),
          capabilities: t.Optional(capabilitiesSchema),
          reasoning_efforts: t.Optional(reasoningEffortsSchema),
          media_settings: t.Optional(mediaSettingsSchema),
          pricing_tiers: t.Optional(
            t.Array(
              t.Object({
                threshold_tokens: t.Number({ minimum: 0 }),
                input_per_million: t.Number({ minimum: 0 }),
                output_per_million: t.Number({ minimum: 0 }),
                cache_read_per_million: t.Number({ minimum: 0 }),
                cache_write_per_million: t.Number({ minimum: 0 }),
              }),
            ),
          ),
          use_litellm_pricing: t.Optional(t.Boolean()),
          billing_type: t.Optional(t.Union([t.Literal("inherit"), t.Literal("subscription"), t.Literal("pay_as_you_go"), t.Literal("free")])),
        }),
      },
    )
    .delete("/api/models/:id", ({ params: { id }, set }) => {
      const transaction = getDb().transaction(() => {
        modelPoolService.deleteMembersForModel(id);
        return modelService.remove(id);
      });
      const removed = transaction();
      if (!removed) {
        set.status = 404;
        return { error: "Model not found" };
      }
      return { success: true };
    })
    .delete("/api/providers/:id/models", ({ params: { id }, set }) => {
      const provider = providerService.findById(id);
      if (!provider) {
        set.status = 404;
        return { error: "Provider not found" };
      }
      const transaction = getDb().transaction(() => {
        for (const model of modelService.findByProvider(id)) modelPoolService.deleteMembersForModel(model.id);
        return modelService.removeByProvider(id);
      });
      const count = transaction();
      return { success: true, removed: count };
    });
