import { afterEach, describe, expect, mock, test } from "bun:test";
import {
  junieAgentHeader,
  junieModelSpec,
  isJunieJwt,
} from "./junie.constants";
import {
  junieHeaders,
  juniePayload,
  junieRoute,
  junieBaseUrl,
  junieModels,
  junieValidate,
} from "./junie.client";
import {
  decodeJwtPayload,
  emailFromJwt,
  jwtExpiry,
  redeemJunieRefreshToken,
} from "./junie-auth.service";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function fakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.signature`;
}

describe("junie constants and payload", () => {
  test("agent header identifies the CLI integration", () => {
    const parsed = JSON.parse(junieAgentHeader());
    expect(parsed.name).toBe("junie:cli");
    expect(parsed.version).toBeTruthy();
  });

  test("managed headers override user headers and carry the free-tier switch", () => {
    const headers = junieHeaders("token-123", {
      "X-Forced-License-Free": "0",
      "X-Tool": "custom",
    });
    expect(headers.Authorization).toBe("Bearer token-123");
    expect(headers["X-Forced-License-Free"]).toBe("2");
    expect(headers["X-LLM-Model"]).toBe("openai");
    expect(headers["X-Keep-Path"]).toBe("true");
    expect(headers["X-Tool"]).toBe("custom");
    expect(headers["Accept-Encoding"]).toBe("identity");
    expect(headers["Grazie-Agent"]).toContain("junie:cli");
  });

  test("max_tokens maps to max_output_tokens and internal fields are dropped", () => {
    const payload = juniePayload(
      { model: "wrong", messages: [{ role: "user", content: "ping" }], max_tokens: 20, __saturn_reasoning: { effort: "low" }, attachments: [{ type: "file", id: "x" }] },
      "gpt-6-luna",
    );
    expect(payload.model).toBe("gpt-6-luna");
    expect(payload.max_output_tokens).toBe(20);
    expect(payload.max_tokens).toBeUndefined();
    expect(payload.__saturn_reasoning).toBeUndefined();
    expect(payload.attachments).toBeUndefined();
  });

  test("stream requests are converted to the Responses format without stream_options", () => {
    const payload = juniePayload(
      { messages: [{ role: "user", content: "ping" }], stream: true, stream_options: { include_usage: true } },
      "gpt-6-luna",
    );
    expect(payload.stream).toBe(true);
    expect(payload.stream_options).toBeUndefined();
    expect(payload.input).toBeDefined();
  });

  test("base url strips trailing slashes and defaults to the Ingrazzio endpoint", () => {
    expect(junieBaseUrl()).toBe("https://ingrazzio-cloud-prod.labs.jb.gg");
    expect(junieBaseUrl("https://example.test/v1/")).toBe("https://example.test/v1");
  });

  test("detects JWT credentials", () => {
    expect(isJunieJwt(fakeJwt({ sub: "1" }))).toBe(true);
    expect(isJunieJwt("refresh-token")).toBe(false);
    expect(isJunieJwt(null)).toBe(false);
  });

  test("model routing is inferred from discovered model ids", () => {
    expect(junieModelSpec("gpt-6-luna").is_free).toBe(true);
    expect(junieModelSpec("gpt-6-luna").vendor).toBe("openai");
    expect(junieModelSpec("gpt-6-luna").path).toBe("/v1/responses");
    expect(junieModelSpec("claude-sonnet-5").vendor).toBe("anthropic");
    expect(junieModelSpec("claude-sonnet-5").path).toBe("/v1/messages");
    expect(junieModelSpec("grok-4.5").vendor).toBe("grok");
    expect(junieModelSpec("grok-4.5").path).toBe("/v1/responses");
  });

  test("model discovery merges vendor-scoped listings and keeps Junie Lite", async () => {
    globalThis.fetch = mock(async (_url: string, init: any) => {
      const vendor = init.headers["X-LLM-Model"];
      const ids = vendor === "openai" ? ["gpt-6.2-astra", "gpt-6-luna"]
        : vendor === "anthropic" ? ["claude-fable-5-2"]
          : ["grok-4.7"];
      return new Response(JSON.stringify({ data: ids.map((id) => ({ id, display_name: id })) }), { status: 200 });
    }) as unknown as typeof fetch;
    const jwt = fakeJwt({ exp: Date.now() / 1000 + 3600 });
    const models = await junieModels({ id: "test", id_token: jwt, expires_at: Date.now() + 3_600_000 });
    const ids = models.map((model) => model.id);
    expect(ids).toContain("gpt-6.2-astra");
    expect(ids).toContain("claude-fable-5-2");
    expect(ids).toContain("grok-4.7");
    expect(ids).toContain("gpt-6-luna");
    expect(junieModelSpec("gpt-6.2-astra").vendor).toBe("openai");
  });

  test("model discovery surfaces vendor failures instead of returning an empty catalog", async () => {
    globalThis.fetch = mock(async () => new Response("denied", { status: 401 })) as unknown as typeof fetch;
    const jwt = fakeJwt({ exp: Date.now() / 1000 + 3600 });
    await expect(junieModels({ id: "test", id_token: jwt, expires_at: Date.now() + 3_600_000 })).rejects.toThrow(
      /returned no models \((?:openai|anthropic|grok): HTTP 401\)/,
    );
  });

  test("paid models do not send the forced-free license header", () => {
    const free = junieHeaders("t", {}, "gpt-6-luna");
    const paid = junieHeaders("t", {}, "claude-sonnet-5");
    expect(free["X-Forced-License-Free"]).toBe("2");
    expect(paid["X-Forced-License-Free"]).toBeUndefined();
    expect(paid["X-LLM-Model"]).toBe("anthropic");
  });

  test("Anthropic and OpenAI payloads are converted from Chat Completions", () => {
    const body = { model: "ignored", messages: [{ role: "user", content: "ping" }], max_tokens: 16 };
    const anthropic = juniePayload(body, "claude-sonnet-5");
    expect(anthropic.model).toBe("claude-sonnet-5");
    expect(Array.isArray(anthropic.messages)).toBe(true);
    const grok = juniePayload(body, "grok-4.5");
    expect(grok.model).toBe("grok-4.5");
    expect(grok.input).toBeDefined();
    const luna = juniePayload(body, "gpt-6-luna");
    expect(luna.model).toBe("gpt-6-luna");
    expect(luna.input).toBeDefined();
    expect(luna.max_output_tokens).toBe(16);
  });

  test("every OpenAI request is routed to /v1/responses", () => {
    expect(junieRoute({}, "gpt-6-luna")).toEqual({
      path: "/v1/responses",
      protocol: "responses",
    });
    const tools = [{ type: "function", function: { name: "get_weather", parameters: { type: "object" } } }];
    expect(junieRoute({ tools, reasoning_effort: "none" }, "gpt-6-luna").path).toBe("/v1/responses");
  });

  test("function tools and reasoning effort are carried through the Responses payload", () => {
    const tools = [{ type: "function", function: { name: "get_weather", parameters: { type: "object" } } }];
    const body = {
      messages: [{ role: "user", content: "ping" }],
      tools,
      reasoning_effort: "low",
      stream_options: { include_usage: true },
    };

    const payload = juniePayload(body, "gpt-6-luna");
    expect(payload.model).toBe("gpt-6-luna");
    expect(payload.input).toBeDefined();
    expect(payload.reasoning).toEqual({ effort: "low" });
    expect(payload.tools?.[0]?.name).toBe("get_weather");
    expect(payload.stream_options).toBeUndefined();
  });

  test("family routes only diverge for Anthropic models", () => {
    const tools = [{ type: "function", function: { name: "get_weather", parameters: { type: "object" } } }];
    expect(junieRoute({ tools, reasoning_effort: "high" }, "claude-sonnet-5")).toEqual({
      path: "/v1/messages",
      protocol: "anthropic",
    });
    expect(junieRoute({ tools, reasoning_effort: "high" }, "grok-4.5")).toEqual({
      path: "/v1/responses",
      protocol: "responses",
    });
  });
});

describe("junie auth metadata", () => {
  test("reads exp and email from a JWT payload", () => {
    const token = fakeJwt({ exp: 1_800_000_000, email: "user@example.com" });
    expect(jwtExpiry(token)).toBe(1_800_000_000_000);
    expect(emailFromJwt(token)).toBe("user@example.com");
    expect(decodeJwtPayload("not-a-jwt")).toBeNull();
  });

  test("redeems a refresh token with the Junie OAuth client id", async () => {
    const token = fakeJwt({ exp: 1_800_000_000, email: "user@example.com" });
    const fetchMock = mock(async (url: string, init: any) => {
      expect(url).toBe("https://oauth.account.jetbrains.com/oauth2/token");
      expect(init.method).toBe("POST");
      expect(String(init.body)).toContain("grant_type=refresh_token");
      expect(String(init.body)).toContain("client_id=junie-cli");
      return new Response(JSON.stringify({ id_token: token, access_token: "access", expires_in: 3600 }), { status: 200 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const result = await redeemJunieRefreshToken("refresh-123");
    expect(result.id_token).toBe(token);
    expect(result.email).toBe("user@example.com");
    expect(result.expires_in).toBe(3600);
  });

  test("validate maps /auth/test into auth info", async () => {
    globalThis.fetch = mock(async () => new Response(JSON.stringify({
      active: true, licenseType: "AIPU", authType: "jba", balanceLeft: 12.5, balanceUnit: "CREDITS",
    }), { status: 200 })) as unknown as typeof fetch;
    const token = fakeJwt({ exp: Date.now() / 1000 + 3600 });
    const info = await junieValidate({ id: "validation", id_token: token, expires_at: Date.now() + 3_600_000 });
    expect(info.authenticated).toBe(true);
    expect(info.licenseType).toBe("AIPU");
    expect(info.balanceLeft).toBe(12.5);
  });
});
