import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { LocalModelsStatus } from "../api/client";

export function formatLocalBytes(bytes: number) {
  const unit = bytes >= 1024 ** 3 ? 3 : 2;
  return `${(bytes / 1024 ** unit).toFixed(1)} ${unit === 3 ? "GiB" : "MiB"}`;
}

export function LocalHardware({ hardware }: { hardware: LocalModelsStatus["hardware"] }) {
  const percent = (value: number | null) => value === null ? "Unavailable" : `${value}%`;
  return <Card variant="plain">
    <CardHeader>
      <CardTitle className="text-sm">Host usage</CardTitle>
      <p className="text-xs text-tertiary">{({ win32: "Windows", darwin: "macOS", linux: "Linux" } as Record<string, string>)[hardware.platform] ?? hardware.platform} · {hardware.arch}</p>
    </CardHeader>
    <CardContent className="space-y-3 text-xs">
      <div className="flex justify-between gap-2"><span className="text-tertiary">CPU</span><span className="tabular-nums">{percent(hardware.cpu)}</span></div>
      <div className="flex justify-between gap-2"><span className="text-tertiary">RAM</span><span className="tabular-nums">{formatLocalBytes(hardware.ram.used)} / {formatLocalBytes(hardware.ram.total)}</span></div>
      {hardware.gpu.length === 0 && <div className="text-muted-foreground">GPU and VRAM telemetry unavailable</div>}
      {hardware.gpu.map((gpu, index) => <div key={`${gpu.name}-${index}`} className="space-y-2 border-t border-border pt-3">
        <div className="break-words text-sm">{gpu.name}</div>
        <div className="flex justify-between gap-2"><span className="text-tertiary">GPU</span><span className="tabular-nums">{percent(gpu.usage)}</span></div>
        <div className="flex justify-between gap-2"><span className="text-tertiary">VRAM</span><span className="tabular-nums">{gpu.used === null ? "Unavailable" : `${formatLocalBytes(gpu.used)}${gpu.total ? ` / ${formatLocalBytes(gpu.total)}` : " used"}`}</span></div>
      </div>)}
    </CardContent>
  </Card>;
}
