import { describe, expect, test } from "bun:test";
import {
  anthropicResponseToChat,
  anthropicSseToChat,
  chatCompletionToAnthropic,
  chatCompletionToResponse,
  chatSseToAnthropic,
  chatSseToResponses,
  convertRequest,
  convertResponse,
  convertStream,
  requestFromChat,
  requestToChat,
  rewriteResponsesStreamModel,
  responsesSseToChat,
} from "./protocol-converter";

describe("protocol conversion SDK", () => {
  test("exports request conversion between every protocol", () => {
    const chat = { model: "vendor/model", messages: [
      { role: "system", content: "rules" },
      { role: "user", content: [{ type: "text", text: "hello" }, { type: "image_url", image_url: { url: "https://example.test/a.png" } }] },
      { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "lookup", arguments: "{\"q\":1}" } }] },
      { role: "tool", tool_call_id: "call_1", content: "found" },
    ], max_tokens: 300, tools: [{ type: "function", function: { name: "lookup", parameters: { type: "object" } } }], tool_choice: "required", stream: true };
    for (const from of ["chat_completions", "responses", "anthropic"] as const) {
      for (const to of ["chat_completions", "responses", "anthropic"] as const) {
        expect(convertRequest(from, to, from === "chat_completions" ? chat : from === "responses" ? {
          model: chat.model,
          input: [
            { role: "system", content: "rules" },
            { role: "user", content: [{ type: "input_text", text: "hello" }, { type: "input_image", image_url: "https://example.test/a.png" }] },
            { type: "function_call", call_id: "call_1", name: "lookup", arguments: "{\"q\":1}" },
            { type: "function_call_output", call_id: "call_1", output: "found" },
          ],
          max_output_tokens: 300,
          tools: [{ type: "function", name: "lookup", parameters: { type: "object" } }],
          tool_choice: "required",
          stream: true,
        } : {
          model: chat.model,
          system: "rules",
          max_tokens: 300,
          messages: [{ role: "user", content: [{ type: "text", text: "hello" }, { type: "image", source: { type: "url", url: "https://example.test/a.png" } }] }, { role: "assistant", content: [{ type: "tool_use", id: "call_1", name: "lookup", input: { q: 1 } }] }, { role: "user", content: [{ type: "tool_result", tool_use_id: "call_1", content: "found" }] }],
          tools: [{ name: "lookup", input_schema: { type: "object" } }],
          tool_choice: { type: "any" },
          stream: true,
        })).toBeTruthy();
      }
    }
    expect(requestToChat("responses", { input: [{ type: "input_text", text: "hello" }] }).messages[0]).toEqual({ role: "user", content: [{ type: "text", text: "hello" }] });
  });

  test("converts Chat Completions bodies for OpenAI Responses upstreams", () => {
    const body = requestFromChat("responses", {
      model: "model",
      messages: [
        { role: "system", content: "rules" },
        { role: "user", content: "hello" },
        { role: "assistant", content: "working" },
        { role: "assistant", content: null, tool_calls: [{ id: "call_1", function: { name: "lookup", arguments: "{}" } }] },
        { role: "tool", tool_call_id: "call_1", content: "found" },
      ],
      max_tokens: 123,
      tools: [{ type: "function", function: { name: "lookup", parameters: { type: "object" } } }],
      tool_choice: { type: "function", function: { name: "lookup" } },
      stream: true,
    });
    expect(body.instructions).toBe("rules");
    expect(body.input.map((item: any) => item.type)).toEqual(["message", "message", "function_call", "function_call_output"]);
    expect(body.max_output_tokens).toBe(123);
    expect(body.tools[0].name).toBe("lookup");
    expect(body.tool_choice).toEqual({ type: "function", name: "lookup" });
    expect(body.stream).toBe(true);
  });

  test("preserves image, audio, video, and file parts through Responses conversion", () => {
    const converted = requestFromChat("responses", {
      model: "model",
      messages: [{ role: "user", content: [
        { type: "input_audio", input_audio: { data: "YWJj", format: "wav" } },
        { type: "input_video", video_url: { url: "https://example.com/video.mp4" } },
        { type: "input_file", file_id: "file-1" },
      ] }],
      stream: false,
    });
    expect(converted.input[0].content).toEqual([
      { type: "input_audio", input_audio: { data: "YWJj", format: "wav" } },
      { type: "input_video", video_url: { url: "https://example.com/video.mp4" } },
      { type: "input_file", file_id: "file-1" },
    ]);
  });

  test("converts Chat Completions image_url objects into Responses input_image strings", () => {
    const converted = requestFromChat("responses", {
      model: "model",
      messages: [{ role: "user", content: [
        { type: "text", text: "what is this" },
        { type: "image_url", image_url: { url: "https://example.test/a.png", detail: "high" } },
      ] }],
    });
    expect(converted.input[0].content).toEqual([
      { type: "input_text", text: "what is this" },
      { type: "input_image", image_url: "https://example.test/a.png", detail: "high" },
    ]);
  });

  test("converts Responses input_image strings back into Chat Completions image_url objects", () => {
    const chat = convertResponse("responses", "chat_completions", {
      id: "resp_1",
      status: "completed",
      output: [{
        type: "message",
        role: "assistant",
        content: [
          { type: "input_image", image_url: "https://example.test/a.png", detail: "low" },
          { type: "output_text", text: "seen" },
        ],
      }],
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
    } as any);
    expect(chat.choices[0].message.content).toEqual([
      { type: "text", text: "seen" },
      { type: "image_url", image_url: { url: "https://example.test/a.png", detail: "low" } },
    ]);
  });

  test("returns a clear error instead of silently discarding audio for Anthropic", () => {
    expect(() => requestFromChat("anthropic", {
      model: "model",
      messages: [{ role: "user", content: [{ type: "input_audio", input_audio: { data: "YWJj", format: "wav" } }] }],
      max_tokens: 100,
    })).toThrow("cannot be represented by Anthropic Messages");
  });

  test("rewrites upstream response model IDs in Responses streams without changing event semantics", async () => {
    const stream = await rewriteResponsesStreamModel(new Response([
      'event: response.created\ndata: {"type":"response.created","response":{"id":"resp_1","model":"upstream-name"}}\n\n',
      'event: response.completed\ndata: {"type":"response.completed","response":{"id":"resp_1","model":"upstream-name","status":"completed"}}\n\n',
    ].join("")), "configured-name").text();
    expect(stream).toContain('"model":"configured-name"');
    expect(stream).not.toContain('"model":"upstream-name"');
  });

  test("converts Anthropic completion stop reasons, cache usage and tools", () => {
    const chat = anthropicResponseToChat({
      id: "msg_1", model: "model", stop_reason: "max_tokens",
      content: [{ type: "thinking", thinking: "hmm" }, { type: "text", text: "answer" }, { type: "tool_use", id: "tool_1", name: "lookup", input: { key: "v" } }],
      usage: { input_tokens: 4, output_tokens: 7, cache_read_input_tokens: 2, cache_creation_input_tokens: 1 },
    });
    expect(chat.choices[0].finish_reason).toBe("length");
    expect(chat.choices[0].message.reasoning_content).toBe("hmm");
    expect(() => chatCompletionToAnthropic(chat)).toThrow("provider-issued signature");
    expect(chat.usage.prompt_tokens_details.cached_tokens).toBe(2);
    expect(anthropicResponseToChat({ id: "msg_limit", model: "m", stop_reason: "max_tokens", content: [], usage: { input_tokens: 1, output_tokens: 2 } }).choices[0].finish_reason).toBe("length");
    const anthropic = chatCompletionToAnthropic({ ...chat, choices: [{ ...chat.choices[0], message: { ...chat.choices[0].message, reasoning_content: undefined }, finish_reason: "length" }] });
    expect(anthropic.stop_reason).toBe("max_tokens");
    expect(anthropic.content.map((part: any) => part.type)).toEqual(["text", "tool_use"]);
    expect(convertResponse("anthropic", "responses", { id: "msg_2", model: "m", stop_reason: "tool_use", content: [{ type: "tool_use", id: "t", name: "x", input: {} }], usage: { input_tokens: 1, output_tokens: 2 } }).output[0].type).toBe("function_call");
  });

  test("rejects unsupported server-side tools and stateful Responses chaining clearly", () => {
    expect(() => requestToChat("anthropic", { model: "m", max_tokens: 10, messages: [], tools: [{ type: "web_search_20250305", name: "web_search" }] })).toThrow("server-side tools");
    expect(() => requestToChat("responses", { model: "m", previous_response_id: "resp_old", input: "continue" })).toThrow("previous_response_id");
  });

  test("preserves or clearly rejects fields without a stateless equivalent", () => {
    const chat = requestToChat("responses", { model: "m", input: "hello", user: "user-1", prompt_cache_key: "cache-1", service_tier: "priority" });
    expect(chat.user).toBe("user-1");
    expect(chat.prompt_cache_key).toBe("cache-1");
    expect(() => requestToChat("responses", { model: "m", input: [{ type: "computer_call", call_id: "c" }] })).toThrow("cannot be converted");
    expect(() => requestToChat("anthropic", { model: "m", max_tokens: 10, messages: [], context_management: { edits: [] } })).toThrow("context_management");
  });

  test("rejects lossy cross-protocol options instead of silently dropping them", () => {
    expect(() => convertRequest("chat_completions", "responses", { model: "m", messages: [], logprobs: true })).toThrow("logprobs");
    expect(() => convertRequest("chat_completions", "anthropic", { model: "m", messages: [], n: 2 })).toThrow("n");
    expect(() => convertRequest("chat_completions", "anthropic", { model: "m", messages: [], tool_choice: "none" })).toThrow("tool_choice=none");
    const directTool = convertRequest("chat_completions", "anthropic", { model: "m", messages: [], tool_choice: { type: "function", name: "search" } });
    expect(directTool.tool_choice).toEqual({ type: "tool", name: "search" });
    const forced = convertRequest("chat_completions", "anthropic", { model: "m", messages: [], tool_choice: { type: "function", name: "search" }, parallel_tool_calls: false });
    expect(forced.tool_choice).toEqual({ type: "tool", name: "search", disable_parallel_tool_use: true });
    expect(() => requestToChat("responses", { model: "m", input: "hi", tools: [{ type: "web_search_preview" }] })).toThrow("tool type");
    expect(() => convertResponse("chat_completions", "responses", { choices: [{ message: {} }, { message: {} }] })).toThrow("n > 1");
  });

  test("converts completion responses and preserves incomplete output status", () => {
    const completion = { id: "chatcmpl_1", created: 42, model: "model", choices: [{ finish_reason: "length", message: { content: "partial", refusal: "no", reasoning_content: "thought", tool_calls: [{ id: "call", function: { name: "search", arguments: "{}" } }] } }], usage: { prompt_tokens: 3, completion_tokens: 5 } };
    const response = chatCompletionToResponse(completion);
    expect(response.status).toBe("incomplete");
    expect(response.incomplete_details.reason).toBe("max_output_tokens");
    expect(response.output.map((item: any) => item.type)).toEqual(["reasoning", "message", "function_call"]);
    expect(() => convertResponse("responses", "anthropic", response)).toThrow("provider-issued signature");
  });

  test("converts streams in each direction and includes terminal events", async () => {
    const chatStream = new Response([
      'data: {"choices":[{"delta":{"role":"assistant","reasoning_content":"think"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"hello"}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"run","arguments":"{}"}}]},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":2,"completion_tokens":3,"total_tokens":5}}\n\n',
      "data: [DONE]\n\n",
    ].join(""));
    const responses = await convertStream("chat_completions", "responses", new Response([
      'data: {"choices":[{"delta":{"content":"hello"}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"run","arguments":"{}"}}]},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":2,"completion_tokens":3,"total_tokens":5}}\n\n',
      "data: [DONE]\n\n",
    ].join("")), "model").text();
    expect(responses).not.toContain("response.reasoning_summary_text.delta");
    expect(responses).toContain("response.output_text.delta");
    expect(responses).toContain("response.function_call_arguments.delta");
    expect(responses).toContain("response.completed");

    const anthropic = await chatSseToAnthropic(new Response('data: {"choices":[{"delta":{"content":"hi"},"finish_reason":"stop"}]}\n\n'), "model").text();
    expect(anthropic).toContain("event: message_start");
    expect(anthropic).toContain('"type":"text_delta","text":"hi"');
    expect(anthropic).toContain("event: message_stop");

    const chat = await anthropicSseToChat(new Response([
      'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","usage":{"input_tokens":4}}}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"tool_1","name":"find","input":{}}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{}"}}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":2}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ].join("")), "model").text();
    expect(chat).toContain('"tool_calls"');
    expect(chat).toContain('"finish_reason":"tool_calls"');
    expect(chat).toContain("[DONE]");

    const responseStream = await responsesSseToChat(new Response([
      'event: response.created\ndata: {"type":"response.created","response":{"id":"resp_1","created_at":5}}\n\n',
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"ok"}\n\n',
      'event: response.completed\ndata: {"type":"response.completed","response":{"usage":{"input_tokens":1,"output_tokens":1,"total_tokens":2}}}\n\n',
    ].join("")), "model").text();
    expect(responseStream).toContain('"content":"ok"');
    expect(responseStream).toContain("[DONE]");

    expect((await convertStream("responses", "anthropic", new Response(""), "model").text()).length).toBeGreaterThanOrEqual(0);
    const failedAnthropic = await chatSseToAnthropic(new Response('data: {"error":{"message":"bad request"}}\n\n'), "model").text();
    expect(failedAnthropic).toContain('"type":"error"');
    expect(failedAnthropic).not.toContain('"type":"message_stop"');

    const multiToolChat = [
      'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"edit","arguments":"{\\"path\\":\\"a.ts\\"}"}}]}}]}\n\n',
      'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":1,"id":"call_2","type":"function","function":{"name":"read","arguments":"{\\"path\\":\\"b.ts\\"}"}}]}}]}\n\n',
      'data: {"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}\n\n',
      'data: [DONE]\n\n',
    ].join("");
    const convertedAnthropic = await chatSseToAnthropic(new Response(multiToolChat), "claude-opus").text();
    const anthropicBlocks = convertedAnthropic
      .split("\n\n")
      .filter((line) => line.includes("data: "))
      .map((line) => {
        const raw = line.slice(line.indexOf("data: ") + 6).trim();
        return raw ? JSON.parse(raw) : null;
      })
      .filter(Boolean);

    const starts = anthropicBlocks.filter((b) => b.type === "content_block_start" && b.content_block?.type === "tool_use");
    expect(starts.length).toBe(2);
    expect(starts[0].index).toBe(0);
    expect(starts[0].content_block.name).toBe("edit");
    expect(starts[1].index).toBe(1);
    expect(starts[1].content_block.name).toBe("read");

    const deltas = anthropicBlocks.filter((b) => b.type === "content_block_delta");
    expect(deltas.length).toBe(2);
    expect(deltas[0].index).toBe(0);
    expect(deltas[0].delta.partial_json).toBe('{"path":"a.ts"}');
    expect(deltas[1].index).toBe(1);
    expect(deltas[1].delta.partial_json).toBe('{"path":"b.ts"}');

    const msgDelta = anthropicBlocks.find((b) => b.type === "message_delta");
    expect(msgDelta.delta.stop_reason).toBe("tool_use");
  });

  test("keeps same-protocol requests and responses untouched", () => {
    const request = { model: "m", input: [{ role: "user", content: "hi" }], reasoning: { effort: "high" } };
    expect(convertRequest("responses", "responses", request)).toBe(request);
    const response = { id: "resp_1", object: "response", output: [] };
    expect(convertResponse("responses", "responses", response)).toBe(response);
  });

  test("round-trips reasoning control without conflicting fields", () => {
    const chat = convertRequest("responses", "chat_completions", {
      model: "m",
      input: "hi",
      reasoning: { effort: "high" },
    });
    expect(chat.reasoning_effort).toBe("high");
    expect(chat.reasoning).toBeUndefined();
    const back = convertRequest("chat_completions", "responses", chat);
    expect(back.reasoning).toEqual({ effort: "high" });
    const withSummary = requestToChat("responses", { model: "m", input: "hi", reasoning: { effort: "low", summary: "auto" } });
    expect(withSummary.reasoning).toEqual({ effort: "low", summary: "auto" });
  });

  test("preserves image detail when converting Responses input", () => {
    const chat = requestToChat("responses", {
      model: "m",
      input: [{ role: "user", content: [{ type: "input_image", image_url: "https://example.test/a.png", detail: "low" }] }],
    });
    expect(chat.messages[0].content).toEqual([
      { type: "image_url", image_url: { url: "https://example.test/a.png", detail: "low" } },
    ]);
  });

  test("does not treat redacted thinking as a refusal", () => {
    const chat = anthropicResponseToChat({
      id: "msg_1", model: "m", stop_reason: "end_turn",
      content: [{ type: "redacted_thinking", data: "opaque" }],
      usage: { input_tokens: 1, output_tokens: 1 },
    });
    expect((chat.choices[0].message as any).refusal).toBeUndefined();
  });

  test("maps filters to an Anthropic refusal stop reason", () => {
    const anthropic = chatCompletionToAnthropic({
      id: "chatcmpl_1", model: "m",
      choices: [{ message: { role: "assistant", content: "blocked" }, finish_reason: "content_filter" }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    });
    expect(anthropic.stop_reason).toBe("refusal");
  });

  test("extracts text from Chat content-part arrays when converting to Responses", () => {
    const response = chatCompletionToResponse({
      id: "chatcmpl_1", model: "m",
      choices: [{ message: { role: "assistant", content: [{ type: "text", text: "hello" }] }, finish_reason: "stop" }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    });
    expect(response.output[0].content).toEqual([{ type: "output_text", text: "hello", annotations: [] }]);
  });

  test("filters Chat metadata to the Anthropic user_id field", () => {
    const anthropic = requestFromChat("anthropic", {
      model: "m", messages: [], max_tokens: 5,
      metadata: { user_id: "user-1", trace: "drop-me" },
    });
    expect(anthropic.metadata).toEqual({ user_id: "user-1" });
  });

  test("rejects Chat seed instead of silently dropping it", () => {
    expect(() => convertRequest("chat_completions", "responses", { model: "m", messages: [], seed: 7 })).toThrow("seed");
    expect(() => convertRequest("chat_completions", "anthropic", { model: "m", messages: [], seed: 7 })).toThrow("seed");
  });

  test("turns streamed refusal deltas into Responses refusal events", async () => {
    const stream = await convertStream("chat_completions", "responses", new Response([
      'data: {"choices":[{"delta":{"role":"assistant","refusal":"No"}}]}\n\n',
      'data: {"choices":[{"delta":{"refusal":"pe"}}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"content_filter"}]}\n\n',
      "data: [DONE]\n\n",
    ].join("")), "model").text();
    expect(stream).toContain("response.refusal.delta");
    expect(stream).toContain("response.refusal.done");
    expect(stream).toContain('"refusal":"Nope"');
  });

  test("surfaces failed Responses payloads instead of an empty completion", () => {
    expect(() => convertResponse("responses", "chat_completions", {
      id: "resp_1", status: "failed", error: { message: "model overloaded" }, output: [],
    })).toThrow("model overloaded");
  });

  test("serializes Chat tool arguments and flattens tool output for Responses", () => {
    const converted = requestFromChat("responses", {
      model: "m",
      messages: [
        { role: "user", content: "weather in Paris?" },
        { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "get_weather", arguments: { city: "Paris" } } }] },
        { role: "tool", tool_call_id: "call_1", content: [{ type: "text", text: "sunny" }] },
      ],
    });
    expect(converted.input[1]).toMatchObject({ type: "function_call", call_id: "call_1", arguments: '{"city":"Paris"}' });
    expect(converted.input[2]).toEqual({ type: "function_call_output", call_id: "call_1", output: "sunny" });
  });

  test("converts Responses reasoning events to Chat reasoning_content instead of failing", async () => {
    const stream = await responsesSseToChat(new Response([
      'event: response.created\ndata: {"type":"response.created","response":{"id":"resp_1","created_at":1}}\n\n',
      'event: response.output_item.added\ndata: {"type":"response.output_item.added","output_index":0,"item":{"type":"reasoning","id":"rs_1","summary":[]}}\n\n',
      'event: response.reasoning_summary_text.delta\ndata: {"type":"response.reasoning_summary_text.delta","output_index":0,"delta":"thinking"}\n\n',
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","output_index":1,"delta":"hello"}\n\n',
      'event: response.completed\ndata: {"type":"response.completed","response":{"id":"resp_1","status":"completed","output":[]}}\n\n',
    ].join("")), "model").text();
    expect(stream).toContain('"reasoning_content":"thinking"');
    expect(stream).toContain('"content":"hello"');
    expect(stream).toContain('"finish_reason":"stop"');
  });

  test("maps Anthropic refusal stop reasons to content_filter", () => {
    const chat = anthropicResponseToChat({
      id: "msg_1", model: "m", stop_reason: "refusal",
      content: [{ type: "text", text: "blocked" }], usage: { input_tokens: 1, output_tokens: 1 },
    });
    expect(chat.choices[0].finish_reason).toBe("content_filter");
    const response = chatCompletionToResponse({ id: "chatcmpl_1", model: "m", choices: [{ finish_reason: "content_filter", message: { role: "assistant", content: "blocked" } }] });
    expect(response.status).toBe("incomplete");
    expect(response.incomplete_details.reason).toBe("content_filter");
  });

  test("orders Anthropic tool results before trailing user text", () => {
    const chat = requestToChat("anthropic", {
      model: "m", max_tokens: 5,
      messages: [
        { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "find", input: {} }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "done" }, { type: "text", text: "thanks" }] },
      ],
    });
    expect(chat.messages.map((message: any) => message.role)).toEqual(["assistant", "tool", "user"]);
    expect(chat.messages[1]).toMatchObject({ role: "tool", tool_call_id: "t1", content: "done" });
    expect(chat.messages[2]).toEqual({ role: "user", content: [{ type: "text", text: "thanks" }] });
  });

  test("maps Responses content_filter completions to content_filter finish reasons", () => {
    const chat = convertResponse("responses", "chat_completions", {
      id: "resp_1", status: "incomplete", incomplete_details: { reason: "content_filter" },
      output: [{ type: "message", role: "assistant", content: [{ type: "refusal", refusal: "blocked" }] }],
    } as any);
    expect(chat.choices[0].finish_reason).toBe("content_filter");
    expect(chat.choices[0].message.refusal).toBe("blocked");
  });

  test("maps an optimized tool_choice name without leaking Responses options", () => {
    const converted = requestFromChat("responses", {
      model: "m", messages: [],
      tool_choice: { type: "function", name: "search" },
    });
    expect(converted.tool_choice).toEqual({ type: "function", name: "search" });
    const chat = requestToChat("responses", { model: "m", input: "hi", effort: "high" });
    expect(chat.reasoning_effort).toBe("high");
    expect(chat.effort).toBeUndefined();
  });
});
