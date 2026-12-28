process.env.DB_PATH = ":memory:";

import { afterEach, describe, expect, mock, test } from "bun:test";
import { credentialService } from "../../services/credential.service";
import { providerService } from "../../services/provider.service";
import { devecoToken, startDevecoLogin } from "./auth";
import { devecoModels, devecoResponses } from "./client";
import { normalizeDevecoRequest } from "./normalize";
import { getDb } from "../../db/connection";
import { get } from "node:http";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function account() {
  const provider = providerService.create({ name: `DevEco ${crypto.randomUUID()}`, base_url: "https://cn.devecostudio.huawei.com", protocol: "deveco" });
  const credential = credentialService.findAll(provider.id)[0];
  credentialService.update(credential.id, { secret: "jwt.test.signature" });
  return credential;
}

describe("DevEco integration", () => {
  test("refreshes once for concurrent requests and encrypts the session", async () => {
    const credential = account();
    let calls = 0;
    globalThis.fetch = mock(async () => {
      calls++;
      return Response.json({ status: true, userInfo: { accessToken: "huawei-access", nationalCode: "CN" } });
    }) as unknown as typeof fetch;
    expect(await Promise.all([devecoToken(credential.id), devecoToken(credential.id)])).toEqual(["huawei-access", "huawei-access"]);
    expect(calls).toBe(1);
    const stored = getDb().query("SELECT secret, access_token FROM provider_credentials WHERE id = ?").get(credential.id) as { secret: string; access_token: string };
    expect(stored.secret).not.toContain("jwt.test.signature");
    expect(stored.access_token).not.toContain("huawei-access");
    expect(credentialService.status(credential.id)?.authenticated).toBe(true);
    expect(credentialService.select(credential.provider_id, "fixed", credential.id)?.id).toBe(credential.id);
  });

  test("normalizes developer messages, forced tools, and output limits", () => {
    const output = normalizeDevecoRequest({ messages: [{ role: "developer", content: "test" }], max_completion_tokens: 50000, tools: [{ type: "function", function: { name: "one" } }, { type: "function", function: { name: "two" } }], tool_choice: { type: "function", function: { name: "two" } } }, "GLM-5.1");
    expect(output.messages).toEqual([{ role: "system", content: "test" }]);
    expect(output.max_tokens).toBe(32000);
    expect(output.max_completion_tokens).toBeUndefined();
    expect(output.tool_choice).toBe("required");
    expect(output.tools).toEqual([{ type: "function", function: { name: "two" } }]);
  });

  test("exchanges a valid Huawei callback and stores its session", async () => {
    const provider = providerService.create({ name: `DevEco login ${crypto.randomUUID()}`, base_url: "https://cn.devecostudio.huawei.com", protocol: "deveco" });
    const credential = credentialService.findAll(provider.id)[0];
    globalThis.fetch = mock(async (input: RequestInfo | URL) => {
      if (String(input).includes("temptoken/check")) return new Response("header.payload.signature");
      return Response.json({ status: true, userInfo: { accessToken: "login-access", nationalCode: "CN" } });
    }) as unknown as typeof fetch;
    const login = await startDevecoLogin(credential.id);
    const parameters = new URL(login.auth_url).searchParams;
    const callback = new URL(`http://127.0.0.1:${parameters.get("port")}/callback`);
    callback.search = new URLSearchParams({ code: parameters.get("code")!, tempToken: "once", siteId: "1" }).toString();
    const status = await new Promise<number | undefined>((resolve, reject) => {
      get(callback, (response) => { response.resume(); response.on("end", () => resolve(response.statusCode)); }).on("error", reject);
    });
    expect(status).toBe(200);
    expect(credentialService.findById(credential.id)?.access_token).toBe("login-access");
  });

  test("discovers models and releases the queue after a streamed response", async () => {
    const credential = account();
    const urls: string[] = [];
    globalThis.fetch = mock(async (input: RequestInfo | URL) => {
      const url = String(input); urls.push(url);
      if (url.includes("jwToken/check")) return Response.json({ status: true, userInfo: { accessToken: "access", nationalCode: "CN" } });
      if (url.includes("modelConfig")) return Response.json({ code: 200, body: { inner_models: [{ model_configs: [{ model_id: "GLM-5.1", context_window: 170000, output: "32000" }] }] } });
      if (url.includes("exitSessionQueue")) return new Response(null, { status: 204 });
      return new Response("data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
    }) as unknown as typeof fetch;
    expect((await devecoModels(credential))[0].id).toBe("GLM-5.1");
    const response = await devecoResponses({ stream: true, messages: [] }, "GLM-5.1", credential);
    expect(await response.text()).toContain("[DONE]");
    expect(urls.some(url => url.endsWith("/v2/chat/completions"))).toBe(true);
    expect(urls.some(url => url.includes("exitSessionQueue"))).toBe(true);
  });
});
