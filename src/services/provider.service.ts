import { getDb } from "../db/connection";
import type { CredentialKind, CredentialMode } from "./credential.service";
import type { ProviderProtocol } from "./provider-appearance";
import { publicAvatar } from "./avatar.service";
import { decryptSecret, encryptSecret } from "./secret.service";
import { credentialKindForProtocol, validateCredential } from "./credential-validation";

export type ProviderBillingType = "pay_as_you_go" | "subscription" | "free";

export function defaultBillingTypeForProvider(protocol: string, name?: string, baseUrl?: string): ProviderBillingType {
  const normProto = (protocol || "").toLowerCase();
  const normName = (name || "").toLowerCase();
  const normUrl = (baseUrl || "").toLowerCase();

  if (normProto === "openfree" || normProto === "gemini-web" || normProto === "junie") return "free";
  if (
    normProto === "antigravity" ||
    normProto === "codex" ||
    normProto === "chatgpt" ||
    normProto === "perch" ||
    normProto === "ccode" ||
    normProto === "capy" ||
    normProto === "claude-agent" ||
    normProto === "deepai" ||
    normName.includes("claude-agent") ||
    normName.includes("claude agent") ||
    normName.includes("perch") ||
    normName.includes("ccode") ||
    normName.includes("capy") ||
    normName.includes("deepcode") ||
    normName.includes("antigravity") ||
    normName.includes("codex") ||
    normUrl.includes("perch") ||
    normUrl.includes("deepcode")
  ) {
    return "subscription";
  }
  return "pay_as_you_go";
}

export interface Provider {
  id: string;
  name: string;
  base_url: string;
  api_key: string;
  avatar: string | null;
  protocol: ProviderProtocol;
  custom_headers: Record<string, string> | string;
  credential_mode: CredentialMode;
  fixed_credential_id: string | null;
  billing_type: ProviderBillingType;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface ProviderPublic {
  id: string;
  name: string;
  base_url: string;
  /** Resolved display avatar (media URL, external URL, or null). */
  avatar: string | null;
  /** Fallback icon URLs, in order. */
  avatar_sources: string[];
  /** Raw custom avatar persisted by the user (data URL, URL, or null). */
  avatar_override: string | null;
  protocol: ProviderProtocol;
  credential_mode: CredentialMode;
  fixed_credential_id: string | null;
  billing_type: ProviderBillingType;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export type CreateProviderInput = {
  name: string;
  base_url: string;
  api_key?: string;
  account_id?: string;
  avatar?: string;
  protocol?: ProviderProtocol;
  custom_headers?: Record<string, string>;
  credential_mode?: CredentialMode;
  fixed_credential_id?: string | null;
  billing_type?: ProviderBillingType;
};

export type UpdateProviderInput = {
  name?: string;
  base_url?: string;
  api_key?: string;
  avatar?: string | null;
  protocol?: ProviderProtocol;
  custom_headers?: Record<string, string>;
  credential_mode?: CredentialMode;
  fixed_credential_id?: string | null;
  billing_type?: ProviderBillingType;
  is_active?: number;
};

export function providerPrefix(name: string): string {
  return name.toLowerCase().replace(/\s+/g, "");
}

const forbiddenHeaderNames = new Set([
  "authorization",
  "host",
  "content-length",
  "connection",
  "transfer-encoding",
  "cookie",
  "set-cookie",
  "x-api-key",
  "anthropic-version",
  "x-opencode-session",
  "x-session-id",
  "content-type",
]);

export function validateCustomHeaders(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Custom headers must be a JSON object of header names and values");
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > 50) throw new Error("A provider can have at most 50 custom headers");
  const headers: Record<string, string> = {};
  for (const [rawName, rawValue] of entries) {
    const name = rawName.trim();
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name))
      throw new Error(`Invalid custom header name: ${rawName}`);
    if (forbiddenHeaderNames.has(name.toLowerCase()))
      throw new Error(`Custom header "${name}" is managed by Saturn and cannot be overridden`);
    if (typeof rawValue !== "string" || /[\r\n\0]/.test(rawValue))
      throw new Error(`Custom header "${name}" must have a single-line string value`);
    headers[name] = rawValue;
  }
  return headers;
}

function toPublic(p: Provider): ProviderPublic {
  const { avatar, sources } = publicAvatar({
    id: p.id,
    avatar: p.avatar,
    protocol: p.protocol ?? "openai",
    baseUrl: p.base_url,
  });
  return {
    id: p.id,
    name: p.name,
    base_url: p.base_url,
    avatar,
    avatar_sources: sources,
    avatar_override: p.avatar,
    protocol: p.protocol ?? "openai",
    credential_mode: p.credential_mode ?? "fixed",
    fixed_credential_id: p.fixed_credential_id ?? null,
    billing_type: p.billing_type ?? defaultBillingTypeForProvider(p.protocol ?? "openai", p.name, p.base_url),
    is_active: p.is_active,
    created_at: p.created_at,
    updated_at: p.updated_at,
  };
}

function withDecryptedApiKey(provider: Provider | null): Provider | null {
  if (!provider) return null;
  return {
    ...provider,
    api_key: decryptSecret(provider.api_key) ?? "",
  };
}

