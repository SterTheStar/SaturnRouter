import { describe, expect, test, beforeEach } from "bun:test";
import { getDb } from "../db/connection";
import { keyService } from "./key.service";

describe("key.service", () => {
  beforeEach(() => {
    const db = getDb();
    db.exec("DELETE FROM api_keys;");
  });

  test("creates API keys without hyphens", async () => {
    const { key, record } = keyService.create("Test Key");

    expect(key).not.toContain("-");
    expect(key).toMatch(/^kl[0-9a-f]{24}$/);
    expect(record.prefix).toBe(`${key.slice(0, 12)}...`);
    expect(record.prefix).not.toContain("-");

    const verified = await keyService.verify(key);
    expect(verified?.id).toBe(record.id);
  });

  test("generates an internal key without hyphens that verifies", async () => {
    const internalKey = keyService.internalKey();

    expect(internalKey).not.toContain("-");
    expect(internalKey).toBe(keyService.internalKey());

    const verified = await keyService.verify(internalKey);
    expect(verified?.id).toBe("internal");
  });

  test("still verifies keys generated in the legacy hyphenated format", async () => {
    // Keys created before the hyphen removal keep their stored prefix/hash,
    // so `verify` must continue to accept them.
    const legacy = keyService.create("Legacy Key");
    const legacyKey = legacy.key.replace(/^kl/, "kl-");
    // Re-store the legacy form so the lookup mirrors a pre-existing row.
    const db = getDb();
    const bcrypt = Bun.password.hashSync(legacyKey, {
      algorithm: "bcrypt",
      cost: 10,
    });
    db.query("UPDATE api_keys SET key_hash = ?, prefix = ? WHERE id = ?").run(
      bcrypt,
      `${legacyKey.slice(0, 12)}...`,
      legacy.record.id,
    );

    const verified = await keyService.verify(legacyKey);
    expect(verified?.id).toBe(legacy.record.id);
  });
});
