import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { getDb } from "../db/connection";

const setting = "mcp_access_key_hash";
const hash = (key: string) => createHash("sha256").update(key).digest("hex");

function storedHash(): string | undefined {
  return getDb().query<{ value: string }, [string]>("SELECT value FROM settings WHERE key = ?")
    .get(setting)?.value;
}

export const mcpAccess = {
  status() {
    return { enabled: Boolean(storedHash()) };
  },
  rotate() {
    const key = "sat_mcp_" + randomBytes(32).toString("base64url");
    getDb().query("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)").run(setting, hash(key));
    return { enabled: true, key };
  },
  revoke() {
    getDb().query("DELETE FROM settings WHERE key = ?").run(setting);
    return { enabled: false };
  },
  verify(authorization: string | null) {
    const match = /^Bearer (sat_mcp_[A-Za-z0-9_-]{43})$/i.exec(authorization ?? "");
    if (!match) return false;
    const stored = storedHash();
    return !!stored && /^[a-f0-9]{64}$/.test(stored) &&
      timingSafeEqual(Buffer.from(stored, "hex"), Buffer.from(hash(match[1]), "hex"));
  },
};
