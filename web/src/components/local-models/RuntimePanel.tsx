import { RiCpuLine } from "@remixicon/react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { LocalBackend, LocalModelsStatus } from "../../api/client";

export const backendLabels: Record<LocalBackend, string> = { cpu: "CPU", cuda: "CUDA", rocm: "ROCm", vulkan: "Vulkan", metal: "Metal" };

export function RuntimePanel({ status, backend, context, busy, onBackend, onContext, onInstall }: {
  status: LocalModelsStatus;
  backend?: LocalBackend;
  context: string;
  busy: boolean;
  onBackend: (value: LocalBackend) => void;
  onContext: (value: string) => void;
  onInstall: () => void;
}) {
  const installed = backend !== undefined && status.installed.includes(backend);
  return <Card variant="plain">
    <CardHeader>
      <div className="flex items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-sm"><RiCpuLine className="size-4 text-tertiary" />llama.cpp runtime</CardTitle>
        <Badge variant={installed ? "secondary" : "outline"}>{installed ? "Installed" : backend ? "Setup required" : "Unsupported host"}</Badge>
      </div>
      <p className="text-xs text-tertiary">Select the backend and context for the next model you load.</p>
    </CardHeader>
    <CardContent className="space-y-4">
      <label className="block space-y-1.5 text-sm">
        <span>Compute backend</span>
        <select value={backend ?? ""} disabled={busy || !backend} onChange={event => onBackend(event.target.value as LocalBackend)} className="h-9 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus-visible:border-border-strong">
          {!backend && <option value="">No supported backend</option>}
          {status.hardware.options.map(option => <option key={option} value={option}>
            {backendLabels[option]}{status.hardware.recommended === option ? " · Recommended" : ""}{status.installed.includes(option) ? " · Installed" : ""}
          </option>)}
        </select>
      </label>
      {!installed && backend && <Button variant="outline" className="w-full" disabled={busy} onClick={onInstall}>Install {backendLabels[backend]} runtime</Button>}
      <label className="block space-y-1.5 text-sm">
        <span>Context window</span>
        <Input type="number" min={512} max={262144} step={1} value={context} disabled={busy} onChange={event => onContext(event.target.value)} />
        <span className="block text-xs text-tertiary">512–262,144 tokens. Larger windows use more memory.</span>
      </label>
    </CardContent>
  </Card>;
}
