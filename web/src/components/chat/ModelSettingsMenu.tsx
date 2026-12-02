import { useId, useRef, useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { RiArrowDownSLine as ChevronDown } from "@remixicon/react";
import type { ModelWithProvider, ReasoningEffort } from "../../types";
import { modelDisplayId, modelPublicId } from "../../lib/model-id";
import ProviderIcon from "../ProviderIcon";
import ModelPickerPanel from "./model-picker/ModelPickerPanel";

type Props = {
  models: ModelWithProvider[];
  selectedModel: string | null;
  onSelectModel: (id: string) => void;
  reasoningEfforts: ReasoningEffort[];
  selectedReasoningEffort: string | null;
  onSelectReasoningEffort: (effort: string) => void;
  disabled?: boolean;
  triggerLabel?: string;
};

export default function ModelSettingsMenu({
  models,
  selectedModel,
  onSelectModel,
  reasoningEfforts,
  selectedReasoningEffort,
  onSelectReasoningEffort,
  disabled,
  triggerLabel,
}: Props) {
  const [open, setOpen] = useState(false);
  const listboxId = useId();
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const current = models.find((model) => modelPublicId(model) === selectedModel);
  // Strict: only display an effort when one is actually selected (and sent).
  const selectedEffort = selectedReasoningEffort
    ? reasoningEfforts.find((item) => item.effort === selectedReasoningEffort)
    : undefined;

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        type="button"
        className="flex h-7 max-w-[min(18rem,calc(100vw-7rem))] min-w-0 cursor-pointer items-center gap-1.5 rounded px-2.5 text-xs text-muted-foreground-1 transition-colors hover:bg-secondary hover:text-foreground data-[popup-open]:bg-secondary data-[popup-open]:text-foreground disabled:pointer-events-none disabled:opacity-60 sm:max-w-80"
        disabled={disabled}
        aria-haspopup="dialog"
        title={
          current
            ? `${modelPublicId(current)}${selectedEffort ? ` · ${selectedEffort.display_name}` : ""}`
            : "Select model and reasoning"
        }
      >
        {current && (
          <ProviderIcon
            name={current.provider_name}
            src={current.provider_avatar}
            sources={current.provider_avatar_sources}
            className="size-3.5 shrink-0 text-[7px]"
          />
        )}
        <span className="min-w-0 truncate text-left">
          {triggerLabel ?? current?.display_name ?? (current ? modelDisplayId(current) : "Select model")}
        </span>
        {selectedEffort && (
          <span className="shrink-0 text-muted-foreground-2">{selectedEffort.display_name}</span>
        )}
        <ChevronDown
          className={`size-3.5 shrink-0 text-tertiary transition-transform ${open ? "rotate-180" : ""}`}
        />
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Positioner
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={8}
          className="isolate z-[120] outline-none"
        >
          <Popover.Popup
            data-slot="model-picker"
            aria-label="Model and reasoning settings"
            className="flex max-h-(--available-height) min-h-[min(22rem,var(--available-height,100dvh))] w-[calc(100vw-2rem)] origin-(--transform-origin) flex-col rounded-(--radius-overlay) border-[0.5px] border-border-2 bg-popover p-1 text-foreground shadow-overlay outline-none transition-[opacity,scale] duration-150 ease-out data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0 data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0 data-[ending-style]:duration-[120ms] data-[instant]:transition-none sm:w-80"
          >
            <ModelPickerPanel
              models={models}
              selectedModel={selectedModel}
              onSelectModel={onSelectModel}
              reasoningEfforts={reasoningEfforts}
              selectedReasoningEffort={selectedReasoningEffort}
              onSelectReasoningEffort={onSelectReasoningEffort}
              onClose={() => setOpen(false)}
              searchInputRef={searchInputRef}
              listboxId={listboxId}
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
