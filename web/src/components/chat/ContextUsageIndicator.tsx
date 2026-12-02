import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { RiLoader4Line as LoaderCircle } from "@remixicon/react";
import { formatTokens } from "../../lib/chat";

type ContextUsageIndicatorProps = {
  contextWindow: number | null | undefined;
  promptTokens: number;
  completionTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  loading?: boolean;
};

export default function ContextUsageIndicator({
  contextWindow,
  promptTokens,
  completionTokens,
  cacheReadTokens,
  cacheWriteTokens,
  loading = false,
}: ContextUsageIndicatorProps) {
  // Cached input still occupies the model's context window. Cache counts are
  // informational and must not be subtracted from context usage.
  const totalTokens = Math.max(0, promptTokens) + completionTokens;
  const hasContextLimit = Boolean(contextWindow && contextWindow > 0);
  const percentage = hasContextLimit
    ? Math.min(100, (totalTokens / contextWindow!) * 100)
    : 0;
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span />}
        className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground-1 transition-colors hover:bg-secondary hover:text-foreground"
        aria-label={hasContextLimit ? "Context usage" : "Context usage, limit not configured"}
      >
        {loading ? (
          <LoaderCircle className="size-4 animate-spin" />
        ) : (
          <svg viewBox="0 0 16 16" className="size-4 -rotate-90" aria-hidden="true">
            <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-border-2" />
            <circle
              cx="8"
              cy="8"
              r="6"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeDasharray={2 * Math.PI * 6}
              strokeDashoffset={(2 * Math.PI * 6) * (1 - percentage / 100)}
              className={percentage > 0 ? "text-foreground" : "text-muted-foreground-3"}
            />
          </svg>
        )}
      </TooltipTrigger>
      <TooltipContent>
        <div className="space-y-0.5">
          <div>
            {hasContextLimit
              ? `${formatTokens(totalTokens)} / ${formatTokens(contextWindow!)} context tokens (${percentage.toFixed(1)}%)`
              : `${formatTokens(totalTokens)} context tokens used (limit not configured)`}
          </div>
          <div className="text-tertiary">
            Input: {formatTokens(promptTokens)} · Output: {formatTokens(completionTokens)}
          </div>
          {(cacheReadTokens > 0 || cacheWriteTokens > 0) && (
            <div className="text-tertiary">
              Cache: {formatTokens(cacheReadTokens)} read · {formatTokens(cacheWriteTokens)} write
            </div>
          )}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}
