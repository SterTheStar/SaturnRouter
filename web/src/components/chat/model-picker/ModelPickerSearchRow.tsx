import type { KeyboardEvent, RefObject } from "react";
import { RiStackLine } from "@remixicon/react";
import type { ModelPickerGrouping } from "../../../lib/model-picker";

type Props = {
  query: string;
  onQueryChange: (query: string) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  grouping: ModelPickerGrouping;
  onToggleGrouping: () => void;
  listboxId: string;
  activeOptionId?: string;
};

/** Search input plus the "group by provider" toggle at the top of the picker. */
export default function ModelPickerSearchRow({
  query,
  onQueryChange,
  inputRef,
  onKeyDown,
  grouping,
  onToggleGrouping,
  listboxId,
  activeOptionId,
}: Props) {
  return (
    <div className="flex shrink-0 items-center">
      <input
        ref={inputRef}
        value={query}
        onChange={(event) => onQueryChange(event.currentTarget.value)}
        onKeyDown={onKeyDown}
        placeholder="Search models"
        aria-label="Search models"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded="true"
        aria-controls={listboxId}
        aria-activedescendant={activeOptionId}
        className="h-(--h-menu-row) w-full min-w-0 bg-transparent px-2 text-sm font-normal text-foreground outline-none placeholder:text-muted-foreground-3"
      />
      <button
        type="button"
        onClick={onToggleGrouping}
        aria-label="Group by"
        aria-pressed={grouping === "provider"}
        title={grouping === "provider" ? "Grouping by provider" : "Grouping off"}
        className="mr-1 flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 text-xs font-normal text-muted-foreground-2 transition-colors hover:bg-popover-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
      >
        <RiStackLine className="size-(--icon-xs)" aria-hidden="true" />
        {grouping === "provider" ? "By provider" : "All models"}
      </button>
    </div>
  );
}
