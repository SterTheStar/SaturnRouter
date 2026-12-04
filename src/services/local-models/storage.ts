import { createWriteStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { config } from "../../config";

export const localRoot = resolve(dirname(config.dbPath), "local-models");

const validSegment = (value: string) => /^[\w.-]+$/.test(value) && value !== "." && value !== "..";
const isRepository = (repo: string) => repo.split("/").length === 2 && repo.split("/").every(validSegment);
const isGguf = (file: string) => file.split("/").every(validSegment) && /\.gguf$/i.test(file) && !/-\d{5}-of-\d{5}\.gguf$/i.test(file);

export async function listGgufFiles(repository: string) {
  if (!isRepository(repository)) throw new Error("Use a Hugging Face owner/repository");
  const response = await fetch(`https://huggingface.co/api/models/${repository}`, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Could not read the public repository (HTTP ${response.status})`);
  }
  const info = await response.json() as { siblings?: { rfilename: string }[] };
  return (info.siblings ?? []).map(file => file.rfilename).filter(isGguf);
}

export async function searchGgufModels(search: string) {
  const query = new URLSearchParams({ filter: "gguf", sort: "downloads", direction: "-1", limit: "15" });
  if (search) query.set("search", search);
  const response = await fetch(`https://huggingface.co/api/models?${query}`, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Could not search Hugging Face (HTTP ${response.status})`);
  }
  const models = await response.json() as { id: string; private: boolean; gated?: boolean | string }[];
  return models.filter(model => !model.private && !model.gated && isRepository(model.id)).map(model => model.id);
}

export async function listGgufVariants(repository: string) {
  if (!isRepository(repository)) throw new Error("Use a Hugging Face owner/repository");
  const response = await fetch(`https://huggingface.co/api/models/${repository}?blobs=true`, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Could not read the public repository (HTTP ${response.status})`);
  }
  const info = await response.json() as { siblings?: { rfilename: string; size?: number; lfs?: { size?: number } }[] };
  return (info.siblings ?? []).filter(({ rfilename }) => isGguf(rfilename) && !/(?:^|[/. _-])mmproj(?:[/. _-]|$)/i.test(rfilename)).map(file => {
    const stem = file.rfilename.split("/").at(-1)!.slice(0, -5);
    const quantization = stem.match(/(?:^|[. _-])((?:(?:UD|GGML)_)?(?:IQ|TQ|Q)\d(?:_[A-Z0-9]+)*|BF16|F16|F32|FP16|FP32|MXFP4|NVFP4)$/i)?.[1];
    return { filename: file.rfilename, quantization: quantization?.toUpperCase() ?? null, bytes: file.lfs?.size ?? file.size ?? null };
  }).sort((a, b) => (a.bytes ?? Infinity) - (b.bytes ?? Infinity) || a.filename.localeCompare(b.filename));
}

export async function download(url: string, path: string, signal: AbortSignal, progress?: (bytes: number, total: number | null) => void) {
  const response = await fetch(url, { signal });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error(`Download failed (HTTP ${response.status})`);
  }
  const total = Number(response.headers.get("content-length")) || null;
  let bytes = 0;
  await pipeline(response.body, async function* (source) {
    for await (const chunk of source) {
      bytes += chunk.length;
      progress?.(bytes, total);
      yield chunk;
    }
  }, createWriteStream(path, { flags: "wx" }), { signal });
  return bytes;
}

export async function downloadGguf(repo: string, file: string, path: string, signal: AbortSignal, progress: (bytes: number, total: number | null) => void) {
  if (!isRepository(repo) || !isGguf(file)) {
    throw new Error("Use a Hugging Face owner/repository and a single-file GGUF path");
  }
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.part`;
  try {
    const bytes = await download(`https://huggingface.co/${repo}/resolve/main/${file}`, temporary, signal, progress);
    if (await Bun.file(temporary).slice(0, 4).text() !== "GGUF") throw new Error("The downloaded file is not a GGUF model");
    signal.throwIfAborted();
    await rename(temporary, path);
    return bytes;
  } finally {
    await rm(temporary, { force: true });
  }
}
