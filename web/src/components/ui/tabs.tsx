import { cn } from "@/lib/utils";

interface Tab {
  id: string;
  label: string;
}

function Tabs({
  tabs,
  active,
  onChange,
  className,
  ariaLabel = "Sections",
}: {
  tabs: Tab[];
  active: string;
  onChange: (id: string) => void;
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <div role="tablist" aria-label={ariaLabel} className={cn("flex gap-1 border-border-1 border-b", className)}>
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={active === tab.id}
          aria-controls={`panel-${tab.id.replace(/-tab$/, "")}`}
          id={tab.id.endsWith("-tab") ? tab.id : `${tab.id}-tab`}
          onClick={() => onChange(tab.id)}
          className={cn(
            "relative rounded-t px-3 py-2 text-sm transition-colors",
            "after:absolute after:inset-x-2 after:bottom-0 after:h-px after:transition-colors",
            active === tab.id
              ? "font-normal text-foreground after:bg-foreground"
              : "text-tertiary hover:text-foreground after:bg-transparent",
          )}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export { Tabs };
export type { Tab };
