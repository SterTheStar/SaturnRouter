import type { ReactNode } from "react";

/**
 * Small hover-revealed toolbar shown under a message. Keeps the timestamp and
 * the row of actions together inside one hairline card so the conversation
 * stays clean until the reader points at a turn.
 */
export function MessageActionButton({
  onClick,
  title,
  children,
  destructive,
}: {
  onClick: () => void;
  title: string;
  children: ReactNode;
  destructive?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className={`chat-action-button inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-normal whitespace-nowrap transition-colors hover:bg-secondary ${
        destructive ? "hover:text-destructive" : "hover:text-foreground"
      } text-muted-foreground-1`}
    >
      {children}
    </button>
  );
}

export default function MessageActions({
  timestamp,
  children,
}: {
  timestamp?: string;
  children: ReactNode;
}) {
  return (
    <div className="chat-action-bar mt-1.5 flex h-7 w-fit max-w-full items-center gap-0.5 overflow-hidden rounded-lg border-[0.5px] border-border-2 bg-card px-1 opacity-0 shadow-[0_1px_2px_rgb(0_0_0_/_0.08)] group-hover:opacity-100 focus-within:opacity-100">
      {timestamp ? (
        <span className="px-1.5 text-[11px] tabular-nums whitespace-nowrap text-muted-foreground-3">
          {timestamp}
        </span>
      ) : null}
      {children}
    </div>
  );
}
