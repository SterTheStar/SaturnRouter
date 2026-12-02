import type { ModelPickerGroup } from "../../../lib/model-picker";
import ProviderIcon from "../../ProviderIcon";

type Props = {
  group: ModelPickerGroup;
};

function GroupIcon({ group }: Props) {
  const representative = group.models[0];
  return (
    <ProviderIcon
      name={group.label}
      src={representative?.provider_avatar}
      sources={representative?.provider_avatar_sources}
      className="size-(--icon-xs) shrink-0 text-[7px]"
    />
  );
}

/**
 * Section label. Provider labels stick to the top of the scroll area with an
 * opaque background so scrolling rows slide beneath them.
 */
export default function ModelPickerGroupHeader({ group }: Props) {
  // The ungrouped list needs no section label.
  if (group.id === "all") return null;

  if (group.kind === "featured") {
    return (
      <div className="flex h-6 items-center px-2 text-xs font-medium text-muted-foreground-2">
        {group.label}
      </div>
    );
  }

  return (
    <div className="sticky top-0 z-10 -mx-1 flex h-7 items-center gap-1.5 bg-popover px-2 text-xs font-medium text-muted-foreground-2">
      <GroupIcon group={group} />
      <span className="min-w-0 truncate">{group.label}</span>
    </div>
  );
}
