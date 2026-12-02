import type { RefObject } from "react";
import type { ModelWithProvider } from "../../../types";
import type { ModelPickerGroup } from "../../../lib/model-picker";
import { modelPublicId } from "../../../lib/model-id";
import ModelPickerGroupHeader from "./ModelPickerGroupHeader";
import ModelPickerRow from "./ModelPickerRow";

type Props = {
  groups: ModelPickerGroup[];
  selectedModel: string | null;
  activeIndex: number;
  favoriteIds: string[];
  listRef: RefObject<HTMLDivElement | null>;
  listboxId: string;
  onHover: (index: number) => void;
  onSelect: (model: ModelWithProvider) => void;
};

export function modelPickerOptionId(listboxId: string, index: number) {
  return `${listboxId}-option-${index}`;
}

/** Scrollable listbox with sticky provider headers, a featured group and rows. */
export default function ModelPickerList({
  groups,
  selectedModel,
  activeIndex,
  favoriteIds,
  listRef,
  listboxId,
  onHover,
  onSelect,
}: Props) {
  const favorites = new Set(favoriteIds);

  return (
    <div className="relative -mx-1 -mb-1 flex min-h-0 flex-1">
      <div className="relative flex min-w-0 flex-1 overflow-hidden rounded-b-(--radius-overlay)">
        <div
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label="Models"
          className="relative isolate max-h-80 min-w-0 flex-1 overflow-y-auto px-1 pb-1"
        >
          {groups.length === 0 && (
            <div className="flex h-28 items-center justify-center px-4 text-center text-sm text-muted-foreground-2">
              No models found
            </div>
          )}

          {groups.map((group, groupIndex) => (
            <div
              key={group.id}
              role="group"
              aria-label={group.label}
              data-picker-group-index={groupIndex}
              className={groupIndex > 0 ? "-mx-1 border-t border-border-1 px-1 pt-1" : undefined}
            >
              <ModelPickerGroupHeader group={group} />
              {group.models.map((model, localIndex) => {
                const index = group.offset + localIndex;
                return (
                  <ModelPickerRow
                    key={`${group.id}:${model.id}`}
                    model={model}
                    index={index}
                    optionId={modelPickerOptionId(listboxId, index)}
                    selected={modelPublicId(model) === selectedModel}
                    highlighted={index === activeIndex}
                    favorite={favorites.has(modelPublicId(model))}
                    onHover={onHover}
                    onSelect={onSelect}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
