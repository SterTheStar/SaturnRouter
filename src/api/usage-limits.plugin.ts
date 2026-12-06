import { t, type Elysia } from "elysia";
import { antigravityUsage } from "../integrations/antigravity";
import { CodexQuotaError, codexUsage } from "../integrations/codex";
import { credentialService } from "../services/credential.service";
import { providerService } from "../services/provider.service";

export const usageLimitsPlugin = (app: Elysia) => app.get("/api/usage-limits/accounts", async ({ query }) => {
  const accounts = providerService.findAll().flatMap((provider) => {
    const protocol = provider.protocol;
    if (protocol !== "codex" && protocol !== "antigravity") return [];
    if (query.provider_id && query.provider_id !== provider.id) return [];
    return credentialService.findAll(provider.id)
      .filter((credential) => credential.kind === protocol)
      .flatMap((summary) => {
        const credential = credentialService.findById(summary.id);
        // A newly created provider may have an empty default credential, not an account.
        if (!credential || !(credential.account_id || credential.email || credential.access_token || credential.refresh_token)) return [];
        return [{
          credential,
          account: {
            provider_id: provider.id,
            provider_name: provider.name,
            protocol,
            credential_id: credential.id,
            label: credential.label,
            is_active: Boolean(credential.is_active),
          },
        }];
      });
  });
  const offset = query.offset ?? 0;
  const end = offset + (query.limit ?? 10);
  const items = await Promise.all(accounts.slice(offset, end).map(async ({ account, credential }) => {
    try {
      if (!credential.access_token && !credential.refresh_token) {
        return { ...account, error: "Account is not connected" };
      }
      const quota = account.protocol === "codex"
        ? await codexUsage(credential)
        : await antigravityUsage(credential);
      return { ...account, quota };
    } catch (error) {
      if (error instanceof CodexQuotaError) {
        return { ...account, error: error.message, code: error.code, upstream_status: error.upstreamStatus };
      }
      return {
        ...account,
        error: error instanceof Error && error.name === "TimeoutError"
          ? "Provider quota request timed out"
          : "Provider quota unavailable for this account",
      };
    }
  }));
  return { items, total: accounts.length, next_offset: end < accounts.length ? end : null };
}, {
  query: t.Object({
    provider_id: t.Optional(t.String({ minLength: 1 })),
    offset: t.Optional(t.Numeric({ minimum: 0, multipleOf: 1 })),
    limit: t.Optional(t.Numeric({ minimum: 1, maximum: 20, multipleOf: 1 })),
  }),
});
