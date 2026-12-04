import { useEffect, useMemo, useState } from "react";
import { RiBox3Line, RiDownloadLine, RiSearchLine, RiStackLine } from "@remixicon/react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { localModels, type GgufVariant } from "../../api/client";
import { formatLocalBytes } from "../LocalHardware";

type CatalogState = { query: string; models?: string[]; error?: string };
type FilesState = { repository: string; variants?: GgufVariant[]; error?: string };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function DownloadDialog({ busy, actionError, onDownload }: {
  busy: boolean;
  actionError?: string;
  onDownload: (source: { repository: string; filename: string; name: string }) => void;
}) {
  const [search, setSearch] = useState("");
  const [repository, setRepository] = useState("");
  const [filename, setFilename] = useState("");
  const [catalog, setCatalog] = useState<CatalogState>();
  const [files, setFiles] = useState<FilesState>();
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [filesAttempt, setFilesAttempt] = useState(0);

  const query = search.trim();

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const models = await localModels.catalog(query, controller.signal);
        if (!controller.signal.aborted) setCatalog({ query, models });
      } catch (error) {
        if (!controller.signal.aborted) setCatalog({ query, error: errorMessage(error) });
      }
    }, query ? 250 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query, catalogAttempt]);

  useEffect(() => {
    if (!repository) { setFiles(undefined); return; }
    const controller = new AbortController();
    setFiles(undefined);
    void localModels.variants(repository, controller.signal)
      .then(variants => { if (!controller.signal.aborted) setFiles({ repository, variants }); })
      .catch(error => { if (!controller.signal.aborted) setFiles({ repository, error: errorMessage(error) }); });
    return () => controller.abort();
  }, [repository, filesAttempt]);

  const models = useMemo(() => {
    const direct = /^[\w.-]+\/[\w.-]+$/.test(query) ? query : null;
    const results = catalog?.query === query && !catalog.error ? catalog.models ?? [] : [];
    return Array.from(new Set([...(direct ? [direct] : []), ...results]));
  }, [query, catalog]);

  const variants = files?.repository === repository && !files.error ? files.variants ?? [] : [];
  const selected = variants.find(variant => variant.filename === filename);

  function choose(model: string) {
    if (model === repository) return;
    setRepository(model);
    setFilename("");
  }

  function download() {
    if (!selected) return;
    const base = repository.split("/")[1].replace(/[-_.]gguf$/i, "");
    const label = selected.quantization ? `${base} · ${selected.quantization}` : base;
    onDownload({ repository, filename: selected.filename, name: label.slice(0, 150) });
  }

  return (
    <DialogContent
      aria-describedby="local-download-description"
      className="local-download-dialog flex min-h-0 flex-col gap-0 overflow-hidden p-0"
      showCloseButton={false}
    >
      <DialogHeader className="shrink-0 gap-2 border-b border-border px-4 py-3 sm:px-5">
        <DialogTitle className="flex items-center gap-2">
          <RiDownloadLine className="size-5 text-tertiary" aria-hidden />
          Download model
        </DialogTitle>
        <DialogDescription id="local-download-description">
          Search a public Hugging Face repository and pick a GGUF quantization.
        </DialogDescription>
      </DialogHeader>

      <div className="local-download-columns min-h-0 flex-1">
        <section aria-label="Hugging Face models" className="flex min-h-0 min-w-0 flex-col border-b border-border sm:border-r sm:border-b-0">
          <div className="shrink-0 border-b border-border p-3">
            <div className="relative">
              <RiSearchLine className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-tertiary" aria-hidden />
              <Input
                aria-label="Search GGUF models"
                className="pl-9"
                placeholder="Search or paste owner/repository"
                value={search}
                maxLength={200}
                onChange={event => setSearch(event.target.value)}
              />
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2" role="list" aria-label="Model results">
            {models.length > 0 && (
              <ul className="space-y-1">
                {models.map(model => (
                  <li key={model} role="listitem">
                    <button
                      type="button"
                      aria-pressed={model === repository}
                      disabled={busy}
                      onClick={() => choose(model)}
                      className={cn(
                        "flex w-full min-w-0 items-center gap-2 rounded-lg border border-transparent px-2.5 py-2 text-left transition-colors",
                        "hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none disabled:opacity-50",
                        model === repository && "border-border bg-muted/50",
                      )}
                    >
                      <RiBox3Line className="size-4 shrink-0 text-tertiary" aria-hidden />
                      <span className="min-w-0">
                        <span className="block break-all text-sm leading-5">{model.split("/")[1]}</span>
                        <span className="block break-all text-xs text-tertiary">{model.split("/")[0]}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {!catalog && <p className="p-3 text-xs text-tertiary" role="status">{query ? "Searching models…" : "Loading popular models…"}</p>}
            {catalog?.error && (
              <div className="space-y-2 p-2">
                <Alert variant="destructive"><AlertDescription className="break-words">{catalog.error}</AlertDescription></Alert>
                <Button size="sm" variant="outline" onClick={() => { setCatalog(undefined); setCatalogAttempt(value => value + 1); }}>Retry search</Button>
              </div>
            )}
            {catalog && !catalog.error && !models.length && <p className="p-3 text-xs text-tertiary">No matching GGUF models found.</p>}
          </div>
        </section>

        <section aria-label="GGUF quantizations" className="flex min-h-0 min-w-0 flex-col">
          <div className="shrink-0 border-b border-border p-3">
            <h3 className="flex items-center gap-2 text-sm">
              <RiStackLine className="size-4 text-tertiary" aria-hidden />
              Quantizations
            </h3>
            {repository ? (
              <p className="mt-1 break-all text-xs text-tertiary" title={repository}>{repository}</p>
            ) : (
              <p className="mt-1 text-xs text-tertiary">Select a model to continue.</p>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2" role="list" aria-label="Available GGUF files">
            {!repository && (
              <div className="grid h-full min-h-24 place-content-center justify-items-center gap-2 p-4 text-center text-xs text-tertiary">
                <RiStackLine className="size-6" aria-hidden />
                Choose a repository to see its GGUF files.
              </div>
            )}
            {repository && !files && <p className="p-3 text-xs text-tertiary" role="status">Loading GGUF files…</p>}
            {files?.error && (
              <div className="space-y-2 p-2">
                <Alert variant="destructive"><AlertDescription className="break-words">{files.error}</AlertDescription></Alert>
                <Button size="sm" variant="outline" onClick={() => { setFiles(undefined); setFilesAttempt(value => value + 1); }}>Retry files</Button>
              </div>
            )}
            {files && !files.error && !variants.length && <p className="p-3 text-xs text-tertiary">No downloadable single-file GGUF variants found.</p>}
            {variants.length > 0 && (
              <fieldset disabled={busy} className="min-w-0 space-y-1">
                <legend className="sr-only">Choose a quantization</legend>
                {variants.map(variant => (
                  <label
                    key={variant.filename}
                    className={cn(
                      "flex min-w-0 cursor-pointer items-start gap-2.5 rounded-lg border border-transparent px-2.5 py-2 transition-colors",
                      "hover:bg-muted/50",
                      filename === variant.filename && "border-border bg-muted/50",
                    )}
                  >
                    <input
                      type="radio"
                      name="gguf-variant"
                      className="mt-0.5 size-4 shrink-0 accent-primary"
                      checked={filename === variant.filename}
                      onChange={() => setFilename(variant.filename)}
                    />
                    <span className="min-w-0 flex-1 space-y-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline">{variant.quantization ?? "Unknown"}</Badge>
                        {variant.bytes !== null && <span className="text-xs tabular-nums text-tertiary">{formatLocalBytes(variant.bytes)}</span>}
                      </span>
                      <span className="block break-all text-xs text-tertiary">{variant.filename}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
            )}
          </div>
        </section>
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-background/60 px-4 py-3 sm:px-5">
        <div className="min-w-0 flex-1 text-xs text-tertiary">
          {actionError ? (
            <p role="alert" className="max-h-10 overflow-y-auto break-words text-destructive">{actionError}</p>
          ) : selected ? (
            <p className="break-all" title={selected.filename}>{selected.filename}</p>
          ) : (
            <p>Select a quantization to download.</p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <DialogClose render={<Button variant="outline" size="sm" disabled={busy} />}>
            Cancel
          </DialogClose>
          <Button size="sm" disabled={busy || !selected} onClick={download}>
            <RiDownloadLine className="size-4" aria-hidden />
            Download
          </Button>
        </div>
      </div>
    </DialogContent>
  );
}
