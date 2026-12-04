import { cpus, freemem, totalmem } from "node:os";
import { readFile, readdir } from "node:fs/promises";

export const backends = ["cpu", "cuda", "rocm", "vulkan", "metal"] as const;
export type Backend = typeof backends[number];

export async function probe(args: string[], timeout = 3000): Promise<string> {
  try {
    const process = Bun.spawn(args, { stdout: "pipe", stderr: "ignore", signal: AbortSignal.timeout(timeout), windowsHide: true });
    const [output, code] = await Promise.all([new Response(process.stdout).text(), process.exited]);
    return code === 0 ? output.trim() : "";
  } catch {
    return "";
  }
}

export function availableBackends(): Backend[] {
  if (!["x64", "arm64"].includes(process.arch)) return [];
  if (process.platform === "darwin") return ["cpu", "metal"];
  if (["linux", "win32"].includes(process.platform)) {
    return process.arch === "x64" ? ["cpu", "cuda", "rocm", "vulkan"] : ["cpu", "cuda", "vulkan"];
  }
  return [];
}

async function amdMetrics() {
  if (process.platform !== "linux") return [];
  const cards = await readdir("/sys/class/drm").catch(() => []);
  const entries = await Promise.all(cards.filter(card => /^card\d+$/.test(card)).map(async card => {
    const read = (file: string) => readFile(`/sys/class/drm/${card}/device/${file}`, "utf8").then(value => value.trim()).catch(() => "");
    if (await read("vendor") !== "0x1002") return null;
    const [usage, used, total] = await Promise.all([read("gpu_busy_percent"), read("mem_info_vram_used"), read("mem_info_vram_total")]);
    return { name: `AMD GPU (${card})`, usage: metric(usage), used: metric(used), total: metric(total) };
  }));
  return entries.filter(entry => entry !== null);
}

function metric(value: string | undefined, multiplier = 1) {
  return value?.trim() && Number.isFinite(Number(value)) ? Number(value) * multiplier : null;
}

async function windowsMetrics() {
  if (process.platform !== "win32") return null;
  const result = await probe(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", String.raw`
    $engines = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -ErrorAction SilentlyContinue
    $adapters = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory -ErrorAction SilentlyContinue
    $util = $engines | Group-Object { $_.Name -replace '^.*?(luid_.*_eng_\d+)_.*$', '$1' } |
      ForEach-Object { ($_.Group | Measure-Object UtilizationPercentage -Sum).Sum } | Measure-Object -Maximum
    $memory = $adapters | Measure-Object DedicatedUsage -Sum
    [pscustomobject]@{ usage = $util.Maximum; used = $memory.Sum; adapters = @($adapters).Count } | ConvertTo-Json -Compress
  `], 5000);
  if (!result) return null;
  try {
    const data = JSON.parse(result) as { usage: number | null; used: number | null; adapters: number };
    return data.adapters ? { name: "Windows GPU counters (all adapters)", usage: data.usage === null ? null : Math.min(100, data.usage), used: data.used, total: null } : null;
  } catch { return null; }
}

async function metalMetrics() {
  if (process.platform !== "darwin") return null;
  const output = await probe(["ioreg", "-r", "-c", "IOAccelerator", "-l"]);
  const match = output.match(/"Device Utilization %"\s*=\s*(\d+)/);
  return { name: "Metal GPU", usage: metric(match?.[1]), used: null, total: null };
}

async function detect() {
  const [nvidia, rocm, vulkan, amd] = await Promise.all([
    probe(["nvidia-smi", "--query-gpu=name,utilization.gpu,memory.used,memory.total", "--format=csv,noheader,nounits"]),
    probe(["rocminfo"]),
    probe(["vulkaninfo", "--summary"]),
    amdMetrics(),
  ]);
  const gpu = nvidia ? nvidia.split(/\r?\n/).map(line => {
    const [name, usage, used, total] = line.split(",").map(field => field.trim());
    return { name, usage: metric(usage), used: metric(used, 1048576), total: metric(total, 1048576) };
  }) : [];
  gpu.push(...amd);
  if (!gpu.length) {
    const native = await (process.platform === "darwin" ? metalMetrics() : windowsMetrics());
    if (native) gpu.push(native);
  }
  const vulkanNames = [...vulkan.matchAll(/deviceName\s*=\s*(.+)/g)].map(match => match[1].trim()).filter(name => !/llvmpipe|lavapipe|swiftshader/i.test(name));
  if (!gpu.length) gpu.push(...vulkanNames.map(name => ({ name, usage: null, used: null, total: null })));
  const options = availableBackends();
  const preferred: Backend = process.platform === "darwin" ? "metal" : nvidia ? "cuda" : /\bgfx\d+/i.test(rocm) ? "rocm" : vulkanNames.length ? "vulkan" : "cpu";
  return { gpu, options, recommended: options.includes(preferred) ? preferred : "cpu" as Backend };
}

let cached: { expires: number; result: ReturnType<typeof detect> } | undefined;
let previous: { idle: number; total: number } | undefined;

export async function hardwareStatus() {
  const current = cpus().reduce((sum, cpu) => ({
    idle: sum.idle + cpu.times.idle,
    total: sum.total + Object.values(cpu.times).reduce((a, b) => a + b, 0),
  }), { idle: 0, total: 0 });
  const totalDelta = previous ? current.total - previous.total : 0;
  const cpu = previous && totalDelta > 0 ? Math.round(100 * (1 - (current.idle - previous.idle) / totalDelta)) : null;
  previous = current;
  if (!cached || cached.expires < Date.now()) {
    const entry = { expires: Infinity, result: detect() };
    cached = entry;
    void entry.result.finally(() => { entry.expires = Date.now() + 4000; }).catch(() => {});
  }
  return { ...await cached.result, platform: process.platform, arch: process.arch, cpu, ram: { used: totalmem() - freemem(), total: totalmem() } };
}
