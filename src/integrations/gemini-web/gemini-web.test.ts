import { afterEach, describe, expect, test } from "bun:test";
import {
  buildGeminiWebHeaders,
  buildGeminiWebPayload,
  cleanGeminiWebText,
  detectImageMime,
  extractGeminiWebResponseText,
  extractSapisidFromCookie,
  extractUnlockedModelsFromViewerStatus,
  geminiWebModels,
  geminiWebResponses,
  geminiWebTest,
  makeSapisidHash,
  messagesToPrompt,
  normalizeGeminiWebAuth,
  parseGeminiPageTokensFromHtml,
  parseGeminiWebCookies,
  parseToolCalls,
  resolveGeminiWebModel,
} from "./index";

const originalFetch = globalThis.fetch;

function mockFetch(fn: (...args: Parameters<typeof fetch>) => Promise<Response>) {
  globalThis.fetch = fn as unknown as typeof fetch;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function wrbLine(text: string): string {
  const inner = JSON.stringify([null, null, null, null, [["rc_1", [text]]]]);
  return JSON.stringify([["wrb.fr", null, inner]]);
}

function wrbCanvasLine(
  mainText: string,
  artifactContent: string,
  artifactId = "c_1_index.html",
): string {
  const cand: any[] = new Array(38).fill(null);
  cand[0] = "rc_canvas";
  cand[1] = [mainText];
  cand[12] = [
    {
      "57": [
        [
          ["http://googleusercontent.com/immersive_entry_chip/0"],
          artifactId,
          null,
          "Landing Page",
        ],
      ],
    },
  ];
  cand[30] = [[artifactId, null, "Landing Page", null, artifactContent, null, null, null, null, "index.html"]];
  const inner = JSON.stringify([null, null, null, null, [cand]]);
  return JSON.stringify([["wrb.fr", null, inner]]);
}

describe("gemini-web auth", () => {
  test("defaults to anonymous mode when secret is empty", () => {
    const auth = normalizeGeminiWebAuth({ secret: "" });
    expect(auth.anonymous).toBe(true);
    expect(auth.cookie).toBe("");
    expect(auth.sapisid).toBeNull();
    expect(auth.temporaryChats).toBe(false);
  });

  test("extracts SAPISID from raw cookie header", () => {
    const cookie = "SID=abc; SAPISID=sapi123/xyz; __Secure-1PSID=psid1";
    const auth = normalizeGeminiWebAuth({ secret: cookie });
    expect(auth.anonymous).toBe(false);
    expect(auth.cookie).toBe(cookie);
    expect(auth.sapisid).toBe("sapi123/xyz");
    expect(extractSapisidFromCookie(cookie)).toBe("sapi123/xyz");
  });

  test("parses gemini-auth.json format", () => {
    const auth = normalizeGeminiWebAuth({
      secret: JSON.stringify({
        cookie: "SID=1; SAPISID=sapi999; __Secure-1PSID=p1",
        auth_user: "2",
        xsrf_token: "AOOh0P_test",
        gemini_bl: "boq_assistant-bard-web-server_20260901.01_p0",
        temporary_chats: true,
      }),
    });
    expect(auth.anonymous).toBe(false);
    expect(auth.sapisid).toBe("sapi999");
    expect(auth.authUser).toBe("2");
    expect(auth.xsrfToken).toBe("AOOh0P_test");
    expect(auth.geminiBl).toBe("boq_assistant-bard-web-server_20260901.01_p0");
    expect(auth.temporaryChats).toBe(true);
  });

  test("parses Netscape cookies.txt for Google domains and rejects foreign domains", () => {
    const netscape = [
      "# Netscape HTTP Cookie File",
      ".google.com\tTRUE\t/\tTRUE\t1900000000\tSAPISID\tsapi_netscape",
      "gemini.google.com\tFALSE\t/\tTRUE\t1900000000\t__Secure-1PSID\tpsid_netscape",
    ].join("\n");
    const header = parseGeminiWebCookies(netscape);
    expect(header).toContain("SAPISID=sapi_netscape");
    expect(header).toContain("__Secure-1PSID=psid_netscape");

    const fromSecret = normalizeGeminiWebAuth({ secret: netscape });
    expect(fromSecret.sapisid).toBe("sapi_netscape");

    expect(() =>
      parseGeminiWebCookies(".evil.com\tTRUE\t/\tTRUE\t1900000000\tSID\tx"),
    ).toThrow("not allowed");
  });

  test("builds SAPISIDHASH and auth headers with auth_user prefix", async () => {
    const hash = await makeSapisidHash("sapi_val");
    expect(hash).toMatch(/^SAPISIDHASH \d+_[0-9a-f]{40}$/);

    const auth = normalizeGeminiWebAuth({
      secret: JSON.stringify({
        cookie: "SID=1; SAPISID=sapi_val",
        auth_user: "1",
      }),
    });
    const headers = await buildGeminiWebHeaders(auth, "https://gemini.google.com", {
      contentType: "application/x-www-form-urlencoded",
    });
    expect(headers["X-Goog-AuthUser"]).toBe("1");
    expect(headers.Referer).toBe("https://gemini.google.com/u/1/app");
    expect(headers.Authorization).toMatch(/^SAPISIDHASH /);
  });

  test("extracts WIZ_global_data page tokens from HTML", () => {
    const html = `<script>window.WIZ_global_data = {"SNlM0e":"AOOh0P\\u003d123","cfb2h":"boq_assistant-bard-web-server_20260801.00_p0","qKIAYe":"feeds/abc","Ylro7b":"pctx_xyz"};</script>`;
    const tokens = parseGeminiPageTokensFromHtml(html);
    expect(tokens.xsrfToken).toBe("AOOh0P=123");
    expect(tokens.geminiBl).toBe("boq_assistant-bard-web-server_20260801.00_p0");
    expect(tokens.pushId).toBe("feeds/abc");
    expect(tokens.pctx).toBe("pctx_xyz");
  });
});

describe("gemini-web models", () => {
  test("distinguishes free vs subscription tiers and resolves Gemini 4 modeCategory IDs", async () => {
    const full = await geminiWebModels();
    expect(full.map((m) => [m.id, m.is_free, m.billing_type])).toEqual([
      ["gemini-auto", true, "free"],
      ["gemini-4-hydrogen", true, "free"],
      ["gemini-4-neon", false, "subscription"],
      ["gemini-4-carbon", false, "subscription"],
    ]);

    const anonOffline = await geminiWebModels({ secret: "" }, "https://gemini.test", { live: false });
    expect(anonOffline.map((m) => m.id)).toEqual(["gemini-auto"]);

    const authedOffline = await geminiWebModels(
      { secret: "SID=1; SAPISID=s1; __Secure-1PSID=p1" },
      "https://gemini.test",
      { live: false },
    );
    expect(authedOffline).toHaveLength(4);

    expect(resolveGeminiWebModel("gemini-auto").modeId).toBe(6);
    expect(resolveGeminiWebModel("gemini-4-hydrogen").modeId).toBe(1);
    expect(resolveGeminiWebModel("gemini-4-neon").modeId).toBe(3);
    expect(resolveGeminiWebModel("gemini-4-carbon").modeId).toBe(8);
    expect(resolveGeminiWebModel("gemini-4-neon@think=2")).toEqual({
      modelName: "gemini-4-neon",
      modeId: 3,
      thinkMode: 2,
      extraFields: undefined,
    });
    expect(resolveGeminiWebModel("gemini-4-neon", "none").thinkMode).toBe(4);
    expect(resolveGeminiWebModel("gemini-4-neon", "low").thinkMode).toBe(3);
    expect(resolveGeminiWebModel("gemini-4-neon", "medium").thinkMode).toBe(2);
    expect(resolveGeminiWebModel("gemini-4-neon", "high").thinkMode).toBe(1);
    expect(resolveGeminiWebModel("gemini-4-neon", "xhigh").thinkMode).toBe(0);
    expect(resolveGeminiWebModel("gemini-4-argon").modeId).toBe(8);
    expect(resolveGeminiWebModel("gemini-4-neon-lite").modeId).toBe(5);
    expect(resolveGeminiWebModel("gemini-4-flash-lite").modeId).toBe(6);
    expect(resolveGeminiWebModel("gemini-4-flash-plus").modeId).toBe(7);
    expect(resolveGeminiWebModel("gemini-3.6-flash").modelName).toBe("gemini-4-hydrogen");
    expect(resolveGeminiWebModel("gemini-3.5-flash-thinking").modelName).toBe("gemini-4-neon");
    expect(resolveGeminiWebModel("gemini-3.1-pro").modelName).toBe("gemini-4-neon");
    expect(resolveGeminiWebModel("gemini-3.1-pro-enhanced").extraFields).toEqual({ 31: 2, 80: 3 });
    expect(resolveGeminiWebModel("unknown-model").modelName).toBe("gemini-auto");
    expect(() => resolveGeminiWebModel("gemini-4-hydrogen@think=abc")).toThrow("Invalid think level");
  });

  test("extracts only unlocked models from live ViewerStatus GraphQL policy", async () => {
    const unlockedAnon = extractUnlockedModelsFromViewerStatus({
      geminiModePolicy: {
        configs: [
          { modeConfig: { id: "", modeCategory: "MODE_CATEGORY_FLASH_LITE", title: "Auto", description: "Adapts to your needs", isDisabled: false, upsellConfig: null } },
          { modeConfig: { id: "", modeCategory: "MODE_CATEGORY_FAST", title: "4 Hydrogen", description: "4 Hydrogen", isDisabled: false, upsellConfig: null } },
          { modeConfig: { id: "", modeCategory: "MODE_CATEGORY_PRO", title: "Neon", description: "4 Neon", isDisabled: false, upsellConfig: null } },
          { modeConfig: { id: "", modeCategory: "MODE_CATEGORY_ULTRA", title: "Carbon", description: "4 Carbon", isDisabled: false, upsellConfig: null } },
        ],
      },
      bardModeConfigs: [
        { id: "cf41b0e0dd7d53e5", modeCategory: "MODE_CATEGORY_FLASH_LITE", title: "Auto" },
      ],
    });
    expect(unlockedAnon.map((m) => m.id)).toEqual(["gemini-auto"]);

    mockFetch(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("graphql/xsrfToken")) {
        return new Response("gql_xsrf_123", { status: 200 });
      }
      if (url.includes("executeQuery")) {
        return Response.json([
          {
            data: {
              viewer: {
                status: {
                  geminiModePolicy: {
                    configs: [
                      {
                        modeConfig: {
                          id: "m1",
                          modeCategory: "MODE_CATEGORY_FLASH_LITE",
                          title: "Auto",
                          thinkingLevelMenuDisplayStyle: "THINKING_LEVEL_MENU_DISPLAY_STYLE_FLAT",
                          isDisabled: false,
                        },
                      },
                      { modeConfig: { id: "m2", modeCategory: "MODE_CATEGORY_FAST", title: "4 Hydrogen", isDisabled: false } },
                      {
                        implicitThinkingLevel: "THINKING_LEVEL_EXTENDED",
                        modeConfig: { id: "m3", modeCategory: "MODE_CATEGORY_PRO", title: "Neon", description: "4 Neon", isDisabled: false, upsellConfig: null },
                        thinkingLevelConfigs: [
                          { thinkingLevel: "THINKING_LEVEL_STANDARD", isDisabled: false },
                          { thinkingLevel: "THINKING_LEVEL_MEDIUM", isDisabled: false },
                          { thinkingLevel: "THINKING_LEVEL_EXTENDED", isDisabled: false },
                          { thinkingLevel: "THINKING_LEVEL_DEEP_THINK", isDisabled: true },
                        ],
                      },
                      { modeConfig: { id: "m4", modeCategory: "MODE_CATEGORY_ULTRA", title: "Carbon", description: "4 Carbon", isDisabled: false, upsellConfig: { _isPresent: true } } },
                    ],
                  },
                  bardModeConfigs: [
                    { id: "m1", modeCategory: "MODE_CATEGORY_FLASH_LITE", title: "Auto" },
                    { id: "m2", modeCategory: "MODE_CATEGORY_FAST", title: "4 Hydrogen" },
                    { id: "m3", modeCategory: "MODE_CATEGORY_PRO", title: "4 Neon" },
                  ],
                },
              },
            },
          },
        ]);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const proModels = await geminiWebModels(
      { secret: "SID=1; SAPISID=s1; __Secure-1PSID=p1" },
      "https://gemini.test",
    );
    expect(proModels.map((m) => [m.id, m.billing_type])).toEqual([
      ["gemini-auto", "free"],
      ["gemini-4-hydrogen", "free"],
      ["gemini-4-neon", "subscription"],
    ]);
    expect(proModels[0].capabilities.reasoning).toBe(false);
    expect(proModels[1].capabilities.reasoning).toBe(false);
    expect(proModels[2].capabilities.reasoning).toBe(true);
    expect(proModels[2].default_reasoning_effort).toBe("high");
    expect(proModels[2].reasoning_efforts?.map((e) => e.effort)).toEqual(["none", "medium", "high"]);
  });
});

describe("gemini-web tools & payload", () => {
  test("converts messages, tools, and base64 images into prompt and extracts tool_calls", () => {
    const pngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64");
    const { prompt, images } = messagesToPrompt(
      [
        { role: "system", content: "Be concise." },
        {
          role: "user",
          content: [
            { type: "text", text: "Check weather" },
            { type: "image_url", image_url: { url: `data:image/png;base64,${pngBase64}` } },
          ],
        },
      ],
      [
        {
          type: "function",
          function: {
            name: "get_weather",
            description: "Get city weather",
            parameters: { type: "object", properties: { city: { type: "string" } } },
          },
        },
      ],
      "required",
    );

    expect(prompt).toContain("# Tool Use");
    expect(prompt).toContain("MUST call at least one tool");
    expect(prompt).toContain("[System instruction]: Be concise.");
    expect(prompt).toContain("[Image attached]");
    expect(images).toHaveLength(1);
    expect(detectImageMime(images[0].data as Uint8Array)).toBe("image/png");

    const parsed = parseToolCalls(
      'Sure:\n```tool_call\n{"name": "get_weather", "arguments": {"city": "Tokyo"}}\n```',
    );
    expect(parsed.cleanText).toBe("Sure:");
    expect(parsed.toolCalls).toHaveLength(1);
    expect(parsed.toolCalls[0].function.name).toBe("get_weather");
    expect(JSON.parse(parsed.toolCalls[0].function.arguments)).toEqual({ city: "Tokyo" });

    // Supports array tool calls, XML <tool_call>, double-encoded string arguments, and ```json for declared tools
    const arrayParsed = parseToolCalls(
      '```tool_call\n[{"name": "channel_history", "arguments": "{\\"limit\\":15}"}]\n```',
      ["channel_history"],
    );
    expect(arrayParsed.toolCalls).toHaveLength(1);
    expect(arrayParsed.toolCalls[0].function.name).toBe("channel_history");
    expect(JSON.parse(arrayParsed.toolCalls[0].function.arguments)).toEqual({ limit: 15 });

    const xmlParsed = parseToolCalls(
      '<tool_call>{"name": "channel_history", "args": {"limit": 10}}</tool_call>',
      ["channel_history"],
    );
    expect(xmlParsed.toolCalls).toHaveLength(1);
    expect(JSON.parse(xmlParsed.toolCalls[0].function.arguments)).toEqual({ limit: 10 });

    const jsonDeclared = parseToolCalls(
      '```json\n{"name": "channel_history", "arguments": {"limit": 5}}\n```',
      ["channel_history"],
    );
    expect(jsonDeclared.toolCalls).toHaveLength(1);
    expect(jsonDeclared.cleanText).toBe("");

    // Normal JSON examples unrelated to declared tools must remain untouched text
    const regularJson = parseToolCalls('```json\n{"name": "example"}\n```', ["channel_history"]);
    expect(regularJson.toolCalls).toHaveLength(0);
    expect(regularJson.cleanText).toContain('"example"');
  });

  test("resolves missing tool name from assistant tool_calls history by tool_call_id", () => {
    const { prompt } = messagesToPrompt([
      { role: "user", content: "list" },
      {
        role: "assistant",
        content: null,
        tool_calls: [{ id: "call_abc", type: "function", function: { name: "channel_history", arguments: '{"limit":15}' } }],
      },
      { role: "tool", tool_call_id: "call_abc", content: { channels: ["geral"] } },
    ]);
    expect(prompt).toContain("[Tool result for channel_history]: {\"channels\":[\"geral\"]}");
  });

  test("builds StreamGenerate payload with extra fields and temporary chat flags", () => {
    const auth = normalizeGeminiWebAuth({
      secret: JSON.stringify({
        cookie: "SID=1; SAPISID=s1",
        xsrf_token: "xsrf_tok",
        temporary_chats: true,
      }),
    });
    const encoded = buildGeminiWebPayload("hello", 3, 2, auth, ["/contrib/img1"], { 31: 2 });
    const params = new URLSearchParams(encoded);
    expect(params.get("at")).toBe("xsrf_tok");
    const outer = JSON.parse(params.get("f.req")!);
    const inner = JSON.parse(outer[1]);
    expect(inner[0]).toEqual(["hello", 0, null, [[null, null, "/contrib/img1"]], null, null, 0]);
    expect(inner[17]).toEqual([[2]]);
    expect(inner[41]).toEqual([1]);
    expect(inner[45]).toBe(1);
    expect(inner[79]).toBe(3);
    expect(inner[31]).toBe(2);
  });

  test("cleans artifacts and throws on BardErrorInfo", () => {
    const raw = [
      ")]}'\n",
      wrbLine('Hello\n```python?code_reference&code_event_index=0\nprint(1)\n```\nhttp://googleusercontent.com/card_content/0\nworld'),
    ].join("\n");
    expect(extractGeminiWebResponseText(raw)).toBe("Hello\nworld");
    expect(cleanGeminiWebText("hi  ")).toBe("hi");
    expect(() => extractGeminiWebResponseText("BardErrorInfo [1052]")).toThrow("BardErrorInfo [1052]");
  });
});

describe("gemini-web client", () => {
  test("executes non-streaming completion and tool call extraction", async () => {
    mockFetch(async () =>
      new Response(
        [
          ")]}'",
          wrbLine('```tool_call\n{"name":"lookup","arguments":{"q":"saturn"}}\n```'),
        ].join("\n"),
        { status: 200 },
      ));

    const response = await geminiWebResponses(
      {
        model: "gemini-3.6-flash",
        messages: [{ role: "user", content: "find saturn" }],
        tools: [{ type: "function", function: { name: "lookup", parameters: {} } }],
        stream: false,
      },
      "gemini-3.6-flash",
      null,
      "https://gemini.test",
    );
    const data: any = await response.json();
    expect(data.choices[0].finish_reason).toBe("tool_calls");
    expect(data.choices[0].message.tool_calls[0].function.name).toBe("lookup");
  });

  test("emits OpenAI-compliant indexed tool_calls chunks when stream is true", async () => {
    mockFetch(async () =>
      new Response(
        [
          ")]}'",
          wrbLine('```tool_call\n{"name":"channel_history","arguments":{"limit":15}}\n```'),
        ].join("\n"),
        { status: 200 },
      ));

    const response = await geminiWebResponses(
      {
        model: "gemini-auto",
        messages: [{ role: "user", content: "quais chats vc tem acesso" }],
        tools: [{ type: "function", function: { name: "channel_history", parameters: {} } }],
        stream: true,
      },
      "gemini-auto",
      null,
      "https://gemini.test",
    );
    const sse = await response.text();
    const chunks = sse
      .split("\n\n")
      .filter((c) => c.startsWith("data: ") && !c.includes("[DONE]"))
      .map((c) => JSON.parse(c.slice(6)));

    expect(chunks.length).toBeGreaterThanOrEqual(4);
    expect(chunks[0].choices[0].delta).toEqual({ role: "assistant" });
    const toolNameChunk = chunks.find((c) => c.choices?.[0]?.delta?.tool_calls?.[0]?.function?.name);
    expect(toolNameChunk.choices[0].delta.tool_calls[0].index).toBe(0);
    expect(toolNameChunk.choices[0].delta.tool_calls[0].function.name).toBe("channel_history");
    const streamedArgs = chunks
      .flatMap((c) => c.choices?.[0]?.delta?.tool_calls ?? [])
      .map((tc) => tc.function?.arguments ?? "")
      .join("");
    expect(JSON.parse(streamedArgs)).toEqual({ limit: 15 });
    const lastChunk = chunks.at(-1);
    expect(lastChunk.choices[0].finish_reason).toBe("tool_calls");
    expect(lastChunk.usage.completion_tokens).toBeGreaterThan(0);
  });

  test("streams large write tool_calls incrementally across chunks even with nested fences", async () => {
    const encoder = new TextEncoder();
    const p1 = '```tool_call\n{\n  "name": "write",\n  "arguments": {\n    "path": "index.html",';
    const p2 = p1 + '\n    "content": "<h1>Hi</h1>\\n```code```"';
    const p3 = p2 + '\n  }\n}\n```';

    mockFetch(async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(")]}'\n" + wrbLine(p1) + "\n"));
            controller.enqueue(encoder.encode(wrbLine(p2) + "\n"));
            controller.enqueue(encoder.encode(wrbLine(p3) + "\n"));
            controller.close();
          },
        }),
        { status: 200 },
      ));

    const response = await geminiWebResponses(
      {
        model: "gemini-auto",
        messages: [{ role: "user", content: "create index.html" }],
        tools: [{ type: "function", function: { name: "write", parameters: {} } }],
        stream: true,
      },
      "gemini-auto",
      null,
      "https://gemini.test",
    );
    const sse = await response.text();
    const chunks = sse
      .split("\n\n")
      .filter((c) => c.startsWith("data: ") && !c.includes("[DONE]"))
      .map((c) => JSON.parse(c.slice(6)));

    const argDeltas = chunks
      .flatMap((c) => c.choices?.[0]?.delta?.tool_calls ?? [])
      .map((tc) => tc.function?.arguments ?? "")
      .filter(Boolean);
    expect(argDeltas.length).toBeGreaterThanOrEqual(2);
    expect(JSON.parse(argDeltas.join(""))).toEqual({
      path: "index.html",
      content: "<h1>Hi</h1>\n```code```",
    });
    expect(chunks.at(-1).choices[0].finish_reason).toBe("tool_calls");
  });

  test("streams incremental deltas as OpenAI SSE", async () => {
    const encoder = new TextEncoder();
    mockFetch(async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(")]}'\n" + wrbLine("Hello") + "\n"));
            controller.enqueue(encoder.encode(wrbLine("Hello world!") + "\n"));
            controller.close();
          },
        }),
        { status: 200 },
      ));

    const response = await geminiWebResponses(
      {
        model: "gemini-3.5-flash-thinking",
        messages: [{ role: "user", content: "say hi" }],
        stream: true,
      },
      "gemini-3.5-flash-thinking",
      null,
      "https://gemini.test",
    );
    const sse = await response.text();
    expect(sse).toContain('"content":"Hello"');
    expect(sse).toContain('"content":" world!"');
    expect(sse).toContain("data: [DONE]");
  });

  test("inlines Canvas immersive_entry_chip artifacts in both non-streaming and streaming", async () => {
    const fullHtml = "```html\n<!DOCTYPE html>\n<html><body><h1>Kitty</h1></body></html>\n```";
    const nonStreamRaw = wrbCanvasLine(
      "Here is the page:\n\nhttp://googleusercontent.com/immersive_entry_chip/0",
      fullHtml,
    );
    expect(extractGeminiWebResponseText(nonStreamRaw)).toBe(
      `Here is the page:\n\n${fullHtml}`,
    );

    const encoder = new TextEncoder();
    mockFetch(async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(")]}'\n" + wrbLine("Here is the page:") + "\n"));
            controller.enqueue(
              encoder.encode(
                wrbCanvasLine(
                  "Here is the page:\n\nhttp://googleusercontent.com/immersive_entry_chip/0",
                  '```html\n<!DOCTYPE html>\n<html lang="en"\n```',
                ) + "\n",
              ),
            );
            controller.enqueue(
              encoder.encode(
                wrbCanvasLine(
                  "Here is the page:\n\nhttp://googleusercontent.com/immersive_entry_chip/0",
                  '```html\n<!DOCTYPE html>\n<html lang="en" class="scroll-smooth">\n```',
                ) + "\n",
              ),
            );
            controller.enqueue(
              encoder.encode(
                wrbCanvasLine(
                  "Here is the page:\n\nhttp://googleusercontent.com/immersive_entry_chip/0",
                  fullHtml,
                ) + "\n",
              ),
            );
            controller.close();
          },
        }),
        { status: 200 },
      ));

    const response = await geminiWebResponses(
      {
        model: "gemini-auto",
        messages: [{ role: "user", content: "build index.html" }],
        stream: true,
      },
      "gemini-auto",
      null,
      "https://gemini.test",
    );
    const sse = await response.text();
    const assembled = sse
      .split("\n\n")
      .filter((chunk) => chunk.startsWith("data: ") && !chunk.includes("[DONE]"))
      .map((chunk) => JSON.parse(chunk.slice(6))?.choices?.[0]?.delta?.content ?? "")
      .join("");
    expect(assembled).not.toContain("immersive_entry_chip");
    expect(assembled).toBe(`Here is the page:\n\n${fullHtml}`);
  });

  test("uploads images via Scotty and refreshes page tokens on XSRF failure", async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    let streamAttempts = 0;

    mockFetch(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const headers = Object.fromEntries(new Headers(init?.headers).entries());
      calls.push({ url, headers });

      if (url.endsWith("/app")) {
        return new Response(
          `{"SNlM0e":"xsrf_fresh","cfb2h":"boq_fresh","qKIAYe":"feeds/push1","Ylro7b":"pctx1"}`,
          { status: 200 },
        );
      }
      if (url === "https://content-push.googleapis.com/upload/") {
        return new Response("", {
          status: 200,
          headers: { "x-goog-upload-url": "https://content-push.googleapis.com/upload/session-1" },
        });
      }
      if (url === "https://content-push.googleapis.com/upload/session-1") {
        return new Response("/contrib/uploaded_img_ref", { status: 200 });
      }
      if (url.includes("StreamGenerate")) {
        streamAttempts += 1;
        if (streamAttempts === 1) {
          return new Response("xsrf invalid", { status: 400 });
        }
        return new Response(wrbLine("Image described!"), { status: 200 });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const pngB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64");
    const response = await geminiWebResponses(
      {
        model: "gemini-3.1-pro",
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "What is this?" },
              { type: "image_url", image_url: { url: `data:image/png;base64,${pngB64}` } },
            ],
          },
        ],
        stream: false,
      },
      "gemini-3.1-pro",
      { secret: "SID=1; SAPISID=sapi_1; __Secure-1PSID=psid_1" },
      "https://gemini.test",
    );
    const completion: any = await response.json();
    expect(completion.choices[0].message.content).toBe("Image described!");
    expect(streamAttempts).toBe(2);
    expect(calls.some((c) => c.url.includes("boq_fresh"))).toBe(true);
  });

  test("geminiWebTest validates response content", async () => {
    mockFetch(async () =>
      new Response(wrbLine("ok"), { status: 200 }));
    const result = await geminiWebTest("gemini-3.6-flash", null, "https://gemini.test");
    expect(result.choices[0].message.content).toBe("ok");
  });
});
