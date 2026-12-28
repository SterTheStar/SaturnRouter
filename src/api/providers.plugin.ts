import { Elysia, t } from "elysia";
import { providerService, validateCustomHeaders } from "../services/provider.service";
import { upstreamProviderHeaders } from "../services/provider-headers";
import { credentialService } from "../services/credential.service";
import { codexAuthService } from "../integrations/codex";
import { logger } from "../logger";
import { isOpenAICompatibleProtocol } from "../services/provider-appearance";
import { isValidAvatar } from "../services/avatar.service";
import { assertSafeRemoteUrl } from "../services/ssrf";
import { chatgptModels, parseChatGptCookies } from "../integrations/chatgpt";
import { qwenModels } from "../integrations/qwen";
import { conolValidate } from "../integrations/conol";
import { perchValidate } from "../integrations/perch";
import { credentialKindForProtocol, validateCredential } from "../services/credential-validation";
import type { ProviderProtocol } from "../services/provider-appearance";
import { anthropicEndpoint } from "../clients/anthropic";
import { deepaiAuthService, deepaiModels, deepaiUsage } from "../integrations/deepai";
import {
  geminiWebValidate,
  getGeminiWebPageTokens,
  normalizeGeminiWebAuth,
  parseGeminiWebCookies,
  serializeGeminiWebSecret,
} from "../integrations/gemini-web";
import { startDevecoLogin } from "../integrations/deveco/auth";
import { junieValidate } from "../integrations/junie";
import { ccodeValidate } from "../integrations/ccode";
import { capyModels, capyValidate } from "../integrations/capy";
import { serializeProvider } from "./serializers";

