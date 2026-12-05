import { describe, expect, mock, test } from "bun:test";
import {
  CCODE_DEFAULT_BASE_URL,
  CCODE_STATIC_MODELS,
  CCODE_USER_AGENT,
  ccodeModels,
  ccodeResponses,
  ccodeTest,
  ccodeValidate,
} from "./ccode.client";

describe("ccode static catalog", () => {
  test("lists the bridge model ids with free flags", () => {
    const models = ccodeModels();
    expect(models.map((model) => model.id)).toEqual([...CCODE_STATIC_MODELS]);
    expect(models.find((model) => model.id === "deepseek-v4.1-flash-free")?.is_free).toBe(true);
    expect(models.find((model) => model.id === "glm-5.3")?.is_free).toBe(false);
  });
});

describe("ccode requests", () => {
  test("sends the Bun User-Agent and bearer key to /v1/chat/completions", async () => {
    const calls: Array<{ url: string; init: any }> = [];
    globalThis.fetch = mock(async (url: any, init: any) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    await ccodeResponses(
      { model: "deepseek-v4.1-flash-free", messages: [{ role: "user", content: "hi" }] },
      "deepseek-v4.1-flash-free",
      { id: "cred", secret: "sk-lg-test" },
      "https://api.ccode.si/",
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${CCODE_DEFAULT_BASE_URL}/v1/chat/completions`);
    const headers = new Headers(calls[0].init.headers);
    expect(headers.get("Authorization")).toBe("Bearer sk-lg-test");
    expect(headers.get("User-Agent")).toBe(CCODE_USER_AGENT);
    const payload = JSON.parse(calls[0].init.body);
    expect(payload.model).toBe("deepseek-v4.1-flash-free");
  });

  test("requests usage on streams so token accounting works", async () => {
    let payload: any = null;
    globalThis.fetch = mock(async (_url: any, init: any) => {
      payload = JSON.parse(init.body);
      return new Response("data: [DONE]\n\n", { status: 200 });
    }) as unknown as typeof fetch;
    await ccodeResponses(
      { model: "glm-5.3-free", messages: [], stream: true },
      "glm-5.3-free",
      { id: "cred", secret: "sk-lg-test" },
    );
    expect(payload.stream).toBe(true);
    expect(payload.stream_options).toEqual({ include_usage: true });
  });

  test("requires a configured key and surfaces upstream failures", async () => {
    await expect(
      ccodeResponses({ model: "m", messages: [] }, "m", { id: "cred", secret: "" }),
    ).rejects.toThrow("CCode API key is not configured");
    globalThis.fetch = mock(async () => new Response("nope", { status: 401 })) as unknown as typeof fetch;
    await expect(
      ccodeTest("deepseek-v4.1-flash-free", { id: "cred", secret: "bad" }),
    ).rejects.toThrow("(401)");
  });

  test("validates a configured credential against the static catalog", async () => {
    const result = await ccodeValidate({ id: "cred", secret: "sk-lg-test" });
    expect(result.authenticated).toBe(true);
    await expect(ccodeValidate({ id: "cred", secret: "" })).rejects.toThrow("not configured");
  });
});
