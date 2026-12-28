import { getDb } from "../db/connection";
import { decryptSecret, encryptSecret } from "./secret.service";
import { logger } from "../logger";
import { validateCredential } from "./credential-validation";
import { isStandardApiProtocol, type ProviderProtocol } from "./provider-appearance";

export type CredentialKind = "api_key" | "codex" | "chatgpt" | "antigravity" | "freebuff" | "qwen" | "atomesus" | "conol" | "perch" | "openfree" | "claude-agent" | "gemini-web" | "junie" | "deveco" | "capy";
export type CredentialMode = "fixed" | "sticky" | "round_robin" | "failover";
export type CredentialBudgetPeriod = "onetime" | "monthly";

export function fallbackCredentialMode(mode: CredentialMode): CredentialMode {
  if (mode === "failover" || mode === "sticky") return mode;
  return "round_robin";
}

export function isRotatingCredentialMode(mode: CredentialMode): boolean {
  return mode === "round_robin" || mode === "failover" || mode === "sticky";
}

export interface ProviderCredential {
  id: string;
  provider_id: string;
  label: string;
  kind: CredentialKind;
  secret: string | null;
  access_token: string | null;
  refresh_token: string | null;
  id_token: string | null;
  account_id: string | null;
  email?: string | null;
  project_id?: string | null;
  managed_project_id?: string | null;
  expires_at?: number | null;
  fingerprint_json?: string | null;
  quota_json?: string | null;
  budget_limit_usd?: number | null;
  budget_period?: CredentialBudgetPeriod;
  budget_spent_usd?: number;
  budget_period_start?: string | null;
  budget_exceeded_at?: string | null;
  is_active: number;
  last_used_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProviderCredentialPublic {
  id: string;
  provider_id: string;
  label: string;
  kind: CredentialKind;
  account_id: string | null;
  email?: string | null;
  project_id?: string | null;
  expires_at?: number | null;
  masked_secret: string | null;
  budget_limit_usd: number | null;
  budget_period: CredentialBudgetPeriod;
  budget_spent_usd: number;
  budget_period_start: string | null;
  budget_exceeded_at: string | null;
  is_active: number;
  last_used_at: string | null;
  last_error: string | null;
  created_at: string;
}

function mask(value: string | null) {
  if (!value) return null;
  if (value.length <= 10) return `${value.slice(0, 3)}...`;
  return `${value.slice(0, 6)}...${value.slice(-4)}`;
}

function toPublic(credential: ProviderCredential): ProviderCredentialPublic {
  return {
    id: credential.id,
    provider_id: credential.provider_id,
    label: credential.label,
    kind: credential.kind,
    account_id: credential.account_id,
    email: credential.email ?? null,
    project_id: credential.project_id ?? null,
    expires_at: credential.expires_at ?? null,
    masked_secret: mask(credential.secret ?? credential.account_id),
    budget_limit_usd: credential.budget_limit_usd ?? null,
    budget_period: (credential.budget_period === "onetime" ? "onetime" : "monthly") as CredentialBudgetPeriod,
    budget_spent_usd: Number(credential.budget_spent_usd ?? 0),
    budget_period_start: credential.budget_period_start ?? null,
    budget_exceeded_at: credential.budget_exceeded_at ?? null,
    is_active: credential.is_active,
    last_used_at: credential.last_used_at,
    last_error: credential.last_error,
    created_at: credential.created_at,
  };
}

function currentBudgetMonth(now = new Date()): string {
  return now.toISOString().slice(0, 7);
}

export const credentialService = {
  rolloverMonthlyBudgets(providerId?: string, now = new Date()): void {
    const db = getDb();
    const month = currentBudgetMonth(now);
    if (providerId) {
      db.query(
        "UPDATE provider_credentials SET budget_spent_usd = 0, budget_exceeded_at = NULL, budget_period_start = ?, updated_at = datetime('now') WHERE provider_id = ? AND budget_period = 'monthly' AND (budget_period_start IS NULL OR budget_period_start != ?)",
      ).run(month, providerId, month);
    } else {
      db.query(
        "UPDATE provider_credentials SET budget_spent_usd = 0, budget_exceeded_at = NULL, budget_period_start = ?, updated_at = datetime('now') WHERE budget_period = 'monthly' AND (budget_period_start IS NULL OR budget_period_start != ?)",
      ).run(month, month);
    }
  },

  findAll(providerId: string): ProviderCredentialPublic[] {
    this.rolloverMonthlyBudgets(providerId);
    const db = getDb();
    return (
      db
        .query(
          "SELECT id FROM provider_credentials WHERE provider_id = ? ORDER BY created_at ASC",
        )
        .all(providerId) as { id: string }[]
    ).map(({ id }) => toPublic(this.findById(id)!));
  },

  findById(id: string): ProviderCredential | null {
    const credential = getDb()
      .query("SELECT * FROM provider_credentials WHERE id = ?")
      .get(id) as ProviderCredential | null;
    if (!credential) return null;
    return {
      ...credential,
      secret: decryptSecret(credential.secret),
      access_token: decryptSecret(credential.access_token),
      refresh_token: decryptSecret(credential.refresh_token),
      id_token: decryptSecret(credential.id_token),
      fingerprint_json: decryptSecret(credential.fingerprint_json),
    };
  },

  status(id: string) {
    const credential = this.findById(id);
    if (!credential) return null;
    return {
      authenticated:
        credential.kind === "api_key"
          ? Boolean(credential.secret)
          : credential.kind === "chatgpt" ||
        credential.kind === "conol" ||
        credential.kind === "openfree" ||
        credential.kind === "capy" ||
        credential.kind === "deveco"
          ? Boolean(credential.secret)
          : credential.kind === "junie"
            ? Boolean(credential.secret || credential.id_token || credential.refresh_token)
            : credential.kind === "perch" ||
            credential.kind === "claude-agent" ||
            credential.kind === "gemini-web"
            ? true
            : Boolean(credential.access_token),
      account_id: credential.account_id,
      email: credential.email ?? null,
      project_id: credential.project_id ?? null,
    };
  },

  disconnect(id: string) {
    return this.update(id, {
      access_token: null,
      refresh_token: null,
      id_token: null,
      account_id: null,
      email: null,
      project_id: null,
      managed_project_id: null,
      expires_at: null,
      fingerprint_json: null,
      quota_json: null,
    });
  },

  hasAuthenticatedCodexAccount() {
    const row = getDb()
      .query(
        "SELECT id FROM provider_credentials WHERE kind = 'codex' AND is_active = 1 AND access_token IS NOT NULL LIMIT 1",
      )
      .get();
    return Boolean(row);
  },

  create(input: {
    provider_id: string;
    label: string;
    kind: CredentialKind;
    secret?: string;
    access_token?: string;
    refresh_token?: string;
    id_token?: string;
    account_id?: string;
    email?: string;
    project_id?: string;
    managed_project_id?: string;
    expires_at?: number;
    fingerprint_json?: string;
    quota_json?: string;
    budget_limit_usd?: number | null;
    budget_period?: CredentialBudgetPeriod;
  }): ProviderCredentialPublic {
    const provider = getDb().query("SELECT protocol FROM providers WHERE id = ?").get(input.provider_id) as { protocol: ProviderProtocol } | null;
    if (!provider) throw new Error("Provider not found");
    validateCredential(provider.protocol, input.kind, input.secret, {
      accessToken: input.access_token,
      refreshToken: input.refresh_token,
      accountId: input.account_id,
      allowIncompleteOAuth: provider.protocol !== "conol",
    });
    const budgetLimit = input.budget_limit_usd ?? null;
    if (budgetLimit !== null) {
      if (!isStandardApiProtocol(provider.protocol)) {
        throw new Error("Budget limits are only supported for standard API key providers");
      }
      if (!Number.isFinite(budgetLimit) || budgetLimit < 0) {
        throw new Error("Budget limit must be a non-negative number");
      }
    }
    const budgetPeriod: CredentialBudgetPeriod = input.budget_period === "onetime" ? "onetime" : "monthly";
    const budgetPeriodStart = budgetLimit !== null
      ? (budgetPeriod === "monthly" ? currentBudgetMonth() : new Date().toISOString())
      : null;
    const budgetExceededAt = budgetLimit !== null && budgetLimit <= 0 ? new Date().toISOString() : null;
    const id = crypto.randomUUID();
    getDb()
      .query(
        "INSERT INTO provider_credentials (id, provider_id, label, kind, secret, access_token, refresh_token, id_token, account_id, email, project_id, managed_project_id, expires_at, fingerprint_json, quota_json, budget_limit_usd, budget_period, budget_spent_usd, budget_period_start, budget_exceeded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)",
      )
      .run(
        id,
        input.provider_id,
        input.label,
        input.kind,
        encryptSecret(input.secret),
        encryptSecret(input.access_token),
        encryptSecret(input.refresh_token),
        encryptSecret(input.id_token),
        input.account_id ?? null,
        input.email ?? null,
        input.project_id ?? null,
        input.managed_project_id ?? null,
        input.expires_at ?? null,
        encryptSecret(input.fingerprint_json),
        input.quota_json ?? null,
        budgetLimit,
        budgetPeriod,
        budgetPeriodStart,
        budgetExceededAt,
      );
    return toPublic(this.findById(id)!);
  },

  update(
    id: string,
    input: {
      label?: string;
      kind?: CredentialKind;
      secret?: string | null;
      is_active?: number;
      access_token?: string | null;
      refresh_token?: string | null;
      id_token?: string | null;
      account_id?: string | null;
      email?: string | null;
      project_id?: string | null;
      managed_project_id?: string | null;
      expires_at?: number | null;
      fingerprint_json?: string | null;
      quota_json?: string | null;
      budget_limit_usd?: number | null;
      budget_period?: CredentialBudgetPeriod;
      reset_budget?: boolean;
    },
  ) {
    const existing = this.findById(id);
    if (!existing) return null;
    const provider = getDb().query("SELECT protocol FROM providers WHERE id = ?").get(existing.provider_id) as { protocol: ProviderProtocol } | null;
    if (!provider) throw new Error("Provider not found");
    if (input.kind !== undefined || input.secret !== undefined) {
      validateCredential(provider.protocol, input.kind ?? existing.kind, input.secret !== undefined ? input.secret : existing.secret, {
        accessToken: input.access_token !== undefined ? input.access_token : existing.access_token,
        refreshToken: input.refresh_token !== undefined ? input.refresh_token : existing.refresh_token,
        accountId: input.account_id !== undefined ? input.account_id : existing.account_id,
        allowIncompleteOAuth: provider.protocol !== "conol",
      });
    }
    if (input.budget_limit_usd !== undefined && input.budget_limit_usd !== null) {
      if (!isStandardApiProtocol(provider.protocol)) {
        throw new Error("Budget limits are only supported for standard API key providers");
      }
      if (!Number.isFinite(input.budget_limit_usd) || input.budget_limit_usd < 0) {
        throw new Error("Budget limit must be a non-negative number");
      }
    }
    const updates: string[] = [];
    const values: any[] = [];
    for (const field of [
      "label",
      "kind",
      "secret",
      "is_active",
      "access_token",
      "refresh_token",
      "id_token",
      "account_id",
      "email",
      "project_id",
      "managed_project_id",
      "expires_at",
      "fingerprint_json",
      "quota_json",
    ] as const) {
      if (input[field] !== undefined) {
        updates.push(`${field} = ?`);
        values.push(input[field]);
      }
    }
    const hasBudgetChange =
      input.budget_limit_usd !== undefined ||
      input.budget_period !== undefined ||
      input.reset_budget === true;
    if (hasBudgetChange) {
      const effectivePeriod: CredentialBudgetPeriod =
        input.budget_period ?? (existing.budget_period === "onetime" ? "onetime" : "monthly");
      const effectiveLimit =
        input.budget_limit_usd !== undefined ? input.budget_limit_usd : (existing.budget_limit_usd ?? null);
      let effectiveSpent = Number(existing.budget_spent_usd ?? 0);
      let effectivePeriodStart = existing.budget_period_start ?? null;

      if (input.reset_budget) {
        effectiveSpent = 0;
        effectivePeriodStart = effectivePeriod === "monthly" ? currentBudgetMonth() : new Date().toISOString();
      } else if (effectivePeriod === "monthly") {
        const month = currentBudgetMonth();
        if (effectivePeriodStart !== month) {
          effectiveSpent = 0;
          effectivePeriodStart = month;
        }
      } else if (effectivePeriod === "onetime" && !effectivePeriodStart) {
        effectivePeriodStart = new Date().toISOString();
      }

      const effectiveExceededAt =
        effectiveLimit !== null && effectiveSpent >= effectiveLimit
          ? (existing.budget_exceeded_at ?? new Date().toISOString())
          : null;

      updates.push(
        "budget_limit_usd = ?",
        "budget_period = ?",
        "budget_spent_usd = ?",
        "budget_period_start = ?",
        "budget_exceeded_at = ?",
      );
      values.push(
        effectiveLimit,
        effectivePeriod,
        effectiveSpent,
        effectivePeriodStart,
        effectiveExceededAt,
      );
    }
    if (!updates.length)
      return this.findById(id) ? toPublic(this.findById(id)!) : null;
    updates.push("updated_at = datetime('now')");
    values.push(id);
    getDb()
      .query(
        `UPDATE provider_credentials SET ${updates.join(", ")} WHERE id = ?`,
      )
      .run(
        ...values.map((value, index) =>
          index < values.length - 1 &&
          ["secret", "access_token", "refresh_token", "id_token"].includes(
            updates[index]?.split(" ")[0],
          )
            ? encryptSecret(value as string | null)
            : updates[index]?.startsWith("fingerprint_json ")
              ? encryptSecret(value as string | null)
              : value,
        ),
      );
    const result = this.findById(id);
    return result ? toPublic(result) : null;
  },

  remove(id: string) {
    return (
      getDb().query("DELETE FROM provider_credentials WHERE id = ?").run(id)
        .changes > 0
    );
  },

  beginRequest(providerId: string) {
    const db = getDb();
    db.query(
      "INSERT INTO provider_credential_rotation (provider_id, request_sequence, updated_at) VALUES (?, 1, datetime('now')) ON CONFLICT(provider_id) DO UPDATE SET request_sequence = request_sequence + 1, updated_at = datetime('now')",
    ).run(providerId);
    return (
      db
        .query(
          "SELECT request_sequence FROM provider_credential_rotation WHERE provider_id = ?",
        )
        .get(providerId) as { request_sequence: number }
    ).request_sequence;
  },

  resetBudget(id: string) {
    return this.update(id, { reset_budget: true });
  },

  recordSpend(id: string, costUsd: number, now = new Date()): void {
    const db = getDb();
    const existing = db
      .query("SELECT provider_id, budget_limit_usd, budget_period, budget_period_start, budget_exceeded_at FROM provider_credentials WHERE id = ?")
      .get(id) as {
      provider_id: string;
      budget_limit_usd: number | null;
      budget_period: string;
      budget_period_start: string | null;
      budget_exceeded_at: string | null;
    } | null;
    if (!existing) return;
    if (existing.budget_period === "monthly") {
      this.rolloverMonthlyBudgets(existing.provider_id, now);
    }
    const delta = Number.isFinite(costUsd) && costUsd > 0 ? costUsd : 0;
    const exceededTimestamp = now.toISOString();
    db.query(
      `UPDATE provider_credentials
       SET budget_spent_usd = budget_spent_usd + ?,
           budget_exceeded_at = CASE
             WHEN budget_limit_usd IS NOT NULL AND (budget_spent_usd + ?) >= budget_limit_usd
             THEN COALESCE(budget_exceeded_at, ?)
             ELSE budget_exceeded_at
           END,
           updated_at = datetime('now')
       WHERE id = ?`,
    ).run(delta, delta, exceededTimestamp, id);
    if (!existing.budget_exceeded_at && existing.budget_limit_usd !== null) {
      const updated = db
        .query("SELECT budget_spent_usd, budget_limit_usd, budget_exceeded_at FROM provider_credentials WHERE id = ?")
        .get(id) as { budget_spent_usd: number; budget_limit_usd: number | null; budget_exceeded_at: string | null } | null;
      if (updated?.budget_exceeded_at) {
        logger.warn("Credential budget limit reached; credential marked invalid until reset or rollover", {
          credential_id: id,
          provider_id: existing.provider_id,
          budget_spent_usd: updated.budget_spent_usd,
          budget_limit_usd: updated.budget_limit_usd,
        });
      }
    }
  },

  select(
    providerId: string,
    mode: CredentialMode,
    fixedId?: string | null,
    requestSequence?: number,
  ): ProviderCredential | null {
    this.rolloverMonthlyBudgets(providerId);
    const db = getDb();
    const provider = db
      .query("SELECT protocol FROM providers WHERE id = ?")
      .get(providerId) as { protocol: string } | null;
    const budgetEligibility = (alias: string) =>
      `(${alias}.budget_limit_usd IS NULL OR (${alias}.budget_exceeded_at IS NULL AND ${alias}.budget_spent_usd < ${alias}.budget_limit_usd))`;
    const credentialEligibility = (alias: string) =>
      `(${
        provider?.protocol === "codex"
          ? `${alias}.kind = 'codex' AND ${alias}.access_token IS NOT NULL`
          : provider?.protocol === "chatgpt"
            ? `${alias}.kind = 'chatgpt' AND (${alias}.secret IS NOT NULL OR ${alias}.access_token IS NOT NULL)`
          : provider?.protocol === "antigravity"
            ? `${alias}.kind = 'antigravity' AND ${alias}.refresh_token IS NOT NULL`
            : provider?.protocol === "freebuff"
              ? `${alias}.kind = 'freebuff' AND ${alias}.secret IS NOT NULL`
             : provider?.protocol === "qwen"
                 ? `${alias}.kind = 'qwen' AND ${alias}.secret IS NOT NULL`
               : provider?.protocol === "atomesus"
                 ? `${alias}.kind = 'atomesus' AND ${alias}.secret IS NOT NULL`
               : provider?.protocol === "conol"
                 ? `${alias}.kind = 'conol' AND ${alias}.secret IS NOT NULL AND ${alias}.account_id IS NOT NULL`
               : provider?.protocol === "perch"
                 ? `${alias}.kind = 'perch'`
                : provider?.protocol === "openfree"
                  ? `${alias}.kind = 'openfree' AND ${alias}.secret IS NOT NULL`
                : provider?.protocol === "claude-agent"
                  ? `${alias}.kind IN ('claude-agent', 'api_key')`
                : provider?.protocol === "deepai"
                  ? `${alias}.kind = 'api_key' AND ${alias}.secret IS NOT NULL`
                : provider?.protocol === "gemini-web"
                  ? `${alias}.kind = 'gemini-web'`
                : provider?.protocol === "deveco"
                  ? `${alias}.kind = 'deveco' AND ${alias}.secret IS NOT NULL`
                : provider?.protocol === "junie"
                  ? `${alias}.kind = 'junie' AND (${alias}.secret IS NOT NULL OR ${alias}.id_token IS NOT NULL OR ${alias}.refresh_token IS NOT NULL)`
                : provider?.protocol === "ccode"
                  ? `${alias}.kind = 'api_key' AND ${alias}.secret IS NOT NULL`
                : provider?.protocol === "capy"
                  ? `${alias}.kind = 'capy' AND ${alias}.secret IS NOT NULL`
                : `${alias}.kind = 'api_key' AND (${alias}.secret IS NOT NULL OR NOT EXISTS (SELECT 1 FROM provider_credentials configured WHERE configured.provider_id = ${alias}.provider_id AND configured.kind = 'api_key' AND configured.is_active = 1 AND configured.secret IS NOT NULL))`
      }) AND ${budgetEligibility(alias)}`;
    if (mode === "fixed" && fixedId) {
      const raw = db
        .query(
          `SELECT id FROM provider_credentials c WHERE c.id = ? AND c.provider_id = ? AND c.is_active = 1 AND ${credentialEligibility("c")}`,
        )
        .get(fixedId, providerId) as { id: string } | null;
      const row = raw ? this.findById(raw.id) : null;
      if (row)
        db.query(
          "UPDATE provider_credentials SET last_used_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
        ).run(row.id);
      return row;
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      const sequence =
        requestSequence ??
        (
          db
            .query(
              "SELECT request_sequence FROM provider_credential_rotation WHERE provider_id = ?",
            )
            .get(providerId) as { request_sequence?: number } | null
        )?.request_sequence ??
        0;
      const candidates = db
        .query(
          `SELECT c.id FROM provider_credentials c LEFT JOIN provider_credential_cooldown cooldown ON cooldown.credential_id = c.id AND cooldown.cooldown_until_sequence >= ? WHERE c.provider_id = ? AND c.is_active = 1 AND ${credentialEligibility("c")} AND cooldown.credential_id IS NULL ORDER BY c.secret IS NULL ASC, c.created_at ASC, c.id ASC`,
        )
        .all(sequence, providerId) as { id: string }[];
      if (!candidates.length) {
        const fallback = db
          .query(
            `SELECT c.id FROM provider_credentials c WHERE c.provider_id = ? AND c.is_active = 1 AND ${credentialEligibility("c")} ORDER BY c.secret IS NULL ASC, c.created_at ASC, c.id ASC LIMIT 1`,
          )
          .get(providerId) as { id: string } | null;
        if (!fallback) {
          db.query(
            "DELETE FROM provider_credential_rotation WHERE provider_id = ?",
          ).run(providerId);
          db.exec("COMMIT");
          return null;
        }
        db.query(
          "DELETE FROM provider_credential_cooldown WHERE credential_id = ?",
        ).run(fallback.id);
        candidates.push(fallback);
      }
      const state = db
        .query(
          "SELECT last_credential_id FROM provider_credential_rotation WHERE provider_id = ?",
        )
        .get(providerId) as { last_credential_id: string | null } | null;
      const previousIndex = state?.last_credential_id
        ? candidates.findIndex(
            (candidate) => candidate.id === state.last_credential_id,
          )
        : -1;
      let selectedIndex: number;
      if (mode === "sticky") {
        if (fixedId) {
          const fixedIndex = candidates.findIndex(
            (candidate) => candidate.id === fixedId,
          );
          selectedIndex = fixedIndex >= 0 ? fixedIndex : 0;
        } else {
          selectedIndex = 0;
        }
      } else if (mode === "failover") {
        if (state?.last_credential_id) {
          const lastIndex = candidates.findIndex(
            (candidate) => candidate.id === state.last_credential_id,
          );
          if (lastIndex >= 0) {
            selectedIndex = lastIndex;
          } else if (fixedId) {
            const fixedIndex = candidates.findIndex(
              (candidate) => candidate.id === fixedId,
            );
            selectedIndex = fixedIndex >= 0 ? fixedIndex : 0;
          } else {
            selectedIndex = 0;
          }
        } else if (fixedId) {
          const fixedIndex = candidates.findIndex(
            (candidate) => candidate.id === fixedId,
          );
          selectedIndex = fixedIndex >= 0 ? fixedIndex : 0;
        } else {
          selectedIndex = 0;
        }
      } else {
        selectedIndex = (previousIndex + 1) % candidates.length;
      }
      const selected = candidates[selectedIndex];
      db.query(
        "INSERT INTO provider_credential_rotation (provider_id, last_credential_id, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(provider_id) DO UPDATE SET last_credential_id = excluded.last_credential_id, updated_at = datetime('now')",
      ).run(providerId, selected.id);
      db.query(
        "UPDATE provider_credentials SET last_used_at = strftime('%Y-%m-%d %H:%M:%f', 'now'), updated_at = datetime('now') WHERE id = ?",
      ).run(selected.id);
      db.query(
        "DELETE FROM provider_credential_cooldown WHERE provider_id = ? AND cooldown_until_sequence < ?",
      ).run(providerId, sequence);
      db.exec("COMMIT");
      return this.findById(selected.id);
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  },

  markCooldown(
    id: string,
    requests = 10,
    reason?: string,
    requestSequence?: number,
  ) {
    const credential = this.findById(id);
    if (!credential) return;
    const db = getDb();
    const sequence =
      requestSequence ??
      (
        db
          .query(
            "SELECT request_sequence FROM provider_credential_rotation WHERE provider_id = ?",
          )
          .get(credential.provider_id) as { request_sequence?: number } | null
      )?.request_sequence ??
      0;
    getDb()
      .query(
        "INSERT INTO provider_credential_cooldown (credential_id, provider_id, remaining_requests, cooldown_until_sequence, reason, updated_at) VALUES (?, ?, ?, ?, ?, datetime('now')) ON CONFLICT(credential_id) DO UPDATE SET remaining_requests = excluded.remaining_requests, cooldown_until_sequence = excluded.cooldown_until_sequence, reason = excluded.reason, updated_at = datetime('now')",
      )
      .run(
        id,
        credential.provider_id,
        requests,
        sequence + requests,
        reason?.slice(0, 500) ?? null,
      );
    logger.warn("Credential placed on request cooldown", {
      credential_id: id,
      provider_id: credential.provider_id,
      remaining_requests: requests,
      reason,
    });
  },

  clearCooldown(id: string) {
    getDb()
      .query("DELETE FROM provider_credential_cooldown WHERE credential_id = ?")
      .run(id);
  },

  markError(id: string, message: string) {
    getDb()
      .query(
        "UPDATE provider_credentials SET last_error = ?, updated_at = datetime('now') WHERE id = ?",
      )
      .run(message.slice(0, 500), id);
    logger.warn("Provider credential failed", {
      credential_id: id,
      error: message,
    });
  },

  clearError(id: string) {
    getDb()
      .query(
        "UPDATE provider_credentials SET last_error = NULL, updated_at = datetime('now') WHERE id = ?",
      )
      .run(id);
  },
};
