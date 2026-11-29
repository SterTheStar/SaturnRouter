import { useEffect, useMemo, useState } from "react";
import { RiCheckLine as Check, RiCheckboxMultipleBlankLine as DeselectAll, RiCheckboxMultipleLine as SelectAll, RiGiftLine as Free, RiRefreshLine as Reset, RiSearchLine as Search } from "@remixicon/react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import ConfirmDialog from "./ConfirmDialog";
import { Switch } from "@/components/ui/switch";
import type { CatalogPricing, ModelCapabilities, ModelType } from "../types";
import { modelCategories, modelCategoryBadge, type ModelCategory } from "../lib/model-modality";

export type SyncModelItem = {
  id: string;
  display_name: string;
  model_type?: ModelType;
  is_free: boolean;
  is_existing: boolean;
  pricing?: CatalogPricing | null;
  capabilities?: Partial<ModelCapabilities>;
};

const formatUsd = (value: number) => new Intl.NumberFormat(undefined, {
  style: "currency", currency: "USD", maximumFractionDigits: 6,
}).format(value);

function priceLabel(pricing: CatalogPricing): string {
  const input = pricing.rates.filter((rate) => rate.field.startsWith("input_cost"));
  const output = pricing.rates.filter((rate) => rate.field.startsWith("output_cost"));
  const selected = [...input.slice(0, 1), ...output.slice(0, 1)];
  const rates = selected.length ? selected : pricing.rates.slice(0, 2);
  return rates.map((rate) => `${rate.label}: ${formatUsd(rate.display_usd)} / ${rate.display_unit}`).join(" · ");
}

function ModelSourceDetails({ model }: { model: SyncModelItem }) {
  return (
    <div className="space-y-1">
      <p className="font-normal text-foreground">Model details</p>
      <p className="font-mono text-tertiary">{model.id}</p>
      {model.is_free && <p className="text-success font-medium">Free model ($0.00)</p>}
      {model.is_existing && <p className="text-muted-foreground">Already configured</p>}
      {model.is_free ? null : model.pricing ? <>{model.pricing.rates.map((rate) => <p key={rate.field} className="text-muted-foreground">{rate.label}: {formatUsd(rate.display_usd)} / {rate.display_unit}</p>)}</> : <p className="text-tertiary">No LiteLLM catalog price found</p>}
    </div>
  );
}

