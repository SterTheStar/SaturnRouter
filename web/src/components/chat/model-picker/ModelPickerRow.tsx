import { RiCheckLine, RiStarFill, RiStackLine } from "@remixicon/react";
import type { ModelWithProvider } from "../../../types";
import { modelDisplayId, modelPublicId } from "../../../lib/model-id";
import { isFreeModel, modelPickerTitle, modelProviderLabel } from "../../../lib/model-picker";
import { cn } from "@/lib/utils";
import ProviderIcon from "../../ProviderIcon";
import FreeModelBadge from "./FreeModelBadge";

type Props = {
  model: ModelWithProvider;
  index: number;
  optionId: string;
  selected: boolean;
  highlighted: boolean;
  favorite: boolean;
  onHover: (index: number) => void;
  onSelect: (model: ModelWithProvider) => void;
};

/** One selectable model line: icon, name, badges and the selected check. */
export default function ModelPickerRow({
  model,
  index,
  optionId,
  selected,
  highlighted,
  favorite,
  onHover,
  onSelect,
}: Props) {
  return (
    <div
      id={optionId}
      role="option"
      aria-selected={selected}
      data-picker-row-index={index}
      data-highlighted={highlighted || undefined}
      tabIndex={-1}
      onClick={() => onSelect(model)}
      onMouseEnter={() => onHover(index)}
      title={`${modelProviderLabel(model)} / ${modelDisplayId(model)}`}
      className={cn(
        "relative flex h-(--h-menu-row) w-full min-w-0 cursor-pointer items-center gap-2 rounded px-2 text-left text-sm font-normal text-foreground outline-none select-none",
        "data-[highlighted]:bg-popover-hover",
      )}
    >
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
      <span className="flex min-w-0 items-baseline gap-2">
        <span className="min-w-0 truncate">{modelPickerTitle(model)}</span>
        {isFreeModel(model) && <FreeModelBadge />}
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-2 pl-2">
        {favorite && <RiStarFill className="size-(--icon-xs) shrink-0 text-muted-foreground-2" aria-label="Favorite" />}
        {selected && <RiCheckLine className="size-(--icon-sm) shrink-0 text-foreground" aria-label="Selected" />}
      </span>
    </div>
  );
}
