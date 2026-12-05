import { Elysia, t } from "elysia";
import { credentialService } from "../services/credential.service";
import { providerService } from "../services/provider.service";
import { ccodeLimits } from "../integrations/ccode";

export const ccodeUsagePlugin = (app: Elysia) =>
  app.get(
    "/api/ccode/usage",
    async ({ query, set }) => {
      try {
        const credential = credentialService.findById(query.credential_id);
        if (!credential || credential.kind !== "api_key")
          throw new Error("CCode credential not found");
        const provider = providerService.findById(credential.provider_id);
        if (!provider || provider.protocol !== "ccode")
          throw new Error("CCode credential not found");
        return await ccodeLimits(credential, provider.base_url);
      } catch (error: any) {
        set.status = 502;
        return { error: error.message || "CCode usage request failed" };
      }
    },
    { query: t.Object({ credential_id: t.String() }) },
  );
