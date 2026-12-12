"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ArrowPathIcon,
  ArrowRightOnRectangleIcon,
  ChartBarIcon,
  Cog6ToothIcon,
  ComputerDesktopIcon,
  LockClosedIcon,
  MoonIcon,
  PauseIcon,
  PlayIcon,
  PowerIcon,
  SunIcon,
  UsersIcon,
  WrenchScrewdriverIcon,
} from "@heroicons/react/24/outline";
import type {
  CustomerAccountDto,
  PcDto,
  PcStatus,
  SalesEntryDto,
  ShopDto,
  UsageEntryDto,
} from "@pisolite/shared";
import {
  ApiClientError,
  formatDuration,
  formatPesos,
  ownerFetch,
} from "@/lib/api-client";

const TOKEN_STORAGE_KEY = "pisolite_owner_token";
const THEME_STORAGE_KEY = "pisolite_theme";

type TabId = "pcs" | "accounts" | "reports" | "settings";

function statusPillClasses(status: PcStatus): string {
  switch (status) {
    case "in_use":
      return "bg-success/15 text-success";
    case "paused":
    case "offline_unlocked":
      return "bg-warning/15 text-warning";
    case "maintenance":
      return "bg-info/15 text-info";
    case "offline":
      return "bg-destructive/15 text-destructive";
    case "locked":
    default:
      return "bg-muted text-muted-foreground";
  }
}

function statusLabel(status: PcStatus): string {
  switch (status) {
    case "in_use":
      return "In Use";
    case "paused":
      return "Paused";
    case "offline_unlocked":
      return "Offline Unlocked";
    case "maintenance":
      return "Maintenance";
    case "offline":
      return "Offline";
    case "locked":
    default:
      return "Locked";
  }
}

