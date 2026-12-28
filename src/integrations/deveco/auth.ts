// Adapted from opencode-deveco, Copyright 2026 Wenyin Root, Apache-2.0.
import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import { credentialService } from "../../services/credential.service";
import { providerService } from "../../services/provider.service";

const ORIGIN = "https://cn.devecostudio.huawei.com";
const pending = new Map<string, Server>();
const refreshes = new Map<string, Promise<string>>();

async function check(jwt: string): Promise<string> {
  const response = await fetch(`${ORIGIN}/authrouter/auth/api/jwToken/check`, {
    headers: { jwtToken: jwt, refresh: "true", "accept-language": "zh-CN" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`DevEco authentication failed (HTTP ${response.status})`);
  const data = await response.json() as { status?: boolean; userInfo?: { accessToken?: string; nationalCode?: string } };
  if (!data.status || !data.userInfo?.accessToken) throw new Error("DevEco session expired; sign in again");
  if (data.userInfo.nationalCode && data.userInfo.nationalCode.toUpperCase() !== "CN") throw new Error("DevEco requires a China-site Huawei account");
  return data.userInfo.accessToken;
}

export async function devecoToken(id: string, force = false): Promise<string> {
  const credential = credentialService.findById(id);
  if (!credential || credential.kind !== "deveco" || !credential.secret) throw new Error("Sign in to your DevEco account first");
  if (!force && credential.access_token && (credential.expires_at ?? 0) > Date.now() + 60_000) return credential.access_token;
  let promise = refreshes.get(id);
  if (!promise) {
    const original = credential.secret;
    promise = check(original).then((token) => {
      const current = credentialService.findById(id);
      if (!current || current.secret !== original) throw new Error("DevEco credential changed during refresh");
      credentialService.update(id, { access_token: token, expires_at: Date.now() + 29 * 60_000 });
      return token;
    }).finally(() => refreshes.delete(id));
    refreshes.set(id, promise);
  }
  return promise;
}

export async function startDevecoLogin(id: string): Promise<{ auth_url: string }> {
  const credential = credentialService.findById(id);
  const provider = credential && providerService.findById(credential.provider_id);
  if (!credential || credential.kind !== "deveco" || provider?.protocol !== "deveco") throw new Error("DevEco credential not found");
  pending.get(id)?.close();
  const code = randomUUID().replace(/-/g, "");
  let timer: ReturnType<typeof setTimeout>;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/callback") { res.writeHead(404).end(); return; }
    let raw = "";
    try {
      if (req.method === "POST") for await (const part of req) { raw += part; if (raw.length > 8192) throw new Error("Callback too large"); }
      const params = raw ? new URLSearchParams(raw) : url.searchParams;
      if (params.get("code") !== code) { res.writeHead(403).end("Invalid login"); return; }
      if (params.get("siteId") !== "1" || !params.get("tempToken")) throw new Error("A China-site Huawei account is required");
      const query = new URLSearchParams({ tempToken: params.get("tempToken")!, site: "CN", version: "1.0.0", appid: "1008" });
      const exchange = await fetch(`${ORIGIN}/authrouter/auth/api/temptoken/check?${query}`, { signal: AbortSignal.timeout(20_000) });
      if (!exchange.ok) throw new Error("Huawei token exchange failed");
      const jwt = (await exchange.text()).trim();
      if (jwt.split(".").length !== 3) throw new Error("Invalid Huawei token");
      const access = await check(jwt);
      if (pending.get(id) !== server || !credentialService.findById(id)) throw new Error("Login cancelled");
      credentialService.update(id, { secret: jwt, access_token: access, expires_at: Date.now() + 29 * 60_000 });
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }).end("DevEco connected. You may close this window.");
    } catch { res.writeHead(400).end("DevEco login failed. Please retry with a China-site Huawei account."); }
    finally { clearTimeout(timer); if (pending.get(id) === server) pending.delete(id); server.close(); }
  });
  let listening = false;
  for (const port of [10101, 34567, 34568, 34569, 34570]) {
    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (error: Error) => reject(error);
        server.once("error", onError);
        server.listen(port, "127.0.0.1", () => { server.removeListener("error", onError); resolve(); });
      });
      listening = true;
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    }
  }
  if (!listening) throw new Error("All DevEco callback ports are in use");
  pending.set(id, server);
  timer = setTimeout(() => { if (pending.get(id) === server) pending.delete(id); server.close(); }, 5 * 60_000);
  timer.unref();
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Could not start DevEco callback");
  const query = new URLSearchParams({ port: String(address.port), appid: "1008", code });
  return { auth_url: `${ORIGIN}/console/DevEcoIDE/apply?${query}` };
}