export default function SyncModelsModal({
  open,
  items,
  loading,
  onOpenChange,
  onSync,
}: {
  open: boolean;
  items: SyncModelItem[];
  loading: boolean;
  onOpenChange: (open: boolean) => void;
  onSync: (modelIds: string[], freeOnly: boolean, resetExisting: boolean, useLiteLLMPricing: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [freeOnly, setFreeOnly] = useState(false);
  const [resetExisting, setResetExisting] = useState(false);
  const [useLiteLLMPricing, setUseLiteLLMPricing] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [hoveredModel, setHoveredModel] = useState<SyncModelItem | null>(null);
  const [pointer, setPointer] = useState({ x: 0, y: 0 });
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [category, setCategory] = useState<ModelCategory | "all">("all");

  useEffect(() => {
    if (open) setSelected(new Set(items.map((model) => model.id)));
  }, [open, items]);

  const visible = useMemo(() => {
    const value = query.trim().toLowerCase();
    return items.filter((model) => (!value || `${model.id} ${model.display_name}`.toLowerCase().includes(value)) && (category === "all" || modelCategories(model).includes(category)));
  }, [items, query, category]);
  const counts = useMemo(
    () =>
      Object.fromEntries(
        (["all", "chat", "image", "tts", "stt", "video", "embedding", "systemone"] as const).map((item) => [
          item,
          item === "all"
            ? items.length
            : items.filter((model) => modelCategories(model).includes(item)).length,
        ]),
      ),
    [items],
  );
  const selectable = visible.filter((model) =>
    (!freeOnly || model.is_free) && (!resetExisting || model.is_existing),
  );
  const selectedSelectable = selectable.filter((model) => selected.has(model.id));
  const allSelectableSelected = selectable.length > 0 && selectedSelectable.length === selectable.length;
  const toggle = (id: string) => {
    const model = items.find((item) => item.id === id);
    if (!model || (freeOnly && !model.is_free) || (resetExisting && !model.is_existing)) return;
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const toggleAll = () => {
    setSelected((current) => {
      const next = new Set(current);
      if (allSelectableSelected) selectable.forEach((model) => next.delete(model.id));
      else selectable.forEach((model) => next.add(model.id));
      return next;
    });
  };
  const applyFilters = (nextFreeOnly: boolean, nextExistingOnly: boolean) => {
    setFreeOnly(nextFreeOnly);
    setResetExisting(nextExistingOnly);
    setSelected((current) =>
      new Set(
        [...current].filter((id) => {
          const model = items.find((item) => item.id === id);
          return model && (!nextFreeOnly || model.is_free) && (!nextExistingOnly || model.is_existing);
        }),
      ),
    );
  };
  const setFreeFilter = (enabled: boolean) => applyFilters(enabled, resetExisting);
  const setExistingFilter = (enabled: boolean) => applyFilters(freeOnly, enabled);
  const submit = () => {
    if (resetExisting) setConfirmOpen(true);
    else onSync(selectedSelectable.map((model) => model.id), freeOnly, false, useLiteLLMPricing);
  };
  const confirm = () => {
    setConfirmOpen(false);
    onSync(selectedSelectable.map((model) => model.id), freeOnly, true, useLiteLLMPricing);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="gap-3 sm:max-w-2xl">
        <DialogHeader className="pr-8">
          <DialogTitle className="text-base font-normal tracking-tight text-foreground">Synchronize provider models</DialogTitle>
          <DialogDescription>Select models by type. Existing models stay unchanged unless reset is enabled.</DialogDescription>
        </DialogHeader>
        <div role="tablist" aria-label="Model type" className="flex gap-1 overflow-x-auto border-b border-border">
          {([
            ["all", "All"],
            ["chat", "Chat"],
            ["image", "Image"],
            ["tts", "TTS"],
            ["stt", "STT"],
            ["video", "Video"],
            ["embedding", "Embedding"],
            ["systemone", "SystemOne"],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={category === value}
              onClick={() => setCategory(value)}
              className={`shrink-0 rounded-t-lg border-b-2 px-3 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong ${
                category === value
                  ? "border-foreground font-normal text-foreground"
                  : "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              {label}
              <span className="ml-1 text-xs text-tertiary">{counts[value]}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-tertiary" />
            <Input
              aria-label="Search models"
              className="pl-9"
              placeholder="Search models"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            </div>
            <Button
              variant="outline"
              size="icon"
              onClick={toggleAll}
              disabled={!selectable.length}
              aria-label={allSelectableSelected ? "Deselect visible models" : "Select visible models"}
              title={allSelectableSelected ? "Deselect visible models" : "Select visible models"}
            >
              {allSelectableSelected ? <DeselectAll className="size-4" /> : <SelectAll className="size-4" />}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2 py-1">
            <Button
              variant={freeOnly ? "secondary" : "outline"}
              size="sm"
              onClick={() => setFreeFilter(!freeOnly)}
              className={freeOnly ? "text-foreground" : "text-muted-foreground"}
            >
              <Free className="size-4" />
              Free only
            </Button>
            <Button
              variant={resetExisting ? "secondary" : "outline"}
              size="sm"
              onClick={() => setExistingFilter(!resetExisting)}
              className={resetExisting ? "text-destructive" : "text-muted-foreground"}
            >
              <Reset className="size-4" />
              Existing only
            </Button>
            <span className="ml-auto text-sm text-muted-foreground">
              <strong className="font-mono font-normal text-foreground">{selectedSelectable.length}</strong> selected of {selectable.length}
            </span>
          </div>
          <div className="max-h-72 overflow-y-auto rounded-xl border border-border">
            {visible.map((model) => {
              const disabled = (freeOnly && !model.is_free) || (resetExisting && !model.is_existing);
              const checked = selected.has(model.id);
              return (
                <div
                  key={model.id}
                  role="checkbox"
                  aria-checked={checked}
                  aria-disabled={disabled}
                  tabIndex={disabled ? -1 : 0}
                  onMouseEnter={(event) => {
                    setHoveredModel(model);
                    setPointer({ x: event.clientX, y: event.clientY });
                  }}
                  onMouseMove={(event) => setPointer({ x: event.clientX, y: event.clientY })}
                  onMouseLeave={() => setHoveredModel(null)}
                  onClick={() => toggle(model.id)}
                  onKeyDown={(event) => {
                    if (!disabled && (event.key === " " || event.key === "Enter")) {
                      event.preventDefault();
                      toggle(model.id);
                    }
                  }}
                  className={`flex w-full items-center gap-2 border-b border-border px-3 py-2.5 text-left transition-colors last:border-b-0 ${disabled ? "cursor-not-allowed bg-background/60 opacity-50" : "cursor-pointer hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none"}`}
                >
                  <span className={`flex size-4 shrink-0 items-center justify-center rounded-md border transition-colors ${checked ? "border-primary bg-primary text-primary-foreground" : "border-border-strong bg-background"} ${disabled ? "border-border bg-surface" : ""}`}>
                    {checked && <Check className="size-3" />}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-3">
                    <span className="flex min-w-0 flex-1 items-baseline gap-2">
                      <span className="shrink-0 truncate text-sm font-normal text-foreground">{model.display_name}</span>
                      <span className="hidden min-w-0 truncate font-mono text-[11px] text-tertiary sm:block">{model.id}</span>
                    </span>
                    <span className="flex min-w-0 items-center gap-1.5 sm:shrink-0">
                      <span className="flex shrink-0 items-center gap-1">
                        {modelCategories(model).map((item) => <Badge key={item} variant="outline" className="border-border bg-overlay px-1.5 py-0 text-[10px] text-muted-foreground">{modelCategoryBadge(item)}</Badge>)}
                      </span>
                      <span className="min-w-0 truncate text-xs text-tertiary sm:max-w-40" title={model.is_free ? "Free ($0.00)" : model.pricing ? priceLabel(model.pricing) : "No LiteLLM catalog price found"}>
                        {model.is_free ? "Free ($0.00)" : model.pricing ? priceLabel(model.pricing) : "No catalog price"}
                      </span>
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    {model.is_free && <Badge variant="secondary" className="px-1.5 py-0 text-[10px] text-success">Free</Badge>}
                    {model.is_existing && <Badge variant="outline" className="px-1.5 py-0 text-[10px] text-muted-foreground">Existing</Badge>}
                  </span>
                </div>
              );
            })}
            {!visible.length && <p className="px-3 py-10 text-center text-sm text-tertiary">No models found.</p>}
          </div>
          {resetExisting && (
            <div className="rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              Reset replaces provider metadata on selected existing models. Custom metadata can be lost.
            </div>
          )}
          <DialogFooter className="sm:items-center sm:justify-between">
            <label className="mr-auto flex items-center gap-3 rounded-lg border border-border bg-background/60 px-3 py-2 sm:max-w-[70%]">
              <Switch checked={useLiteLLMPricing} onCheckedChange={setUseLiteLLMPricing} />
              <span className="text-sm font-normal text-foreground">Use LiteLLM pricing</span>
            </label>
            <div className="flex shrink-0 items-center justify-end gap-2">
              <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button onClick={submit} disabled={loading || !selectedSelectable.length}>{loading ? "Synchronizing..." : `Sync ${selectedSelectable.length} models`}</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {hoveredModel && (
        <div
          className="pointer-events-none fixed z-[100] rounded-xl border border-border bg-card p-3 text-xs text-foreground shadow-[0px_4px_16px_0px_rgba(0,0,0,0.05)]"
          style={{ left: pointer.x + 16, top: pointer.y + 16 }}
        >
          <ModelSourceDetails model={hoveredModel} />
        </div>
      )}
      <ConfirmDialog open={confirmOpen} title="Reset existing models?" message="This replaces metadata and clears custom metadata for selected existing models. Continue?" confirmLabel="Reset and sync" onConfirm={confirm} onCancel={() => setConfirmOpen(false)} loading={loading} />
    </>
  );
}
