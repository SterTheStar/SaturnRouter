import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createServer } from "node:net";
import { availableBackends, type Backend } from "./hardware";
import { download, localRoot } from "./storage";

const release = "b12977";
const runtimes = join(localRoot, "runtimes");
const executable = process.platform === "win32" ? "llama-server.exe" : "llama-server";

function assetNames(backend: Backend) {
  const arch = process.arch;
  if (process.platform === "darwin") return [`llama-${release}-bin-macos-${arch}.tar.gz`];
  const windows = process.platform === "win32";
  const target = windows ? "win" : "ubuntu";
  const extension = windows ? "zip" : "tar.gz";
  const accelerator = backend === "cpu" && !windows ? "" : `${backend}-`;
  const variant = backend === "cuda" ? `cuda-${arch === "arm64" ? "13.5" : windows ? "12.4" : "12.8"}-` : backend === "rocm" ? "rocm-10.0-" : accelerator;
  const suffix = `bin-${target}-${variant}${arch}.${extension}`;
  return [`llama-${release}-${suffix}`, ...(backend === "cuda" ? [`cudart-llama-${windows ? "" : `${release}-`}${suffix}`] : [])];
}

async function findExecutable(directory: string): Promise<string | null> {
  const entries = await readdir(directory, { withFileTypes: true });
  if (entries.some(entry => entry.isFile() && entry.name === executable)) return join(directory, executable);
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const found = await findExecutable(join(directory, entry.name));
    if (found) return found;
  }
  return null;
}

export function installedRuntime(backend: Backend) {
  return findExecutable(join(runtimes, backend)).catch(() => null);
}

export async function installRuntime(backend: Backend, signal: AbortSignal) {
  if (!availableBackends().includes(backend)) throw new Error("Backend unavailable on this platform");
  if (await installedRuntime(backend)) return;
  const upstream = "https://api.github.com/repos/ggml-org/llama.cpp";
  const response = await fetch(`${upstream}/releases/tags/${release}`, { signal });
  if (!response.ok) throw new Error(`Could not read the llama.cpp release (HTTP ${response.status})`);
  const { assets } = await response.json() as { assets: { name: string; digest: string | null }[] };
  await mkdir(runtimes, { recursive: true });
  const staging = await mkdtemp(join(runtimes, ".install-"));
  try {
    const destination = join(staging, "runtime");
    await mkdir(destination);
    for (const name of assetNames(backend)) {
      const digest = assets.find(asset => asset.name === name)?.digest;
      if (!digest?.match(/^sha256:[a-f0-9]{64}$/)) throw new Error(`Missing release checksum for ${name}`);
      const archive = join(staging, name);
      await download(`https://github.com/ggml-org/llama.cpp/releases/download/${release}/${name}`, archive, signal);
      const hash = createHash("sha256");
      for await (const chunk of createReadStream(archive)) hash.update(chunk);
      if (`sha256:${hash.digest("hex")}` !== digest) throw new Error(`Checksum mismatch for ${name}`);
      const flags = name.endsWith(".zip") ? "-xf" : "-xzf";
      const tar = Bun.spawn(["tar", flags, archive, "-C", destination], { signal, stderr: "pipe", windowsHide: true });
      const error = await new Response(tar.stderr).text();
      if (await tar.exited !== 0) throw new Error(`Could not extract ${name}: ${error.slice(-500)}`);
    }
    if (!await findExecutable(destination)) throw new Error("llama-server is missing from the release");
    await rename(destination, join(runtimes, backend));
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer().once("error", reject).listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(error => {
        if (error || !address || typeof address === "string") reject(error ?? new Error("Cannot allocate local port"));
        else resolve(address.port);
      });
    });
  });
}

export async function spawnRuntime(backend: Backend, path: string, alias: string, context: number, signal: AbortSignal) {
  const binary = await installedRuntime(backend);
  if (!binary) throw new Error("Install the selected backend before loading a model");
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const key = randomUUID();
  const libraries = dirname(binary);
  const child = Bun.spawn([
    binary, "--host", "127.0.0.1", "--port", String(port), "--model", path,
    "--alias", alias, "--ctx-size", String(context), "--parallel", "1",
    "--n-gpu-layers", backend === "cpu" ? "0" : "999", "--no-webui",
    ...(backend === "cpu" ? ["--device", "none"] : []),
  ], {
    cwd: libraries, signal, stdin: "ignore", stdout: "ignore", stderr: "pipe", windowsHide: true,
    env: { ...process.env, LLAMA_API_KEY: key, LD_LIBRARY_PATH: [libraries, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") },
  });
  let log = "";
  void (async () => {
    for await (const chunk of child.stderr) log = (log + new TextDecoder().decode(chunk)).slice(-3000);
  })().catch(() => {});
  try {
    const deadline = Date.now() + 300_000;
    while (Date.now() < deadline) {
      signal.throwIfAborted();
      if (child.exitCode !== null) throw new Error(`llama-server exited (${child.exitCode}): ${log}`);
      const status = await fetch(`${url}/v1/models`, {
        headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.any([signal, AbortSignal.timeout(1500)]),
      }).catch(() => null);
      if (status?.ok) {
        const catalog = await status.json() as { data?: { id: string }[] };
        if (catalog.data?.some(model => model.id === alias)) return { child, url: `${url}/v1`, key };
      } else {
        await status?.body?.cancel();
      }
      await Bun.sleep(500);
    }
    throw new Error(`Timed out loading the model: ${log}`);
  } catch (error) {
    child.kill();
    await child.exited;
    throw error;
  }
}
