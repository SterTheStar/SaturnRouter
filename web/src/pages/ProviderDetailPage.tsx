import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  RiAddLine as Add,
  RiArrowDownSLine as ChevronDown,
  RiArrowLeftLine as ArrowLeft,
  RiCheckLine as Check,
  RiCloseCircleLine as CloseCircle,
  RiCloseLine as CloseLine,
  RiFileCopyLine as Copy,
  RiEyeLine as Eye,
  RiEyeOffLine as EyeOff,
  RiLoader4Line as LoaderCircle,
  RiLoginBoxLine as LoginIcon,
  RiLogoutBoxLine as LogoutIcon,
  RiPencilLine as Pencil,
  RiRefreshLine as RefreshCw,
  RiDeleteBinLine as Trash2,
  RiSearchLine as Search,
  RiFilter3Line as Filter,
  RiPlayCircleLine as PlayCircleLine,
  RiCoinsLine,
  RiVipCrownLine,
} from "@remixicon/react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs } from "@/components/ui/tabs";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { pathForPage, shouldHandleLinkClick } from "../lib/navigation";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import AvatarUpload from "../components/AvatarUpload";
import { formatContextWindow as formatTokenLimit, ModelCapabilityBadges } from "../components/ModelCapabilities";
import AddModelModal from "../components/AddModelModal";
import EditModelModal from "../components/EditModelModal";
import ConfirmDialog from "../components/ConfirmDialog";
import SyncModelsModal, { type SyncModelItem } from "../components/SyncModelsModal";
import {
  antigravity,
  codex,
  deepai,
  deveco,
  openfreeCli,
  providers,
  models as modelsApi,
} from "../api/client";
import type {
  Model,
  ModelCapabilities,
  ProviderBillingType,
  ProviderCredential,
  ProviderDetail,
} from "../types";
import { copyToClipboard } from "../lib/clipboard";
import { useToast } from "../components/ui/toast";
import { modelDisplayId, modelPublicId } from "../lib/model-id";
import { queryCache, queryKeys, invalidateModels, invalidateProviders } from "../lib/query-cache";
import { isOpenCodeProvider } from "../../../src/services/provider-appearance";
import { modelCategories, type ModelCategory } from "../lib/model-modality";

