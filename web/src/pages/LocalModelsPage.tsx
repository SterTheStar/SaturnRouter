import { useCallback, useEffect, useRef, useState } from "react";
import { RiDownloadLine, RiHardDrive3Line, RiLoader4Line, RiRefreshLine } from "@remixicon/react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { localModels, type LocalBackend, type LocalModel, type LocalModelsStatus } from "../api/client";
import { LocalHardware, formatLocalBytes } from "../components/LocalHardware";
import { DownloadDialog } from "../components/local-models/DownloadDialog";
import { RuntimePanel, backendLabels } from "../components/local-models/RuntimePanel";
import { invalidateModels } from "../lib/query-cache";

const jobLabels: Record<string, string> = { install: "Installing runtime", download: "Downloading model", load: "Loading model", unload: "Unloading model", delete: "Deleting model" };
type Modal = { kind: "download" } | { kind: "rename" | "delete" | "switch"; model: LocalModel };

export default function LocalModelsPage() {
  const [status, setStatus] = useState<LocalModelsStatus>();
  const [backend, setBackend] = useState<LocalBackend>();
  const [context, setContext] = useState("4096");
  const [modal, setModal] = useState<Modal>();
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [connectionError, setConnectionError] = useState<string>();
  const request = useRef(0);
  const active = useRef<string | undefined>(undefined);

  const refresh = useCallback(async () => {
    const current = ++request.current;
    try {
      const data = await localModels.status();
      if (current !== request.current) return;
      if (active.current !== data.active?.id) invalidateModels();
      active.current = data.active?.id;
      setStatus(data);
      setConnectionError(undefined);
    } catch (err) {
      if (current === request.current) setConnectionError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    let polling = false;
    const poll = async () => {
      if (polling) return;
      polling = true;
      try { await refresh(); }
      finally { polling = false; }
    };
    void poll();
    const timer = window.setInterval(poll, 2500);
    return () => { window.clearInterval(timer); request.current++; };
  }, [refresh]);

  async function action(path: string, method: "POST" | "PATCH" | "DELETE" = "POST", body?: object, close = false) {
    setPending(true);
    setError(undefined);
    try {
      await localModels.action(path, method, body);
      if (close) setModal(undefined);
      invalidateModels();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally { setPending(false); }
  }

  const selected = status?.hardware.options.length ? backend ?? status.hardware.recommended : undefined;
  const installed = selected !== undefined && status?.installed.includes(selected);
  const busy = pending || Boolean(status?.job);
  const contextSize = Number(context);
  const validContext = Number.isInteger(contextSize) && contextSize >= 512 && contextSize <= 262144;
  const activeModel = status?.models.find(model => model.id === status.active?.id);
  const job = status?.job;
  const openDownload = () => { setError(undefined); setModal({ kind: "download" }); };
  const load = (model: LocalModel, close = false) => action(`${model.id}/load`, "POST", { backend: selected, context: contextSize }, close);

  return <div className="w-full space-y-6 p-6">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-normal tracking-tight text-foreground">Local models</h1>
        <p className="mt-1 text-sm text-tertiary">Download and run GGUF models on the Saturn Router host.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => void refresh()}><RiRefreshLine className="size-4" />Refresh</Button>
        <Button disabled={!status || busy} onClick={openDownload}><RiDownloadLine className="size-4" />Download model</Button>
      </div>
    </header>

    {(connectionError || status?.lastError || (!modal && error)) && <Alert variant="destructive">
      <AlertDescription className="whitespace-pre-wrap break-words">{connectionError || (!modal && error) || status?.lastError}</AlertDescription>
    </Alert>}
    {!status && !connectionError && <div className="flex items-center justify-center gap-2 py-16 text-sm text-tertiary" role="status">
      <RiLoader4Line className="size-5 animate-spin" />Detecting host hardware…
    </div>}
    {status && <>
      {job && <div className="rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm" role="status">
            <RiLoader4Line className="size-4 animate-spin text-tertiary" />{jobLabels[job.kind] ?? "Working"}
            {job.kind === "download" && <span className="text-tertiary tabular-nums">{formatLocalBytes(job.bytes)}{job.total ? ` / ${formatLocalBytes(job.total)}` : ""}</span>}
          </div>
          {["install", "download", "load"].includes(job.kind) && <Button variant="outline" size="sm" disabled={pending} onClick={() => void action("cancel")}>Cancel operation</Button>}
        </div>
        {job.kind === "download" && job.total && <progress className="mt-3 block h-1.5 w-full accent-primary" aria-label="Model download progress" value={job.bytes} max={job.total} />}
      </div>}

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <Card variant="plain" className="min-w-0">
          <CardHeader>
            <div className="flex items-center gap-2"><CardTitle className="text-sm">Model library</CardTitle><Badge variant="outline">{status.models.length}</Badge></div>
            <p className="text-xs text-tertiary">{activeModel ? "One model can run at a time." : "Load a downloaded model to make it available through the Saturn Router API."}</p>
          </CardHeader>
          <CardContent>
            {!status.models.length ? <div className="flex flex-col items-center rounded-xl border border-border bg-background/60 px-6 py-10 text-center">
              <RiHardDrive3Line className="mb-4 size-8 text-tertiary" />
              <h2 className="text-sm">No local models yet</h2>
              <p className="mt-1 text-xs text-tertiary">Download a GGUF model from Hugging Face to get started.</p>
              <Button className="mt-5" variant="outline" disabled={busy} onClick={openDownload}>Download your first model</Button>
            </div> : <>
              {(!installed || !validContext) && <p className="mb-3 text-xs text-tertiary">{!installed ? "Install a runtime to load models." : "Set a context window between 512 and 262,144 tokens to load models."}</p>}
              <ul className="divide-y divide-border">
                {status.models.map(model => {
                  const loaded = status.active?.id === model.id;
                  return <li key={model.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0 flex-1 basis-52 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 break-all text-sm">{model.name}
                        {loaded && status.active && <Badge variant="secondary">Loaded · {backendLabels[status.active.backend]}</Badge>}
                      </div>
                      <p className="break-all text-xs text-tertiary">{model.repository}/{model.filename} · {formatLocalBytes(model.bytes)}</p>
                      {loaded && <code className="block break-all text-xs text-tertiary">localllama.cpp/local-{model.id}</code>}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      <Button size="sm" variant={loaded ? "outline" : "default"} disabled={busy || (!loaded && (!installed || !validContext))} onClick={() => {
                        if (loaded) void action("unload");
                        else if (activeModel) { setError(undefined); setModal({ kind: "switch", model }); }
                        else void load(model);
                      }}>{loaded ? "Unload" : "Load"}</Button>
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setError(undefined); setName(model.name); setModal({ kind: "rename", model }); }}>Rename</Button>
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setError(undefined); setModal({ kind: "delete", model }); }}>Delete</Button>
                    </div>
                  </li>;
                })}
              </ul>
            </>}
          </CardContent>
        </Card>
        <aside className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1">
          <RuntimePanel status={status} backend={selected} context={context} busy={busy} onBackend={setBackend} onContext={setContext} onInstall={() => void action("install", "POST", { backend: selected })} />
          <LocalHardware hardware={status.hardware} />
        </aside>
      </div>
    </>}

    <Dialog open={Boolean(modal)} onOpenChange={open => { if (!open && !pending) { setModal(undefined); setError(undefined); } }}>
      {modal?.kind === "download" && <DownloadDialog busy={busy} actionError={error} onDownload={source => void action("download", "POST", source, true)} />}
      {modal && modal.kind !== "download" && <DialogContent>
        <DialogHeader>
          <DialogTitle>{modal.kind === "rename" ? "Rename model" : modal.kind === "delete" ? "Delete model" : "Switch loaded model"}</DialogTitle>
          <DialogDescription className="break-words">
            {modal.kind === "rename" ? "Change the name shown in the model library." : modal.kind === "delete" ? `Delete ${modal.model.name} from disk?${activeModel?.id === modal.model.id ? " The model will be unloaded first." : ""}` : `Unload ${activeModel?.name ?? "the current model"} and load ${modal.model.name}?`}
          </DialogDescription>
        </DialogHeader>
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        {modal.kind === "rename" && <form id="local-rename" onSubmit={event => {
          event.preventDefault();
          if (!busy && name.trim()) void action(modal.model.id, "PATCH", { name: name.trim() }, true);
        }}><Input aria-label="Model name" required maxLength={150} value={name} onChange={event => setName(event.target.value)} /></form>}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={() => { setModal(undefined); setError(undefined); }}>Cancel</Button>
          {modal.kind === "rename" && <Button form="local-rename" type="submit" disabled={busy || !name.trim()}>Save name</Button>}
          {modal.kind === "delete" && <Button variant="destructive" disabled={busy} onClick={() => void action(modal.model.id, "DELETE", undefined, true)}>Delete model</Button>}
          {modal.kind === "switch" && <Button disabled={busy || !installed || !validContext} onClick={() => void load(modal.model, true)}>Load model</Button>}
        </DialogFooter>
      </DialogContent>}
    </Dialog>
  </div>;
}
