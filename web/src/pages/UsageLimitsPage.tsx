import { useCallback, useEffect, useMemo, useState } from "react";
import {
  RiLoader4Line as LoaderCircle,
  RiRefreshLine as RefreshCw,
  RiRestartLine as ResetLine,
} from "@remixicon/react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { antigravity, ccode, codex, deepai, freebuff, perch, providers } from "../api/client";
import type {
  AntigravityQuotaBucket,
  AntigravityUsage,
  CcodeLimitWindow,
  CcodeUsage,
  CodexUsage,
  CodexUsageWindow,
  PerchUsage,
  Provider,
  ProviderCredential,
} from "../types";
import ProviderIcon from "../components/ProviderIcon";

function windowLabel(window: CodexUsageWindow | null | undefined) {
  const seconds = window?.limit_window_seconds;
  if (seconds === 18_000) return "5-hour window";
  if (seconds === 604_800) return "Weekly window";
  if (!seconds) return "Usage window";
  return `${Math.round(seconds / 3600)}h window`;
}

function resetLabel(timestamp?: number) {
  if (!timestamp) return "Reset time unavailable";
  return `Resets ${new Date(timestamp * 1000).toLocaleString()}`;
}

function UsageWindow({
  title,
  value,
}: {
  title: string;
  value?: CodexUsageWindow | null;
}) {
  const used = Math.min(100, Math.max(0, value?.used_percent ?? 0));
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="text-foreground">{title}</span>
        <span className="font-normal text-foreground tabular-nums">{used.toFixed(0)}% used</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-overlay">
        <div
          className="h-full rounded-full bg-primary transition-all"
          style={{ width: `${used}%` }}
        />
      </div>
      <div className="text-xs text-tertiary">
        {windowLabel(value)} · {resetLabel(value?.reset_at)}
      </div>
    </div>
  );
}

function DeepAIUsageSummary({ usage }: { usage: any | null }) {
  if (!usage?.allowance && !usage?.summary) {
    return <div className="text-sm text-tertiary">No DeepAI usage data returned.</div>;
  }
  const allowance = usage.allowance;
  const enabled = allowance?.enabled === true;
  const balance = Number(allowance?.balance);
  const granted = Number(allowance?.granted);
  const hasAllowance = enabled && Number.isFinite(balance) && Number.isFinite(granted) && granted > 0;
  const used = hasAllowance ? Math.max(0, granted - balance) : 0;
  const usedPercent = hasAllowance ? Math.min(100, Math.max(0, (used / granted) * 100)) : 0;
  const refresh = usageDate(allowance?.refresh_at ?? allowance?.refreshAt);
  const credits = Number(usage.summary?.credits_remaining);
  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="text-foreground">Theos allowance</span>
          <span className="font-normal text-foreground tabular-nums">
            {hasAllowance ? `${usageNumber(balance)} / ${usageNumber(granted)} remaining` : "Allowance unavailable"}
          </span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-overlay">
          <div
            className={`h-full rounded-full transition-all ${hasAllowance && usedPercent >= 100 ? "bg-red-500" : "bg-emerald-500"}`}
            style={{ width: hasAllowance ? `${100 - usedPercent}%` : "0%" }}
          />
        </div>
        <div className="text-xs text-tertiary">
          {hasAllowance
            ? `${usedPercent.toFixed(0)}% used · ${usageNumber(used)} Theos spent`
            : enabled
              ? "Balance or grant data unavailable."
              : "Theos allowance is not enabled for this account."}
          {refresh ? ` · Frees up ${refresh}` : ""}
          {Number.isFinite(credits) ? ` · ${usageNumber(credits)} DeepAI credits` : ""}
        </div>
      </div>
      {usage.summary && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-tertiary">
          <span className="font-normal text-foreground">Plan:</span>
          <span>{usage.summary.plan ?? "unknown"}</span>
          {usage.summary.is_pro === true && (
            <span className="rounded-full bg-accent px-2 py-0.5 text-[10px] font-normal text-foreground">Pro</span>
          )}
          {usage.allowance_checked_at && <span>· Checked {usageDate(usage.allowance_checked_at)}</span>}
        </div>
      )}
    </div>
  );
}

