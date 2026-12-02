import type React from "react";

export default function SaturnBetaBadge({ className = "" }: { className?: string }) {
  return (
    <span
      className={`rounded-sm border-[0.5px] border-border-2 bg-secondary px-1 py-px text-[9px] font-medium uppercase tracking-wide text-muted-foreground-1 select-none ${className}`}
      aria-label="Beta"
    >
      Beta
    </span>
  );
}
