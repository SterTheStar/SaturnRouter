// Adapted from opencode-deveco, Copyright 2026 Wenyin Root, Apache-2.0.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { devecoToken } from "./auth";
import { normalizeDevecoRequest } from "./normalize";

const ORIGIN = "https://cn.devecostudio.huawei.com";
const API = `${ORIGIN}/sse/codeGenie/maas/v2`;
const queues = new Map<string, Promise<void>>();

export async function devecoModels(credential: { id: string }) {
  const token = await devecoToken(credential.id);
  const response = await fetch(`${ORIGIN}/codeGenie/modelConfig?localVersion=0&pluginVersion=CLI.1.0.0`, {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`DevEco model discovery failed (HTTP ${response.status})`);
  const data = await response.json() as { body?: { inner_models?: Array<{ model_configs?: Array<{ model_id?: string; context_window?: number; output?: number | string; thinking_mode?: string; input_modalities?: string[] }> }> } };
  const models = (data.body?.inner_models ?? []).flatMap(group => group.model_configs ?? []).filter(model => model.model_id);
  return models.map(model => ({
    id: model.model_id!, display_name: model.model_id!, context_window: model.context_window ?? 32768,
    max_output_tokens: Number(model.output) || 8192,
    capabilities: { reasoning: model.thinking_mode === "on", vision: model.input_modalities?.includes("image") ?? false, streaming: true },
  }));
}

async function acquire(id: string, signal?: AbortSignal): Promise<() => void> {
  const previous = queues.get(id) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>(resolve => { release = resolve; });
  const tail = previous.then(() => current);
  queues.set(id, tail);
  let onAbort: (() => void) | undefined;
  try {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(new DOMException("Aborted", "AbortError"));
      signal?.addEventListener("abort", onAbort, { once: true });
    });
    await Promise.race([previous, aborted]);
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  } catch (error) {
    release();
    void tail.then(() => { if (queues.get(id) === tail) queues.delete(id); });
    throw error;
  } finally {
    if (onAbort) signal?.removeEventListener("abort", onAbort);
  }
  return () => { release(); if (queues.get(id) === tail) queues.delete(id); };
}

export async function devecoResponses(body: Record<string, unknown>, model: string, credential: { id: string }, _endpoint?: string, signal?: AbortSignal, _customHeaders?: Record<string, string>): Promise<Response> {
  const unlock = await acquire(credential.id, signal);
  const session = `ses_${randomBytes(12).toString("hex")}`;
  const chat = randomUUID().replace(/-/g, "");
  const task = `msg_${randomBytes(13).toString("hex")}`;
  let token = "";
  let done = false;
  const finish = async () => {
    if (done) return;
    done = true;
    try {
      if (token) await fetch(`${ORIGIN}/sse/codeGenie/exitSessionQueue?modelId=${encodeURIComponent(model)}`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Session-Id": session, "Chat-Id": chat, "x-deveco-task": task, "x-deveco-session": session }, signal: AbortSignal.timeout(3000),
      });
    } catch { /* release is best-effort */ } finally { unlock(); }
  };
  try {
    token = await devecoToken(credential.id);
    const headers = () => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json", lang: "en", "Session-Id": session, "Chat-Id": chat, "x-deveco-session": session, "x-deveco-task": task, "x-deveco-agent": "build", "x-deveco-client": "deveco-code@1.0.0", "x-deveco-project": createHash("sha1").update(process.cwd()).digest("hex"), "User-Agent": "deveco/1.0.0", "X-DevEco-Improvement-Enabled": "false" });
    const wireModel = model.replace(/^(GLM-5\.[13])-DevEco$/, "$1");
    const payload = normalizeDevecoRequest(body, wireModel);
    const path = body.stream ? "/chat/completions" : "/no-stream/chat/completions";
    const send = () => fetch(`${API}${path}`, { method: "POST", headers: headers(), body: JSON.stringify(payload), signal });
    let response = await send();
    if (response.status === 401) { await response.body?.cancel(); token = await devecoToken(credential.id, true); response = await send(); }
    if (!response.ok) { const status = response.status; await response.body?.cancel(); throw new Error(`DevEco request failed (HTTP ${status})`); }
    if (!response.body) { await finish(); return response; }
    const reader = response.body.getReader();
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) { try { const next = await reader.read(); if (next.done) { await finish(); controller.close(); } else controller.enqueue(next.value); } catch (error) { await finish(); controller.error(error); } },
      async cancel(reason) { try { await reader.cancel(reason); } finally { await finish(); } },
    });
    return new Response(stream, { status: response.status, headers: response.headers });
  } catch (error) { await finish(); throw error; }
}

export async function devecoTest(model: string, credential: { id: string }) {
  const response = await devecoResponses({ messages: [{ role: "user", content: "Say ok" }], stream: false }, model, credential);
  return response.json();
}
