import { RiGiftLine } from "@remixicon/react";

/** Small success badge shown next to free models in the picker. */
export default function FreeModelBadge() {
  return (
    <span
      className="inline-flex h-(--h-badge-xs) w-fit shrink-0 items-center gap-1 rounded-full border-[0.5px] border-border-2 bg-secondary px-1.5 text-xs font-normal text-success select-none [&_svg]:shrink-0"
      title="Free model"
    >
      <RiGiftLine className="size-3" aria-hidden="true" />
      Free
    </span>
  );
}
