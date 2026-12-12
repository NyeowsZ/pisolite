"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  ArrowLeftIcon,
  ArrowPathIcon,
  ArrowRightOnRectangleIcon,
  ChartBarIcon,
  Cog6ToothIcon,
  ComputerDesktopIcon,
  KeyIcon,
  MoonIcon,
  PlusIcon,
  SignalIcon,
  SunIcon,
  UsersIcon,
} from "@heroicons/react/24/outline";
import type { OwnerRealtimeEventType, PcDto } from "@pisolite/shared";
import {
  formatPesos,
  getManilaDateRange,
  isJwtExpired,
  ownerApi,
  type OwnerLinkPcResponse,
  type OwnerRequestContext,
} from "@/lib/api-client";
import {
  buildSyncPayload,
  clearSyncedOfflineGrants,
  enqueueOfflineGrant,
  getSecretsLastSyncedAt,
  loadCachedPcSecrets,
  loadOfflineGrantQueue,
  markOfflineGrantsSynced,
  removeCachedPcSecret,
  removeQueuedOfflineGrant,
  replaceCachedPcSecrets,
  updateCachedPcLabel,
  upsertCachedPcSecret,
  type CachedPcSecret,
  type QueuedOfflineGrant,
} from "@/lib/offline-store";
import {
  detectBoundaryRefetches,
  mapRealtimeEventsToDomains,
  MutationSafetyFallback,
  OwnerRealtimeController,
  type OwnerQueryDomain,
  type RealtimeStatusSnapshot,
} from "@/lib/realtime-client";
import { AccountsView } from "./components/accounts-view";
import { LinkPcModal } from "./components/link-pc-modal";
import { LoginView } from "./components/login-view";
import { OfflineToolsView } from "./components/offline-tools-view";
import { PcControlDrawer } from "./components/pc-control-drawer";
import { PcsView } from "./components/pcs-view";
import { ReportsView, type ReportDateSelection } from "./components/reports-view";
import { SettingsView } from "./components/settings-view";
import {
  BadgePill,
  BTN_PRIMARY,
  BTN_SECONDARY,
  Spinner,
  ToastStack,
  type ToastItem,
} from "./components/ui";

const TOKEN_STORAGE_KEY = "pisolite_owner_token";
const THEME_STORAGE_KEY = "pisolite_theme";

type NavTab = "pcs" | "accounts" | "reports" | "offline" | "settings";

function resolveDateRange(selection: ReportDateSelection): {
  from: string;
  to: string;
} {
  if (selection.kind === "preset") {
    return getManilaDateRange(selection.preset);
  }
  // Treat YYYY-MM-DD bounds as Asia/Manila (UTC+8)
  const fromIso = new Date(`${selection.fromDate}T00:00:00+08:00`).toISOString();
  const toIso = new Date(`${selection.toDate}T23:59:59.999+08:00`).toISOString();
  return { from: fromIso, to: toIso };
}

