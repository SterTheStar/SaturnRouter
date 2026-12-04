import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { getDb } from "../../db/connection";
import { encryptSecret } from "../secret.service";
import { credentialService } from "../credential.service";
import { hardwareStatus, backends, type Backend } from "./hardware";
import { installedRuntime, installRuntime, spawnRuntime } from "./runtime";
import { downloadGguf, localRoot } from "./storage";

type LocalModel = { id: string; name: string; repository: string; filename: string; bytes: number };
type Job = { kind: "install" | "download" | "load" | "unload" | "delete"; bytes: number; total: number | null };

const providerId = "saturn-managed-llama";
const db = getDb();
db.query("UPDATE providers SET is_active = 0 WHERE id = ?").run(providerId);
db.query("UPDATE models SET is_active = 0 WHERE provider_id = ?").run(providerId);

let active: { id: string; backend: Backend; runtime: Awaited<ReturnType<typeof spawnRuntime>> } | null = null;
let task: { job: Job; controller: AbortController; done: Promise<void> } | null = null;
let lastError: string | null = null;

const modelPath = (id: string) => join(localRoot, "models", `${id}.gguf`);

function modelById(id: string) {
  const model = db.query<LocalModel, [string]>("SELECT * FROM local_models WHERE id = ?").get(id);
  if (!model) throw new Error("Local model not found");
  return model;
}

function start(kind: Job["kind"], work: (signal: AbortSignal, job: Job) => Promise<void>) {
  if (task) throw new Error("Another local model operation is in progress");
  const controller = new AbortController();
  const job = { kind, bytes: 0, total: null } satisfies Job;
  lastError = null;
  const done = Promise.resolve().then(() => work(controller.signal, job)).catch(error => {
    if (!controller.signal.aborted) lastError = error instanceof Error ? error.message : String(error);
  }).finally(() => { task = null; });
  task = { job, controller, done };
  return { ok: true };
}

async function unload() {
  const current = active;
  if (!current) return;
  db.query("UPDATE models SET is_active = 0 WHERE provider_id = ?").run(providerId);
  db.query("UPDATE providers SET is_active = 0 WHERE id = ?").run(providerId);
  active = null;
  current.runtime.child.kill();
  await current.runtime.child.exited;
}

export const localModels = {
  async status() {
    const [hardware, installed] = await Promise.all([
      hardwareStatus(),
      Promise.all(backends.map(async backend => await installedRuntime(backend) ? backend : null)),
    ]);
    return {
      hardware, installed: installed.filter(backend => backend !== null), job: task?.job ?? null, lastError,
      active: active ? { id: active.id, backend: active.backend } : null,
      models: db.query<LocalModel, []>("SELECT * FROM local_models ORDER BY name COLLATE NOCASE").all(),
    };
  },
  install: (backend: Backend) => start("install", signal => installRuntime(backend, signal)),
  cancel() {
    if (task && ["download", "install", "load"].includes(task.job.kind)) task.controller.abort();
    return { ok: true };
  },
  download(repository: string, filename: string, name: string) {
    return start("download", async (signal, job) => {
      const id = randomUUID();
      const path = modelPath(id);
      const bytes = await downloadGguf(repository, filename, path, signal, (bytes, total) => Object.assign(job, { bytes, total }));
      try {
        db.query("INSERT INTO local_models VALUES (?, ?, ?, ?, ?)").run(id, name.trim() || filename.split("/").at(-1)!, repository, filename, bytes);
      } catch (error) {
        await rm(path, { force: true });
        throw error;
      }
    });
  },
  rename(id: string, name: string) {
    if (task) throw new Error("Another local model operation is in progress");
    modelById(id);
    if (!name.trim()) throw new Error("Enter a model name");
    db.transaction(() => {
      db.query("UPDATE local_models SET name = ? WHERE id = ?").run(name.trim(), id);
      db.query("UPDATE models SET display_name = ? WHERE id = ? AND provider_id = ?").run(name.trim(), id, providerId);
    })();
    return { ok: true };
  },
  remove(id: string) {
    const model = modelById(id);
    return start("delete", async () => {
      if (active?.id === id) await unload();
      await rm(modelPath(model.id), { force: true });
      db.transaction(() => {
        db.query("DELETE FROM models WHERE id = ? AND provider_id = ?").run(id, providerId);
        db.query("DELETE FROM local_models WHERE id = ?").run(id);
      })();
    });
  },
  unload: () => start("unload", unload),
  load(id: string, backend: Backend, context: number) {
    const model = modelById(id);
    return start("load", async signal => {
      if (!await installedRuntime(backend)) throw new Error("Install the selected backend before loading a model");
      await unload();
      const alias = `local-${model.id}`;
      const runtime = await spawnRuntime(backend, modelPath(model.id), alias, context, signal);
      try {
        signal.throwIfAborted();
        db.transaction(() => {
          db.query(`INSERT INTO providers (id, name, base_url, api_key, is_active) VALUES (?, ?, ?, ?, 1)
            ON CONFLICT(id) DO UPDATE SET base_url = excluded.base_url, api_key = excluded.api_key, is_active = 1`).run(
            providerId, "Local llama.cpp", runtime.url, encryptSecret(runtime.key),
          );
          const current = db.query<{ fixed_credential_id: string | null }, [string]>("SELECT fixed_credential_id FROM providers WHERE id = ?").get(providerId);
          const existing = current?.fixed_credential_id ? credentialService.findById(current.fixed_credential_id) : null;
          if (existing?.provider_id === providerId) {
            credentialService.update(existing.id, { secret: runtime.key, is_active: 1 });
            credentialService.clearError(existing.id);
            credentialService.clearCooldown(existing.id);
          } else {
            const credential = credentialService.create({ provider_id: providerId, kind: "api_key", label: "Managed runtime", secret: runtime.key });
            db.query("UPDATE providers SET fixed_credential_id = ?, credential_mode = 'fixed' WHERE id = ?").run(credential.id, providerId);
          }
          db.query(`INSERT INTO models (id, provider_id, model_id, display_name, context_window, is_manual, is_active, use_litellm_pricing)
            VALUES (?, ?, ?, ?, ?, 1, 1, 0) ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name,
            context_window = excluded.context_window, is_active = 1`).run(id, providerId, alias, model.name, context);
        })();
        active = { id, backend, runtime };
        void runtime.child.exited.then(() => {
          if (active?.runtime !== runtime) return;
          lastError = `llama-server stopped (exit code ${runtime.child.exitCode})`;
          return unload();
        }).catch(console.error);
      } catch (error) {
        runtime.child.kill();
        await runtime.child.exited;
        throw error;
      }
    });
  },
};

process.on("exit", () => { active?.runtime.child.kill(); task?.controller.abort(); });

let stopping = false;
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    const pending = task;
    pending?.controller.abort();
    void Promise.resolve(pending?.done).then(unload).finally(() => process.exit(code));
  });
}
