import type { ModelPickerGroup } from "../../../lib/model-picker";
import { cn } from "@/lib/utils";
import ProviderIcon from "../../ProviderIcon";

export type RailItem = {
  /** Index of the group in the full group list (used as scroll target). */
  index: number;
  group: ModelPickerGroup;
};

type Props = {
  items: RailItem[];
  visible: boolean;
  onJump: (item: RailItem) => void;
};

/**
 * Vertical provider rail that slides in beside the picker. It stays out of the
 * way until the picker is hovered and jumps the list to a provider on click.
 */
export default function ModelPickerRail({ items, visible, onJump }: Props) {
  if (items.length === 0) return null;

  return (
    <div
      aria-hidden={!visible}
      className={cn(
        "absolute -top-[5px] right-full -bottom-[5px] mr-[11px] hidden w-[37px] flex-col overflow-hidden rounded-(--radius-overlay) border-[0.5px] border-border-2 bg-popover p-0 text-foreground shadow-overlay transition-[opacity,translate] duration-200 ease-out motion-reduce:transition-none md:flex",
        visible ? "pointer-events-auto translate-x-0 opacity-100" : "pointer-events-none translate-x-2 opacity-0",
      )}
    >
      <div className="relative flex min-h-0 flex-1 flex-col gap-px overflow-y-auto p-1">
        {items.map((item) => {
          const representative = item.group.models[0];
          return (
            <button
              key={item.group.id}
              type="button"
              tabIndex={-1}
              aria-label={item.group.label}
              title={item.group.label}
              onClick={() => onJump(item)}
              className="flex h-(--h-menu-row) w-full shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground-2 transition-colors hover:bg-popover-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
            >
              <ProviderIcon
                name={item.group.label}
                src={representative?.provider_avatar}
                sources={representative?.provider_avatar_sources}
                className="size-(--icon-sm) text-[8px]"
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}
