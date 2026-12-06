process.env.DB_PATH = ":memory:";

import { beforeEach, describe, expect, test } from "bun:test";
import { getDb } from "../db/connection";
import { providerService } from "./provider.service";
import { modelService } from "./model.service";
import { credentialService } from "./credential.service";
import { usageService } from "./usage.service";

describe("Credential dollar budgets", () => {
  const db = getDb();

  beforeEach(() => {
    db.exec(`
      DELETE FROM usage_log;
      DELETE FROM provider_credential_cooldown;
      DELETE FROM provider_credential_rotation;
      DELETE FROM provider_credentials;
      DELETE FROM model_pricing_tiers;
      DELETE FROM models;
      DELETE FROM providers;
    `);
  });

  test("only allows budget limits on standard API protocols", () => {
    const deepai = providerService.create({
      name: "DeepAI",
      base_url: "https://api.deepai.org",
      protocol: "deepai",
    });

    expect(() =>
      credentialService.create({
        provider_id: deepai.id,
        label: "DeepAI Key",
        kind: "api_key",
        secret: "sk-deepai",
        budget_limit_usd: 10,
        budget_period: "monthly",
      }),
    ).toThrow("Budget limits are only supported for standard API key providers");
  });

  test("invalidates credential on budget hit and fails over to next credential", () => {
    const provider = providerService.create({
      name: "OpenAI",
      base_url: "https://api.openai.com/v1",
      protocol: "openai",
      credential_mode: "failover",
    });
    const model = modelService.create({
      provider_id: provider.id,
      model_id: "gpt-4o",
      pricing_tiers: [
        {
          threshold_tokens: 0,
          input_per_million: 1000, // $1 per 1k input tokens for easy test math
          output_per_million: 2000, // $2 per 1k output tokens
          cache_read_per_million: 0,
          cache_write_per_million: 0,
        },
      ],
    });

    const cred1 = credentialService.create({
      provider_id: provider.id,
      label: "Key 1",
      kind: "api_key",
      secret: "sk-key-1",
      budget_limit_usd: 2.5,
      budget_period: "onetime",
    });
    const cred2 = credentialService.create({
      provider_id: provider.id,
      label: "Key 2",
      kind: "api_key",
      secret: "sk-key-2",
      budget_limit_usd: 5.0,
      budget_period: "monthly",
    });

    // First selection picks Key 1 (preferred via fixedId)
    const first = credentialService.select(provider.id, "failover", cred1.id);
    expect(first?.id).toBe(cred1.id);

    // Spend $1.00 on Key 1 (1000 prompt tokens * $1000/1M = $1.00)
    usageService.record(provider.id, model.id, model.model_id, 1000, 0, 100, 100, {
      credentialId: cred1.id,
    });
    const afterFirst = credentialService.findById(cred1.id)!;
    expect(afterFirst.budget_spent_usd).toBeCloseTo(1.0, 6);
    expect(afterFirst.budget_exceeded_at).toBeNull();
    expect(credentialService.select(provider.id, "failover", cred1.id)?.id).toBe(cred1.id);

    // Spend another $2.00 on Key 1 -> total $3.00 >= $2.50 limit -> Key 1 invalidated
    usageService.record(provider.id, model.id, model.model_id, 0, 1000, 100, 100, {
      credentialId: cred1.id,
    });
    const afterExceed = credentialService.findById(cred1.id)!;
    expect(afterExceed.budget_spent_usd).toBeCloseTo(3.0, 6);
    expect(afterExceed.budget_exceeded_at).not.toBeNull();

    // Next selection automatically switches to Key 2!
    const next = credentialService.select(provider.id, "failover", cred1.id);
    expect(next?.id).toBe(cred2.id);

    // Exhaust Key 2 as well -> select returns null (never bypasses budget exhaustion)
    usageService.record(provider.id, model.id, model.model_id, 5000, 0, 100, 100, {
      credentialId: cred2.id,
    });
    expect(credentialService.select(provider.id, "failover", cred1.id)).toBeNull();
    expect(credentialService.select(provider.id, "round_robin")).toBeNull();

    // Raising Key 1's limit above $3.00 re-validates Key 1
    const raised = credentialService.update(cred1.id, { budget_limit_usd: 5.0 });
    expect(raised?.budget_exceeded_at).toBeNull();
    expect(credentialService.select(provider.id, "failover", cred1.id)?.id).toBe(cred1.id);

    // Resetting Key 2's budget re-validates Key 2
    const reset = credentialService.resetBudget(cred2.id);
    expect(reset?.budget_spent_usd).toBe(0);
    expect(reset?.budget_exceeded_at).toBeNull();
  });

  test("monthly budgets roll over on a new month while onetime budgets stay exhausted", () => {
    const provider = providerService.create({
      name: "Anthropic",
      base_url: "https://api.anthropic.com",
      protocol: "anthropic",
      credential_mode: "round_robin",
    });

    const onetimeCred = credentialService.create({
      provider_id: provider.id,
      label: "One-time Key",
      kind: "api_key",
      secret: "sk-ant-1",
      budget_limit_usd: 1.0,
      budget_period: "onetime",
    });
    const monthlyCred = credentialService.create({
      provider_id: provider.id,
      label: "Monthly Key",
      kind: "api_key",
      secret: "sk-ant-2",
      budget_limit_usd: 1.0,
      budget_period: "monthly",
    });

    credentialService.recordSpend(onetimeCred.id, 1.5);
    credentialService.recordSpend(monthlyCred.id, 1.5);

    expect(credentialService.findById(onetimeCred.id)?.budget_exceeded_at).not.toBeNull();
    expect(credentialService.findById(monthlyCred.id)?.budget_exceeded_at).not.toBeNull();

    // Simulate next month
    const nextMonth = new Date(Date.UTC(2099, 0, 15));
    credentialService.rolloverMonthlyBudgets(provider.id, nextMonth);

    const onetimeAfter = credentialService.findById(onetimeCred.id)!;
    const monthlyAfter = credentialService.findById(monthlyCred.id)!;

    expect(onetimeAfter.budget_spent_usd).toBeCloseTo(1.5, 6);
    expect(onetimeAfter.budget_exceeded_at).not.toBeNull();

    expect(monthlyAfter.budget_spent_usd).toBe(0);
    expect(monthlyAfter.budget_exceeded_at).toBeNull();
    expect(monthlyAfter.budget_period_start).toBe("2099-01");
  });

  test("sticky mode preserves primary credential for cache and only switches on cooldown or budget limit", () => {
    const provider = providerService.create({
      name: "Anthropic Sticky",
      base_url: "https://api.anthropic.com",
      protocol: "anthropic",
      credential_mode: "sticky",
    });

    const primary = credentialService.create({
      provider_id: provider.id,
      label: "Primary",
      kind: "api_key",
      secret: "sk-primary",
      budget_limit_usd: 2.0,
      budget_period: "onetime",
    });
    const secondary = credentialService.create({
      provider_id: provider.id,
      label: "Secondary",
      kind: "api_key",
      secret: "sk-secondary",
      budget_limit_usd: 5.0,
      budget_period: "monthly",
    });

    // Repeated calls stay on primary (cache-preserving)
    for (let i = 0; i < 4; i++) {
      const seq = credentialService.beginRequest(provider.id);
      expect(credentialService.select(provider.id, "sticky", primary.id, seq)?.id).toBe(primary.id);
    }

    // Temporary cooldown switches to secondary, then returns to primary once cooldown expires
    const cooldownSeq = credentialService.beginRequest(provider.id);
    credentialService.markCooldown(primary.id, 1, "rate limit", cooldownSeq);
    expect(credentialService.select(provider.id, "sticky", primary.id, cooldownSeq)?.id).toBe(secondary.id);
    const nextSeq = credentialService.beginRequest(provider.id);
    expect(credentialService.select(provider.id, "sticky", primary.id, nextSeq)?.id).toBe(secondary.id);
    const afterCooldownSeq = credentialService.beginRequest(provider.id);
    expect(credentialService.select(provider.id, "sticky", primary.id, afterCooldownSeq)?.id).toBe(primary.id);

    // Budget exhaustion switches permanently to secondary until reset
    credentialService.recordSpend(primary.id, 2.0);
    expect(credentialService.select(provider.id, "sticky", primary.id)?.id).toBe(secondary.id);
    expect(credentialService.select(provider.id, "sticky", primary.id)?.id).toBe(secondary.id);

    credentialService.resetBudget(primary.id);
    expect(credentialService.select(provider.id, "sticky", primary.id)?.id).toBe(primary.id);
  });
});