export const providersPlugin = (app: Elysia) =>
  app
    .get("/api/providers", () => {
      return providerService.findAll().map((provider) => serializeProvider(provider));
    })
    .post("/api/deveco/login", async ({ body, set }) => {
      try { return await startDevecoLogin(body.credential_id); }
      catch (error: unknown) { set.status = 400; return { error: error instanceof Error ? error.message : "DevEco login failed" }; }
    }, { body: t.Object({ credential_id: t.String({ minLength: 1 }) }) })
    .post("/api/deepai/login", ({ body, set }) => {
      try { return deepaiAuthService.startLogin(body.credential_id); }
      catch (error: any) { set.status = 400; return { error: error.message }; }
    }, { body: t.Object({ credential_id: t.String({ minLength: 1 }) }) })
    .post("/api/deepai/login/complete", async ({ body, set }) => {
      try { return await deepaiAuthService.completeLogin(body.credential_id, body.code, body.state); }
      catch (error: any) { set.status = 400; return { error: error.message }; }
    }, { body: t.Object({ credential_id: t.String({ minLength: 1 }), code: t.String({ minLength: 1, maxLength: 4096 }), state: t.String({ minLength: 1, maxLength: 256 }) }) })
    .get("/api/deepai/usage", ({ query, set }) => {
      const credential = query.credential_id ? credentialService.findById(query.credential_id) : null;
      const provider = credential ? providerService.findById(credential.provider_id) : null;
      if (!credential || !provider || provider.protocol !== "deepai" || credential.kind !== "api_key" || !credential.secret) {
        set.status = 404;
        return { error: "DeepAI credential not found" };
      }
      return deepaiUsage(credential.secret);
    }, { query: t.Object({ credential_id: t.String({ minLength: 1 }) }) })
    .post(
      "/api/providers/validate-credential",
      async ({ body, set }) => {
        const protocol = (body.protocol ?? "openai") as ProviderProtocol;
        const secret = body.api_key ?? body.auth_code ?? body.secret;
        try {
          const kind = credentialKindForProtocol(protocol);
          validateCredential(protocol, kind, secret, {
            accountId: body.account_id,
            allowIncompleteOAuth: protocol === "deepai" || protocol !== "conol",
            allowEmptySecret: protocol === "perch" || protocol === "gemini-web" || protocol === "junie",
          });
          const provider = {
            id: "validation",
            name: "validation",
            base_url: body.base_url.replace(/\/+$/, ""),
            api_key: secret ?? "",
            protocol,
            avatar: null,
            credential_mode: "fixed",
            fixed_credential_id: null,
            is_active: 1,
            created_at: "",
            updated_at: "",
          } as any;
          const credential = { id: "validation", secret: secret ?? "", account_id: body.account_id };
          if (protocol === "conol") {
            await conolValidate(credential, provider.base_url);
          } else if (protocol === "perch") {
            await perchValidate(credential, provider.base_url);
          } else if (protocol === "gemini-web") {
            await geminiWebValidate(credential, provider.base_url);
          } else if (protocol === "junie") {
            const info = await junieValidate(credential, provider.base_url);
            if (!info.authenticated && info.licenseType === null)
              throw new Error("Junie token could not be verified");
          } else if (protocol === "capy") {
            const info = await capyValidate(credential, provider.base_url);
            if (!info.authenticated) throw new Error("Capy cookie could not be verified");
          } else if (protocol === "ccode") {
            const info = await ccodeValidate(credential, provider.base_url);
            if (!info.authenticated) throw new Error("CCode API key could not be verified");
          } else if (protocol === "chatgpt") {
            const models = await chatgptModels(credential, { strict: true, baseUrl: provider.base_url });
            if (!models.length) throw new Error("ChatGPT returned no models");
          } else if (protocol === "qwen") {
            const models = await qwenModels(credential, provider.base_url);
            if (!models.length) throw new Error("Qwen returned no models");
          } else if (protocol === "deepai" && secret) {
            const models = await deepaiModels(secret);
            if (!models.length) throw new Error("DeepAI returned no models");
          } else if (protocol === "deepai") {
            return { valid: true, verified: false, message: "Sign in with DeepAI Code to connect and validate this account." };
          } else if (isOpenAICompatibleProtocol(protocol) || protocol === "anthropic") {
            const url = protocol === "anthropic"
              ? anthropicEndpoint(provider as any, "models")
              : `${provider.base_url.replace(/\/+$/, "")}${provider.base_url.replace(/\/+$/, "").endsWith("/v1") ? "" : "/v1"}/models`;
            await assertSafeRemoteUrl(url);
            const standardHeaders: Record<string, string> = protocol === "anthropic"
              ? { Accept: "application/json", "x-api-key": secret ?? "", "anthropic-version": "2023-06-01" }
              : { Accept: "application/json", Authorization: `Bearer ${secret ?? ""}` };
            const response = await fetch(url, { headers: upstreamProviderHeaders(provider as any, standardHeaders) });
            const data: any = await response.json().catch(() => null);
            if (!response.ok) throw new Error(`${protocol === "openai-responses" ? "OpenAI Responses API" : protocol} model listing failed (${response.status})`);
            const models = Array.isArray(data) ? data : data?.data ?? data?.models;
            if (!Array.isArray(models) || !models.length) throw new Error(`${protocol === "openai-responses" ? "OpenAI Responses API" : protocol} returned no models`);
          } else {
            return { valid: true, verified: false, message: "This integration has no authenticated model catalog endpoint; verification will occur when models are synced." };
          }
          return { valid: true, verified: true, message: "Credential verified: models were loaded successfully." };
        } catch (error: any) {
          set.status = 400;
          return { valid: false, verified: false, error: error.message || "Credential verification failed" };
        }
      },
      {
        body: t.Object({
          base_url: t.String({ minLength: 1 }),
           protocol: t.Optional(t.Union([t.Literal("openai"), t.Literal("openai-responses"), t.Literal("anthropic"), t.Literal("codex"), t.Literal("chatgpt"), t.Literal("antigravity"), t.Literal("freebuff"), t.Literal("qwen"), t.Literal("atomesus"), t.Literal("conol"), t.Literal("perch"), t.Literal("openfree"), t.Literal("claude-agent"), t.Literal("deepai"), t.Literal("gemini-web"), t.Literal("deveco"), t.Literal("junie"), t.Literal("ccode"), t.Literal("capy")])),
          api_key: t.Optional(t.String()),
          auth_code: t.Optional(t.String()),
          secret: t.Optional(t.String()),
          account_id: t.Optional(t.String()),
          model: t.Optional(t.String()),
        }),
      },
    )
    .get("/api/providers/:id", ({ params: { id }, set }) => {
      const provider = providerService.findById(id);
      if (!provider) {
        set.status = 404;
        return { error: "Provider not found" };
      }
      const pub = serializeProvider(providerService.findPublicById(id)!, {
        includeAvatarOverride: true,
      });
      return {
        ...pub,
        custom_headers: (provider.custom_headers as Record<string, string>) ?? {},
        api_key: provider.api_key
          ? provider.api_key.slice(0, 6) + "..." + provider.api_key.slice(-4)
          : null,
      };
    })
    .post(
      "/api/providers",
       async ({ body, set }) => {
         try {
           await assertSafeRemoteUrl(body.base_url);
         } catch (error: any) {
           set.status = 400;
           return { error: error.message };
         }
        if (!isValidAvatar(body.avatar)) {
          set.status = 400;
          return { error: "Avatar must be an image URL or an image up to 25 MB" };
        }
        const existing = providerService.findByName(body.name);
        if (existing) {
          set.status = 409;
          return { error: "Provider name already exists" };
        }
        let provider;
        try {
          const customHeaders = body.custom_headers === undefined ? undefined : validateCustomHeaders(body.custom_headers);
          provider = providerService.create({ ...body, custom_headers: customHeaders, api_key: body.api_key ?? body.auth_code ?? body.secret, account_id: body.account_id });
        } catch (error: any) {
          set.status = 400;
          return { error: error.message };
        }
        logger.success("Provider created", {
          provider: provider.name,
          protocol: provider.protocol,
        });
        return serializeProvider(provider);
      },
      {
        body: t.Object({
          name: t.String({ minLength: 1 }),
          base_url: t.String({ minLength: 1 }),
          api_key: t.Optional(t.String()),
          auth_code: t.Optional(t.String()),
          secret: t.Optional(t.String()),
          account_id: t.Optional(t.String({ minLength: 1 })),
          avatar: t.Optional(t.String()),
          custom_headers: t.Optional(t.Record(t.String(), t.String())),
          protocol: t.Optional(
            t.Union([
              t.Literal("openai"),
              t.Literal("openai-responses"),
              t.Literal("anthropic"),
              t.Literal("codex"),
              t.Literal("chatgpt"),
              t.Literal("antigravity"),
              t.Literal("freebuff"),
              t.Literal("qwen"),
              t.Literal("atomesus"),
              t.Literal("conol"),
              t.Literal("perch"),
              t.Literal("openfree"),
              t.Literal("claude-agent"),
              t.Literal("deepai"),
              t.Literal("gemini-web"),
              t.Literal("deveco"), t.Literal("junie"),
              t.Literal("ccode"),
              t.Literal("capy"),
            ]),
          ),
          credential_mode: t.Optional(
            t.Union([t.Literal("fixed"), t.Literal("sticky"), t.Literal("round_robin"), t.Literal("failover")]),
          ),
          billing_type: t.Optional(
            t.Union([t.Literal("pay_as_you_go"), t.Literal("subscription"), t.Literal("free")]),
          ),
          fixed_credential_id: t.Optional(t.Union([t.String(), t.Null()])),
        }),
      },
    )
    .put(
      "/api/providers/:id",
       async ({ params: { id }, body, set }) => {
        const existing = providerService.findById(id);
        if (!existing) {
          set.status = 404;
          return { error: "Provider not found" };
        }
        if (!isValidAvatar(body.avatar)) {
          set.status = 400;
          return { error: "Avatar must be an image URL or an image up to 25 MB" };
        }
        if (body.base_url !== undefined) {
          try {
            await assertSafeRemoteUrl(body.base_url);
          } catch (error: any) {
            set.status = 400;
            return { error: error.message };
          }
        }
        try {
          const customHeaders = body.custom_headers === undefined ? undefined : validateCustomHeaders(body.custom_headers);
          const updated = providerService.update(id, { ...body, custom_headers: customHeaders, api_key: body.api_key ?? body.auth_code });
          if (!updated) return updated;
          return { ...serializeProvider(updated, { includeAvatarOverride: true }), custom_headers: (providerService.findById(id)?.custom_headers as Record<string, string>) ?? {} };
        } catch (error: any) {
          set.status = 400;
          return { error: error.message };
        }
      },
      {
        body: t.Object({
          name: t.Optional(t.String({ minLength: 1 })),
          base_url: t.Optional(t.String({ minLength: 1 })),
          api_key: t.Optional(t.String({ minLength: 1 })),
          auth_code: t.Optional(t.String({ minLength: 1 })),
          avatar: t.Optional(t.Union([t.String(), t.Null()])),
          custom_headers: t.Optional(t.Record(t.String(), t.String())),
          protocol: t.Optional(
            t.Union([
              t.Literal("openai"),
              t.Literal("openai-responses"),
              t.Literal("anthropic"),
              t.Literal("codex"),
              t.Literal("chatgpt"),
              t.Literal("antigravity"),
              t.Literal("freebuff"),
              t.Literal("qwen"),
              t.Literal("atomesus"),
              t.Literal("conol"),
              t.Literal("perch"),
              t.Literal("openfree"),
              t.Literal("claude-agent"),
              t.Literal("deepai"),
              t.Literal("gemini-web"),
              t.Literal("deveco"), t.Literal("junie"),
              t.Literal("ccode"),
              t.Literal("capy"),
            ]),
          ),
          credential_mode: t.Optional(
            t.Union([t.Literal("fixed"), t.Literal("sticky"), t.Literal("round_robin"), t.Literal("failover")]),
          ),
          billing_type: t.Optional(
            t.Union([t.Literal("pay_as_you_go"), t.Literal("subscription"), t.Literal("free")]),
          ),
          fixed_credential_id: t.Optional(t.Union([t.String(), t.Null()])),
          is_active: t.Optional(t.Numeric()),
        }),
      },
    )
    .get("/api/providers/:id/credentials", ({ params: { id }, set }) => {
      if (!providerService.findById(id)) {
        set.status = 404;
        return { error: "Provider not found" };
      }
      return credentialService.findAll(id);
    })
    .get(
      "/api/providers/:id/credentials/:credentialId/status",
      ({ params: { id, credentialId }, set }) => {
        const credential = credentialService.findById(credentialId);
        if (!credential || credential.provider_id !== id) {
          set.status = 404;
          return { error: "Credential not found" };
        }
        return credentialService.status(credentialId);
      },
    )
    .get(
      "/api/providers/:id/credentials/:credentialId/secret",
      ({ params: { id, credentialId }, set }) => {
        const credential = credentialService.findById(credentialId);
        if (
          !credential ||
          credential.provider_id !== id ||
            credential.kind === "chatgpt" ||
            credential.kind !== "api_key" && credential.kind !== "freebuff" && credential.kind !== "qwen" && credential.kind !== "atomesus" && credential.kind !== "conol" && credential.kind !== "perch" && credential.kind !== "claude-agent" && credential.kind !== "gemini-web" && credential.kind !== "deveco" && credential.kind !== "junie" && credential.kind !== "capy"
        ) {
          set.status = 404;
          return { error: "Credential secret not found" };
        }
        return { secret: credential.secret };
      },
    )
    .post(
      "/api/providers/:id/credentials/cookies",
      async ({ params: { id }, request, set }) => {
        const provider = providerService.findById(id);
        if (!provider) {
          set.status = 404;
          return { error: "Provider not found" };
        }
        if (provider.protocol !== "chatgpt" && provider.protocol !== "gemini-web") {
          set.status = 400;
          return { error: "Cookie uploads are only supported for ChatGPT and Gemini Web" };
        }
        try {
          const form = await request.formData();
          const file = form.get("file");
          if (!(file instanceof File)) throw new Error("A cookies.txt file is required");
          if (file.name && !/cookies\.txt$/i.test(file.name)) throw new Error("Only cookies.txt files are accepted");
          const bytes = await file.arrayBuffer().then((buffer) => new Uint8Array(buffer));
          if (provider.protocol === "gemini-web") {
            const cookie = parseGeminiWebCookies(bytes);
            const auth = normalizeGeminiWebAuth({ secret: cookie });
            if (!auth.sapisid) {
              throw new Error("Google cookies.txt is missing SAPISID. Export cookies while signed into gemini.google.com.");
            }
            const tokens = await getGeminiWebPageTokens(auth, provider.base_url, {
              forceRefresh: true,
              strict: false,
            });
            const serialized = serializeGeminiWebSecret({
              cookie,
              sapisid: auth.sapisid,
              xsrfToken: tokens.xsrfToken,
              geminiBl: tokens.geminiBl,
            });
            const label = typeof form.get("label") === "string" && form.get("label")
              ? String(form.get("label"))
              : file.name || "Gemini Web cookies";
            const existingCredentials = credentialService.findAll(id);
            if (existingCredentials.length === 1 && existingCredentials[0].label === "Gemini Web session") {
              const first = credentialService.findById(existingCredentials[0].id);
              if (first && !first.secret) {
                return credentialService.update(first.id, { label, secret: serialized });
              }
            }
            return credentialService.create({
              provider_id: id,
              label,
              kind: "gemini-web",
              secret: serialized,
            });
          }
          const cookieHeader = parseChatGptCookies(bytes);
          const validated = await chatgptModels({ cookieHeader }, { strict: true, baseUrl: provider.base_url });
          if (!validated.length) throw new Error("ChatGPT returned no models");
          return credentialService.create({
            provider_id: id,
            label: typeof form.get("label") === "string" && form.get("label") ? String(form.get("label")) : file.name || "ChatGPT cookies",
            kind: "chatgpt",
            secret: JSON.stringify({ cookieHeader }),
          });
        } catch (error: any) {
          set.status = 400;
          return { error: error.message || "Invalid cookies.txt" };
        }
      },
    )
    .post(
      "/api/providers/:id/credentials",
      ({ params: { id }, body, set }) => {
        if (!providerService.findById(id)) {
          set.status = 404;
          return { error: "Provider not found" };
        }
        const fingerprint_json =
          body.fingerprint_id || body.fingerprint_hash
            ? JSON.stringify({
                fingerprintId: body.fingerprint_id,
                fingerprintHash: body.fingerprint_hash,
              })
            : body.fingerprint_json;
        try {
          return credentialService.create({ ...body, provider_id: id, kind: body.kind ?? "api_key", fingerprint_json });
        } catch (error: any) {
          set.status = 400;
          return { error: error.message };
        }
      },
      {
        body: t.Object({
          label: t.String({ minLength: 1 }),
          kind: t.Optional(
            t.Union([
              t.Literal("api_key"),
              t.Literal("codex"),
              t.Literal("chatgpt"),
              t.Literal("antigravity"),
              t.Literal("freebuff"),
              t.Literal("qwen"),
              t.Literal("atomesus"),
              t.Literal("conol"),
              t.Literal("perch"),
              t.Literal("openfree"),
              t.Literal("claude-agent"),
              t.Literal("gemini-web"),
              t.Literal("deveco"), t.Literal("junie"),
            ]),
          ),
          secret: t.Optional(t.String()),
          access_token: t.Optional(t.String()),
          refresh_token: t.Optional(t.String()),
          id_token: t.Optional(t.String()),
          account_id: t.Optional(t.String()),
          email: t.Optional(t.String()),
          project_id: t.Optional(t.String()),
          fingerprint_json: t.Optional(t.String()),
          fingerprint_id: t.Optional(t.String()),
          fingerprint_hash: t.Optional(t.String()),
          budget_limit_usd: t.Optional(t.Union([t.Number({ minimum: 0 }), t.Null()])),
          budget_period: t.Optional(t.Union([t.Literal("onetime"), t.Literal("monthly")])),
        }),
      },
    )
    .put(
      "/api/providers/:id/credentials/:credentialId",
      ({ params: { id, credentialId }, body, set }) => {
        const credential = credentialService.findById(credentialId);
        if (!credential || credential.provider_id !== id) {
          set.status = 404;
          return { error: "Credential not found" };
        }
        try {
          return credentialService.update(credentialId, body);
        } catch (error: any) {
          set.status = 400;
          return { error: error.message };
        }
      },
      {
        body: t.Object({
          label: t.Optional(t.String({ minLength: 1 })),
          kind: t.Optional(
            t.Union([
              t.Literal("api_key"),
              t.Literal("codex"),
              t.Literal("chatgpt"),
              t.Literal("antigravity"),
              t.Literal("freebuff"),
              t.Literal("qwen"),
              t.Literal("atomesus"),
              t.Literal("conol"),
              t.Literal("perch"),
              t.Literal("openfree"),
              t.Literal("claude-agent"),
              t.Literal("gemini-web"),
              t.Literal("deveco"), t.Literal("junie"),
            ]),
          ),
          secret: t.Optional(t.Union([t.String(), t.Null()])),
          is_active: t.Optional(t.Numeric()),
          budget_limit_usd: t.Optional(t.Union([t.Number({ minimum: 0 }), t.Null()])),
          budget_period: t.Optional(t.Union([t.Literal("onetime"), t.Literal("monthly")])),
          reset_budget: t.Optional(t.Boolean()),
        }),
      },
    )
    .post(
      "/api/providers/:id/credentials/:credentialId/reset-budget",
      ({ params: { id, credentialId }, set }) => {
        const credential = credentialService.findById(credentialId);
        if (!credential || credential.provider_id !== id) {
          set.status = 404;
          return { error: "Credential not found" };
        }
        return credentialService.resetBudget(credentialId);
      },
    )
    .delete(
      "/api/providers/:id/credentials/:credentialId",
      ({ params: { id, credentialId }, set }) => {
        const credential = credentialService.findById(credentialId);
        if (!credential || credential.provider_id !== id) {
          set.status = 404;
          return { error: "Credential not found" };
        }
        const removed = credentialService.remove(credentialId);
        if (
          removed &&
          (isOpenAICompatibleProtocol(providerService.findById(id)?.protocol ?? "openai") ||
            providerService.findById(id)?.protocol === "anthropic")
        ) {
          const remaining = credentialService
            .findAll(id)
            .some((item) => item.kind === "api_key" && item.is_active);
          if (!remaining) providerService.update(id, { api_key: "" });
        }
        return { success: removed };
      },
    )
    .post(
      "/api/providers/:id/credentials/:credentialId/import-legacy",
      async ({ params: { id, credentialId }, set }) => {
        const credential = credentialService.findById(credentialId);
        if (!credential || credential.provider_id !== id) {
          set.status = 404;
          return { error: "Credential not found" };
        }
        try {
          return await codexAuthService.importLegacy(credentialId);
        } catch (error: any) {
          set.status = 400;
          return { error: error.message };
        }
      },
    )
    .post(
      "/api/providers/:id/credentials/:credentialId/disconnect",
      async ({ params: { id, credentialId }, set }) => {
        const credential = credentialService.findById(credentialId);
        if (!credential || credential.provider_id !== id) {
          set.status = 404;
          return { error: "Credential not found" };
        }
        const result = credentialService.disconnect(credentialId);
        if (!credentialService.hasAuthenticatedCodexAccount())
          await codexAuthService.logout();
        return result;
      },
    )
    .delete("/api/providers/:id", ({ params: { id }, set }) => {
      const removed = providerService.remove(id);
      if (!removed) {
        set.status = 404;
        return { error: "Provider not found" };
      }
      return { success: true };
    })
    .post("/api/providers/:id/toggle", ({ params: { id }, set }) => {
      const provider = providerService.toggleActive(id);
      if (!provider) {
        set.status = 404;
        return { error: "Provider not found" };
      }
      return serializeProvider(provider);
    });
