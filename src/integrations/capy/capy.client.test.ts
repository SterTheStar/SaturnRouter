import { describe, expect, mock, test } from "bun:test";
import { capyModels, capyResetCache, capyResponses, capyValidate } from "./capy.client";

function jwt(exp: number) {
  const part = Buffer.from(JSON.stringify({ exp })).toString("base64url");
  return `h.${part}.s`;
}

describe("capy models", () => {
  test("filters the catalog to zero-price ad models", async () => {
    capyResetCache();
    const free = { id: "deepseek/deepseek-v4.1-flash-ads", name: "DeepSeek", ads: true, auth: "capy", byok: false, route: { kind: "capy", locked: false }, pricing: { input: 0, output: 0, cacheRead: 0 } };
    globalThis.fetch = mock(async (url: any, init: any) => {
      const target = String(url);
      if (target.includes("/v1/client?")) return new Response(JSON.stringify({ response: { sessions: [{ id: "s", status: "active" }] } }), { status: 200 });
      if (target.includes("/tokens")) return new Response(JSON.stringify({ jwt: jwt(Math.floor(Date.now() / 1000) + 300) }), { status: 200 });
      if (target.includes("/app/organizations")) return new Response(JSON.stringify({ items: [{ id: "org", defaultProjectId: "p" }] }), { status: 200 });
      if (target.includes("/app/models")) {
        expect(new Headers(init.headers).get("authorization")).toStartWith("Bearer ");
        return new Response(JSON.stringify({ items: [free, { ...free, id: "paid", pricing: { input: 1, output: 1, cacheRead: 0 } }] }), { status: 200 });
      }
      return new Response("nope", { status: 404 });
    }) as unknown as typeof fetch;
    const models = await capyModels({ id: "cred-models", secret: "__client=abc" }, undefined, { force: true });
    expect(models.map((model) => model.id)).toEqual(["deepseek/deepseek-v4.1-flash-ads"]);
    expect(models[0]?.is_free).toBe(true);
    const validation = await capyValidate({ id: "cred-models", secret: "__client=abc" });
    expect(validation.authenticated).toBe(true);
  });
});

describe("capy responses", () => {
  const clerkMock = (target: string) => {
    if (target.includes("/v1/client?")) return new Response(JSON.stringify({ response: { sessions: [{ id: "s", status: "active" }] } }), { status: 200 });
    if (target.includes("/tokens")) return new Response(JSON.stringify({ jwt: jwt(Math.floor(Date.now() / 1000) + 300) }), { status: 200 });
    return null;
  };

  test("creates a jam, polls committed events, and deletes the thread", async () => {
    capyResetCache();
    const calls: Array<{ url: string; method: string; body: any }> = [];
    globalThis.fetch = mock(async (url: any, init: any) => {
      const target = String(url);
      const clerk = clerkMock(target);
      if (clerk) return clerk;
      const body = init?.body ? JSON.parse(init.body) : null;
      calls.push({ url: target, method: init?.method ?? "GET", body });
      if (target.includes("/app/organizations")) return new Response(JSON.stringify({ items: [{ id: "org", defaultProjectId: "p" }] }), { status: 200 });
      if (target.includes("/app/models")) {
        return new Response(JSON.stringify({ items: [{ id: "deepseek/deepseek-v4.1-flash-ads", ads: true, auth: "capy", byok: false, route: { kind: "capy", locked: false }, pricing: { input: 0, output: 0, cacheRead: 0 } }] }), { status: 200 });
      }
      if (target.includes("/projects/p/jams") && (init?.method ?? "GET") === "POST") return new Response(JSON.stringify({ id: "jam_x" }), { status: 200 });
      if (target.includes("/jams/jam_") && !target.includes("/events") && !target.includes("/delete")) return new Response(JSON.stringify({ runStatus: "idle" }), { status: 200 });
      if (target.includes("/events")) {
        return new Response(JSON.stringify({ items: [{ kind: "assistant", state: "committed", payload: { blocks: [{ type: "text", text: "ok" }], usage: { inputTokens: 3, outputTokens: 4 } } }] }), { status: 200 });
      }
      if (target.includes("/jams/delete")) return new Response(JSON.stringify({ outcomes: [] }), { status: 200 });
      return new Response("nope", { status: 404 });
    }) as unknown as typeof fetch;
    const response = await capyResponses(
      { model: "deepseek/deepseek-v4.1-flash-ads", messages: [{ role: "user", content: "hi" }], stream: false },
      "deepseek/deepseek-v4.1-flash-ads",
      { id: "cred-turn", secret: "__client=abc" },
    );
    const completion: any = await response.json();
    expect(completion.choices[0].message.content).toBe("ok");
    expect(completion.usage.total_tokens).toBe(7);
    expect(calls.some((call) => call.url.includes("/jams/delete"))).toBe(true);
    expect(calls.some((call) => call.method === "POST" && call.url.includes("/projects/p/jams"))).toBe(true);
  });

  test("decodes tool calls from the text protocol", async () => {
    capyResetCache();
    let nonce = "";
    globalThis.fetch = mock(async (url: any, init: any) => {
      const target = String(url);
      const clerk = clerkMock(target);
      if (clerk) return clerk;
      if (target.includes("/app/organizations")) return new Response(JSON.stringify({ items: [{ id: "org", defaultProjectId: "p" }] }), { status: 200 });
      if (target.includes("/app/models")) {
        return new Response(JSON.stringify({ items: [{ id: "m", ads: true, auth: "capy", byok: false, route: { kind: "capy", locked: false }, pricing: { input: 0, output: 0, cacheRead: 0 } }] }), { status: 200 });
      }
      if (target.includes("/projects/p/jams") && (init?.method ?? "GET") === "POST") {
        const prompt = String(JSON.parse(init.body).message);
        nonce = prompt.match(/"request_id"\s*:\s*"([0-9a-f]{24})"/)?.[1] ?? "";
        expect(nonce).not.toBe("");
        return new Response(JSON.stringify({}), { status: 200 });
      }
      if (target.includes("/jams/") && !target.includes("/events") && !target.includes("/delete")) return new Response(JSON.stringify({ runStatus: "idle" }), { status: 200 });
      if (target.includes("/events")) {
        const decision = JSON.stringify({ protocol: "capy2api.tools.v1", request_id: nonce, kind: "tool_calls", calls: [{ name: "get_time", arguments: {} }] });
        return new Response(JSON.stringify({ items: [{ kind: "assistant", state: "committed", payload: { blocks: [{ type: "tool_use", toolName: "message_user", args: { state: "final", text: decision } }], usage: {} } }] }), { status: 200 });
      }
      if (target.includes("/jams/delete")) return new Response(JSON.stringify({}), { status: 200 });
      return new Response("nope", { status: 404 });
    }) as unknown as typeof fetch;
    const response = await capyResponses(
      {
        model: "m",
        messages: [{ role: "user", content: "time?" }],
        tools: [{ type: "function", function: { name: "get_time", parameters: { type: "object" } } }],
        stream: false,
      },
      "m",
      { id: "cred-tools-x", secret: "__client=abc" },
    );
    const completion: any = await response.json();
    expect(completion.choices[0].finish_reason).toBe("tool_calls");
    expect(completion.choices[0].message.tool_calls[0].function.name).toBe("get_time");
  });
});
