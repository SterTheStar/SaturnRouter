import { RiAddLine, RiCheckLine, RiStackLine } from "@remixicon/react";
import type { ModelWithProvider, ReasoningEffort } from "../../../types";
import { modelDisplayId } from "../../../lib/model-id";
import {
  formatTokenCount,
  modelCapabilityLabels,
  modelPickerTitle,
  modelProviderLabel,
} from "../../../lib/model-picker";
import ProviderIcon from "../../ProviderIcon";
import ReasoningSlider from "./ReasoningSlider";

type Props = {
  model?: ModelWithProvider;
  /** Pixel offset (relative to the popover) the card should follow. */
  top: number | null;
  favorite: boolean;
  onToggleFavorite: (model: ModelWithProvider) => void;
  showReasoning: boolean;
  efforts: ReasoningEffort[];
  selectedEffort?: ReasoningEffort;
  onSelectEffort: (effort: string) => void;
};

function Separator() {
  return <div role="presentation" className="-mx-1 my-1 h-px shrink-0 bg-border-1" />;
}

/**
 * Side card describing the highlighted model: context, reasoning effort and a
 * favorite toggle. It follows the highlighted row like the reference picker.
 */
export default function ModelPickerCard({
  model,
  top,
  favorite,
  onToggleFavorite,
  showReasoning,
  efforts,
  selectedEffort,
  onSelectEffort,
}: Props) {
  if (!model) return null;
  const capabilities = modelCapabilityLabels(model);

  return (
    <div
      className="animate-crossfade-in absolute left-full z-10 ml-[11px] hidden max-h-(--available-height) w-72 flex-col overflow-y-auto rounded-(--radius-overlay) border-[0.5px] border-border-2 bg-popover p-1 text-foreground shadow-overlay md:flex"
      style={{ top: top ?? 0 }}
      aria-label="Model details"
    >
      <div className="flex flex-col text-sm font-normal">
        <div className="relative -mx-1 -mt-1 overflow-hidden rounded-t-(--radius-overlay) px-1 pt-1">
          <div className="relative flex h-(--h-menu-row) items-center gap-2 px-2 font-medium">
            <span className="relative flex size-(--icon-sm) shrink-0 items-center justify-center">
              <ProviderIcon
                name={modelProviderLabel(model)}
                src={model.provider_avatar}
                sources={model.provider_avatar_sources}
                className="size-(--icon-sm) text-[8px]"
              />
              {model.model_pool && (
                <RiStackLine
                  className="absolute -right-[2.5px] -bottom-[2.5px] size-2.5 text-primary-ink"
                  aria-hidden="true"
                />
              )}
            </span>
            <span className="min-w-0 truncate" title={`${modelProviderLabel(model)} / ${modelDisplayId(model)}`}>
              {modelPickerTitle(model)}
            </span>
          </div>

          <div className="relative flex flex-col gap-1 pt-0.5 pb-1.5">
            <div className="flex items-baseline justify-between gap-2 px-2 text-xs">
              <span className="shrink-0 text-muted-foreground-2">Context</span>
              <span className="font-medium tabular-nums">{formatTokenCount(model.context_window)}</span>
            </div>
            <div className="flex items-baseline justify-between gap-2 px-2 text-xs">
              <span className="shrink-0 text-muted-foreground-2">Max output</span>
              <span className="font-medium tabular-nums">{formatTokenCount(model.max_output_tokens)}</span>
            </div>
            <div className="flex items-baseline justify-between gap-2 px-2 text-xs">
              <span className="shrink-0 text-muted-foreground-2">Capabilities</span>
              <span
                className="min-w-0 truncate text-right font-medium capitalize"
                title={capabilities.join(" · ")}
              >
                {capabilities.length > 0 ? capabilities.join(", ") : "—"}
              </span>
            </div>
          </div>
        </div>

        {showReasoning && (
          <>
            <Separator />
            <div className="mt-1 flex min-h-[22px] items-center justify-between px-2 text-xs font-medium text-muted-foreground-2">
              Reasoning
              <span className="flex items-baseline gap-2 text-sm font-normal">
                <span className="text-foreground">{selectedEffort?.display_name ?? "Default"}</span>
              </span>
            </div>
            <div className="px-2 pt-0.5 pb-1.5">
              {efforts.length > 1 ? (
                <ReasoningSlider
                  efforts={efforts}
                  value={selectedEffort?.effort ?? null}
                  onChange={onSelectEffort}
                />
              ) : (
                <div className="flex h-(--h-control-sm) w-full items-center rounded bg-secondary px-1 text-xs text-muted-foreground-3">
                  Single level
                </div>
              )}
            </div>
          </>
        )}

        <Separator />
        <button
          type="button"
          onClick={() => onToggleFavorite(model)}
          aria-label={favorite ? "Remove from favorites" : "Add to favorites"}
          className="relative inline-flex h-(--h-control-sm) w-full shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded bg-secondary px-2 text-xs font-medium whitespace-nowrap text-foreground transition-colors hover:bg-secondary/70 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
        >
          {favorite ? <RiCheckLine className="size-(--icon-sm)" aria-hidden="true" /> : <RiAddLine className="size-(--icon-sm)" aria-hidden="true" />}
          {favorite ? "Remove from favorites" : "Add to favorites"}
        </button>
      </div>
    </div>
  );
}
