import { useMemo, useState } from "react";
import {
  RiAddLine as Plus,
  RiArrowDownSLine as ChevronDown,
  RiArrowRightSLine as ChevronRight,
  RiLoader4Line as LoaderCircle,
} from "@remixicon/react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import ConfirmDialog from "../components/ConfirmDialog";
import AddProviderModal from "../components/AddProviderModal";
import ProviderCard from "../components/ProviderCard";
import { providers } from "../api/client";
import type { Provider } from "../types";
import { useToast } from "../components/ui/toast";
import { useQuery } from "../hooks/useQuery";
import { invalidateProviders, queryKeys } from "../lib/query-cache";

function ProviderSection({
  title,
  count,
  providers,
  togglingProviderId,
  onToggle,
  onEdit,
  onDelete,
  defaultCollapsed = false,
}: {
  title: string;
  count: number;
  providers: Provider[];
  togglingProviderId: string | null;
  onToggle: (id: string) => void;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
  defaultCollapsed?: boolean;
}) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  return (
    <section aria-labelledby={`${title.toLowerCase()}-providers-heading`}>
      <button
        type="button"
        className="mb-3 flex w-fit items-center gap-2 rounded-lg py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
        aria-expanded={!collapsed}
        aria-controls={`${title.toLowerCase()}-providers-grid`}
        onClick={() => setCollapsed((value) => !value)}
      >
        <h2
          id={`${title.toLowerCase()}-providers-heading`}
          className="font-heading text-base font-normal tracking-tight text-foreground"
        >
          {title}
        </h2>
        <span className="text-sm text-tertiary">({count})</span>
        <ChevronDown
          className={`size-4 text-tertiary transition-transform duration-200 ${
            collapsed ? "-rotate-90" : "rotate-0"
          }`}
        />
      </button>
      <div
        className={`grid transition-all duration-300 ease-in-out ${
          collapsed ? "grid-rows-[0fr] opacity-0 overflow-hidden" : "grid-rows-[1fr] opacity-150"
        }`}
      >
        <div className="overflow-hidden">
          <div
            id={`${title.toLowerCase()}-providers-grid`}
            className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 pt-1"
          >
            {providers.map((provider) => (
              <ProviderCard
                key={provider.id}
                provider={provider}
                isToggling={togglingProviderId === provider.id}
                onToggle={onToggle}
                onEdit={onEdit}
                onDelete={onDelete}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

export default function DashboardPage({
  onNavigate,
}: {
  onNavigate: (page: "provider-detail", providerId: string) => void;
}) {
  const { success, error: notifyError } = useToast();
  const { data: cachedList, loading, error: queryError, refresh: load } = useQuery(
    queryKeys.providers,
    providers.list,
    30_000,
  );
  const list = cachedList ?? [];
  const [error, setError] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [target, setTarget] = useState<Provider | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [togglingProviderId, setTogglingProviderId] = useState<string | null>(null);
  const activeProviders = useMemo(
    () => list.filter((provider) => provider.is_active === 1),
    [list],
  );
  const inactiveProviders = useMemo(
    () => list.filter((provider) => provider.is_active !== 1),
    [list],
  );
  const toggle = async (id: string) => {
    setTogglingProviderId(id);
    try {
      await providers.toggle(id);
      invalidateProviders(id);
      await load();
    } catch (e: any) {
      notifyError("Could not update provider", e.message);
    } finally {
      setTogglingProviderId(null);
    }
  };
  const remove = async () => {
    if (!target) return;
    setDeleting(true);
    try {
      await providers.remove(target.id);
      invalidateProviders(target.id);
      await load();
      success("Provider removed");
      setTarget(null);
    } catch (e: any) {
      setError(e.message);
      notifyError("Could not remove provider", e.message);
    } finally {
      setDeleting(false);
    }
  };
  const displayError = error ?? queryError?.message ?? null;
  if (loading)
    return (
      <div className="flex items-center justify-center p-12">
        <LoaderCircle className="size-5 animate-spin text-tertiary" />
      </div>
    );
  return (
    <div className="page-shell space-y-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="page-title">
          Providers
        </h1>
        <Button onClick={() => setAddOpen(true)}>
          <Plus className="size-4" />
          Add provider
        </Button>
      </div>
      {displayError && (
        <Alert variant="destructive">
          <AlertDescription>{displayError}</AlertDescription>
        </Alert>
      )}
      {list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-background/60 px-6 py-10 text-center">
          <h2 className="text-sm font-normal text-foreground">No providers yet</h2>
          <p className="mt-1 text-xs text-tertiary">
            Connect your first provider to start routing requests.
          </p>
          <Button className="mt-5" onClick={() => setAddOpen(true)}>
            Add your first provider
          </Button>
        </div>
      ) : (
        <div className="space-y-8">
          {activeProviders.length > 0 && (
            <ProviderSection
              title="Active"
              count={activeProviders.length}
              providers={activeProviders}
              togglingProviderId={togglingProviderId}
              onToggle={toggle}
              onEdit={(id) => onNavigate("provider-detail", id)}
              onDelete={(id) =>
                setTarget(list.find((item) => item.id === id) ?? null)
              }
            />
          )}
          {inactiveProviders.length > 0 && (
            <ProviderSection
              title="Disabled"
              count={inactiveProviders.length}
              providers={inactiveProviders}
              togglingProviderId={togglingProviderId}
              onToggle={toggle}
              onEdit={(id) => onNavigate("provider-detail", id)}
              onDelete={(id) =>
                setTarget(list.find((item) => item.id === id) ?? null)
              }
              defaultCollapsed={true}
            />
          )}
        </div>
      )}
      <AddProviderModal
        isOpen={addOpen}
        onClose={() => setAddOpen(false)}
        onSuccess={load}
      />
      <ConfirmDialog
        open={!!target}
        title="Delete provider"
        message={`Remove ${target?.name} and all its models?`}
        confirmLabel="Delete"
        onConfirm={remove}
        onCancel={() => setTarget(null)}
        loading={deleting}
      />
    </div>
  );
}
