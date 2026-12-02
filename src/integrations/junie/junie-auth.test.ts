process.env.DB_PATH = ":memory:";

import { afterEach, describe, expect, test } from "bun:test";
const { getDb } = await import("../../db/connection");
const { credentialService } = await import("../../services/credential.service");
const { ensureJunieToken, resolveJunieToken } = await import("./junie-auth.service");

const providerIds: string[] = [];

afterEach(() => {
  const db = getDb();
  for (const providerId of providerIds.splice(0)) {
    db.query("DELETE FROM provider_credentials WHERE provider_id = ?").run(providerId);
    db.query("DELETE FROM providers WHERE id = ?").run(providerId);
  }
});

function fakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.signature`;
}

function createJunieCredential(secret: string) {
  const db = getDb();
  const providerId = crypto.randomUUID();
  providerIds.push(providerId);
  db.query("INSERT INTO providers (id, name, base_url, api_key, protocol) VALUES (?, ?, ?, ?, ?)")
    .run(providerId, `junie-${providerId}`, "https://ingrazzio-cloud-prod.labs.jb.gg", "", "junie");
  return credentialService.create({ provider_id: providerId, label: "Junie account", kind: "junie", secret });
}

describe("junie token resolution", () => {
  test("adopts a JWT pasted as the credential secret", async () => {
    const jwt = fakeJwt({ exp: Math.floor(Date.now() / 1000) + 3_600, email: "dev@example.com" });
    const credential = createJunieCredential(jwt);

    const resolved = await ensureJunieToken(credential.id);

    expect(resolved.id_token).toBe(jwt);
    expect(resolved.email).toBe("dev@example.com");
    expect(resolved.expires_at).toBeGreaterThan(Date.now());
    // The adopted token is persisted, so the next call needs no extra work.
    expect(credentialService.findById(credential.id)?.id_token).toBe(jwt);
  });

  test("rejects an expired JWT pasted as the credential secret", async () => {
    const jwt = fakeJwt({ exp: Math.floor(Date.now() / 1000) - 60 });
    const credential = createJunieCredential(jwt);

    await expect(ensureJunieToken(credential.id)).rejects.toThrow(/expired/);
  });

  test("uses a pasted JWT directly for validation flows", async () => {
    const jwt = fakeJwt({ exp: Math.floor(Date.now() / 1000) + 3_600 });
    expect(await resolveJunieToken({ id: "validation", secret: jwt })).toBe(jwt);
  });
});