function AdminConsoleInner() {
  const queryClient = useQueryClient();

  const [booted, setBooted] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [offlineBypassMode, setOfflineBypassMode] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  const [activeTab, setActiveTab] = useState<NavTab>("pcs");

  // Modals & Drawers
  const [selectedPcId, setSelectedPcId] = useState<string | null>(null);
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [offlineInitialPcId, setOfflineInitialPcId] = useState<string | null>(
    null,
  );

  // Report Filters
  const [reportDateSelection, setReportDateSelection] =
    useState<ReportDateSelection>({ kind: "preset", preset: "today" });
  const [usagePcId, setUsagePcId] = useState("");

  // Offline Local Cache State
  const [cachedSecrets, setCachedSecrets] = useState<CachedPcSecret[]>([]);
  const [secretsSyncedAt, setSecretsSyncedAt] = useState<string | null>(null);
  const [grantQueue, setGrantQueue] = useState<QueuedOfflineGrant[]>([]);
  const [syncingSecrets, setSyncingSecrets] = useState(false);
  const [syncingGrants, setSyncingGrants] = useState(false);

  // Live Realtime Broadcast Status
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeStatusSnapshot>({
    mode: "idle",
    channel: null,
    expiresAt: null,
    reason: null,
  });

  // Live 1s Clock Tick for smooth countdowns
  const [clockMs, setClockMs] = useState(() => Date.now());

  // Toasts & Realtime refs
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const logoutGuardRef = useRef(false);
  const safetyFallbackRef = useRef(new MutationSafetyFallback());
  const boundaryCooldownsRef = useRef(new Map<string, number>());
  const isRealtimeConnectedRef = useRef(false);

  const notify = useCallback(
    (tone: ToastItem["tone"], title: string, detail?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, tone, title, detail }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    [],
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Cold boot hydration
  useEffect(() => {
    const savedToken = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (savedToken && !isJwtExpired(savedToken)) {
      setToken(savedToken);
    } else if (savedToken) {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }

    setDarkMode(document.documentElement.classList.contains("dark"));
    setCachedSecrets(loadCachedPcSecrets());
    setSecretsSyncedAt(getSecretsLastSyncedAt());
    setGrantQueue(loadOfflineGrantQueue());
    setBooted(true);
  }, []);

  // Live 1-second timer tick
  useEffect(() => {
    const id = setInterval(() => {
      setClockMs(Date.now());
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const toggleTheme = useCallback(() => {
    setDarkMode((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle("dark", next);
      localStorage.setItem(THEME_STORAGE_KEY, next ? "dark" : "light");
      localStorage.setItem("theme", next ? "dark" : "light");
      return next;
    });
  }, []);

  const handleLogout = useCallback(() => {
    if (logoutGuardRef.current) return;
    logoutGuardRef.current = true;
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    setToken(null);
    setSelectedPcId(null);
    setLinkModalOpen(false);
    safetyFallbackRef.current.clear();
    boundaryCooldownsRef.current.clear();
    queryClient.clear();
    setTimeout(() => {
      logoutGuardRef.current = false;
    }, 500);
  }, [queryClient]);

  const requestCtx = useMemo<OwnerRequestContext>(
    () => ({
      token,
      onUnauthorized: handleLogout,
    }),
    [token, handleLogout],
  );

  const isRealtimeConnected = realtimeStatus.mode === "connected";
  useEffect(() => {
    isRealtimeConnectedRef.current = isRealtimeConnected;
  }, [isRealtimeConnected]);

  // --- Queries (Initial HTTPS Fetch; zero idle polling while WS connected) ---

  const shopQuery = useQuery({
    queryKey: ["owner", "shop"],
    queryFn: () => ownerApi.getShop(requestCtx),
    enabled: Boolean(token),
    staleTime: 30_000,
    refetchInterval: isRealtimeConnected ? false : 30_000,
  });

  const pcsQuery = useQuery({
    queryKey: ["owner", "pcs"],
    queryFn: () => ownerApi.getPcs(requestCtx),
    enabled: Boolean(token),
    refetchInterval: isRealtimeConnected ? false : 10_000,
  });

  const accountsQuery = useQuery({
    queryKey: ["owner", "accounts"],
    queryFn: () => ownerApi.getAccounts(requestCtx),
    enabled: Boolean(token),
    refetchInterval: isRealtimeConnected ? false : 15_000,
  });

  // Always keep today's Manila summary fresh for header / KPI strip
  const todaySalesQuery = useQuery({
    queryKey: ["owner", "sales", "today"],
    queryFn: () => ownerApi.getSales(undefined, requestCtx),
    enabled: Boolean(token),
    refetchInterval: isRealtimeConnected ? false : 20_000,
  });

  const todayUsageQuery = useQuery({
    queryKey: ["owner", "usage", "today"],
    queryFn: () => ownerApi.getUsage(undefined, requestCtx),
    enabled: Boolean(token),
    refetchInterval: isRealtimeConnected ? false : 30_000,
  });

  // Detailed Reports Query (only active when Reports tab is open or custom filters set)
  const reportRange = useMemo(
    () => resolveDateRange(reportDateSelection),
    [reportDateSelection],
  );

  const reportSalesQuery = useQuery({
    queryKey: ["owner", "sales", "report", reportDateSelection],
    queryFn: () => ownerApi.getSales(reportRange, requestCtx),
    enabled: Boolean(token) && activeTab === "reports",
  });

  const reportUsageQuery = useQuery({
    queryKey: ["owner", "usage", "report", reportDateSelection, usagePcId],
    queryFn: () =>
      ownerApi.getUsage(
        { ...reportRange, ...(usagePcId ? { pc_id: usagePcId } : {}) },
        requestCtx,
      ),
    enabled: Boolean(token) && activeTab === "reports",
  });

  // --- Realtime Broadcast Subscription (Strict Fetch -> then PubSub) ---

  const invalidateDomain = useCallback(
    (domain: OwnerQueryDomain) => {
      void queryClient.invalidateQueries({ queryKey: ["owner", domain] });
    },
    [queryClient],
  );

  const handleMutationCommitted = useCallback(
    async (domains: OwnerQueryDomain[]) => {
      if (isRealtimeConnectedRef.current) {
        // PubSub-driven: rely on the server WS broadcast to trigger the HTTPS refetch.
        // Only arm a 2s safety fallback timer in case a WS signal is lost.
        safetyFallbackRef.current.arm(domains, invalidateDomain, 2000);
        return;
      }
      // Fallback when WS is disconnected or disabled (503)
      await Promise.all(
        domains.map((domain) =>
          queryClient.invalidateQueries({ queryKey: ["owner", domain] }),
        ),
      );
    },
    [invalidateDomain, queryClient],
  );

  const handleRealtimeEvents = useCallback(
    (events: OwnerRealtimeEventType[]) => {
      safetyFallbackRef.current.acknowledgeEvents(events);
      const domains = mapRealtimeEventsToDomains(events);
      for (const domain of domains) {
        invalidateDomain(domain);
      }
    },
    [invalidateDomain],
  );

  const handleRealtimeReconnected = useCallback(() => {
    safetyFallbackRef.current.clear();
    void queryClient.invalidateQueries({ queryKey: ["owner"] });
  }, [queryClient]);

  // Wait for initial HTTPS fetch to complete before subscribing to WebSocket PubSub
  const initialBootstrapFetched =
    Boolean(token) && (shopQuery.isFetched || pcsQuery.isFetched);

  useEffect(() => {
    if (!token || !initialBootstrapFetched) {
      if (!token) {
        setRealtimeStatus({
          mode: "idle",
          channel: null,
          expiresAt: null,
          reason: null,
        });
      }
      return;
    }

    const controller = new OwnerRealtimeController({
      onEvents: handleRealtimeEvents,
      onReconnected: handleRealtimeReconnected,
      onStatusChange: setRealtimeStatus,
      onUnauthorized: handleLogout,
    });
    controller.start(token);

    const fallback = safetyFallbackRef.current;
    return () => {
      controller.stop();
      fallback.clear();
    };
  }, [
    token,
    initialBootstrapFetched,
    handleRealtimeEvents,
    handleRealtimeReconnected,
    handleLogout,
  ]);

  // --- Offline Secrets Sync ---

  const syncOfflineSecrets = useCallback(
    async (silent = false) => {
      if (!token) return;
      setSyncingSecrets(true);
      try {
        const res = await ownerApi.getOfflineSecrets(requestCtx);
        const nowIso = new Date().toISOString();
        const updated = replaceCachedPcSecrets(res.pcs, nowIso);
        setCachedSecrets(updated);
        setSecretsSyncedAt(nowIso);
        if (!silent) {
          notify(
            "success",
            `Synced ${updated.length} PC offline secret${updated.length === 1 ? "" : "s"}`,
          );
        }
      } catch (err) {
        if (!silent) {
          notify(
            "error",
            err instanceof Error ? err.message : "Failed to sync offline secrets",
          );
        }
      } finally {
        setSyncingSecrets(false);
      }
    },
    [token, requestCtx, notify],
  );

  useEffect(() => {
    if (!token) return;
    void syncOfflineSecrets(true);
  }, [token, syncOfflineSecrets]);

  // --- Offline Grants Queue & Sync ---

  const handleLogOfflineGrant = useCallback(
    (input: {
      pc_id: string;
      pc_label: string;
      amount_pesos: number;
      minutes_granted: number;
    }) => {
      setGrantQueue(enqueueOfflineGrant(input));
    },
    [],
  );

  const handleRemoveGrant = useCallback((idempotencyKey: string) => {
    setGrantQueue(removeQueuedOfflineGrant(idempotencyKey));
  }, []);

  const handleClearSyncedGrants = useCallback(() => {
    setGrantQueue(clearSyncedOfflineGrants());
  }, []);

  const handleSyncOfflineGrantsNow = useCallback(async () => {
    if (!token) return;
    const payload = buildSyncPayload(grantQueue);
    if (payload.length === 0) {
      notify("info", "No pending offline grants to sync");
      return;
    }
    setSyncingGrants(true);
    try {
      const res = await ownerApi.syncOfflineGrants(payload, requestCtx);
      const updated = markOfflineGrantsSynced(
        payload.map((g) => g.idempotency_key),
      );
      setGrantQueue(updated);
      notify(
        "success",
        `Synced ${res.synced_count} offline grant${res.synced_count === 1 ? "" : "s"}`,
        res.skipped_count > 0
          ? `${res.skipped_count} duplicate${res.skipped_count === 1 ? "" : "s"} skipped safely`
          : "Sales ledger updated.",
      );
      await handleMutationCommitted(["sales"]);
    } catch (err) {
      notify(
        "error",
        err instanceof Error ? err.message : "Failed to sync offline grants",
      );
    } finally {
      setSyncingGrants(false);
    }
  }, [token, grantQueue, requestCtx, notify, handleMutationCommitted]);

  // --- Helpers ---

  const refreshAll = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ["owner"] });
  }, [queryClient]);

  const pcs = pcsQuery.data?.pcs ?? [];
  const slotInfo = {
    active: pcsQuery.data?.active_slot_count ?? 0,
    max: pcsQuery.data?.max_active_pcs ?? shopQuery.data?.shop.max_active_pcs ?? 1,
  };
  const shop = shopQuery.data?.shop ?? null;
  const accounts = accountsQuery.data?.accounts ?? [];
  const pendingOfflineGrantsCount = useMemo(
    () => grantQueue.filter((g) => !g.synced).length,
    [grantQueue],
  );

  const getLiveRemaining = useCallback(
    (pc: PcDto): number => {
      if (!pc.active_session) return 0;
      if (pc.active_session.status !== "active") {
        return pc.active_session.remaining_seconds;
      }
      const fetchedAt = pcsQuery.dataUpdatedAt || clockMs;
      const elapsedSec = Math.max(0, Math.floor((clockMs - fetchedAt) / 1000));
      return Math.max(0, pc.active_session.remaining_seconds - elapsedSec);
    },
    [pcsQuery.dataUpdatedAt, clockMs],
  );

  const selectedPc = useMemo(
    () => pcs.find((p) => p.id === selectedPcId) ?? null,
    [pcs, selectedPcId],
  );

  // Silent disconnect (>95s stale heartbeat) & timer expiry (00:00:00) boundary watcher
  useEffect(() => {
    if (!token || !isRealtimeConnected || pcs.length === 0) return;
    const { staleHeartbeatPcIds, expiredSessionPcIds } =
      detectBoundaryRefetches({
        pcs,
        getLiveRemaining,
        nowMs: clockMs,
        cooldowns: boundaryCooldownsRef.current,
      });

    if (staleHeartbeatPcIds.length > 0 || expiredSessionPcIds.length > 0) {
      invalidateDomain("pcs");
    }
    if (expiredSessionPcIds.length > 0) {
      invalidateDomain("usage");
      invalidateDomain("accounts");
    }
  }, [token, isRealtimeConnected, pcs, getLiveRemaining, clockMs, invalidateDomain]);

  const handlePcLinked = useCallback(
    (res: OwnerLinkPcResponse) => {
      setCachedSecrets(
        upsertCachedPcSecret({
          pc_id: res.pc.id,
          label: res.pc.label,
          offline_otp_secret: res.offline_otp_secret,
        }),
      );
      void handleMutationCommitted(["pcs"]);
    },
    [handleMutationCommitted],
  );

  const handlePcRenamed = useCallback((pcId: string, label: string) => {
    setCachedSecrets(updateCachedPcLabel(pcId, label));
  }, []);

  const handlePcUnlinked = useCallback((pcId: string) => {
    setCachedSecrets(removeCachedPcSecret(pcId));
  }, []);

  if (!booted) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background text-muted-foreground">
        <Spinner className="h-6 w-6" />
      </main>
    );
  }

  // Unauthenticated Offline Bypass Mode
  if (!token && offlineBypassMode) {
    return (
      <div className="min-h-screen bg-background text-foreground">
        <header className="sticky top-0 z-30 border-b border-border bg-surface-elevated/90 backdrop-blur-md">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setOfflineBypassMode(false)}
                className={BTN_SECONDARY}
              >
                <ArrowLeftIcon className="h-4 w-4" />
                Back to Sign In
              </button>
              <div>
                <h1 className="text-base font-semibold tracking-tight text-foreground">
                  Offline Mode
                </h1>
                <p className="text-xs text-muted-foreground">
                  Local secret cache &amp; grant queue (no internet required)
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={toggleTheme}
              className={BTN_SECONDARY}
              aria-label="Toggle color theme"
            >
              {darkMode ? (
                <SunIcon className="h-4 w-4" />
              ) : (
                <MoonIcon className="h-4 w-4" />
              )}
              <span className="text-xs">{darkMode ? "Light" : "Dark"}</span>
            </button>
          </div>
        </header>

        <main className="mx-auto max-w-6xl p-4 sm:p-6">
          <OfflineToolsView
            isAuthenticated={false}
            cachedSecrets={cachedSecrets}
            secretsSyncedAt={secretsSyncedAt}
            ratePresets={[]}
            grantQueue={grantQueue}
            syncingSecrets={false}
            syncingGrants={false}
            onLogOfflineGrant={handleLogOfflineGrant}
            onRemoveGrant={handleRemoveGrant}
            onClearSyncedGrants={handleClearSyncedGrants}
            onNotify={notify}
          />
        </main>

        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </div>
    );
  }

  // Unauthenticated Sign-In Screen
  if (!token) {
    return (
      <>
        <LoginView
          darkMode={darkMode}
          onToggleTheme={toggleTheme}
          cachedSecretsCount={cachedSecrets.length}
          pendingGrantsCount={pendingOfflineGrantsCount}
          onAuthenticated={(newToken) => {
            localStorage.setItem(TOKEN_STORAGE_KEY, newToken);
            setToken(newToken);
            setOfflineBypassMode(false);
          }}
          onOpenOfflineMode={() => setOfflineBypassMode(true)}
        />
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: typeof ComputerDesktopIcon;
    badge?: string | number;
  }> = [
    { id: "pcs", label: "Live PCs", icon: ComputerDesktopIcon, badge: pcs.length },
    {
      id: "accounts",
      label: "Accounts",
      icon: UsersIcon,
      badge: accounts.length,
    },
    { id: "reports", label: "Sales & Usage", icon: ChartBarIcon },
    {
      id: "offline",
      label: "Offline Tools",
      icon: KeyIcon,
      badge:
        pendingOfflineGrantsCount > 0 ? pendingOfflineGrantsCount : undefined,
    },
    { id: "settings", label: "Settings", icon: Cog6ToothIcon },
  ];

  const activeNavMeta = navItems.find((n) => n.id === activeTab)!;
  const isFetchingAny =
    pcsQuery.isFetching ||
    accountsQuery.isFetching ||
    shopQuery.isFetching ||
    todaySalesQuery.isFetching;

  const slotPct =
    slotInfo.max > 0
      ? Math.min(100, Math.round((slotInfo.active / slotInfo.max) * 100))
      : 0;

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      {/* Desktop Left Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-border bg-surface lg:flex">
        <div className="flex items-center gap-3 border-b border-border px-5 py-4">
          <img
            src="/logo.png"
            alt="PisoLite"
            className="h-9 w-9 shrink-0 rounded-xl shadow-sm"
          />
          <div className="min-w-0">
            <p className="truncate text-sm font-bold tracking-tight text-foreground">
              {shop?.name ?? "PisoLite"}
            </p>
            <p className="text-xs text-muted-foreground">Owner Console</p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex w-full items-center justify-between rounded-input px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer ${
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  {item.label}
                </span>
                {item.badge !== undefined && (
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-xs tabular-nums ${
                      active
                        ? "bg-primary-foreground/20 text-primary-foreground"
                        : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Sidebar Footer: Slot Meter, Sync Status, Theme & Sign Out */}
        <div className="space-y-3 border-t border-border p-4">
          <div className="rounded-input bg-muted/60 p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-muted-foreground">
                Active Slots
              </span>
              <span className="font-mono font-semibold tabular-nums text-foreground">
                {slotInfo.active} / {slotInfo.max}
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-border">
              <div
                className={`h-full rounded-full transition-all ${
                  slotInfo.active >= slotInfo.max ? "bg-warning" : "bg-primary"
                }`}
                style={{ width: `${slotPct}%` }}
              />
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <SignalIcon className="h-3.5 w-3.5" />
                {isRealtimeConnected ? "Live WebSocket" : "Polling (10s)"}
              </span>
              <span className="uppercase">{shop?.plan_tier ?? "free"}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              className={BTN_SECONDARY}
            >
              {darkMode ? (
                <SunIcon className="h-4 w-4" />
              ) : (
                <MoonIcon className="h-4 w-4" />
              )}
              <span className="text-xs">{darkMode ? "Light" : "Dark"}</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className={BTN_SECONDARY}
            >
              <ArrowRightOnRectangleIcon className="h-4 w-4" />
              <span className="text-xs">Sign Out</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-border bg-surface-elevated/90 backdrop-blur-md">
          <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div className="flex items-center gap-3 min-w-0">
              <img
                src="/logo.png"
                alt="PisoLite"
                className="h-8 w-8 shrink-0 rounded-xl shadow-sm lg:hidden"
              />
              <div className="min-w-0">
                <h1 className="truncate text-lg font-bold tracking-tight text-foreground sm:text-xl">
                  {activeNavMeta.label}
                </h1>
                <p className="truncate text-xs text-muted-foreground lg:hidden">
                  {shop?.name ?? "PisoLite"} • {slotInfo.active}/{slotInfo.max}{" "}
                  Slots
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab("reports")}
                className="hidden items-center gap-1.5 rounded-full bg-success/15 px-3 py-1.5 font-mono text-xs font-semibold tabular-nums text-success transition-opacity hover:opacity-85 sm:inline-flex cursor-pointer"
                title="Today's Cash Sales (sales_ledger)"
              >
                {formatPesos(todaySalesQuery.data?.total_pesos ?? 0)}
              </button>

              <BadgePill
                tone={isRealtimeConnected ? "success" : "muted"}
                className="hidden md:inline-flex"
              >
                {isRealtimeConnected ? "Live Broadcast" : "Polling"}
              </BadgePill>

              <button
                type="button"
                onClick={() => void refreshAll()}
                className={BTN_SECONDARY}
                aria-label="Refresh data"
              >
                <ArrowPathIcon
                  className={`h-4 w-4 ${isFetchingAny ? "animate-spin" : ""}`}
                />
                <span className="hidden sm:inline text-xs">Refresh</span>
              </button>

              <button
                type="button"
                onClick={() => setLinkModalOpen(true)}
                className={`hidden sm:inline-flex ${BTN_PRIMARY}`}
              >
                <PlusIcon className="h-4 w-4" />
                Add PC
              </button>

              <button
                type="button"
                onClick={toggleTheme}
                className={`lg:hidden ${BTN_SECONDARY}`}
                aria-label="Toggle color theme"
              >
                {darkMode ? (
                  <SunIcon className="h-4 w-4" />
                ) : (
                  <MoonIcon className="h-4 w-4" />
                )}
              </button>

              <button
                type="button"
                onClick={handleLogout}
                className={`lg:hidden ${BTN_SECONDARY}`}
                aria-label="Sign out"
              >
                <ArrowRightOnRectangleIcon className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Mobile / Tablet Navigation Bar */}
          <nav className="flex gap-1.5 overflow-x-auto border-t border-border-subtle px-4 py-2 lg:hidden">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-input px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                    active
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                  {item.badge !== undefined && (
                    <span className="font-mono tabular-nums opacity-80">
                      ({item.badge})
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">
          {activeTab === "pcs" && (
            <PcsView
              pcs={pcs}
              slotInfo={slotInfo}
              shop={shop}
              todaySalesPesos={todaySalesQuery.data?.total_pesos ?? 0}
              todayUsageSeconds={todayUsageQuery.data?.total_seconds ?? 0}
              pendingOfflineGrantsCount={pendingOfflineGrantsCount}
              getLiveRemaining={getLiveRemaining}
              requestCtx={requestCtx}
              onSelectPc={(pcId) => setSelectedPcId(pcId)}
              onOpenLinkPc={() => setLinkModalOpen(true)}
              onGoToReports={() => setActiveTab("reports")}
              onGoToOfflineTools={() => setActiveTab("offline")}
              onAfterMutation={handleMutationCommitted}
              onNotify={notify}
            />
          )}

          {activeTab === "accounts" && (
            <AccountsView
              accounts={accounts}
              shop={shop}
              requestCtx={requestCtx}
              onAfterMutation={handleMutationCommitted}
              onNotify={notify}
            />
          )}

          {activeTab === "reports" && (
            <ReportsView
              pcs={pcs}
              accounts={accounts}
              sales={
                reportSalesQuery.data ?? {
                  total_pesos: 0,
                  count: 0,
                  entries: [],
                }
              }
              usage={
                reportUsageQuery.data ?? { total_seconds: 0, entries: [] }
              }
              loadingSales={reportSalesQuery.isLoading}
              loadingUsage={reportUsageQuery.isLoading}
              dateSelection={reportDateSelection}
              onChangeDateSelection={setReportDateSelection}
              usagePcId={usagePcId}
              onChangeUsagePcId={setUsagePcId}
              pendingOfflineGrantsCount={pendingOfflineGrantsCount}
              syncingOfflineGrants={syncingGrants}
              onSyncOfflineGrantsNow={() => void handleSyncOfflineGrantsNow()}
            />
          )}

          {activeTab === "offline" && (
            <OfflineToolsView
              isAuthenticated
              cachedSecrets={cachedSecrets}
              secretsSyncedAt={secretsSyncedAt}
              initialPcId={offlineInitialPcId}
              ratePresets={shop?.rate_presets ?? []}
              grantQueue={grantQueue}
              syncingSecrets={syncingSecrets}
              syncingGrants={syncingGrants}
              onSyncSecrets={() => void syncOfflineSecrets(false)}
              onLogOfflineGrant={handleLogOfflineGrant}
              onRemoveGrant={handleRemoveGrant}
              onClearSyncedGrants={handleClearSyncedGrants}
              onSyncGrantsNow={() => void handleSyncOfflineGrantsNow()}
              onNotify={notify}
            />
          )}

          {activeTab === "settings" && (
            <SettingsView
              shop={shop}
              slotInfo={slotInfo}
              realtimeStatus={realtimeStatus}
              cachedSecretsCount={cachedSecrets.length}
              secretsSyncedAt={secretsSyncedAt}
              syncingSecrets={syncingSecrets}
              requestCtx={requestCtx}
              onSyncSecrets={() => void syncOfflineSecrets(false)}
              onAfterMutation={handleMutationCommitted}
              onNotify={notify}
            />
          )}
        </main>
      </div>

      {/* Per-PC Full Control SlideOver */}
      <PcControlDrawer
        pc={selectedPc}
        allPcs={pcs}
        shop={shop}
        liveRemainingSeconds={selectedPc ? getLiveRemaining(selectedPc) : 0}
        hasCachedSecret={
          selectedPc
            ? cachedSecrets.some((s) => s.pc_id === selectedPc.id)
            : false
        }
        requestCtx={requestCtx}
        onClose={() => setSelectedPcId(null)}
        onOpenOfflineCode={(pcId) => {
          setSelectedPcId(null);
          setOfflineInitialPcId(pcId);
          setActiveTab("offline");
        }}
        onAfterMutation={handleMutationCommitted}
        onPcRenamed={handlePcRenamed}
        onPcUnlinked={handlePcUnlinked}
        onNotify={notify}
      />

      {/* Link New PC Modal */}
      <LinkPcModal
        open={linkModalOpen}
        onClose={() => setLinkModalOpen(false)}
        pcs={pcs}
        requestCtx={requestCtx}
        onLinked={handlePcLinked}
      />

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

export function DevControllerClient() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: 1,
            refetchOnWindowFocus: true,
          },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <AdminConsoleInner />
    </QueryClientProvider>
  );
}