export function DevControllerClient() {
  const [token, setToken] = useState<string | null>(null);
  const [darkMode, setDarkMode] = useState(false);
  const [activeTab, setActiveTab] = useState<TabId>("pcs");
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Login form
  const [username, setUsername] = useState("owner");
  const [password, setPassword] = useState("");

  // Dashboard state
  const [shop, setShop] = useState<ShopDto | null>(null);
  const [pcs, setPcs] = useState<PcDto[]>([]);
  const [slotInfo, setSlotInfo] = useState({ active: 0, max: 1 });
  const [accounts, setAccounts] = useState<CustomerAccountDto[]>([]);
  const [sales, setSales] = useState<{ total: number; entries: SalesEntryDto[] }>({
    total: 0,
    entries: [],
  });
  const [usage, setUsage] = useState<{ total: number; entries: UsageEntryDto[] }>({
    total: 0,
    entries: [],
  });

  // Link PC form
  const [pairCode, setPairCode] = useState("");
  const [pcLabel, setPcLabel] = useState("");
  const [keypadNum, setKeypadNum] = useState("");

  // Create Account form
  const [newAcctUser, setNewAcctUser] = useState("");
  const [newAcctPin, setNewAcctPin] = useState("");
  const [newAcctMinutes, setNewAcctMinutes] = useState("60");
  const [newAcctPesos, setNewAcctPesos] = useState("20");

  // Shop Settings form
  const [shopNameInput, setShopNameInput] = useState("");
  const [recoveryPassInput, setRecoveryPassInput] = useState("");

  useEffect(() => {
    const savedToken = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (savedToken) setToken(savedToken);

    const savedTheme = localStorage.getItem(THEME_STORAGE_KEY);
    if (savedTheme === "dark") {
      setDarkMode(true);
      document.documentElement.classList.add("dark");
    }
  }, []);

  const toggleTheme = () => {
    const next = !darkMode;
    setDarkMode(next);
    document.documentElement.classList.toggle("dark", next);
    localStorage.setItem(THEME_STORAGE_KEY, next ? "dark" : "light");
  };

  const handleLogout = useCallback(() => {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    setToken(null);
  }, []);

  const refreshAll = useCallback(
    async (authToken: string) => {
      try {
        const [shopRes, pcsRes, acctsRes, salesRes, usageRes] = await Promise.all([
          ownerFetch<{ shop: ShopDto }>("/api/owner/shop", {
            token: authToken,
            onUnauthorized: handleLogout,
          }),
          ownerFetch<{
            active_slot_count: number;
            max_active_pcs: number;
            pcs: PcDto[];
          }>("/api/owner/pcs", {
            token: authToken,
            onUnauthorized: handleLogout,
          }),
          ownerFetch<{ accounts: CustomerAccountDto[] }>("/api/owner/accounts", {
            token: authToken,
            onUnauthorized: handleLogout,
          }),
          ownerFetch<{ total_pesos: number; entries: SalesEntryDto[] }>(
            "/api/owner/sales",
            { token: authToken, onUnauthorized: handleLogout },
          ),
          ownerFetch<{ total_seconds: number; entries: UsageEntryDto[] }>(
            "/api/owner/usage",
            { token: authToken, onUnauthorized: handleLogout },
          ),
        ]);

        setShop(shopRes.shop);
        setShopNameInput(shopRes.shop.name);
        setPcs(pcsRes.pcs);
        setSlotInfo({
          active: pcsRes.active_slot_count,
          max: pcsRes.max_active_pcs,
        });
        setAccounts(acctsRes.accounts);
        setSales({ total: salesRes.total_pesos, entries: salesRes.entries });
        setUsage({ total: usageRes.total_seconds, entries: usageRes.entries });
      } catch (err) {
        if (err instanceof ApiClientError) {
          setErrorMsg(`${err.code}: ${err.message}`);
        }
      }
    },
    [handleLogout],
  );

  useEffect(() => {
    if (!token) return;
    void refreshAll(token);
    const interval = setInterval(() => {
      void refreshAll(token);
    }, 5000);
    return () => clearInterval(interval);
  }, [token, refreshAll]);

  const runAction = async (label: string, fn: () => Promise<void>) => {
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      await fn();
      setNotice(label);
      if (token) await refreshAll(token);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await ownerFetch<{ token: string }>("/api/owner/login", {
        body: { username, password },
      });
      localStorage.setItem(TOKEN_STORAGE_KEY, res.token);
      setToken(res.token);
      setPassword("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Login failed");
    } finally {
      setBusy(false);
    }
  };

  if (!token) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-6">
        <div className="w-full max-w-sm rounded-card border border-border bg-surface p-6 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <img
                src="/logo.png"
                alt="PisoLite"
                className="h-9 w-9 rounded-lg border border-border object-cover"
              />
              <h1 className="text-xl font-semibold tracking-tight text-foreground">
                PisoLite
              </h1>
            </div>
            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex items-center gap-1.5 rounded-input border border-border bg-muted px-3 py-1.5 text-xs font-medium text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              {darkMode ? (
                <SunIcon className="h-4 w-4" />
              ) : (
                <MoonIcon className="h-4 w-4" />
              )}
              {darkMode ? "Light" : "Dark"}
            </button>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Sign in with your MVP owner credentials.
          </p>

          <form onSubmit={handleLogin} className="mt-5 space-y-4">
            <div>
              <label className="block text-xs font-medium text-muted-foreground">
                Username
              </label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                className="mt-1 w-full rounded-input border border-border bg-background px-3 py-2.5 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground">
                Password
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="mt-1 w-full rounded-input border border-border bg-background px-3 py-2.5 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>

            {errorMsg && (
              <p className="rounded-input bg-destructive/15 px-3 py-2 text-xs font-medium text-destructive">
                {errorMsg}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] w-full rounded-input bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition active:scale-[0.98] hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              {busy ? "Signing in..." : "Sign In"}
            </button>
          </form>
        </div>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-3">
            <img
              src="/logo.png"
              alt="PisoLite"
              className="h-9 w-9 rounded-lg border border-border object-cover"
            />
            <div>
              <h1 className="text-lg font-semibold tracking-tight">
                {shop?.name ?? "PisoLite"}
              </h1>
              <p className="font-mono text-xs tabular-nums text-muted-foreground">
                Active Slots: {slotInfo.active} / {slotInfo.max}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void refreshAll(token)}
              className="inline-flex items-center gap-1.5 rounded-input border border-border bg-surface px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ArrowPathIcon className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex items-center gap-1.5 rounded-input border border-border bg-muted px-3 py-1.5 text-xs font-medium text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              {darkMode ? (
                <SunIcon className="h-3.5 w-3.5" />
              ) : (
                <MoonIcon className="h-3.5 w-3.5" />
              )}
              {darkMode ? "Light" : "Dark"}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-input border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ArrowRightOnRectangleIcon className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>

        <nav className="mx-auto flex max-w-6xl gap-2 px-4 pb-3">
          {(
            [
              ["pcs", "PCs", ComputerDesktopIcon],
              ["accounts", "Accounts", UsersIcon],
              ["reports", "Sales & Usage", ChartBarIcon],
              ["settings", "Settings", Cog6ToothIcon],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`inline-flex items-center gap-1.5 rounded-input px-3.5 py-2 text-xs font-semibold transition focus-visible:ring-2 focus-visible:ring-ring ${
                activeTab === id
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 p-4">
        {notice && (
          <div className="rounded-input border border-success/30 bg-success/10 px-4 py-2.5 text-xs font-medium text-success">
            {notice}
          </div>
        )}
        {errorMsg && (
          <div className="rounded-input border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-xs font-medium text-destructive">
            {errorMsg}
          </div>
        )}

        {activeTab === "pcs" && (
          <section className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {pcs.map((pc) => (
                <div
                  key={pc.id}
                  className="flex flex-col justify-between rounded-card border border-border bg-surface p-4 shadow-sm"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-base font-semibold tabular-nums">
                        {pc.label}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${statusPillClasses(pc.status)}`}
                      >
                        {statusLabel(pc.status)}
                      </span>
                    </div>

                    <div className="mt-3">
                      {pc.active_session ? (
                        <div>
                          <p className="font-mono text-2xl font-bold tabular-nums tracking-tight">
                            {formatDuration(pc.active_session.remaining_seconds)}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {pc.active_session.type === "member"
                              ? `Member: ${pc.active_session.member_username ?? "Unknown"}`
                              : "Guest Session"}
                          </p>
                        </div>
                      ) : (
                        <p className="font-mono text-2xl font-bold tabular-nums text-muted-foreground">
                          00:00:00
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 space-y-2 border-t border-border-subtle pt-3">
                    <div className="grid grid-cols-2 gap-2">
                      {(shop?.rate_presets ?? []).slice(0, 4).map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runAction(`Added ${preset.label} to ${pc.label}`, async () => {
                              await ownerFetch(`/api/owner/pcs/${pc.id}/time`, {
                                token,
                                body: {
                                  minutes: preset.minutes,
                                  amount_pesos: preset.amount_pesos,
                                  preset_id: preset.id,
                                  preset_version: preset.version,
                                  preset_label: preset.label,
                                },
                              });
                            })
                          }
                          className="min-h-[44px] rounded-input bg-primary px-2.5 py-2 font-mono text-xs font-semibold tabular-nums text-primary-foreground transition active:scale-[0.98] hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {pc.active_session && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runAction(
                              pc.active_session?.status === "paused"
                                ? `Resumed ${pc.label}`
                                : `Paused ${pc.label}`,
                              async () => {
                                await ownerFetch(`/api/owner/pcs/${pc.id}/pause`, {
                                  token,
                                  body: {
                                    paused: pc.active_session?.status !== "paused",
                                  },
                                });
                              },
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-input border border-border bg-muted px-2.5 py-1.5 text-xs font-medium text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {pc.active_session.status === "paused" ? (
                            <PlayIcon className="h-3.5 w-3.5" />
                          ) : (
                            <PauseIcon className="h-3.5 w-3.5" />
                          )}
                          {pc.active_session.status === "paused" ? "Resume" : "Pause"}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void runAction(`Kicked / Locked ${pc.label}`, async () => {
                            await ownerFetch(`/api/owner/pcs/${pc.id}/kick`, {
                              method: "POST",
                              token,
                            });
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-input border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs font-medium text-destructive focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <LockClosedIcon className="h-3.5 w-3.5" />
                        Kick / Lock
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void runAction(
                            pc.is_maintenance
                              ? `Disabled maintenance on ${pc.label}`
                              : `Enabled maintenance on ${pc.label}`,
                            async () => {
                              await ownerFetch(`/api/owner/pcs/${pc.id}/maintenance`, {
                                token,
                                body: { enabled: !pc.is_maintenance },
                              });
                            },
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-input border border-info/30 bg-info/10 px-2.5 py-1.5 text-xs font-medium text-info focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <WrenchScrewdriverIcon className="h-3.5 w-3.5" />
                        {pc.is_maintenance ? "Exit Maint" : "Maintenance"}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void runAction(`Queued restart for ${pc.label}`, async () => {
                            await ownerFetch(`/api/owner/pcs/${pc.id}/command`, {
                              token,
                              body: { action: "restart" },
                            });
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-input border border-border px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <PowerIcon className="h-3.5 w-3.5" />
                        Restart
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runAction(`Linked ${pcLabel}`, async () => {
                  await ownerFetch("/api/owner/pcs/link", {
                    token,
                    body: {
                      pair_code: pairCode.trim().toUpperCase(),
                      label: pcLabel.trim(),
                      ...(keypadNum ? { keypad_number: Number(keypadNum) } : {}),
                    },
                  });
                  setPairCode("");
                  setPcLabel("");
                  setKeypadNum("");
                });
              }}
              className="rounded-card border border-border bg-surface p-4 shadow-sm"
            >
              <h2 className="text-sm font-semibold">Link New PC (Pair Code)</h2>
              <div className="mt-3 grid gap-3 sm:grid-cols-4">
                <input
                  type="text"
                  placeholder="Pair Code (e.g. A7K9...)"
                  value={pairCode}
                  onChange={(e) => setPairCode(e.target.value)}
                  required
                  className="rounded-input border border-border bg-background px-3 py-2 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <input
                  type="text"
                  placeholder="PC Label (e.g. PC-01)"
                  value={pcLabel}
                  onChange={(e) => setPcLabel(e.target.value)}
                  required
                  className="rounded-input border border-border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <input
                  type="number"
                  placeholder="Keypad # (optional)"
                  value={keypadNum}
                  onChange={(e) => setKeypadNum(e.target.value)}
                  min={1}
                  className="rounded-input border border-border bg-background px-3 py-2 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[44px] rounded-input bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition active:scale-[0.98] hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Link PC
                </button>
              </div>
            </form>
          </section>
        )}

        {activeTab === "accounts" && (
          <section className="space-y-6">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runAction(`Created account ${newAcctUser}`, async () => {
                  await ownerFetch("/api/owner/accounts", {
                    token,
                    body: {
                      username: newAcctUser.trim(),
                      pin: newAcctPin.trim(),
                      initial_minutes: Number(newAcctMinutes || 0),
                      amount_pesos: Number(newAcctPesos || 0),
                    },
                  });
                  setNewAcctUser("");
                  setNewAcctPin("");
                });
              }}
              className="rounded-card border border-border bg-surface p-4 shadow-sm"
            >
              <h2 className="text-sm font-semibold">Create Customer Account</h2>
              <div className="mt-3 grid gap-3 sm:grid-cols-5">
                <input
                  type="text"
                  placeholder="Username"
                  value={newAcctUser}
                  onChange={(e) => setNewAcctUser(e.target.value)}
                  required
                  className="rounded-input border border-border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <input
                  type="password"
                  placeholder="PIN (4-8 digits)"
                  value={newAcctPin}
                  onChange={(e) => setNewAcctPin(e.target.value)}
                  required
                  className="rounded-input border border-border bg-background px-3 py-2 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <input
                  type="number"
                  placeholder="Minutes"
                  value={newAcctMinutes}
                  onChange={(e) => setNewAcctMinutes(e.target.value)}
                  min={0}
                  className="rounded-input border border-border bg-background px-3 py-2 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <input
                  type="number"
                  placeholder="Amount (₱)"
                  value={newAcctPesos}
                  onChange={(e) => setNewAcctPesos(e.target.value)}
                  min={0}
                  className="rounded-input border border-border bg-background px-3 py-2 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[44px] rounded-input bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition active:scale-[0.98] hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Create
                </button>
              </div>
            </form>

            <div className="rounded-card border border-border bg-surface shadow-sm">
              <div className="divide-y divide-border-subtle">
                {accounts.length === 0 ? (
                  <p className="p-4 text-sm text-muted-foreground">
                    No customer accounts yet.
                  </p>
                ) : (
                  accounts.map((a) => (
                    <div
                      key={a.id}
                      className="flex flex-wrap items-center justify-between gap-3 p-4"
                    >
                      <div>
                        <p className="font-medium text-foreground">
                          {a.username}{" "}
                          <span
                            className={`ml-2 rounded-full px-2 py-0.5 text-xs font-semibold ${
                              a.status === "banned"
                                ? "bg-destructive/15 text-destructive"
                                : "bg-success/15 text-success"
                            }`}
                          >
                            {a.status === "banned" ? "Banned" : "Active"}
                          </span>
                        </p>
                        <p className="font-mono text-xs tabular-nums text-muted-foreground">
                          Balance: {formatDuration(a.balance_seconds)}
                          {a.active_pc_label ? ` • Playing on ${a.active_pc_label}` : ""}
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runAction(`Topped up ${a.username} (+1hr / ₱20)`, async () => {
                              await ownerFetch(`/api/owner/accounts/${a.id}/topup`, {
                                token,
                                body: { minutes: 60, amount_pesos: 20 },
                              });
                            })
                          }
                          className="rounded-input bg-primary px-3 py-1.5 font-mono text-xs font-semibold tabular-nums text-primary-foreground focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          +1hr (₱20)
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runAction(
                              a.status === "banned"
                                ? `Unbanned ${a.username}`
                                : `Banned ${a.username}`,
                              async () => {
                                await ownerFetch(`/api/owner/accounts/${a.id}/status`, {
                                  method: "PATCH",
                                  token,
                                  body: {
                                    status: a.status === "banned" ? "active" : "banned",
                                    ban_reason:
                                      a.status === "banned"
                                        ? null
                                        : "Suspended by owner",
                                  },
                                });
                              },
                            )
                          }
                          className="rounded-input border border-border px-3 py-1.5 text-xs font-medium text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {a.status === "banned" ? "Unban" : "Ban"}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>
        )}

        {activeTab === "reports" && (
          <section className="grid gap-4 md:grid-cols-2">
            <div className="rounded-card border border-border bg-surface p-4 shadow-sm">
              <h2 className="text-sm font-semibold text-muted-foreground">
                Today&apos;s Cash Sales (sales_ledger)
              </h2>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-success">
                {formatPesos(sales.total)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {sales.entries.length} paid transactions
              </p>
            </div>
            <div className="rounded-card border border-border bg-surface p-4 shadow-sm">
              <h2 className="text-sm font-semibold text-muted-foreground">
                Today&apos;s Time Consumption (time_logs)
              </h2>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-foreground">
                {formatDuration(usage.total)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {usage.entries.length} usage segments
              </p>
            </div>
          </section>
        )}

        {activeTab === "settings" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runAction("Updated shop settings", async () => {
                await ownerFetch("/api/owner/shop", {
                  method: "PATCH",
                  token,
                  body: {
                    name: shopNameInput.trim(),
                    ...(recoveryPassInput.trim().length > 0
                      ? { recovery_password: recoveryPassInput.trim() }
                      : {}),
                  },
                });
                setRecoveryPassInput("");
              });
            }}
            className="max-w-lg space-y-4 rounded-card border border-border bg-surface p-5 shadow-sm"
          >
            <h2 className="text-base font-semibold tracking-tight">Shop Settings</h2>
            <div>
              <label className="block text-xs font-medium text-muted-foreground">
                Shop Name
              </label>
              <input
                type="text"
                value={shopNameInput}
                onChange={(e) => setShopNameInput(e.target.value)}
                required
                className="mt-1 w-full rounded-input border border-border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground">
                Offline Recovery Password (min 8 chars, leave blank to keep current)
              </label>
              <input
                type="password"
                value={recoveryPassInput}
                onChange={(e) => setRecoveryPassInput(e.target.value)}
                minLength={8}
                placeholder={shop?.has_recovery_password ? "Already configured" : "Not set"}
                className="mt-1 w-full rounded-input border border-border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] rounded-input bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition active:scale-[0.98] hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-ring"
            >
              Save Settings
            </button>
          </form>
        )}
      </main>
    </div>
  );
}