function FreebuffUsageSummary({ usage }: { usage: any }) {
  const rateLimit = usage?.rateLimit ?? usage?.rate_limit;
  const recentCount = Number(rateLimit?.recentCount ?? rateLimit?.recent_count ?? 0);
  const limit = Number(rateLimit?.limit ?? 0);
  const remaining = limit - recentCount;
  const hasRateLimit = Number.isFinite(limit) && limit > 0;
  const used = hasRateLimit ? Math.min(100, Math.max(0, (recentCount / limit) * 100)) : 0;
  const expires = usage?.expires_at ? new Date(usage.expires_at).toLocaleString() : null;
  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="text-foreground">Shared Freebuff account limit</span>
          <span className="font-normal text-foreground tabular-nums">{hasRateLimit ? `${Math.max(0, remaining).toFixed(1)} remaining` : "Quota data pending"}</span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-overlay">
          <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${used}%` }} />
        </div>
        <div className="text-xs text-tertiary">
          {hasRateLimit
            ? `${recentCount.toFixed(1)} / ${limit} used`
            : "Quota counters unavailable"}
          {usage?.usage_cached_at
            ? ` · Last measurement: ${new Date(usage.usage_cached_at).toLocaleString()}`
            : ""}
          {usage?.usage_cache_stale
            ? " · Refresh available when a session is active"
            : ""}
          {rateLimit?.resetAt ? ` · Resets ${new Date(rateLimit.resetAt).toLocaleString()}` : rateLimit?.reset_at ? ` · Resets ${new Date(rateLimit.reset_at).toLocaleString()}` : ""}
          {expires ? ` · Session expires ${expires}` : ""}
        </div>
      </div>
    </div>
  );
}

function usageNumber(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value))
    return "—";
  return new Intl.NumberFormat().format(value);
}

function usageUsd(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value))
    return "—";
  return value > 0 && value < 0.01
    ? `$${value.toFixed(4)}`
    : `$${value.toFixed(2)}`;
}

function usageDate(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString();
}

function PerchRollingLimit({
  label,
  used,
  cap,
  reset,
}: {
  label: string;
  used: number | null;
  cap: number | null;
  reset: string | null;
}) {
  const percent =
    used !== null && cap !== null && cap > 0
      ? Math.min(100, Math.max(0, (used / cap) * 100))
      : 0;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span>{label}</span>
        <span className="font-normal">
          {used !== null && cap !== null
            ? `${usageUsd(used)} / ${usageUsd(cap)}`
            : "—"}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-primary transition-all"
          style={{ width: `${percent}%` }}
        />
      </div>
      <div className="text-xs text-muted-foreground">
        {reset ? `Frees up ${usageDate(reset)}` : "Reset time unavailable"}
      </div>
    </div>
  );
}

function PerchUsageSummary({ usage }: { usage: PerchUsage | null }) {
  if (!usage)
    return (
      <div className="text-sm text-muted-foreground">
        No Perch usage data returned.
      </div>
    );

  const windows = [
    { label: "Daily", value: usage.usage.daily },
    { label: "Weekly", value: usage.usage.weekly },
    { label: "Monthly", value: usage.usage.monthly },
  ];
  const rolling = usage.usage.rolling;
  const updated = usageDate(usage.fetched_at);

  return (
    <div className="space-y-5">
      {usage.source === "local" && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
          {usage.warning ||
            "Perch usage endpoint unavailable. Showing local SaturnRouter usage."}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        {windows.map(({ label, value }) => (
          <div key={label} className="rounded-lg border bg-muted/30 p-3">
            <div className="text-xs text-muted-foreground">{label}</div>
            <div className="mt-1 text-lg font-normal">
              {usageNumber(value.tokens)}{" "}
              <span className="text-xs font-normal text-muted-foreground">
                tokens
              </span>
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              {usageNumber(value.calls)} calls · {usageUsd(value.usd)}
              {value.points !== null
                ? ` · ${usageNumber(value.points)} pt`
                : ""}
            </div>
          </div>
        ))}
      </div>

      {rolling?.enabled && (
        <div className="space-y-4">
          <PerchRollingLimit
            label="5-hour spend limit"
            used={rolling.window_5h_usd}
            cap={rolling.cap_5h_usd}
            reset={rolling.next_free_5h}
          />
          <PerchRollingLimit
            label="7-day spend limit"
            used={rolling.window_7d_usd}
            cap={rolling.cap_7d_usd}
            reset={rolling.next_free_7d}
          />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>
          Plan: {usage.plan?.name || usage.plan?.code || "unknown"}
        </span>
        {usage.credits.enabled !== null && (
          <span>
            Credits:{" "}
            {usage.credits.enabled
              ? `${usageNumber(usage.credits.balance_points)} pt`
              : "disabled"}
          </span>
        )}
        {updated && <span>Updated: {updated}</span>}
        {usage.cached && <span>cached</span>}
        {usage.source === "local" && <span>source: local usage log</span>}
      </div>
    </div>
  );
}

function CcodeLimitBar({ window }: { window: CcodeLimitWindow }) {
  const used = window.used_percent ?? 0;
  const tone = used >= 90 ? "bg-red-500" : used >= 70 ? "bg-amber-500" : "bg-emerald-500";
  const reset = usageDate(window.reset_at);
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="text-foreground">{window.label}</span>
        <span className="font-normal text-foreground tabular-nums">
          {window.used_usd !== null && window.limit_usd !== null
            ? `${usageUsd(window.used_usd)} / ${usageUsd(window.limit_usd)}`
            : window.remaining_usd !== null
              ? `${usageUsd(window.remaining_usd)} left`
              : "—"}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div className={`h-full rounded-full ${tone} transition-all`} style={{ width: `${Math.min(100, Math.max(0, used))}%` }} />
      </div>
      <div className="text-xs text-muted-foreground">
        {`${used.toFixed(0)}% used`}
        {reset ? ` · Frees up ${reset}` : ""}
        {window.reset_in ? ` (${window.reset_in})` : ""}
      </div>
    </div>
  );
}

function CcodeUsageSummary({ usage }: { usage: CcodeUsage | null }) {
  if (!usage)
    return <div className="text-sm text-muted-foreground">No CCode usage data returned.</div>;
  if (!usage.limits.length && !usage.claude_cap)
    return <div className="text-sm text-tertiary">CCode returned no limit windows for this key.</div>;
  const updated = usageDate(usage.fetched_at);
  return (
    <div className="space-y-5">
      {usage.limits.map((window) => (
        <CcodeLimitBar key={window.scope} window={window} />
      ))}
      {usage.claude_cap && <CcodeLimitBar window={usage.claude_cap} />}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {usage.plan && <span>Plan: {usage.plan}</span>}
        {usage.credits_remaining_usd !== null && (
          <span>Credits: {usageUsd(usage.credits_remaining_usd)}</span>
        )}
        {updated && <span>Updated: {updated}</span>}
      </div>
    </div>
  );
}

const ARGON_NOTE =
  "For paid Pro plans, Argon quota is separate. Higher Argon quota (included as part of the larger Gemini quota bucket) is available on Ultra plans.";

function quotaTone(used: number) {
  if (used >= 90) return "bg-red-500";
  if (used >= 70) return "bg-amber-500";
  return "bg-emerald-500";
}

function windowTitle(bucket: AntigravityQuotaBucket) {
  const window = `${bucket.window} ${bucket.bucket_id}`.toLowerCase();
  if (window.includes("week") || window.includes("7d"))
    return "Weekly Limit Remaining";
  if (window.includes("5h") || window.includes("5-hour"))
    return "Five Hour Limit Remaining";
  return bucket.label || bucket.window || "Limit";
}

function AntigravityQuotaBucketBar({
  bucket,
}: {
  bucket: AntigravityQuotaBucket;
}) {
  if (bucket.disabled)
    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between text-xs">
          <span className="font-normal text-foreground">{windowTitle(bucket)}</span>
          <span className="text-tertiary">Not available on plan</span>
        </div>
      </div>
    );
  if (bucket.unlimited)
    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between text-xs">
          <span className="font-normal text-foreground">{windowTitle(bucket)}</span>
          <span className="text-emerald-500 font-normal">Unlimited</span>
        </div>
      </div>
    );
  if (bucket.remaining_fraction === null)
    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between text-xs">
          <span className="font-normal text-foreground">{windowTitle(bucket)}</span>
          <span className="text-tertiary">
            {bucket.remaining_amount !== null
              ? `${usageNumber(bucket.remaining_amount)} left`
              : "Data unavailable"}
          </span>
        </div>
      </div>
    );
  const remaining = Math.min(
    100,
    Math.max(0, (bucket.remaining_fraction ?? 0) * 100),
  );
  const tone = quotaTone(bucket.used_percent ?? 0);
  const reset = bucket.reset_at ? new Date(bucket.reset_at) : null;
  const resetLabel =
    reset && !Number.isNaN(reset.getTime())
      ? bucket.reset_in
        ? `Refreshes in ${bucket.reset_in} (${reset.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})`
        : `Refreshes ${reset.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
      : bucket.reset_in
        ? `Refreshes in ${bucket.reset_in}`
        : null;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-normal text-foreground">{windowTitle(bucket)}</span>
        <span className="font-normal text-foreground tabular-nums">
          {remaining.toFixed(2)}% left
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-overlay">
        <div
          className={`h-full rounded-full ${tone} transition-all duration-300`}
          style={{ width: `${remaining}%` }}
        />
      </div>
      {resetLabel && (
        <div className="flex items-center justify-between text-[11px] text-tertiary">
          <span>{resetLabel}</span>
          {reset && !Number.isNaN(reset.getTime()) && (
            <span className="text-[10px] text-tertiary/70">{reset.toLocaleDateString()}</span>
          )}
        </div>
      )}
    </div>
  );
}