export function withDecryptedProviderHeaders(provider: Provider | null): Provider | null {
  if (!provider) return null;
  // Idempotent: findById/findByName already return decrypted objects.
  // Calling this twice must not wipe headers.
  if (
    provider.custom_headers &&
    typeof provider.custom_headers === "object" &&
    !Array.isArray(provider.custom_headers)
  ) {
    try {
      return { ...provider, custom_headers: validateCustomHeaders(provider.custom_headers) };
    } catch {
      return { ...provider, custom_headers: {} };
    }
  }
  let customHeaders: Record<string, string> = {};
  const encryptedHeaders = provider.custom_headers as unknown as string;
  try {
    const parsed = JSON.parse(encryptedHeaders === "enc:v1:" ? "{}" : decryptSecret(encryptedHeaders) ?? "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) customHeaders = validateCustomHeaders(parsed);
  } catch {
    customHeaders = {};
  }
  return { ...provider, custom_headers: customHeaders };
}

export const providerService = {
  findAll(): ProviderPublic[] {
    const db = getDb();
    return (
      db
        .query("SELECT * FROM providers ORDER BY created_at DESC")
        .all() as Provider[]
    ).map(toPublic);
  },

  findById(id: string): Provider | null {
    const db = getDb();
    return withDecryptedProviderHeaders(withDecryptedApiKey(
      db.query("SELECT * FROM providers WHERE id = ?").get(id) as Provider | null,
    ));
  },

  findPublicById(id: string): ProviderPublic | null {
    const db = getDb();
    const row = db.query("SELECT * FROM providers WHERE id = ?").get(id) as Provider | null;
    return row ? toPublic(row) : null;
  },

  findByName(name: string): Provider | null {
    const db = getDb();
    return withDecryptedProviderHeaders(withDecryptedApiKey(
      db
        .query(
          "SELECT * FROM providers WHERE LOWER(REPLACE(name, ' ', '')) = LOWER(?)",
        )
        .get(providerPrefix(name.trim())) as Provider | null,
    ));
  },

  create(input: CreateProviderInput): ProviderPublic {
    const db = getDb();
    const protocol = input.protocol ?? "openai";
    const kind = credentialKindForProtocol(protocol);
    validateCredential(protocol, kind, protocol === "codex" || protocol === "antigravity" ? undefined : input.api_key, {
      accountId: input.account_id,
      allowIncompleteOAuth: protocol === "codex" || protocol === "antigravity" || protocol === "chatgpt" || protocol === "deepai",
      allowEmptySecret: protocol !== "openfree" && protocol !== "deepai",
    });
    const id = crypto.randomUUID();
    const encryptedApiKey = input.api_key
      ? encryptSecret(input.api_key)
      : null;
    const encryptedHeaders = encryptSecret(JSON.stringify(validateCustomHeaders(input.custom_headers ?? {})));
    const billingType = input.billing_type ?? defaultBillingTypeForProvider(protocol, input.name, input.base_url);
    db.query(
      "INSERT INTO providers (id, name, base_url, api_key, avatar, protocol, custom_headers, billing_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(
      id,
      input.name,
      input.base_url.replace(/\/+$/, ""),
      encryptedApiKey ?? "",
      input.avatar ?? null,
      protocol,
      encryptedHeaders,
      billingType,
    );
    const credentialId = crypto.randomUUID();
    db.query(
      "INSERT INTO provider_credentials (id, provider_id, label, kind, secret, account_id) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(
      credentialId,
      id,
      protocol === "codex"
        ? "Codex session"
        : protocol === "chatgpt"
          ? "ChatGPT session"
          : protocol === "antigravity"
          ? "Google account"
          : protocol === "freebuff"
            ? "Freebuff token"
             : protocol === "qwen"
               ? "Qwen token"
               : protocol === "atomesus"
                 ? "Atomesus token"
               : protocol === "conol"
                 ? "Conol cookie"
               : protocol === "perch"
                 ? "Perch session"
                : protocol === "openfree"
                  ? "OpenCode Zen account"
                : protocol === "claude-agent"
                  ? "Claude Code login"
        : protocol === "deepai"
          ? "DeepAI Code account"
        : protocol === "gemini-web"
          ? "Gemini Web session"
        : protocol === "deveco"
          ? "Huawei account"
        : protocol === "junie"
          ? "Junie account"
        : protocol === "ccode"
          ? "CCode API key"
        : protocol === "capy"
          ? "Capy cookie"
                : "Default API key",
      protocol === "codex"
        ? "codex"
        : protocol === "chatgpt"
          ? "chatgpt"
          : protocol === "antigravity"
          ? "antigravity"
          : protocol === "freebuff"
            ? "freebuff"
             : protocol === "qwen"
               ? "qwen"
               : protocol === "atomesus"
                 ? "atomesus"
               : protocol === "conol"
                 ? "conol"
               : protocol === "perch"
                 ? "perch"
               : protocol === "openfree"
                 ? "openfree"
               : protocol === "claude-agent"
                 ? "claude-agent"
               : protocol === "gemini-web"
                 ? "gemini-web"
               : protocol === "deveco"
                 ? "deveco"
               : protocol === "junie"
                 ? "junie"
               : protocol === "capy"
                 ? "capy"
               : "api_key",
      protocol === "antigravity" ? null : encryptedApiKey,
      input.account_id ?? null,
    );
    db.query("UPDATE providers SET fixed_credential_id = ? WHERE id = ?").run(
      credentialId,
      id,
    );
    return this.findPublicById(id)!;
  },

  update(id: string, input: UpdateProviderInput): ProviderPublic | null {
    const db = getDb();
    const existing = this.findById(id);
    if (!existing) return null;

    const updates: string[] = [];
    const values: any[] = [];
    const protocol = input.protocol ?? existing.protocol;
    if (input.api_key !== undefined && (protocol === "codex" || protocol === "antigravity")) {
      throw new Error(`Provider protocol '${protocol}' does not accept api_key credentials`);
    }
    if (input.protocol !== undefined || input.api_key !== undefined || protocol === "openfree") {
      const automatic = db.query("SELECT kind, secret FROM provider_credentials WHERE provider_id = ? AND id = COALESCE(?, id) LIMIT 1").get(id, existing.fixed_credential_id) as { kind: CredentialKind; secret: string | null } | null;
      const expectedKind = credentialKindForProtocol(protocol);
      const secret = input.api_key !== undefined
        ? input.api_key
        : automatic?.kind === expectedKind
          ? decryptSecret(automatic.secret)
          : existing.api_key;
      if (protocol === "openfree" && !secret?.trim()) {
        throw new Error("OpenCode Zen API key is required for OpenFREE.");
      }
      if (automatic && input.protocol !== undefined) {
        validateCredential(protocol, automatic.kind, secret, {
          allowEmptySecret: protocol === "perch" || protocol === "deepai" || protocol === "gemini-web" || protocol === "junie",
        });
      } else {
        validateCredential(protocol, expectedKind, secret, {
          allowEmptySecret: protocol === "perch" || protocol === "deepai" || protocol === "junie",
        });
      }
    }

    if (input.name !== undefined) {
      updates.push("name = ?");
      values.push(input.name);
    }
    if (input.base_url !== undefined) {
      updates.push("base_url = ?");
      values.push(input.base_url.replace(/\/+$/, ""));
    }
    if (input.api_key !== undefined) {
      const encryptedApiKey = encryptSecret(input.api_key)!;
      updates.push("api_key = ?");
      values.push(encryptedApiKey);
      db.query(
        "UPDATE provider_credentials SET secret = ?, updated_at = datetime('now') WHERE provider_id = ? AND id = COALESCE((SELECT fixed_credential_id FROM providers WHERE id = ?), id) AND kind IN ('api_key', 'codex', 'chatgpt', 'freebuff', 'qwen', 'atomesus', 'perch', 'openfree', 'claude-agent', 'junie', 'capy')",
      ).run(encryptedApiKey, id, id);
    }
    if (input.avatar !== undefined) {
      updates.push("avatar = ?");
      values.push(input.avatar);
    }
    if (input.protocol !== undefined) {
      updates.push("protocol = ?");
      values.push(input.protocol);
    }
    if (input.custom_headers !== undefined) {
      updates.push("custom_headers = ?");
      values.push(encryptSecret(JSON.stringify(validateCustomHeaders(input.custom_headers))));
    }
    if (input.credential_mode !== undefined) {
      updates.push("credential_mode = ?");
      values.push(input.credential_mode);
    }
    if (input.fixed_credential_id !== undefined) {
      if (input.fixed_credential_id !== null) {
        const fixed = db
          .query("SELECT kind FROM provider_credentials WHERE id = ? AND provider_id = ?")
          .get(input.fixed_credential_id, id) as { kind: CredentialKind } | null;
        if (!fixed) {
          throw new Error("fixed_credential_id must reference a credential belonging to this provider");
        }
        validateCredential(protocol, fixed.kind, undefined, { allowIncompleteOAuth: true });
      }
      updates.push("fixed_credential_id = ?");
      values.push(input.fixed_credential_id);
    }
    if (input.is_active !== undefined) {
      updates.push("is_active = ?");
      values.push(input.is_active);
    }
    if (input.billing_type !== undefined) {
      updates.push("billing_type = ?");
      values.push(input.billing_type);
    }

    if (updates.length === 0) return this.findPublicById(id);

    updates.push("updated_at = datetime('now')");
    values.push(id);

    db.query(`UPDATE providers SET ${updates.join(", ")} WHERE id = ?`).run(
      ...values,
    );

    return this.findPublicById(id);
  },

  remove(id: string): boolean {
    const db = getDb();
    const result = db.query("DELETE FROM providers WHERE id = ?").run(id);
    return result.changes > 0;
  },

  toggleActive(id: string): ProviderPublic | null {
    const db = getDb();
    const provider = this.findById(id);
    if (!provider) return null;
    return this.update(id, {
      is_active: provider.is_active ? 0 : 1,
    });
  },
};