export default function ProviderDetailPage({
  providerId,
  onBack,
}: {
  providerId: string;
  onBack: () => void;
}) {
  const { success: notifySuccess, error: notifyError } = useToast();
  const [provider, setProvider] = useState<ProviderDetail | null>(null);
  const [list, setList] = useState<Model[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [syncItems, setSyncItems] = useState<SyncModelItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<Model | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Model | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [modelFilters, setModelFilters] = useState({
    free: false,
    active: false,
    manual: false,
    synced: false,
    capabilities: false,
  });
  const contextBounds = useMemo(() => {
    const values = list
      .map((model) => model.context_window)
      .filter((value): value is number => value != null)
      .sort((a, b) => a - b);
    return { min: values[0] ?? 0, max: values[values.length - 1] ?? 0 };
  }, [list]);
  const [minContext, setMinContext] = useState<number | null>(null);
  const [maxContext, setMaxContext] = useState<number | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<
    Record<string, "success" | "error">
  >({});

  const filteredList = useMemo(() => {
    let result = list;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      result = result.filter(
        (m) =>
          modelDisplayId(m).toLowerCase().includes(q) ||
          modelPublicId({ ...m, provider_name: provider?.name ?? "" }).toLowerCase().includes(q) ||
          (m.display_name?.toLowerCase().includes(q) ?? false),
      );
    }
    if (modelFilters.free)
      result = result.filter((m) => modelDisplayId(m).toLowerCase().includes("free") || (m.display_name?.toLowerCase().includes("free") ?? false));
    if (modelFilters.active) result = result.filter((m) => m.is_active === 1);
    if (modelFilters.manual) result = result.filter((m) => m.is_manual === 1);
    if (modelFilters.synced) result = result.filter((m) => m.is_manual === 0);
    if (modelFilters.capabilities) result = result.filter((m) => Object.values(m.capabilities ?? {}).some(Boolean));
    if (minContext !== null) result = result.filter((m) => (m.context_window ?? 0) >= minContext);
    if (maxContext !== null) result = result.filter((m) => (m.context_window ?? Number.POSITIVE_INFINITY) <= maxContext);
    return result;
  }, [list, searchQuery, modelFilters, minContext, maxContext]);
  const activeFilterCount = Object.values(modelFilters).filter(Boolean).length + (minContext !== null ? 1 : 0) + (maxContext !== null ? 1 : 0);
  const clearFilters = () => {
    setModelFilters({ free: false, active: false, manual: false, synced: false, capabilities: false });
    setMinContext(null);
    setMaxContext(null);
  };
  const [clearOpen, setClearOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [billingType, setBillingType] = useState<ProviderBillingType>("pay_as_you_go");
  const [customHeaderRows, setCustomHeaderRows] = useState<Array<{ id: string; name: string; value: string }>>([]);
  const [activeTab, setActiveTab] = useState("models");
  const requiresOpenCodeSession = Boolean(provider && (
    isOpenCodeProvider(provider.name) ||
    (() => {
      try {
        const url = new URL(baseUrl);
        return url.hostname === "opencode.ai" && /\/zen(?:\/go)?(?:\/|$)/.test(url.pathname);
      } catch {
        return false;
      }
    })()
  ));
  const headerCount = customHeaderRows.filter((row) => row.name.trim()).length;
  const addCustomHeader = () => setCustomHeaderRows((rows) => [
    ...rows,
    { id: crypto.randomUUID(), name: "", value: "" },
  ]);
  const newKeyLabelRef = useRef<HTMLInputElement>(null);
  const newKeySecretRef = useRef<HTMLInputElement>(null);
  const newAuthCodeRef = useRef<HTMLInputElement>(null);
  const newAccountIdRef = useRef<HTMLInputElement>(null);
  const cookieFileRef = useRef<HTMLInputElement>(null);
  const [addingKey, setAddingKey] = useState(false);
  const [showAddKey, setShowAddKey] = useState(false);
  const [revealedKeys, setRevealedKeys] = useState<Record<string, string>>({});
  const [loadingSecretId, setLoadingSecretId] = useState<string | null>(null);
  const [connectedAccount, setConnectedAccount] = useState<string | null>(null);
  const [authAction, setAuthAction] = useState<"login" | "logout" | null>(null);
  const [avatar, setAvatar] = useState<string | null>(null);
  const originalAvatarRef = useRef<string | null>(null);
  const originalNameRef = useRef("");
  const originalBaseUrlRef = useRef("");
  const originalHeadersRef = useRef<Record<string, string>>({});
  const [credentials, setCredentials] = useState<ProviderCredential[]>([]);
  const [credentialAction, setCredentialAction] = useState(false);
  const [editingCredentialIds, setEditingCredentialIds] = useState<Record<string, boolean>>({});
  const [credentialDraftLabels, setCredentialDraftLabels] = useState<Record<string, string>>({});
  const [credentialDraftSecrets, setCredentialDraftSecrets] = useState<Record<string, string>>({});
  const [credentialDraftBudgets, setCredentialDraftBudgets] = useState<Record<string, string>>({});
  const [credentialDraftPeriods, setCredentialDraftPeriods] = useState<Record<string, "onetime" | "monthly">>({});
  const [newKeyBudgetLimit, setNewKeyBudgetLimit] = useState("");
  const [newKeyBudgetPeriod, setNewKeyBudgetPeriod] = useState<"onetime" | "monthly">("monthly");
  const [resettingBudgetId, setResettingBudgetId] = useState<string | null>(null);
  const [credentialSavingId, setCredentialSavingId] = useState<string | null>(null);
  const [openfreeApiKey, setOpenfreeApiKey] = useState("");
  const [savingOpenfreeApiKey, setSavingOpenfreeApiKey] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [logoutCredentialId, setLogoutCredentialId] = useState<string | null>(
    null,
  );
  const [routingSaving, setRoutingSaving] = useState(false);
  const [manualOAuth, setManualOAuth] = useState<{
    protocol: "codex" | "antigravity" | "deepai";
    credentialId: string;
    authUrl: string;
  } | null>(null);
  const [callbackUrl, setCallbackUrl] = useState("");
  const [completingOAuth, setCompletingOAuth] = useState(false);
  const oauthPollRef = useRef<number | null>(null);
  const oauthFinishedRef = useRef(false);

  const isStandardApi =
    provider?.protocol === "openai" ||
    provider?.protocol === "openai-responses" ||
    provider?.protocol === "anthropic";

  const routableCredentials = useMemo(
    () =>
      credentials.filter((credential) => {
        if (!credential.is_active) return false;
        if (
          credential.budget_limit_usd != null &&
          (credential.budget_exceeded_at != null ||
            (credential.budget_spent_usd ?? 0) >= credential.budget_limit_usd)
        ) {
          return false;
        }
        if (credential.kind === "perch" || credential.kind === "claude-agent" || credential.kind === "gemini-web") return true;
        if (credential.kind === "api_key" || credential.kind === "chatgpt" || credential.kind === "freebuff" || credential.kind === "qwen" || credential.kind === "atomesus" || credential.kind === "conol" || credential.kind === "junie" || credential.kind === "deveco" || credential.kind === "capy")
          return Boolean(credential.masked_secret);
        if (credential.kind === "openfree") return Boolean(credential.masked_secret);
        return Boolean(
          credential.account_id || credential.email || credential.project_id,
        );
      }),
    [credentials],
  );

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const [current, models, providerCredentials] = await Promise.all([
        queryCache.getOrFetch(queryKeys.provider(providerId), 30_000, () => providers.get(providerId)),
        queryCache.getOrFetch(queryKeys.modelsByProvider(providerId), 30_000, () => modelsApi.listByProvider(providerId)),
        providers.credentials(providerId),
      ]);
      const account =
        current.protocol === "codex" ? await codex.status() : null;
      setProvider(current);
      setList(models);
      setName(current.name);
      setBaseUrl(current.base_url);
      setBillingType(current.billing_type ?? "pay_as_you_go");
      setCustomHeaderRows(Object.entries(current.custom_headers ?? {}).map(([headerName, value], index) => ({ id: `${index}-${headerName}`, name: headerName, value })));
      setAvatar(current.avatar_override ?? null);
      originalAvatarRef.current = current.avatar_override ?? null;
      originalNameRef.current = current.name;
      originalBaseUrlRef.current = current.base_url;
      originalHeadersRef.current = current.custom_headers ?? {};
      setConnectedAccount(
        providerCredentials.find(
          (credential) => credential.kind === "codex" && credential.account_id,
        )?.account_id ??
          account?.account_id ??
          null,
      );
      setCredentials(providerCredentials);
    } catch (e: any) {
      setError(e.message);
      notifyError("Could not load provider", e.message);
    } finally {
      setLoading(false);
    }
  }, [providerId]);

  const clearOAuthPoll = () => {
    if (oauthPollRef.current !== null) {
      window.clearInterval(oauthPollRef.current);
      oauthPollRef.current = null;
    }
  };
  useEffect(() => {
    load();
    return () => clearOAuthPoll();
  }, [load]);

  const discard = () => {
    setName(provider?.name ?? "");
    setBaseUrl(provider?.base_url ?? "");
    setBillingType(provider?.billing_type ?? "pay_as_you_go");
    setCustomHeaderRows(Object.entries(provider?.custom_headers ?? {}).map(([headerName, value], index) => ({ id: `${index}-${headerName}`, name: headerName, value: String(value) })));
    setAvatar(provider?.avatar_override ?? null);
    setError(null);
    setSuccess("Unsaved changes discarded.");
  };

  const [togglingProvider, setTogglingProvider] = useState(false);
  const toggleProvider = async () => {
    if (!provider || togglingProvider) return;
    const previous = provider;
    setTogglingProvider(true);
    setProvider({ ...provider, is_active: provider.is_active ? 0 : 1 });
    try {
      const updated = await providers.toggle(providerId);
      setProvider((current) => (current ? { ...current, ...updated } : current));
      invalidateProviders(providerId);
      setSuccess(updated.is_active ? "Provider enabled." : "Provider disabled.");
    } catch (e: any) {
      setProvider(previous);
      setError(e.message);
      notifyError("Could not update provider", e.message);
    } finally {
      setTogglingProvider(false);
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      const customHeaders: Record<string, string> = {};
      const seenHeaders = new Set<string>();
      for (const row of customHeaderRows) {
        const headerName = row.name.trim();
        if (!headerName && !row.value) continue;
        if (!headerName) throw new Error("Enter a name for each custom header.");
        const normalized = headerName.toLowerCase();
        if (seenHeaders.has(normalized)) throw new Error(`Header "${headerName}" is listed more than once.`);
        seenHeaders.add(normalized);
        customHeaders[headerName] = row.value;
      }
      const updated = await providers.update(providerId, {
        name,
        base_url: baseUrl,
        custom_headers: customHeaders,
        billing_type: billingType,
        ...(avatar !== originalAvatarRef.current ? { avatar } : {}),
      });
      setProvider(updated);
      setCustomHeaderRows(Object.entries(updated.custom_headers ?? {}).map(([headerName, value], index) => ({ id: `${index}-${headerName}`, name: headerName, value })));
      originalNameRef.current = updated.name;
      originalBaseUrlRef.current = updated.base_url;
      originalHeadersRef.current = updated.custom_headers ?? {};
      originalAvatarRef.current = updated.avatar_override ?? null;
      invalidateProviders(providerId);
      setSuccess("Provider updated.");
    } catch (e: any) {
      setError(e.message);
      notifyError("Could not update provider", e.message);
    } finally {
      setSaving(false);
    }
  };

  const openSync = async () => {
    setSyncing(true);
    try {
      const result = await modelsApi.sync(providerId, { preview: true });
      setSyncItems(result.items ?? result.models ?? []);
      setSyncOpen(true);
    } catch (e: any) {
      setError(e.message);
      notifyError("Could not preview model sync", e.message);
    } finally {
      setSyncing(false);
    }
  };

  const sync = async (modelIds: string[], freeOnly: boolean, resetExisting: boolean, useLiteLLMPricing: boolean) => {
    setSyncing(true);
    try {
      const result = await modelsApi.sync(providerId, { modelIds, freeOnly, resetExisting, useLiteLLMPricing });
      invalidateModels(providerId);
      invalidateProviders(providerId);
      await load();
      setSyncOpen(false);
      setSyncItems([]);
      setSuccess(result.message || "Models synchronized successfully.");
    } catch (e: any) {
      setError(e.message);
      notifyError("Could not sync models", e.message);
    } finally {
      setSyncing(false);
    }
  };

  const waitForOAuth = (
    protocol: "codex" | "antigravity" | "deepai",
    credentialId: string,
  ) => {
    const started = Date.now();
    oauthFinishedRef.current = false;
    clearOAuthPoll();
    oauthPollRef.current = window.setInterval(async () => {
      try {
        const status = await providers.credentialStatus(
          providerId,
          credentialId,
        );
        if (oauthFinishedRef.current) return;
        if (status.authenticated) {
          oauthFinishedRef.current = true;
          clearOAuthPoll();
          setManualOAuth(null);
          setCredentialAction(false);
          setSuccess(
            `${protocol === "antigravity" ? "Google Antigravity" : protocol === "deepai" ? "DeepAI Code" : "Codex"} account connected.`,
          );
          notifySuccess("Account connected");
          invalidateModels(providerId);
      invalidateProviders(providerId);
      await load();
        } else if (Date.now() - started > 5 * 60_000) {
          clearOAuthPoll();
          setCredentialAction(false);
          setError(
            "OAuth login timed out. Restart the login and paste its callback URL.",
          );
          notifyError("Login timed out");
        }
      } catch {
        /* Keep polling during browser login. */
      }
    }, 1500);
  };

  const connectDeveco = async () => {
    const popup = window.open("about:blank", "saturn-deveco-login", "popup,width=520,height=720");
    try {
      const credential = credentials.find((item) => item.kind === "deveco" && !item.masked_secret) ?? await providers.addCredential(providerId, { label: `Huawei account ${credentials.length + 1}`, kind: "deveco" });
      const result = await deveco.login(credential.id);
      if (popup) popup.location.href = result.auth_url;
      else window.open(result.auth_url, "_blank", "noopener");
      setCredentialAction(true);
      const started = Date.now();
      clearOAuthPoll();
      oauthPollRef.current = window.setInterval(async () => {
        try {
          const status = await providers.credentialStatus(providerId, credential.id);
          if (status.authenticated) { clearOAuthPoll(); setCredentialAction(false); setSuccess("Huawei DevEco account connected."); invalidateProviders(providerId); await load(); }
          else if (Date.now() - started > 300000) { clearOAuthPoll(); setCredentialAction(false); setError("DevEco login timed out."); }
        } catch { /* retry polling */ }
      }, 1500);
    } catch (error: any) { popup?.close(); setError(error.message); setCredentialAction(false); }
  };

  const addOAuthAccount = async () => {
    if (!provider) return;
    const isDeepAI = provider.protocol === "deepai";
    const isAntigravity = provider.protocol === "antigravity";
    const popup = window.open(
      "about:blank",
      isDeepAI ? "saturn-deepai-login" : isAntigravity ? "saturn-antigravity-login" : "saturn-codex-login",
      "popup,width=520,height=720",
    );
    let createdCredentialId: string | null = null;
    setCredentialAction(true);
    setError(null);
    try {
      const credential = await providers.addCredential(providerId, {
        label: `${isDeepAI ? "DeepAI Code" : isAntigravity ? "Google" : "Codex"} account ${credentials.length + 1}`,
        kind: isDeepAI ? "api_key" : isAntigravity ? "antigravity" : "codex",
      });
      createdCredentialId = credential.id;
      const result = isDeepAI
        ? await deepai.login(credential.id)
        : isAntigravity ? await antigravity.login(credential.id) : await codex.login(credential.id);
      if (popup) popup.location.href = result.auth_url;
      const protocol = isDeepAI ? "deepai" : isAntigravity ? "antigravity" : "codex";
      setManualOAuth({
        protocol,
        credentialId: credential.id,
        authUrl: result.auth_url,
      });
      setCallbackUrl("");
      waitForOAuth(protocol, credential.id);
    } catch (e: any) {
      popup?.close();
      if (createdCredentialId)
        await providers
          .removeCredential(providerId, createdCredentialId)
          .catch(() => {});
      setError(e.message);
      notifyError("Could not connect account", e.message);
      setCredentialAction(false);
    }
  };

  const completeOAuthManually = async () => {
    if (!manualOAuth || oauthFinishedRef.current || !callbackUrl.trim()) return;
    setCompletingOAuth(true);
    setError(null);
    try {
      if (manualOAuth.protocol === "deepai") {
        const callback = new URL(callbackUrl.trim());
        if (callback.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(callback.hostname) || !callback.port || callback.pathname !== "/auth-callback") throw new Error("Expected the DeepAI loopback callback URL");
        if (callback.searchParams.has("error")) throw new Error("DeepAI authorization was denied");
        const code = callback.searchParams.get("code");
        const state = callback.searchParams.get("state");
        if (!code || !state) throw new Error("Callback URL is missing the code or state");
        await deepai.completeLogin(manualOAuth.credentialId, code, state);
      } else if (manualOAuth.protocol === "codex")
        await codex.completeLogin(callbackUrl.trim(), manualOAuth.credentialId);
      else
        await antigravity.completeLogin(
          callbackUrl.trim(),
          manualOAuth.credentialId,
        );
      oauthFinishedRef.current = true;
      clearOAuthPoll();
      setManualOAuth(null);
      setCallbackUrl("");
      setCredentialAction(false);
      setSuccess(
        `${manualOAuth.protocol === "codex" ? "Codex" : manualOAuth.protocol === "deepai" ? "DeepAI Code" : "Google Antigravity"} account connected.`,
      );
      notifySuccess("Account connected");
      invalidateModels(providerId);
      invalidateProviders(providerId);
      await load();
    } catch (e: any) {
      try {
        if (
          (
            await providers.credentialStatus(
              providerId,
              manualOAuth.credentialId,
            )
          ).authenticated
        ) {
          oauthFinishedRef.current = true;
          clearOAuthPoll();
          setManualOAuth(null);
          setCallbackUrl("");
          setCredentialAction(false);
          invalidateModels(providerId);
      invalidateProviders(providerId);
      await load();
          return;
        }
      } catch {
        /* Report the original completion error. */
      }
      setError(e.message);
      notifyError("Could not complete OAuth", e.message);
    } finally {
      setCompletingOAuth(false);
    }
  };

  const restartOAuth = async () => {
    if (!manualOAuth) return;
    const popup = window.open(
      "about:blank",
      manualOAuth.protocol === "deepai" ? "saturn-deepai-login" : manualOAuth.protocol === "codex"
        ? "saturn-codex-login"
        : "saturn-antigravity-login",
      "popup,width=520,height=720",
    );
    setCompletingOAuth(true);
    setError(null);
    setCallbackUrl("");
    try {
      const result =
        manualOAuth.protocol === "deepai"
          ? await deepai.login(manualOAuth.credentialId)
          : manualOAuth.protocol === "codex"
          ? await codex.login(manualOAuth.credentialId)
          : await antigravity.login(manualOAuth.credentialId);
      if (popup) popup.location.href = result.auth_url;
      setManualOAuth({ ...manualOAuth, authUrl: result.auth_url });
      waitForOAuth(manualOAuth.protocol, manualOAuth.credentialId);
    } catch (e: any) {
      popup?.close();
      setError(e.message);
      notifyError("Could not restart OAuth", e.message);
    } finally {
      setCompletingOAuth(false);
    }
  };

  const cancelManualOAuth = () => {
    oauthFinishedRef.current = true;
    clearOAuthPoll();
    const credentialId = manualOAuth?.credentialId;
    setManualOAuth(null);
    setCallbackUrl("");
    setCredentialAction(false);
    if (credentialId)
      void providers
        .removeCredential(providerId, credentialId)
        .then(() => load())
        .catch(() => {});
  };

  const logoutCodex = async () => {
    if (!logoutCredentialId) return;
    setAuthAction("logout");
    setError(null);
    try {
      await providers.disconnectCredential(providerId, logoutCredentialId);
      setLogoutOpen(false);
      setLogoutCredentialId(null);
      setSuccess("Codex account disconnected. The account was kept.");
      invalidateModels(providerId);
      invalidateProviders(providerId);
      await load();
    } catch (e: any) {
      setError(e.message);
      notifyError("Could not disconnect account", e.message);
    } finally {
      setAuthAction(null);
    }
  };

  const setCredentialMode = async (
    mode: "fixed" | "sticky" | "round_robin" | "failover",
    fixedId?: string | null,
  ) => {
    const selectedId =
      mode === "round_robin"
        ? null
        : (fixedId ??
          provider?.fixed_credential_id ??
          routableCredentials[0]?.id ??
          null);
    if (mode !== "round_robin" && !selectedId)
      return notifyError(
        "No credential available",
        "Add or connect a credential before selecting this routing.",
      );
    setRoutingSaving(true);
    try {
      const updated = await providers.update(providerId, {
        credential_mode: mode,
        fixed_credential_id: selectedId,
      });
      setProvider(updated);
      notifySuccess(
        mode === "round_robin"
          ? "Round robin enabled"
          : mode === "sticky"
            ? "Sticky (preserve cache) enabled"
            : mode === "failover"
              ? "Failover enabled"
              : "Fixed credential selected",
      );
    } catch (e: any) {
      setError(e.message);
      notifyError("Could not update credential selection", e.message);
    } finally {
      setRoutingSaving(false);
    }
  };

  const addApiKey = async () => {
    const label = newKeyLabelRef.current?.value.trim() ?? "";
    const secret = newKeySecretRef.current?.value ?? "";
    if (!label || !secret.trim()) {
      setError("Key label and value are required.");
      return;
    }
    const budgetRaw = newKeyBudgetLimit.trim();
    let budgetLimit: number | null = null;
    if (isStandardApi && budgetRaw !== "") {
      const parsedBudget = Number(budgetRaw);
      if (!Number.isFinite(parsedBudget) || parsedBudget < 0) {
        setError("Budget limit must be a non-negative dollar amount.");
        return;
      }
      budgetLimit = parsedBudget;
    }
    setAddingKey(true);
    setError(null);
    try {
      await providers.addCredential(providerId, {
        label,
        kind: "api_key",
        secret,
        ...(isStandardApi && budgetLimit !== null
          ? { budget_limit_usd: budgetLimit, budget_period: newKeyBudgetPeriod }
          : {}),
      });
      if (newKeyLabelRef.current) newKeyLabelRef.current.value = "";
      if (newKeySecretRef.current) newKeySecretRef.current.value = "";
      setNewKeyBudgetLimit("");
      setNewKeyBudgetPeriod("monthly");
      setShowAddKey(false);
      setSuccess("API key added.");
      invalidateModels(providerId);
      invalidateProviders(providerId);
      await load();
    } catch (e: any) {
      setError(e.message);
      notifyError("Could not add API key", e.message);
    } finally {
      setAddingKey(false);
    }
  };

  const saveOpenfreeApiKey = async () => {
    const secret = openfreeApiKey.trim();
    if (!secret) {
      setError("Enter your OpenCode Zen API key.");
      return;
    }
    setSavingOpenfreeApiKey(true);
    setError(null);
    try {
      const login = await openfreeCli.login(secret);
      const updated = await providers.update(providerId, { api_key: secret });
      setProvider(updated);
      setOpenfreeApiKey("");
      invalidateProviders(providerId);
      if (login.logged_in) {
        setSuccess("OpenCode Zen login complete. The API key is stored encrypted for OpenFREE requests.");
      } else {
        setSuccess(`API key stored encrypted for OpenFREE requests. ${login.warning ?? "The OpenCode CLI will receive it with each request."}`);
      }
      await load();
    } catch (e: any) {
      setError(e.message);
      notifyError("Could not log in to OpenCode Zen", e.message);
    } finally {
      setSavingOpenfreeApiKey(false);
    }
  };

  const uploadChatGptCookies = async () => {
    if (!provider) return;
    const file = cookieFileRef.current?.files?.[0];
    const defaultLabel = provider.protocol === "gemini-web" ? "Gemini Web cookies" : "ChatGPT cookies";
    const label = newKeyLabelRef.current?.value.trim() || defaultLabel;
    if (!file) {
      setError("Select a cookies.txt file.");
      return;
    }
    setAddingKey(true);
    setError(null);
    try {
      await providers.uploadCookies(providerId, file, label);
      if (cookieFileRef.current) cookieFileRef.current.value = "";
      if (newKeyLabelRef.current) newKeyLabelRef.current.value = "";
      setShowAddKey(false);
      setSuccess(provider.protocol === "gemini-web" ? "Gemini Web cookie credential added." : "ChatGPT cookie credential added.");
      invalidateModels(providerId);
      invalidateProviders(providerId);
      await load();
    } catch (e: any) {
      setError(e.message);
      notifyError(provider.protocol === "gemini-web" ? "Could not add Gemini Web cookies" : "Could not add ChatGPT cookies", e.message);
    } finally {
      setAddingKey(false);
    }
  };

  const addFreebuffAuthCode = async () => {
    if (!provider) return;
    const label = newKeyLabelRef.current?.value.trim() ?? "";
    const authCode = newAuthCodeRef.current?.value.trim() ?? "";
    const accountId = newAccountIdRef.current?.value.trim() ?? "";
    const allowsEmptySecret = provider.protocol === "perch" || provider.protocol === "gemini-web";
    if (!label || (!authCode && !allowsEmptySecret) || (provider.protocol === "conol" && !accountId)) {
      setError(`${provider.protocol === "chatgpt" ? "Credential" : provider.protocol === "conol" ? "Conol credential" : provider.protocol === "perch" ? "Perch credential" : provider.protocol === "gemini-web" ? "Gemini Web credential" : provider.protocol === "junie" ? "Junie credential" : provider.protocol === "capy" ? "Capy credential" : "Auth code"} label is required${allowsEmptySecret ? "." : " and value are required."}`);
      return;
    }
    setAddingKey(true);
    setError(null);
    try {
      await providers.addCredential(providerId, {
        label,
        kind: provider.protocol === "chatgpt" ? "chatgpt" : provider.protocol === "qwen" ? "qwen" : provider.protocol === "atomesus" ? "atomesus" : provider.protocol === "conol" ? "conol" : provider.protocol === "perch" ? "perch" : provider.protocol === "gemini-web" ? "gemini-web" : provider.protocol === "junie" ? "junie" : provider.protocol === "capy" ? "capy" : "freebuff",
        secret: authCode,
        ...(provider.protocol === "conol" ? { account_id: accountId } : {}),
      });
      if (newKeyLabelRef.current) newKeyLabelRef.current.value = "";
      if (newAuthCodeRef.current) newAuthCodeRef.current.value = "";
      if (newAccountIdRef.current) newAccountIdRef.current.value = "";
      setShowAddKey(false);
      setSuccess(provider.protocol === "chatgpt" ? "ChatGPT session credential added." : provider.protocol === "atomesus" ? "Atomesus token added." : provider.protocol === "qwen" ? "Qwen auth code added." : provider.protocol === "conol" ? "Conol credential added." : provider.protocol === "perch" ? "Perch session credential added." : provider.protocol === "gemini-web" ? "Gemini Web session credential added." : provider.protocol === "junie" ? "Junie credential added." : provider.protocol === "capy" ? "Capy credential added." : "Freebuff auth code added.");
      invalidateModels(providerId);
      invalidateProviders(providerId);
      await load();
    } catch (e: any) {
      setError(e.message);
      notifyError(provider.protocol === "chatgpt" ? "Could not add session credential" : provider.protocol === "conol" ? "Could not add Conol credential" : provider.protocol === "perch" ? "Could not add Perch credential" : provider.protocol === "gemini-web" ? "Could not add Gemini Web credential" : provider.protocol === "junie" ? "Could not add Junie credential" : provider.protocol === "capy" ? "Could not add Capy credential" : "Could not add auth code", e.message);
    } finally {
      setAddingKey(false);
    }
  };

  const removeApiKey = async (credentialId: string) => {
    try {
      await providers.removeCredential(providerId, credentialId);
      setSuccess("API key removed.");
      invalidateModels(providerId);
      invalidateProviders(providerId);
      await load();
    } catch (e: any) {
      setError(e.message);
      notifyError("Could not remove API key", e.message);
    }
  };

  const toggleCredentialActive = async (credential: ProviderCredential) => {
    try {
      await providers.updateCredential(providerId, credential.id, {
        is_active: credential.is_active ? 0 : 1,
      });
      invalidateModels(providerId);
      invalidateProviders(providerId);
      await load();
    } catch (e: any) {
      setError(e.message);
      notifyError("Could not update credential", e.message);
    }
  };

  const beginCredentialEdit = (credential: ProviderCredential) => {
    setCredentialDraftLabels((current) => ({ ...current, [credential.id]: credential.label }));
    setCredentialDraftSecrets((current) => ({ ...current, [credential.id]: "" }));
    setCredentialDraftBudgets((current) => ({
      ...current,
      [credential.id]:
        credential.budget_limit_usd != null ? String(credential.budget_limit_usd) : "",
    }));
    setCredentialDraftPeriods((current) => ({
      ...current,
      [credential.id]: credential.budget_period ?? "monthly",
    }));
    setEditingCredentialIds((current) => ({ ...current, [credential.id]: true }));
  };

  const cancelCredentialEdit = (credential: ProviderCredential) => {
    setEditingCredentialIds((current) => ({ ...current, [credential.id]: false }));
    setCredentialDraftLabels((current) => { const next = { ...current }; delete next[credential.id]; return next; });
    setCredentialDraftSecrets((current) => { const next = { ...current }; delete next[credential.id]; return next; });
    setCredentialDraftBudgets((current) => { const next = { ...current }; delete next[credential.id]; return next; });
    setCredentialDraftPeriods((current) => { const next = { ...current }; delete next[credential.id]; return next; });
  };

  const saveCredential = async (credential: ProviderCredential) => {
    const label = (credentialDraftLabels[credential.id] ?? credential.label).trim();
    const secret = credentialDraftSecrets[credential.id] ?? "";
    if (!label) {
      notifyError("Could not update credential", "Credential label is required.");
      return;
    }
    let budgetPayload: { budget_limit_usd?: number | null; budget_period?: "onetime" | "monthly" } = {};
    if (isStandardApi && credential.kind === "api_key") {
      const budgetRaw = (credentialDraftBudgets[credential.id] ?? "").trim();
      if (budgetRaw === "") {
        budgetPayload = {
          budget_limit_usd: null,
          budget_period: credentialDraftPeriods[credential.id] ?? credential.budget_period ?? "monthly",
        };
      } else {
        const parsedBudget = Number(budgetRaw);
        if (!Number.isFinite(parsedBudget) || parsedBudget < 0) {
          notifyError("Could not update credential", "Budget limit must be a non-negative dollar amount.");
          return;
        }
        budgetPayload = {
          budget_limit_usd: parsedBudget,
          budget_period: credentialDraftPeriods[credential.id] ?? credential.budget_period ?? "monthly",
        };
      }
    }
    setCredentialSavingId(credential.id);
    try {
      await providers.updateCredential(providerId, credential.id, {
        label,
        ...(secret ? { secret } : {}),
        ...budgetPayload,
      });
      cancelCredentialEdit(credential);
      invalidateModels(providerId);
      invalidateProviders(providerId);
      await load();
      notifySuccess("Credential updated");
    } catch (e: any) {
      setError(e.message);
      notifyError("Could not update credential", e.message);
    } finally {
      setCredentialSavingId(null);
    }
  };

  const resetCredentialBudget = async (credential: ProviderCredential) => {
    setResettingBudgetId(credential.id);
    try {
      await providers.resetCredentialBudget(providerId, credential.id);
      invalidateModels(providerId);
      invalidateProviders(providerId);
      await load();
      notifySuccess("Credential spend reset");
    } catch (e: any) {
      setError(e.message);
      notifyError("Could not reset credential spend", e.message);
    } finally {
      setResettingBudgetId(null);
    }
  };

  const toggleApiKeyVisibility = async (credential: ProviderCredential) => {
    if (revealedKeys[credential.id] !== undefined) {
      setRevealedKeys((current) => {
        const next = { ...current };
        delete next[credential.id];
        return next;
      });
      return;
    }
    setLoadingSecretId(credential.id);
    try {
      const result = await providers.credentialSecret(
        providerId,
        credential.id,
      );
      setRevealedKeys((current) => ({
        ...current,
        [credential.id]: result.secret || "",
      }));
    } catch (e: any) {
      setError(e.message);
      notifyError("Could not reveal credential", e.message);
    } finally {
      setLoadingSecretId(null);
    }
  };

  const copyCredentialSecret = async (credential: ProviderCredential) => {
    setLoadingSecretId(credential.id);
    try {
      const secret =
        revealedKeys[credential.id] ??
        (await providers.credentialSecret(providerId, credential.id)).secret;
      if (!secret) throw new Error("This credential has no secret");
      await copy(secret, "Credential copied");
    } catch (e: any) {
      setError(e.message);
      notifyError("Could not copy credential", e.message);
    } finally {
      setLoadingSecretId(null);
    }
  };

  const copy = async (value: string, label = "Copied to clipboard") => {
    try {
      await copyToClipboard(value);
      notifySuccess(label);
    } catch (e: any) {
      notifyError(
        "Could not copy",
        e.message || "Clipboard access was denied.",
      );
    }
  };

  const formatBudgetUsd = (value: number) =>
    value > 0 && value < 0.01 ? value.toFixed(4) : value.toFixed(2);

  const renderCredentialRow = (credential: ProviderCredential, secretLabel: string) => {
    const revealed = revealedKeys[credential.id];
    const editing = editingCredentialIds[credential.id] === true;
    const draftSecret = credentialDraftSecrets[credential.id] ?? "";
    const saving = credentialSavingId === credential.id;
    const resetting = resettingBudgetId === credential.id;
    const isCookieCredential = credential.kind === "chatgpt" || credential.kind === "conol";
    const displayedSecret = isCookieCredential
      ? (credential.kind === "conol" ? `Account ${credential.account_id ?? "configured"} · Cookie hidden` : "Cookie hidden")
      : (revealed ?? credential.masked_secret ?? secretLabel);
    const showBudgetControls = isStandardApi && credential.kind === "api_key";
    const budgetLimit = credential.budget_limit_usd ?? null;
    const budgetSpent = Number(credential.budget_spent_usd ?? 0);
    const budgetPeriod = credential.budget_period ?? "monthly";
    const budgetExceeded =
      budgetLimit !== null && (credential.budget_exceeded_at != null || budgetSpent >= budgetLimit);
    const budgetPct =
      budgetLimit !== null && budgetLimit > 0 ? Math.min(100, (budgetSpent / budgetLimit) * 100) : budgetExceeded ? 100 : 0;

    return (
      <div key={credential.id} className="space-y-2 border-b border-border py-2.5 last:border-b-0">
        <div className="grid min-w-0 items-center gap-2 md:grid-cols-[minmax(0,1fr)_auto]">
          <div className="grid min-w-0 overflow-hidden rounded-lg border border-border bg-background md:grid-cols-[minmax(8rem,0.65fr)_minmax(0,1.8fr)]">
            <div className="min-w-0 border-b border-border md:border-b-0 md:border-r">
              <Input value={editing ? (credentialDraftLabels[credential.id] ?? credential.label) : credential.label} readOnly={!editing} onChange={(event) => setCredentialDraftLabels((current) => ({ ...current, [credential.id]: event.target.value }))} aria-label={`${credential.label} label`} placeholder="Label" className="h-9 min-w-0 rounded-none border-0 bg-transparent shadow-none focus-visible:ring-0" />
            </div>
            <div className="relative min-w-0">
              <Input value={isCookieCredential ? displayedSecret : (editing ? draftSecret : displayedSecret)} placeholder={editing && !isCookieCredential ? "Leave blank to keep current secret" : undefined} readOnly={!editing || isCookieCredential} type={editing && !isCookieCredential ? "password" : "text"} aria-label={`${credential.label} ${isCookieCredential ? "cookie status" : "secret"}`} className="h-9 min-w-0 rounded-none border-0 bg-transparent pr-20 font-mono shadow-none focus-visible:ring-0" onChange={(event) => setCredentialDraftSecrets((current) => ({ ...current, [credential.id]: event.target.value }))} />
              <div className="absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
                {!isCookieCredential && <><Button variant="ghost" size="icon" className="size-8" onClick={() => toggleApiKeyVisibility(credential)} disabled={loadingSecretId === credential.id} title={revealed === undefined ? `Reveal ${secretLabel}` : `Hide ${secretLabel}`} aria-label={revealed === undefined ? `Reveal ${credential.label}` : `Hide ${credential.label}`}>{revealed === undefined ? <Eye className="size-4" /> : <EyeOff className="size-4" />}</Button>
                <Button variant="ghost" size="icon" className="size-8" onClick={() => copyCredentialSecret(credential)} disabled={loadingSecretId === credential.id} title={`Copy ${secretLabel}`} aria-label={`Copy ${credential.label}`}><Copy className="size-4" /></Button></>}
                <Switch checked={credential.is_active === 1} onCheckedChange={() => toggleCredentialActive(credential)} aria-label={`${credential.label} active`} />
              </div>
            </div>
          </div>
          <div className="flex items-center justify-end gap-2">
            {editing ? <>
              <Button variant="outline" size="sm" onClick={() => cancelCredentialEdit(credential)} disabled={saving}>Cancel</Button>
              <Button size="sm" onClick={() => saveCredential(credential)} disabled={saving}>{saving ? <LoaderCircle className="size-4 animate-spin" /> : <Check className="size-4" />}<span className="sr-only sm:not-sr-only">Save</span></Button>
            </> : <Button variant="outline" size="icon" className="size-9" onClick={() => beginCredentialEdit(credential)} title={`Edit ${credential.label}`} aria-label={`Edit ${credential.label}`}><Pencil className="size-4" /></Button>}
            <Button variant="destructive" size="icon" className="size-9" onClick={() => removeApiKey(credential.id)} title={`Remove ${secretLabel}`} aria-label={`Remove ${credential.label}`}><Trash2 className="size-4" /></Button>
          </div>
        </div>
        {showBudgetControls && editing && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border/80 bg-background/60 p-2.5 text-xs">
            <div className="flex items-center gap-1.5">
              <span className="text-tertiary">Limit (USD)</span>
              <div className="relative">
                <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-tertiary">$</span>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={credentialDraftBudgets[credential.id] ?? ""}
                  onChange={(event) =>
                    setCredentialDraftBudgets((current) => ({
                      ...current,
                      [credential.id]: event.target.value,
                    }))
                  }
                  placeholder="Unlimited"
                  aria-label={`${credential.label} budget limit USD`}
                  className="h-8 w-32 pl-6 font-mono text-xs"
                />
              </div>
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs" />}
              >
                {(credentialDraftPeriods[credential.id] ?? budgetPeriod) === "onetime"
                  ? "One-time"
                  : "Monthly"}
                <ChevronDown className="size-3.5 text-tertiary" />
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuRadioGroup
                  value={credentialDraftPeriods[credential.id] ?? budgetPeriod}
                  onValueChange={(value) =>
                    setCredentialDraftPeriods((current) => ({
                      ...current,
                      [credential.id]: value as "onetime" | "monthly",
                    }))
                  }
                >
                  <DropdownMenuRadioItem value="monthly">Monthly (resets 1st of month)</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="onetime">One-time (until changed/reset)</DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            {budgetSpent > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                onClick={() => resetCredentialBudget(credential)}
                disabled={resetting}
              >
                {resetting ? <LoaderCircle className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                Reset spent (${formatBudgetUsd(budgetSpent)})
              </Button>
            )}
          </div>
        )}
        {showBudgetControls && !editing && budgetLimit !== null && (
          <div className="space-y-1.5 rounded-lg border border-border/60 bg-background/40 px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-foreground">
                  ${formatBudgetUsd(budgetSpent)} / ${formatBudgetUsd(budgetLimit)}
                </span>
                <Badge variant="outline" className="px-1.5 py-0 text-[10px] font-normal">
                  {budgetPeriod === "onetime" ? "One-time" : "Monthly"}
                </Badge>
                {budgetExceeded && (
                  <Badge variant="destructive" className="px-1.5 py-0 text-[10px] font-medium">
                    Limit reached · Invalid
                  </Badge>
                )}
              </div>
              {budgetSpent > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 gap-1 px-2 text-xs text-tertiary hover:text-foreground"
                  onClick={() => resetCredentialBudget(credential)}
                  disabled={resetting}
                  title="Reset spent counter and re-enable credential"
                >
                  {resetting ? <LoaderCircle className="size-3 animate-spin" /> : <RefreshCw className="size-3" />}
                  Reset
                </Button>
              )}
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className={cn(
                  "h-full transition-all",
                  budgetExceeded
                    ? "bg-destructive"
                    : budgetPct >= 80
                      ? "bg-amber-500"
                      : "bg-primary",
                )}
                style={{ width: `${budgetPct}%` }}
              />
            </div>
          </div>
        )}
      </div>
    );
  };
  const testModel = async (id: string) => {
    setTestingId(id);
    try {
      const result = await modelsApi.test(id);
      setTestResult((prev) => ({
        ...prev,
        [id]: result.success ? "success" : "error",
      }));
      result.success
        ? notifySuccess("Model test passed")
        : notifyError(
            "Model test failed",
            "The provider did not return a successful response.",
          );
    } catch {
      setTestResult((prev) => ({ ...prev, [id]: "error" }));
      notifyError("Model test failed", "Could not reach the provider.");
    }
    setTestingId(null);
  };

  if (loading)
    return (
      <div className="flex justify-center p-12">
        <LoaderCircle className="size-5 animate-spin text-tertiary" />
      </div>
    );
  if (!provider)
    return (
      <div className="p-6">
        <Alert variant="destructive">
          <AlertDescription>Provider not found.</AlertDescription>
        </Alert>
      </div>
    );

  return (
    <div className="page-shell space-y-6">
      <header className="flex min-w-0 items-center gap-2 border-b border-border pb-4 sm:gap-3">
        <Button variant="outline" size="sm" className="shrink-0" render={<a href={pathForPage("dashboard")} />} nativeButton={false} onClick={(event) => {
          if (!shouldHandleLinkClick(event)) return;
          event.preventDefault();
          onBack();
        }} aria-label="Back to providers">
          <ArrowLeft className="size-4" />
          <span className="hidden sm:inline">Back</span>
        </Button>
        <h1 className="page-title min-w-0 flex-1 truncate">{name || provider.name}</h1>
        <div className="flex shrink-0 gap-1.5 sm:gap-2">
          <Button variant="ghost" size="sm" className="px-2 sm:px-2.5" onClick={discard} disabled={saving} aria-label="Discard changes">
            <CloseLine className="size-4 sm:hidden" />
            <span className="hidden sm:inline">Discard</span>
          </Button>
          <Button size="sm" className="px-2 sm:px-2.5" onClick={save} disabled={saving} aria-label="Save changes">
            {saving ? <LoaderCircle className="size-4 animate-spin" /> : <Check className="size-4 sm:hidden" />}
            <span className="hidden sm:inline">{saving ? "Saving..." : "Save changes"}</span>
          </Button>
        </div>
      </header>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {success && <Alert><Check className="size-4" /><AlertDescription>{success}</AlertDescription></Alert>}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <CardTitle>Provider</CardTitle>
          <label className="flex shrink-0 cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            {provider.is_active ? "Enabled" : "Disabled"}
            <Switch
              checked={Boolean(provider.is_active)}
              onCheckedChange={() => void toggleProvider()}
              disabled={togglingProvider}
              aria-label={provider.is_active ? "Disable provider" : "Enable provider"}
            />
          </label>
        </CardHeader>
        <CardContent className="space-y-5">
          <AvatarUpload value={avatar} sources={provider.avatar_sources} name={name} onChange={setAvatar} label="Provider avatar" onError={(message) => notifyError("Invalid avatar", message)} />
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2"><Label htmlFor="provider-name">Provider name</Label><Input id="provider-name" value={name} onChange={(e) => setName(e.target.value)} /></div>
            <div className="space-y-2"><Label htmlFor="provider-url">Base URL</Label><Input id="provider-url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} /></div>
          </div>
        </CardContent>
      </Card>

      <Tabs
        tabs={[
          { id: "models", label: `Models (${list.length})` },
          { id: "credentials", label: "Credentials" },
          { id: "billing", label: "Billing & Plans" },
          { id: "headers", label: `Headers${headerCount ? ` (${headerCount})` : ""}` },
        ]}
        active={activeTab}
        onChange={setActiveTab}
        ariaLabel="Provider sections"
        className="overflow-x-auto"
      />

      {activeTab === "credentials" && <>
      {(routableCredentials.length > 1 || provider.protocol === "codex" || provider.protocol === "antigravity") && <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3"><div><CardTitle>Connection</CardTitle><p className="mt-1 text-sm text-tertiary">Routing and account status.</p></div><div className="flex flex-wrap justify-end gap-2">
            {(provider.protocol === "codex" || provider.protocol === "antigravity") && <>
              <Button variant="outline" onClick={addOAuthAccount} disabled={credentialAction}><LoginIcon className="size-4" />{credentialAction ? "Connecting..." : "Connect account"}</Button>
              {credentials.some((credential) => (credential.kind === "codex" || credential.kind === "antigravity") && (credential.account_id || credential.email)) && <Button variant="outline" onClick={() => setLogoutOpen(true)} disabled={authAction !== null}><LogoutIcon className="size-4" />Log out</Button>}
            </>}
          </div></CardHeader>
        <CardContent className="space-y-5">
          {routableCredentials.length > 1 && (
            <div className="space-y-2">
              <Label>Credential routing</Label>
              <div className="grid gap-3 md:grid-cols-2">
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="outline"
                        className="w-full justify-between"
                        disabled={
                          routingSaving || routableCredentials.length === 0
                        }
                      />
                    }
                  >
                    {provider.credential_mode === "round_robin"
                      ? "Round robin"
                      : provider.credential_mode === "sticky"
                        ? "Sticky (preserve cache)"
                        : provider.credential_mode === "failover"
                          ? "Failover"
                          : "Fixed credential"}
                    <ChevronDown className="size-4 text-tertiary" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent className="min-w-[var(--anchor-width)]">
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>Routing strategy</DropdownMenuLabel>
                      <DropdownMenuRadioGroup
                        value={provider.credential_mode ?? "fixed"}
                        onValueChange={(value) =>
                          setCredentialMode(value as "fixed" | "sticky" | "round_robin" | "failover")
                        }
                      >
                        <DropdownMenuRadioItem value="fixed">
                          Fixed credential
                        </DropdownMenuRadioItem>
                        <DropdownMenuRadioItem
                          value="sticky"
                          disabled={routableCredentials.length < 2}
                        >
                          Sticky (preserve cache)
                        </DropdownMenuRadioItem>
                        <DropdownMenuRadioItem
                          value="failover"
                          disabled={routableCredentials.length < 2}
                        >
                          Failover (on error)
                        </DropdownMenuRadioItem>
                        <DropdownMenuRadioItem
                          value="round_robin"
                          disabled={routableCredentials.length < 2}
                        >
                          Round robin
                        </DropdownMenuRadioItem>
                      </DropdownMenuRadioGroup>
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="outline"
                        className="w-full justify-between"
                        disabled={
                          routingSaving ||
                          provider.credential_mode === "round_robin" ||
                          routableCredentials.length === 0
                        }
                      />
                    }
                  >
                    <span className="truncate">
                      {routableCredentials.find(
                        (credential) =>
                          credential.id === provider.fixed_credential_id,
                      )?.label ??
                        routableCredentials[0]?.label ??
                        "No credential"}
                    </span>
                    <ChevronDown className="size-4 text-tertiary" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent className="min-w-[var(--anchor-width)]">
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>Fixed credential</DropdownMenuLabel>
                      <DropdownMenuRadioGroup
                        value={
                          provider.fixed_credential_id ??
                          routableCredentials[0]?.id ??
                          ""
                        }
                        onValueChange={(value) =>
                          setCredentialMode(
                            provider.credential_mode === "sticky" || provider.credential_mode === "failover"
                              ? provider.credential_mode
                              : "fixed",
                            value,
                          )
                        }
                      >
                        {routableCredentials.map((credential) => (
                          <DropdownMenuRadioItem
                            key={credential.id}
                            value={credential.id}
                          >
                            <span className="min-w-0">
                              <span className="block truncate">
                                {credential.label}
                              </span>
                              <span className="block truncate font-mono text-[10px] text-tertiary">
                                {credential.email ||
                                  credential.account_id ||
                                  credential.masked_secret ||
                                  credential.id}
                              </span>
                            </span>
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              <p className="text-xs text-tertiary">
                {provider.credential_mode === "round_robin"
                  ? `Requests rotate across ${routableCredentials.length} active credentials, selecting the least recently used.`
                  : provider.credential_mode === "sticky"
                    ? `Sticks to the primary credential to preserve prompt cache, switching to the next active credential only when it hits its budget limit, is disabled, or enters cooldown. ${routableCredentials.length} active credentials available.`
                    : provider.credential_mode === "failover"
                      ? `Uses the selected credential until it fails, then fails over to the next active credential. ${routableCredentials.length} active credentials available.`
                      : "Every request uses the selected credential. If it becomes unavailable, the backend falls back to another active credential."}
              </p>
            </div>
          )}
          {(provider.protocol === "codex" || provider.protocol === "antigravity") && (
            <div className="space-y-2">
              <Label>Connected accounts</Label>
              <div className="space-y-2 rounded-lg border border-border bg-background/60 p-3 text-sm">
                {credentials.filter(
                  (credential) =>
                    (credential.kind === "codex" ||
                      credential.kind === "antigravity") &&
                    (credential.account_id || credential.email),
                ).length > 0 ? (
                  credentials
                    .filter(
                      (credential) =>
                        (credential.kind === "codex" ||
                          credential.kind === "antigravity") &&
                        (credential.account_id || credential.email),
                    )
                    .map((credential) => (
                      <div
                        key={credential.id}
                        className="flex items-center justify-between gap-3"
                      >
                        <span>{credential.label}</span>
                        <span className="font-mono text-xs text-tertiary">
                          {credential.kind === "antigravity"
                            ? credential.id
                            : credential.account_id || credential.project_id}
                        </span>
                      </div>
                    ))
                ) : (
                  <span className="text-tertiary">
                    No account connected
                  </span>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>}

      {provider.protocol !== "codex" && provider.protocol !== "antigravity" && <Card id="provider-credentials">
        <CardHeader><CardTitle>Credentials</CardTitle><p className="text-sm text-tertiary">Manage encrypted credentials and access tokens.</p></CardHeader>
        <CardContent className="space-y-3">
          {provider.protocol === "deveco" ? (
            <div className="space-y-3">
              <p className="text-xs text-tertiary">Sign in with a Huawei China-site account. The callback must reach the Saturn server on localhost.</p>
              {credentials.filter((credential) => credential.kind === "deveco").map((credential) => renderCredentialRow(credential, "Huawei account"))}
              <Button onClick={connectDeveco} disabled={credentialAction}>{credentialAction ? "Waiting for Huawei login..." : "Sign in with Huawei"}</Button>
            </div>
          ) : provider.protocol === "deepai" ? (
            <div className="space-y-3 rounded-lg border border-border bg-background/60 p-3">
              <div>
                <Label>DeepAI Code account</Label>
                <p className="mt-1 text-xs text-tertiary">Sign in through DeepAI in your browser. SaturnRouter exchanges the one-time callback code and stores the API key encrypted.</p>
              </div>
              <div className="space-y-2">
                {credentials.filter((credential) => credential.kind === "api_key").map((credential) => renderCredentialRow(credential, "DeepAI Code account"))}
                {!credentials.some((credential) => credential.kind === "api_key" && credential.masked_secret) && <div className="text-xs text-tertiary">No DeepAI account connected.</div>}
              </div>
              <Button onClick={addOAuthAccount} disabled={credentialAction}>
                {credentialAction ? <LoaderCircle className="size-4 animate-spin" /> : <LoginIcon className="size-4" />}
                {credentials.some((credential) => credential.kind === "api_key" && credential.masked_secret) ? "Connect another account" : "Sign in with DeepAI Code"}
              </Button>
            </div>
          ) : provider.protocol === "openfree" ? (
            <div className="space-y-3 rounded-lg border border-border bg-background/60 p-3">
              <div>
                <Label htmlFor="openfree-detail-api-key">OpenCode Zen API key (required)</Label>
                <p className="mt-1 text-xs text-tertiary">
                  {credentials.find((credential) => credential.kind === "openfree")?.masked_secret
                    ? `Saved encrypted (${credentials.find((credential) => credential.kind === "openfree")?.masked_secret}). Enter a new key to replace it.`
                    : "No OpenCode Zen API key is saved. Add one before using this provider."}
                </p>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="openfree-detail-api-key"
                  type="password"
                  autoComplete="new-password"
                  value={openfreeApiKey}
                  onChange={(event) => setOpenfreeApiKey(event.target.value)}
                  placeholder="Paste your OpenCode Zen API key"
                  className="sm:max-w-lg"
                  required
                />
                <Button onClick={saveOpenfreeApiKey} disabled={savingOpenfreeApiKey || !openfreeApiKey.trim()}>
                  {savingOpenfreeApiKey ? <LoaderCircle className="size-4 animate-spin" /> : <LoginIcon className="size-4" />}
                  {savingOpenfreeApiKey ? "Signing in..." : "Save key and sign in"}
                </Button>
              </div>
              <p className="text-xs text-tertiary">
                SaturnRouter stores this required key encrypted and passes it to the OpenCode CLI for requests. If <code>expect</code> is installed on the SaturnRouter host, the button also runs <code>opencode auth login opencode --method key</code> and saves the login in an app-managed OpenCode profile.
              </p>
            </div>
          ) : provider.protocol === "chatgpt" ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <Label>ChatGPT cookie credentials</Label>
                  <p className="text-xs text-tertiary">Netscape cookies.txt files are validated and stored encrypted. Cookie contents are never displayed.</p>
                </div>
                <Button variant="outline" size="sm" onClick={() => setShowAddKey((value) => !value)}>
                  {showAddKey ? <CloseCircle className="size-4" /> : <Add className="size-4" />}
                  {showAddKey ? "Cancel" : "Add credential"}
                </Button>
              </div>
              <div className="space-y-2">
                {credentials.filter((credential) => credential.kind === "chatgpt").map((credential) => renderCredentialRow(credential, "credential"))}
                {!credentials.some((credential) => credential.kind === "chatgpt") && <div className="text-xs text-tertiary">No cookie credentials configured.</div>}
              </div>
              {showAddKey && <div className="grid gap-2 rounded-lg border border-dashed border-border bg-background/60 p-3 md:grid-cols-[1fr_1.5fr_auto]"><Input ref={newKeyLabelRef} placeholder="Credential label (optional)" /><Input ref={cookieFileRef} type="file" accept=".txt,text/plain" aria-label="ChatGPT cookies.txt file" /><Button onClick={uploadChatGptCookies} disabled={addingKey}>{addingKey ? <LoaderCircle className="size-4 animate-spin" /> : <><Add className="size-4" /> Upload cookies</>}</Button></div>}
            </div>
          ) : provider.protocol === "freebuff" || provider.protocol === "qwen" || provider.protocol === "atomesus" || provider.protocol === "conol" || provider.protocol === "perch" || provider.protocol === "gemini-web" || provider.protocol === "junie" || provider.protocol === "capy" ? (
            <div id="provider-credentials" className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                   <Label>{provider.protocol === "conol" ? "Conol.ai credentials" : provider.protocol === "atomesus" ? "Atomesus tokens" : provider.protocol === "qwen" ? "Qwen auth codes" : provider.protocol === "perch" ? "Perch sessions" : provider.protocol === "gemini-web" ? "Gemini Web sessions" : provider.protocol === "junie" ? "Junie credentials" : provider.protocol === "capy" ? "Capy Clerk cookies" : "Freebuff auth codes"}</Label>
                  <p className="text-xs text-tertiary">
                     {provider.protocol === "conol" ? "Account ID and cookies are stored encrypted." : provider.protocol === "perch" ? "Paste a session JSON or access token, or leave it empty to use the host's `perch login` session. Credentials are stored encrypted." : provider.protocol === "gemini-web" ? "Paste a Google Cookie header / gemini-auth.json, upload cookies.txt, or leave empty for anonymous access. Credentials are stored encrypted." : provider.protocol === "junie" ? "Paste a JetBrains refresh token (or a JWT id_token). Tokens are stored encrypted and refreshed automatically." : provider.protocol === "capy" ? "Paste the __client Clerk cookie. JWTs are minted on demand, threads are deleted after each request, and only zero-price ad models are routed." : "Tokens are stored encrypted and rotated according to the selected routing strategy."}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowAddKey((value) => !value)}
                >
                  {showAddKey ? <CloseCircle className="size-4" /> : <Add className="size-4" />}
                  {showAddKey ? "Cancel" : provider.protocol === "conol" || provider.protocol === "perch" || provider.protocol === "gemini-web" || provider.protocol === "junie" || provider.protocol === "capy" ? "Add credential" : "Add auth code"}
                </Button>
              </div>
              <div className="space-y-2">
                {credentials.filter((credential) => credential.kind === "freebuff" || credential.kind === "qwen" || credential.kind === "atomesus" || credential.kind === "conol" || credential.kind === "perch" || credential.kind === "gemini-web" || credential.kind === "junie" || credential.kind === "capy").map((credential) => renderCredentialRow(credential, provider.protocol === "conol" || provider.protocol === "junie" || provider.protocol === "capy" ? "credential" : provider.protocol === "perch" || provider.protocol === "gemini-web" ? "session" : "auth code"))}
                {!credentials.some((credential) => credential.kind === "freebuff" || credential.kind === "qwen" || credential.kind === "atomesus" || credential.kind === "conol" || credential.kind === "perch" || credential.kind === "gemini-web" || credential.kind === "junie" || credential.kind === "capy") && (
                  <div className="text-xs text-tertiary">{provider.protocol === "conol" ? "No Conol credentials configured." : provider.protocol === "perch" ? "No Perch credentials configured." : provider.protocol === "gemini-web" ? "No Gemini Web credentials configured." : provider.protocol === "junie" ? "No Junie credentials configured." : provider.protocol === "capy" ? "No Capy credentials configured." : "No auth codes configured."}</div>
                )}
              </div>
              {showAddKey && (
                <div className="space-y-2 rounded-lg border border-dashed border-border bg-background/60 p-3">
                  <div className="grid gap-2 md:grid-cols-[1fr_1.5fr_auto]">
                    <Input ref={newKeyLabelRef} placeholder={provider.protocol === "conol" || provider.protocol === "perch" || provider.protocol === "gemini-web" || provider.protocol === "junie" || provider.protocol === "capy" ? "Credential label" : "Auth code label"} />
                    {provider.protocol === "conol" && <Input ref={newAccountIdRef} placeholder="Conol account_id" />}
                    <Input ref={newAuthCodeRef} type="password" placeholder={provider.protocol === "conol" ? "Paste complete Cookie header (hidden)" : provider.protocol === "perch" ? "Paste session JSON or access token (optional)" : provider.protocol === "gemini-web" ? "Paste Cookie header / gemini-auth.json (optional)" : provider.protocol === "atomesus" ? "Paste Atomesus bearer token" : provider.protocol === "qwen" ? "Paste Qwen auth token" : provider.protocol === "junie" ? "Paste Junie refresh token / id_token" : provider.protocol === "capy" ? "Paste __client Clerk cookie" : "Paste Freebuff auth code"} />
                    <Button onClick={addFreebuffAuthCode} disabled={addingKey}>
                      {addingKey ? <LoaderCircle className="size-4 animate-spin" /> : <Add className="size-4" />}
                      {provider.protocol === "conol" || provider.protocol === "perch" || provider.protocol === "gemini-web" || provider.protocol === "junie" || provider.protocol === "capy" ? "Add credential" : "Add code"}
                    </Button>
                  </div>
                  {provider.protocol === "gemini-web" && (
                    <div className="grid gap-2 border-t border-border/60 pt-2 md:grid-cols-[1fr_auto]">
                      <Input ref={cookieFileRef} type="file" accept=".txt,text/plain" aria-label="Gemini Web cookies.txt file" />
                      <Button variant="outline" onClick={uploadChatGptCookies} disabled={addingKey}>
                        {addingKey ? <LoaderCircle className="size-4 animate-spin" /> : <><Add className="size-4" /> Upload cookies.txt</>}
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <Label>API keys</Label>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowAddKey((value) => !value)}
                >
                  {showAddKey ? (
                    <CloseCircle className="size-4" />
                  ) : (
                    <Add className="size-4" />
                  )}
                  {showAddKey ? "Cancel" : "Add key"}
                </Button>
              </div>
              <div className="space-y-2">
                {credentials.filter(
                  (credential) => credential.kind === "api_key",
                ).length ? (
                  credentials
                    .filter((credential) => credential.kind === "api_key")
                    .map((credential) => renderCredentialRow(credential, "API key"))
                ) : (
                  <div className="text-xs text-tertiary">
                    No API keys configured.
                  </div>
                )}
              </div>
              {showAddKey && (
                <div className="space-y-2 rounded-lg border border-dashed border-border bg-background/60 p-3">
                  <div className="grid gap-2 md:grid-cols-[1fr_1.5fr_auto]">
                    <Input ref={newKeyLabelRef} placeholder="Key label" />
                    <Input
                      ref={newKeySecretRef}
                      type="password"
                      placeholder="sk-..."
                    />
                    <Button onClick={addApiKey} disabled={addingKey}>
                      {addingKey ? (
                        <LoaderCircle className="size-4 animate-spin" />
                      ) : (
                        <>
                          <Add className="size-4" />
                          Add key
                        </>
                      )}
                    </Button>
                  </div>
                  {isStandardApi && (
                    <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2 text-xs">
                      <span className="text-tertiary">Optional spend limit (USD):</span>
                      <div className="relative">
                        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-tertiary">$</span>
                        <Input
                          type="number"
                          min="0"
                          step="0.01"
                          value={newKeyBudgetLimit}
                          onChange={(event) => setNewKeyBudgetLimit(event.target.value)}
                          placeholder="Unlimited"
                          aria-label="New key budget limit USD"
                          className="h-8 w-32 pl-6 font-mono text-xs"
                        />
                      </div>
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={<Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs" />}
                        >
                          {newKeyBudgetPeriod === "onetime" ? "One-time" : "Monthly"}
                          <ChevronDown className="size-3.5 text-tertiary" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent>
                          <DropdownMenuRadioGroup
                            value={newKeyBudgetPeriod}
                            onValueChange={(value) => setNewKeyBudgetPeriod(value as "onetime" | "monthly")}
                          >
                            <DropdownMenuRadioItem value="monthly">Monthly (resets 1st of month)</DropdownMenuRadioItem>
                            <DropdownMenuRadioItem value="onetime">One-time (until changed/reset)</DropdownMenuRadioItem>
                          </DropdownMenuRadioGroup>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>}

      </>}
      {activeTab === "models" && <>
      <Card variant="plain" className="overflow-hidden p-0 gap-0">
        <CardHeader className="flex flex-row items-center justify-between py-(--card-spacing)">
          <CardTitle>
            Models{" "}
            <span className="text-tertiary">({list.length})</span>
          </CardTitle>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <div className="relative min-w-0 flex-1 sm:flex-none">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input aria-label="Search models" placeholder="Search models" className="w-full pl-9 pr-9 sm:w-72 lg:w-96" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} />
              <DropdownMenu open={filterOpen} onOpenChange={setFilterOpen}>
                <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" className={`absolute right-1 top-1/2 -translate-y-1/2 ${activeFilterCount ? "text-foreground" : "text-tertiary"}`} aria-label="Filter models" title="Filter models" />}>
                  <Filter className="size-4" />
                  {activeFilterCount > 0 && <span className="absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full bg-primary font-mono text-[10px] text-primary-foreground">{activeFilterCount}</span>}
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>Filter models</DropdownMenuLabel>
                    {([['free', 'Free'], ['active', 'Active'], ['manual', 'Manual'], ['synced', 'Synced'], ['capabilities', 'Capabilities present']] as const).map(([key, label]) => <DropdownMenuCheckboxItem key={key} checked={modelFilters[key]} onCheckedChange={(checked) => setModelFilters((current) => ({ ...current, [key]: checked === true }))}>{label}</DropdownMenuCheckboxItem>)}
                  </DropdownMenuGroup>
                  {contextBounds.max > contextBounds.min && <div className="space-y-3 px-2 py-2"><p className="text-xs font-normal">Context window</p><label className="block text-xs text-tertiary">Min: {formatTokenLimit(minContext ?? contextBounds.min)}<input aria-label="Minimum context window" type="range" min={contextBounds.min} max={contextBounds.max} value={minContext ?? contextBounds.min} onChange={(event) => setMinContext(Number(event.target.value) === contextBounds.min ? null : Number(event.target.value))} className="mt-1 w-full accent-primary" /></label><label className="block text-xs text-tertiary">Max: {formatTokenLimit(maxContext ?? contextBounds.max)}<input aria-label="Maximum context window" type="range" min={contextBounds.min} max={contextBounds.max} value={maxContext ?? contextBounds.max} onChange={(event) => setMaxContext(Number(event.target.value) === contextBounds.max ? null : Number(event.target.value))} className="mt-1 w-full accent-primary" /></label></div>}
                  {activeFilterCount > 0 && <Button variant="ghost" size="sm" className="mt-1 w-full" onClick={clearFilters}>Clear filters</Button>}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            {list.length > 0 && <Tooltip><TooltipTrigger render={<Button variant="destructive" size="icon" aria-label="Delete all models" title="Delete all models" onClick={() => setClearOpen(true)} />}><Trash2 className="size-4" /></TooltipTrigger><TooltipContent>Delete all models</TooltipContent></Tooltip>}
            <Button variant="outline" size="sm" onClick={openSync} disabled={syncing} aria-label="Sync models"><RefreshCw className={cn("size-4", syncing && "animate-spin")} /><span className="hidden sm:inline">Sync</span></Button>
            <Button variant="default" size="sm" onClick={() => setAddOpen(true)}>Add model</Button>
          </div>
        </CardHeader>
        {filteredList.length === 0 ? (
          <div className="m-4 rounded-xl border border-dashed border-border bg-background/60 py-10 text-center text-sm text-tertiary">
            {list.length === 0
              ? "No models found. Sync the provider or add one manually."
              : activeFilterCount > 0
                ? "No models match the current search and filters."
                : "No models match your search."}
          </div>
        ) : (
          <>
            <div className="space-y-3 p-3 md:hidden">
              {filteredList.map((model) => {
                const fullId = modelPublicId({ ...model, provider_name: provider.name });
                const canTest = true;
                return <div key={model.id} className="min-w-0 rounded-lg border border-border bg-card p-3">
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <div className="min-w-0"><p className="break-all font-mono text-xs">{fullId}</p><div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"><p className="min-w-0 truncate text-sm font-normal">{model.display_name || "Unnamed model"}</p><ModelCapabilityBadges capabilities={model.capabilities} contextWindow={model.context_window} modelType={model.model_type} /></div></div>
                    <Badge variant={model.is_manual ? "outline" : "secondary"}>{model.is_manual ? "Manual" : "Synced"}</Badge>
                  </div>
                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-3">
                    {provider.protocol === "qwen" && model.is_active === 0 && !model.is_manual ? <Badge variant="outline">Not supported</Badge> : <label className="flex items-center gap-2 text-xs text-tertiary"><Switch checked={model.is_active === 1} aria-label={`${modelDisplayId(model)} active`} onCheckedChange={async () => { const updated = await modelsApi.toggle(model.id); invalidateModels(providerId); setList((items) => items.map((item) => item.id === model.id ? { ...item, is_active: updated.is_active } : item)); }} />Active</label>}
                    <div className="flex gap-1">
                      <Button size="icon" variant="ghost" aria-label={`Copy ${modelDisplayId(model)}`} onClick={() => copy(fullId)}><Copy className="size-4" /></Button>
                      {canTest && <Button size="icon" variant="ghost" aria-label={`Test ${modelDisplayId(model)}`} onClick={() => testModel(model.id)} disabled={testingId === model.id}>{testingId === model.id ? <LoaderCircle className="size-4 animate-spin" /> : <PlayCircleLine className="size-4" />}</Button>}
                      <Button size="icon" variant="ghost" aria-label={`Edit ${modelDisplayId(model)}`} onClick={() => setEditTarget(model)}><Pencil className="size-4" /></Button>
                      <Button size="icon" variant="ghost" className="text-destructive" aria-label={`Delete ${modelDisplayId(model)}`} onClick={() => setDeleteTarget(model)}><Trash2 className="size-4" /></Button>
                    </div>
                  </div>
                </div>;
              })}
            </div>
            <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Public ID</TableHead>
                <TableHead>Display name</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-28">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredList.map((model) => (
                <TableRow key={model.id}>
                  <TableCell>
                    <div className="group flex items-center gap-1 font-mono text-xs">
                      <span>
                        {modelPublicId({ ...model, provider_name: provider.name })}
                      </span>
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              size="icon"
                              variant="ghost"
                              className="size-6 opacity-0 group-hover:opacity-100"
                              onClick={() =>
                                copy(
                                  modelPublicId({ ...model, provider_name: provider.name }),
                                )
                              }
                            />
                          }
                        >
                          <Copy className="size-3" />
                        </TooltipTrigger>
                        <TooltipContent>Copy model ID</TooltipContent>
                      </Tooltip>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="min-w-0 truncate">
                        {model.display_name || (
                          <span className="text-tertiary">—</span>
                        )}
                      </span>
                      <ModelCapabilityBadges capabilities={model.capabilities} contextWindow={model.context_window} modelType={model.model_type} />
                      {model.effective_billing_type === "subscription" && (
                        <Badge variant="outline" className="border-purple-500/20 bg-purple-500/10 text-purple-600 dark:text-purple-300 text-[10px] font-normal">
                          Subscription
                        </Badge>
                      )}
                      {model.effective_billing_type === "free" && (
                        <Badge variant="outline" className="border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 text-[10px] font-normal">
                          Free
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    {model.is_manual ? (
                      <Badge variant="outline"><Pencil className="size-3" />Added manually</Badge>
                    ) : (
                      <Badge variant="secondary"><RefreshCw className="size-3" />Synced</Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    {provider.protocol === "qwen" && model.is_active === 0 && !model.is_manual ? (
                      <Badge variant="outline" className="text-tertiary">Not supported</Badge>
                    ) : (
                      <Switch
                        checked={model.is_active === 1}
                        onCheckedChange={async () => {
                          const updated = await modelsApi.toggle(model.id);
                          invalidateModels(providerId);
                          queryCache.invalidate(queryKeys.modelsByProvider(providerId));
                          setList((items) =>
                            items.map((item) =>
                              item.id === model.id
                                ? { ...item, is_active: updated.is_active }
                                : item,
                            ),
                          );
                        }}
                      />
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-center gap-1">
                      {testResult[model.id] === "success" ? (
                        <span className="flex size-7 items-center justify-center">
                          <Check className="block size-5 text-success" />
                        </span>
                      ) : testResult[model.id] === "error" ? (
                        <span className="flex size-7 items-center justify-center">
                          <CloseLine className="block size-5 text-destructive" />
                        </span>
                      ) : (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                size="icon"
                                variant="ghost"
                                className="size-7"
                                onClick={() => testModel(model.id)}
                                disabled={testingId === model.id}
                              />
                            }
                          >
                            {testingId === model.id ? (
                              <LoaderCircle className="size-5 animate-spin" />
                            ) : (
                              <PlayCircleLine className="size-5" />
                            )}
                          </TooltipTrigger>
                          <TooltipContent>Test</TooltipContent>
                        </Tooltip>
                      )}
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              size="icon"
                              variant="ghost"
                              className="size-7"
                              onClick={() => setEditTarget(model)}
                            />
                          }
                        >
                          <Pencil className="size-5" />
                        </TooltipTrigger>
                        <TooltipContent>Edit</TooltipContent>
                      </Tooltip>
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              size="icon"
                              variant="ghost"
                              className="size-7 text-destructive"
                              onClick={() => setDeleteTarget(model)}
                            />
                          }
                        >
                          <Trash2 className="size-5" />
                        </TooltipTrigger>
                        <TooltipContent>Delete</TooltipContent>
                      </Tooltip>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            </Table>
          </>
        )}
      </Card>
      </>}
      {activeTab === "billing" && (
        <Card className="overflow-hidden border border-border shadow-none">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle>Billing & Quota Mode</CardTitle>
                <p className="mt-1 text-sm text-tertiary">
                  Configure how token usage and costs are accounted for this provider and its models.
                </p>
              </div>
              <Badge
                variant="outline"
                className={cn(
                  "font-normal text-xs px-2.5 py-1",
                  billingType === "subscription"
                    ? "border-purple-500/30 bg-purple-500/10 text-purple-700 dark:text-purple-300"
                    : billingType === "free"
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : "border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300",
                )}
              >
                {billingType === "subscription" ? "Subscription Active" : billingType === "free" ? "Free Tier Active" : "Pay-As-You-Go Active"}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid gap-4 md:grid-cols-3">
              {/* Subscription Option */}
              <button
                type="button"
                onClick={() => setBillingType("subscription")}
                className={cn(
                  "relative flex flex-col justify-between rounded-xl border p-4 text-left transition-all cursor-pointer",
                  billingType === "subscription"
                    ? "border-purple-500 bg-purple-500/[0.07] ring-1 ring-purple-500 shadow-sm"
                    : "border-border bg-card/60 hover:border-border-strong hover:bg-card",
                )}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="flex size-8 items-center justify-center rounded-lg bg-purple-500/15 text-purple-600 dark:text-purple-400">
                        <RiVipCrownLine className="size-4" />
                      </div>
                      <span className="font-normal text-sm text-foreground">Subscription</span>
                    </div>
                    <span className="rounded-full bg-purple-500/15 px-2 py-0.5 text-[10px] font-normal text-purple-700 dark:text-purple-300">
                      $0 direct
                    </span>
                  </div>
                  <p className="mt-3 text-xs text-muted-foreground leading-relaxed">
                    Designed for flat-rate subscriptions, fixed quotas, and included accounts (e.g. PerchAI, Deepcode, Codex, Antigravity, ChatGPT Team/Plus).
                  </p>
                </div>
                <div className="mt-4 space-y-1.5 border-t border-border/50 pt-3 text-[11px] text-tertiary">
                  <div className="flex items-center gap-1.5">
                    <Check className="size-3 text-purple-500" />
                    <span>No per-token API charges</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Check className="size-3 text-purple-500" />
                    <span>LiteLLM pricing disabled</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Check className="size-3 text-purple-500" />
                    <span>Tracked in Subscription volume</span>
                  </div>
                </div>
              </button>

              {/* Pay-As-You-Go Option */}
              <button
                type="button"
                onClick={() => setBillingType("pay_as_you_go")}
                className={cn(
                  "relative flex flex-col justify-between rounded-xl border p-4 text-left transition-all cursor-pointer",
                  billingType === "pay_as_you_go"
                    ? "border-blue-500 bg-blue-500/[0.07] ring-1 ring-blue-500 shadow-sm"
                    : "border-border bg-card/60 hover:border-border-strong hover:bg-card",
                )}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="flex size-8 items-center justify-center rounded-lg bg-blue-500/15 text-blue-600 dark:text-blue-400">
                        <RiCoinsLine className="size-4" />
                      </div>
                      <span className="font-normal text-sm text-foreground">Pay-As-You-Go</span>
                    </div>
                    <span className="rounded-full bg-blue-500/15 px-2 py-0.5 text-[10px] font-normal text-blue-700 dark:text-blue-300">
                      Per-token
                    </span>
                  </div>
                  <p className="mt-3 text-xs text-muted-foreground leading-relaxed">
                    For commercial APIs billed strictly on consumption (e.g. direct OpenAI, Anthropic, OpenRouter, Groq, Mistral, Together).
                  </p>
                </div>
                <div className="mt-4 space-y-1.5 border-t border-border/50 pt-3 text-[11px] text-tertiary">
                  <div className="flex items-center gap-1.5">
                    <Check className="size-3 text-blue-500" />
                    <span>LiteLLM catalog rates active</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Check className="size-3 text-blue-500" />
                    <span>Custom tiered pricing supported</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Check className="size-3 text-blue-500" />
                    <span>Calculates USD ($) spend</span>
                  </div>
                </div>
              </button>

              {/* Free Option */}
              <button
                type="button"
                onClick={() => setBillingType("free")}
                className={cn(
                  "relative flex flex-col justify-between rounded-xl border p-4 text-left transition-all cursor-pointer",
                  billingType === "free"
                    ? "border-emerald-500 bg-emerald-500/[0.07] ring-1 ring-emerald-500 shadow-sm"
                    : "border-border bg-card/60 hover:border-border-strong hover:bg-card",
                )}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="flex size-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                        <Check className="size-4" />
                      </div>
                      <span className="font-normal text-sm text-foreground">Free Tier</span>
                    </div>
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-normal text-emerald-700 dark:text-emerald-300">
                      100% Free
                    </span>
                  </div>
                  <p className="mt-3 text-xs text-muted-foreground leading-relaxed">
                    For complimentary community models or local inference endpoints (e.g. OpenFREE, Ollama, vLLM, LM Studio).
                  </p>
                </div>
                <div className="mt-4 space-y-1.5 border-t border-border/50 pt-3 text-[11px] text-tertiary">
                  <div className="flex items-center gap-1.5">
                    <Check className="size-3 text-emerald-500" />
                    <span>Zero cost calculation ($0.00)</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Check className="size-3 text-emerald-500" />
                    <span>Pricing lookups disabled</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Check className="size-3 text-emerald-500" />
                    <span>Free community tag</span>
                  </div>
                </div>
              </button>
            </div>

            {/* Explanatory summary footer */}
            <div className="rounded-xl border border-border/70 bg-muted/20 p-4 text-xs text-muted-foreground space-y-1.5">
              <div className="font-normal text-foreground">How this affects models under {provider.name}:</div>
              <p>
                Models set to <span className="font-mono text-foreground font-normal">Inherit</span> will automatically adopt this billing mode. You can still customize or override individual models to have their own billing behavior in the Model Settings modal.
              </p>
              <p className="text-[11px] text-tertiary pt-1">
                Click <strong>Save changes</strong> in the top header to apply this mode.
              </p>
            </div>
          </CardContent>
        </Card>
      )}
      {activeTab === "headers" && <Card>
        <CardHeader><CardTitle>Custom headers</CardTitle><p className="text-sm text-tertiary">Headers sent with requests to this provider. Authentication and protocol headers stay managed separately.</p></CardHeader>
        <CardContent className="space-y-4">
          {requiresOpenCodeSession && <div className="grid gap-2 rounded-lg border border-border bg-background/60 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto]"><div className="flex items-center rounded-lg border border-border bg-background px-3 text-sm font-mono text-foreground">x-opencode-session</div><div className="flex min-h-9 items-center rounded-lg border border-border bg-surface px-3 text-sm text-tertiary">Generated automatically per conversation</div><Badge variant="secondary" className="min-h-9 justify-center">Required</Badge><div className="flex items-center rounded-lg border border-border bg-background px-3 text-sm font-mono text-foreground">X-Session-ID</div><div className="flex min-h-9 items-center rounded-lg border border-border bg-surface px-3 text-sm text-tertiary">Same session ID, sent automatically</div><Badge variant="secondary" className="min-h-9 justify-center">Required</Badge><p className="text-xs text-tertiary sm:col-span-3">Sent automatically to OpenCode. These protected headers cannot be edited or removed.</p></div>}
          {customHeaderRows.map((row) => <div key={row.id} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto]"><Input aria-label="Header name" placeholder="Header name" autoComplete="off" value={row.name} onChange={(event) => setCustomHeaderRows((rows) => rows.map((item) => item.id === row.id ? { ...item, name: event.target.value } : item))} /><Input aria-label="Header value" placeholder="Value" autoComplete="new-password" value={row.value} onChange={(event) => setCustomHeaderRows((rows) => rows.map((item) => item.id === row.id ? { ...item, value: event.target.value } : item))} /><Button type="button" variant="ghost" size="icon" aria-label={`Remove ${row.name || "header"}`} onClick={() => setCustomHeaderRows((rows) => rows.filter((item) => item.id !== row.id))}><Trash2 className="size-4" /></Button></div>)}
          {!customHeaderRows.length && <div className="rounded-xl border border-dashed border-border bg-background/60 py-10 text-center"><p className="text-sm font-normal text-foreground">No custom headers</p><p className="mt-1 text-xs text-tertiary">Add headers required by this provider's gateway.</p></div>}
          <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-tertiary">Values are encrypted at rest. Authorization/protocol headers are managed separately. OpenCode receives a stable session ID per conversation.</p><Button type="button" variant="outline" onClick={addCustomHeader}><Add className="size-4" />Add header</Button></div>
        </CardContent>
      </Card>}
      <SyncModelsModal
        open={syncOpen}
        items={syncItems}
        loading={syncing}
        onOpenChange={setSyncOpen}
        onSync={sync}
      />
      <Dialog
        open={logoutOpen}
        onOpenChange={(open) => {
          setLogoutOpen(open);
          if (!open) setLogoutCredentialId(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Log out Codex account</DialogTitle>
            <DialogDescription>
              Select the account to disconnect. Other accounts will remain
              connected.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            {credentials
              .filter(
                (credential) =>
                  (credential.kind === "codex" ||
                    credential.kind === "antigravity") &&
                  (credential.account_id || credential.email),
              )
              .map((credential) => (
                <button
                  key={credential.id}
                  type="button"
                  className={`flex w-full items-center justify-between rounded-lg border p-3 text-left text-sm transition-colors ${logoutCredentialId === credential.id ? "border-border-strong bg-accent" : "border-border hover:bg-accent"}`}
                  onClick={() => setLogoutCredentialId(credential.id)}
                >
                  <span>
                    <span className="block">{credential.label}</span>
                    <span className="font-mono text-xs text-tertiary">
                      {credential.kind === "antigravity"
                        ? credential.id
                        : credential.account_id || credential.project_id}
                    </span>
                  </span>
                  {logoutCredentialId === credential.id && (
                    <Check className="size-4" />
                  )}
                </button>
              ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLogoutOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={logoutCodex}
              disabled={!logoutCredentialId || authAction !== null}
            >
              {authAction === "logout" ? "Logging out..." : "Log out"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!manualOAuth}
        onOpenChange={(open) => {
          if (!open) cancelManualOAuth();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Complete OAuth login</DialogTitle>
            <DialogDescription>
              If the browser stopped at localhost, copy the complete URL from
              its address bar and paste it below. You can also wait for
              automatic completion.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="manual-oauth-callback">Callback URL</Label>
              {manualOAuth && (
                <a
                  href={manualOAuth.authUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs font-normal text-accent-blue underline underline-offset-4"
                >
                  Open authorization page
                </a>
              )}
            </div>
            <Textarea
              id="manual-oauth-callback"
              className="min-h-28 font-mono text-xs"
              value={callbackUrl}
              onChange={(event) => setCallbackUrl(event.target.value)}
              placeholder={manualOAuth?.protocol === "deepai" ? "http://127.0.0.1:<port>/auth-callback?code=...&state=..." : `http://localhost:1455/${manualOAuth?.protocol === "codex" ? "auth" : "antigravity"}/callback?code=...&state=...`}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={cancelManualOAuth}>
              Cancel
            </Button>
            <Button
              variant="outline"
              onClick={restartOAuth}
              disabled={completingOAuth}
            >
              Restart login
            </Button>
            <Button
              onClick={completeOAuthManually}
              disabled={completingOAuth || !callbackUrl.trim()}
            >
              {completingOAuth ? "Completing..." : "Complete login"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AddModelModal
        isOpen={addOpen}
        onClose={() => setAddOpen(false)}
        onSuccess={load}
        providerId={providerId}
        providerBillingType={provider?.billing_type}
      />
      <EditModelModal
        isOpen={!!editTarget}
        model={editTarget}
        onClose={() => setEditTarget(null)}
        onSuccess={load}
      />
      <ConfirmDialog
        open={!!deleteTarget}
        title="Delete model"
        message={`Remove ${deleteTarget ? modelDisplayId(deleteTarget) : "model"}?`}
        confirmLabel="Delete"
        onConfirm={async () => {
          if (!deleteTarget) return;
          await modelsApi.remove(deleteTarget.id);
          invalidateModels(providerId);
          setList((items) =>
            items.filter((item) => item.id !== deleteTarget.id),
          );
          setDeleteTarget(null);
        }}
        onCancel={() => setDeleteTarget(null)}
      />
      <ConfirmDialog
        open={clearOpen}
        title="Delete all models"
        message={`Remove all ${list.length} models from ${provider.name}?`}
        confirmLabel="Delete all"
        onConfirm={async () => {
          await modelsApi.deleteAll(providerId);
          invalidateModels(providerId);
          setList([]);
          setClearOpen(false);
        }}
        onCancel={() => setClearOpen(false)}
      />
    </div>
  );
}