function AntigravityQuotaSummary({ usage }: { usage: AntigravityUsage }) {
  const groups = usage.groups.filter((group) => group.buckets.length > 0);
  return (
    <div className="space-y-3.5">
      {groups.length === 0 && usage.models.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-normal uppercase tracking-wider text-tertiary">
            Models Quota
          </div>
          <div className="space-y-1.5">
            {usage.models.map((model) => (
              <div
                key={model.model_id}
                className="flex items-center justify-between text-xs py-1 border-b border-border/30 last:border-0"
              >
                <span className="font-normal text-foreground">
                  {model.display_name || model.model_id}
                </span>
                <span className="text-tertiary tabular-nums">
                  {model.remaining_fraction !== null
                    ? `${Math.round(model.remaining_fraction * 100)}% left`
                    : "Available"}
                  {model.reset_in ? ` · in ${model.reset_in}` : ""}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
      {groups.length === 0 && usage.models.length === 0 && (
        <div className="text-xs text-tertiary">
          Antigravity returned no quota groups for this account.
        </div>
      )}
      {groups.map((group) => {
        const modelNames = [
          ...new Set(
            usage.models
              .filter((model) => model.group_id === group.id)
              .map((model) => model.display_name || model.model_id),
          ),
        ];

        // Deduplicate description: only show description if it exists; for argon, only show ARGON_NOTE if description is missing
        const descriptionText = group.description
          ? group.description
          : group.id === "argon"
            ? ARGON_NOTE
            : null;

        return (
          <div
            key={group.group_name}
            className="rounded-lg border border-border/50 bg-overlay/20 p-3 space-y-2.5"
          >
            <div className="space-y-0.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-normal text-foreground">
                  {group.group_name}
                </span>
                {!group.available && (
                  <span className="text-[10px] text-tertiary uppercase tracking-wider bg-overlay px-1.5 py-0.5 rounded">
                    Unavailable
                  </span>
                )}
              </div>
              {descriptionText && (
                <div className="text-[11px] leading-relaxed text-tertiary">
                  {descriptionText}
                </div>
              )}
            </div>

            {group.available ? (
              <div className="space-y-2.5 pt-0.5">
                {group.buckets.map((bucket) => (
                  <AntigravityQuotaBucketBar
                    key={bucket.bucket_id}
                    bucket={bucket}
                  />
                ))}
              </div>
            ) : (
              <div className="text-xs text-tertiary">
                Not available on this plan
              </div>
            )}

            {modelNames.length > 0 && (
              <div className="pt-1 border-t border-border/30">
                <div
                  className="text-[11px] text-tertiary leading-normal line-clamp-2 hover:line-clamp-none transition-all cursor-pointer"
                  title="Click to expand/collapse models"
                >
                  <span className="font-normal text-foreground/80">Models: </span>
                  {modelNames.join(", ")}
                </div>
              </div>
            )}
          </div>
        );
      })}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border/40 text-[11px] text-tertiary">
        <div className="flex items-center gap-1.5">
          {usage.plan && (
            <span className="inline-flex items-center rounded-md bg-overlay px-2 py-0.5 font-normal text-foreground/90">
              Plan: {usage.plan}
            </span>
          )}
        </div>
        {usage.fetched_at && (
          <span className="tabular-nums">
            Updated: {new Date(usage.fetched_at).toLocaleDateString()} {new Date(usage.fetched_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </span>
        )}
      </div>
    </div>
  );
}

function creditsFromPayload(payload: any): any[] {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.credits)) return payload.credits;
  if (Array.isArray(payload?.reset_credits)) return payload.reset_credits;
  if (Array.isArray(payload?.data)) return payload.data;
  if (payload && typeof payload === "object")
    return payload.available_credits ? [payload] : [];
  return [];
}

function StandardApiBudgetList({
  providerId,
  credentials,
  onReset,
  resettingBudgetId,
  refreshing,
}: {
  providerId: string;
  credentials: ProviderCredential[];
  onReset: (providerId: string, credentialId: string) => void;
  resettingBudgetId: string | null;
  refreshing: boolean;
}) {
  const formatUsd = (value: number) =>
    value > 0 && value < 0.01 ? `$${value.toFixed(4)}` : `$${value.toFixed(2)}`;

  return (
    <div className="space-y-4">
      {credentials.map((credential) => {
        const limit = Number(credential.budget_limit_usd ?? 0);
        const spent = Number(credential.budget_spent_usd ?? 0);
        const remaining = Math.max(0, limit - spent);
        const usedPercent = limit > 0 ? Math.min(100, Math.max(0, (spent / limit) * 100)) : 100;
        const exceeded = credential.budget_exceeded_at != null || spent >= limit;
        const period = credential.budget_period ?? "monthly";

        return (
          <div key={credential.id} className="space-y-2 border-b border-border/60 pb-3.5 last:border-b-0 last:pb-0">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="font-medium text-foreground truncate">{credential.label}</span>
                {credential.masked_secret && (
                  <span className="font-mono text-xs text-tertiary">{credential.masked_secret}</span>
                )}
                <Badge variant="outline" className="px-1.5 py-0 text-[10px] font-normal">
                  {period === "onetime" ? "One-time" : "Monthly"}
                </Badge>
                {exceeded && (
                  <Badge variant="destructive" className="px-1.5 py-0 text-[10px] font-medium">
                    Limit reached · Invalid
                  </Badge>
                )}
              </div>
              <div className="flex items-center gap-2">
                <span className="font-normal text-foreground tabular-nums">
                  {formatUsd(spent)} / {formatUsd(limit)} ({usedPercent.toFixed(0)}%)
                </span>
                {spent > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-xs"
                    onClick={() => onReset(providerId, credential.id)}
                    disabled={resettingBudgetId === credential.id || refreshing}
                  >
                    {resettingBudgetId === credential.id ? (
                      <LoaderCircle className="size-3.5 animate-spin" />
                    ) : (
                      <ResetLine className="size-3.5" />
                    )}
                    Reset
                  </Button>
                )}
              </div>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-overlay">
              <div
                className={cn(
                  "h-full rounded-full transition-all",
                  exceeded ? "bg-red-500" : usedPercent >= 80 ? "bg-amber-500" : "bg-emerald-500",
                )}
                style={{ width: `${usedPercent}%` }}
              />
            </div>
            <div className="text-xs text-tertiary">
              {formatUsd(remaining)} remaining
              {period === "onetime"
                ? " · One-time limit (until changed or reset)"
                : ` · Monthly limit${credential.budget_period_start ? ` (${credential.budget_period_start})` : ""} · Resets 1st of month`}
              {credential.budget_exceeded_at
                ? ` · Invalidated ${new Date(credential.budget_exceeded_at).toLocaleString()}`
                : ""}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function getAccountCardWeight(account: any): number {
  if (account.provider.protocol === "antigravity") {
    const groups = account.antigravityQuota?.groups?.length || 1;
    const buckets =
      account.antigravityQuota?.groups?.reduce(
        (sum: number, g: any) => sum + (g.buckets?.length || 0),
        0,
      ) || 2;
    return 160 + groups * 90 + buckets * 35;
  }
  if (account.provider.protocol === "freebuff") {
    return 240;
  }
  if (account.provider.protocol === "codex") {
    return account.credits?.length ? 240 : 200;
  }
  if (account.provider.protocol === "perch") {
    return 220;
  }
  if (account.provider.protocol === "deepai") {
    return 220;
  }
  if (account.provider.protocol === "ccode") {
    const windows = (account.ccodeUsage?.limits?.length ?? 0) + (account.ccodeUsage?.claude_cap ? 1 : 0);
    return 160 + Math.max(1, windows) * 70;
  }
  if (
    account.provider.protocol === "openai" ||
    account.provider.protocol === "openai-responses" ||
    account.provider.protocol === "anthropic"
  ) {
    return 130 + (account.budgetCredentials?.length ?? 1) * 75;
  }
  return 190;
}

export default function UsageLimitsPage() {
  const [accounts, setAccounts] = useState<
    {
      provider: Provider;
      credential: ProviderCredential;
      usage: CodexUsage | null;
      credits: any[];
      antigravityQuota: AntigravityUsage | null;
      freebuffUsage: any | null;
      perchUsage: PerchUsage | null;
      deepaiUsage: any | null;
      ccodeUsage: CcodeUsage | null;
      budgetCredentials?: ProviderCredential[];
    }[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [consuming, setConsuming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState<string | null>(null);
  const [resettingBudgetId, setResettingBudgetId] = useState<string | null>(null);

  const accountIdentity = (
    provider: Provider,
    credential: ProviderCredential,
  ) =>
    provider.protocol === "antigravity"
      ? credential.id
      : credential.account_id || credential.label;

  const load = useCallback(async (refresh = false) => {
    try {
      refresh ? setRefreshing(true) : setLoading(true);
      const providerList = await providers.list();
      const usageProviders = providerList.filter(
        (provider) =>
          provider.protocol === "codex" ||
          provider.protocol === "antigravity" ||
          provider.protocol === "freebuff" ||
          provider.protocol === "perch" ||
          provider.protocol === "deepai" ||
          provider.protocol === "ccode" ||
          provider.protocol === "openai" ||
          provider.protocol === "openai-responses" ||
          provider.protocol === "anthropic",
      );
      const accountGroups = await Promise.all(
        usageProviders.map(async (provider) => {
          const credentials = (await providers.credentials(provider.id)).filter(
            (credential) =>
              (credential.kind === "codex" && credential.account_id) ||
              (credential.kind === "antigravity" && credential.email) ||
              (credential.kind === "freebuff" && credential.masked_secret) ||
              credential.kind === "perch" ||
              (provider.protocol === "deepai" && credential.kind === "api_key" && Boolean(credential.masked_secret)) ||
              (provider.protocol === "ccode" && credential.kind === "api_key" && Boolean(credential.masked_secret)) ||
              ((provider.protocol === "openai" ||
                provider.protocol === "openai-responses" ||
                provider.protocol === "anthropic") &&
                credential.kind === "api_key" &&
                credential.budget_limit_usd != null),
          );
          if (
            provider.protocol === "openai" ||
            provider.protocol === "openai-responses" ||
            provider.protocol === "anthropic"
          ) {
            if (!credentials.length) return [];
            return [
              {
                provider,
                credential: credentials[0],
                budgetCredentials: credentials,
                usage: null,
                credits: [],
                antigravityQuota: null,
                freebuffUsage: null,
                perchUsage: null,
                deepaiUsage: null,
                ccodeUsage: null,
              },
            ];
          }
          return Promise.all(
            credentials.map(async (credential) => {
              try {
                if (provider.protocol === "ccode")
                  return {
                    provider,
                    credential,
                    usage: null,
                    credits: [],
                    antigravityQuota: null,
                    freebuffUsage: null,
                    perchUsage: null,
                    deepaiUsage: null,
                    ccodeUsage: await ccode.usage(credential.id),
                  };
                if (provider.protocol === "perch")
                  return {
                    provider,
                    credential,
                    usage: null,
                    credits: [],
                    antigravityQuota: null,
                    freebuffUsage: null,
                    perchUsage: await perch.usage(credential.id),
                    deepaiUsage: null,
                    ccodeUsage: null,
                  };
                if (provider.protocol === "deepai")
                  return {
                    provider,
                    credential,
                    usage: null,
                    credits: [],
                    antigravityQuota: null,
                    freebuffUsage: null,
                    perchUsage: null,
                    deepaiUsage: await deepai.usage(credential.id),
                    ccodeUsage: null,
                  };
                if (provider.protocol === "antigravity")
                  return {
                    provider,
                    credential,
                    usage: null,
                    credits: [],
                    antigravityQuota: await antigravity.usage(credential.id),
                    freebuffUsage: null,
                    perchUsage: null,
                    deepaiUsage: null,
                    ccodeUsage: null,
                  };
                if (provider.protocol === "freebuff")
                  return {
                    provider,
                    credential,
                    usage: null,
                    credits: [],
                    antigravityQuota: null,
                    freebuffUsage: await freebuff.usage(credential.id),
                    perchUsage: null,
                    deepaiUsage: null,
                    ccodeUsage: null,
                  };
                const [usageResult, creditResult] = await Promise.all([
                  codex.usage(credential.id),
                  codex.resetCredits(credential.id).catch(() => null),
                ]);
                return {
                  provider,
                  credential,
                  usage: usageResult,
                  credits: creditsFromPayload(creditResult),
                  antigravityQuota: null,
                  freebuffUsage: null,
                    perchUsage: null,
                    deepaiUsage: null,
                    ccodeUsage: null,
                };
              } catch {
                return {
                  provider,
                  credential,
                  usage: null,
                  credits: [],
                  antigravityQuota: null,
                  freebuffUsage: null,
                  perchUsage: null,
                  deepaiUsage: null,
                  ccodeUsage: null,
                };
              }
            }),
          );
        }),
      );
      const accountCards = accountGroups.flat();
      setAccounts(accountCards);
      setError(null);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const consume = async (credentialId: string, creditId?: string) => {
    setConsuming(true);
    setError(null);
    try {
      await codex.consumeResetCredit(credentialId, creditId);
      await load(true);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setConsuming(false);
    }
  };

  const unlockFreebuff = async (credentialId: string) => {
    setUnlocking(credentialId);
    setError(null);
    try {
      await freebuff.unlock(credentialId);
      await load(true);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setUnlocking(null);
    }
  };

  const resetBudget = async (providerId: string, credentialId: string) => {
    try {
      setResettingBudgetId(credentialId);
      setError(null);
      await providers.resetCredentialBudget(providerId, credentialId);
      await load(true);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setResettingBudgetId(null);
    }
  };

  const [column1, column2] = useMemo(() => {
    if (accounts.length <= 1) {
      return [accounts, []];
    }

    const c1: typeof accounts = [];
    const c2: typeof accounts = [];
    let h1 = 0;
    let h2 = 0;

    for (const account of accounts) {
      const weight = getAccountCardWeight(account);
      if (h1 <= h2) {
        c1.push(account);
        h1 += weight;
      } else {
        c2.push(account);
        h2 += weight;
      }
    }

    return [c1, c2];
  }, [accounts]);

  const renderAccountCard = ({
    provider,
    credential,
    usage,
    credits,
    antigravityQuota,
    freebuffUsage: freebuffData,
    perchUsage: perchData,
    deepaiUsage: deepaiData,
    ccodeUsage: ccodeData,
    budgetCredentials,
  }: (typeof accounts)[0]) => {
    const isStandardApi =
      provider.protocol === "openai" ||
      provider.protocol === "openai-responses" ||
      provider.protocol === "anthropic";
    const standardCreds = budgetCredentials ?? [credential];
    return (
    <Card key={isStandardApi ? provider.id : credential.id} className="border border-border shadow-none">
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <ProviderIcon
              name={provider.name}
              src={provider.avatar}
              fallbackLabel={
                perchData?.profile?.email ||
                credential.email ||
                credential.label
              }
              className="size-11"
            />
            <div>
              <CardTitle className="text-foreground">
                {isStandardApi
                  ? provider.name
                  : provider.protocol === "antigravity"
                  ? credential.email || credential.label
                  : provider.protocol === "perch"
                    ? perchData?.profile?.email || credential.label
                    : provider.protocol === "deepai"
                      ? deepaiData?.summary?.username || credential.label
                      : credential.label}
              </CardTitle>
              {provider.protocol === "freebuff" ? (
                <div className="text-xs text-tertiary">
                  Session {freebuffData?.status ?? "none"} · Tier{" "}
                  {freebuffData?.accessTier ??
                    freebuffData?.access_tier ??
                    "unknown"}{" "}
                  · Country{" "}
                  {freebuffData?.countryCode ??
                    freebuffData?.country_code ??
                    "unknown"}
                </div>
              ) : (
                <div className="text-xs text-tertiary">
                  {provider.protocol === "perch" ? (
                    <>
                      {perchData?.plan?.name ||
                        perchData?.plan?.code ||
                        "Perch account"}{" "}
                      ·{" "}
                      {perchData?.source === "local"
                        ? "local SaturnRouter usage"
                        : "Perch usage"}
                    </>
                  ) : (
                    <>
                      {provider.protocol === "deepai" &&
                      deepaiData?.summary?.username
                        ? `DeepAI Code · ${deepaiData.summary.plan ?? "free"}`
                        : provider.protocol === "ccode"
                          ? `CCode${ccodeData?.plan ? ` · ${ccodeData.plan}` : ""}${ccodeData?.credits_remaining_usd !== null && ccodeData?.credits_remaining_usd !== undefined ? ` · ${usageUsd(ccodeData.credits_remaining_usd)} credits` : ""}`
                          : isStandardApi
                            ? `${standardCreds.length} ${standardCreds.length === 1 ? "API key" : "API keys"} with USD limit`
                            : `${accountIdentity(provider, credential)} · ${
                            provider.protocol === "antigravity"
                              ? "Antigravity account"
                              : provider.protocol === "deepai"
                                ? deepaiData?.summary?.plan ?? "DeepAI account"
                                : usage?.plan_type ?? "Codex OAuth account"
                          }`}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
          {provider.protocol === "freebuff" && (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                freebuffData?.instance_id
                  ? unlockFreebuff(credential.id)
                  : load(true)
              }
              disabled={
                unlocking === credential.id ||
                refreshing ||
                !freebuffData?.instance_id
              }
            >
              {unlocking === credential.id || refreshing ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : (
                <ResetLine className="size-4" />
              )}
              {freebuffData?.instance_id
                ? `Unlock ${freebuffData.model ?? "current model"}`
                : "No active session"}
            </Button>
          )}
          {provider.protocol === "codex" && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => consume(credential.id, credits[0]?.id)}
              disabled={consuming || !credits.length}
            >
              <ResetLine className="size-4" />
              {consuming
                ? "Using..."
                : `Reset credits (${credits.length})`}
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {isStandardApi ? (
          <StandardApiBudgetList
            providerId={provider.id}
            credentials={standardCreds}
            onReset={resetBudget}
            resettingBudgetId={resettingBudgetId}
            refreshing={refreshing}
          />
        ) : provider.protocol === "ccode" ? (
          ccodeData ? (
            <CcodeUsageSummary usage={ccodeData} />
          ) : (
            <div className="text-sm text-tertiary">
              No CCode usage data returned.
            </div>
          )
        ) : provider.protocol === "deepai" ? (
          <DeepAIUsageSummary usage={deepaiData} />
        ) : provider.protocol === "freebuff" ? (
          <FreebuffUsageSummary usage={freebuffData} />
        ) : provider.protocol === "perch" ? (
          <PerchUsageSummary usage={perchData} />
        ) : provider.protocol === "antigravity" ? (
          antigravityQuota &&
          (antigravityQuota.groups?.length || antigravityQuota.models?.length) ? (
            <AntigravityQuotaSummary usage={antigravityQuota} />
          ) : (
            <div className="text-sm text-tertiary">
              No quota data returned.
            </div>
          )
        ) : (
          <>
            <UsageWindow
              title="Primary limit"
              value={usage?.rate_limit?.primary_window}
            />
            <UsageWindow
              title="Secondary limit"
              value={usage?.rate_limit?.secondary_window}
            />
          </>
        )}
      </CardContent>
    </Card>
  );

  };

  if (loading)
    return (
      <div className="flex justify-center p-12">
        <LoaderCircle className="size-5 animate-spin text-tertiary" />
      </div>
    );

  return (
    <div className="page-shell space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="page-title">
            Usage limits
          </h1>
          <p className="mt-1 text-sm text-tertiary">
            Account usage, limits and reset credits.
          </p>
        </div>
        <Button
          variant="outline"
          onClick={() => load(true)}
          disabled={refreshing}
        >
          <RefreshCw className={cn("size-4", (refreshing || loading) && "animate-spin")} />
          Refresh
        </Button>
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {!accounts.length ? (
        <Card className="border border-border shadow-none">
          <CardContent className="p-10 text-center text-sm text-tertiary">
            No usage-tracked accounts connected.
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Mobile & Tablet view: single column in original order */}
          <div className="grid gap-5 xl:hidden">
            {accounts.map(renderAccountCard)}
          </div>

          {/* Desktop view: balanced 2 columns so columns track each other's height */}
          <div className="hidden xl:grid xl:grid-cols-2 gap-5 items-start">
            <div className="flex flex-col gap-5 min-w-0">
              {column1.map(renderAccountCard)}
            </div>
            {column2.length > 0 && (
              <div className="flex flex-col gap-5 min-w-0">
                {column2.map(renderAccountCard)}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
