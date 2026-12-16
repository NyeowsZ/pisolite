import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  ShieldAlert,
  Trash2,
  User,
  Wrench,
  WifiOff,
  X,
} from "lucide-react";
import {
  formatCountdown,
  formatErrorMessage,
  ipcFetch,
  type IPCConfig,
  type PCMode,
} from "../lib/ipc";
import type { OfflineMethod } from "../types/agent";

interface ActionBarViewProps {
  cfg: IPCConfig | null;
  mode: PCMode;
  data: Record<string, unknown>;
  shopName: string;
  pcLabel: string;
  remaining: number;
  lowTimeAlert: boolean;
  showUninstall: boolean;
  setShowUninstall: (show: boolean) => void;
}

function getStatusBadge(mode: PCMode, lowTimeAlert: boolean) {
  if (mode === "ACTIVE_MEMBER" || mode === "ACTIVE_GUEST") {
    if (lowTimeAlert) {
      return {
        label: "Low Time",
        className: "bg-status-danger/15 text-status-danger",
      };
    }
    return null;
  }
  if (mode === "MAINTENANCE") {
    return {
      label: "Maintenance",
      className: "bg-status-paused/15 text-status-paused",
    };
  }
  if (mode === "OFFLINE_UNLOCKED") {
    return {
      label: "Offline Unlock",
      className: "bg-status-warning/15 text-status-warning",
    };
  }
  return {
    label: "Error",
    className: "bg-status-danger/15 text-status-danger",
  };
}

export function ActionBarView({
  cfg,
  mode,
  data,
  shopName,
  pcLabel,
  remaining,
  lowTimeAlert,
  showUninstall,
  setShowUninstall,
}: ActionBarViewProps) {
  const [showChangePin, setShowChangePin] = useState(false);
  const [currentPin, setCurrentPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinSuccess, setPinSuccess] = useState(false);
  const [changingPin, setChangingPin] = useState(false);

  const [confirmLogout, setConfirmLogout] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [lockingNow, setLockingNow] = useState(false);
  const [retryingSelfTest, setRetryingSelfTest] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [uninstallDone, setUninstallDone] = useState(false);
  const [uninstalling, setUninstalling] = useState(false);
  const [uninstallPreflightLoading, setUninstallPreflightLoading] = useState(false);
  const [uninstallIsPaired, setUninstallIsPaired] = useState(true);
  const [deepFreezeTool, setDeepFreezeTool] = useState<string | null>(null);
  const [confirmThawed, setConfirmThawed] = useState(false);
  const [uninstallMethod, setUninstallMethod] = useState<OfflineMethod>("totp");
  const [uninstallCode, setUninstallCode] = useState("");
  const [uninstallChallenge, setUninstallChallenge] = useState<string | null>(null);
  const [uninstallError, setUninstallError] = useState<string | null>(null);

  useEffect(() => {
    if (!showUninstall || !cfg || cfg.port === 0) return;
    let cancelled = false;
    setUninstallPreflightLoading(true);
    setUninstallError(null);
    setUninstallCode("");
    setUninstallChallenge(null);
    setConfirmThawed(false);
    setUninstallDone(false);
    ipcFetch(cfg, "/ipc/uninstall/preflight")
      .then((res) => {
        if (cancelled) return;
        if (res.ok) {
          setUninstallIsPaired(res.is_paired !== false);
          if (res.deep_freeze_detected) {
            setDeepFreezeTool(String(res.freeze_tool_name ?? "Deep Freeze"));
          } else {
            setDeepFreezeTool(null);
          }
        } else {
          setUninstallError(
            formatErrorMessage(res.message, res.code, "Unable to run uninstall preflight."),
          );
        }
      })
      .catch(() => {
        if (!cancelled) setUninstallError("Unable to reach local agent.");
      })
      .finally(() => {
        if (!cancelled) setUninstallPreflightLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [showUninstall, cfg]);

  const handleRequestUninstallChallenge = async () => {
    if (!cfg || cfg.port === 0) return;
    setUninstallError(null);
    try {
      const res = await ipcFetch(cfg, "/ipc/offline/challenge");
      if (res.ok && typeof res.challenge_code === "string") {
        setUninstallChallenge(res.challenge_code);
        setUninstallMethod("challenge");
      } else {
        setUninstallError(formatErrorMessage(res.message, res.code, "Failed to issue challenge."));
      }
    } catch {
      setUninstallError("Unable to reach local agent.");
    }
  };

  const handleExecuteUninstall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cfg || cfg.port === 0 || uninstalling) return;
    if (deepFreezeTool && !confirmThawed) {
      setUninstallError(`Confirm ${deepFreezeTool} is THAWED before uninstalling.`);
      return;
    }
    if (uninstallIsPaired && !uninstallCode.trim()) {
      setUninstallError("Owner verification code is required.");
      return;
    }
    setUninstalling(true);
    setUninstallError(null);
    try {
      const res = await ipcFetch(cfg, "/ipc/uninstall/execute", {
        body: {
          method: uninstallMethod,
          code: uninstallCode.trim(),
          challenge_code: uninstallChallenge ?? undefined,
          confirm_thawed: confirmThawed,
        },
      });
      if (!res.ok) {
        setUninstallError(
          formatErrorMessage(res.message, res.code, "Verification failed. Uninstall denied."),
        );
      } else {
        setUninstallDone(true);
      }
    } catch {
      setUninstallError("Unable to reach local agent.");
    } finally {
      setUninstalling(false);
    }
  };

  const statusBadge = getStatusBadge(mode, lowTimeAlert);
  const memberUsername = String(data.member_username ?? "Member");

  const handleChangePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cfg || cfg.port === 0 || changingPin) return;
    setChangingPin(true);
    setPinError(null);
    setPinSuccess(false);
    try {
      const res = await ipcFetch(cfg, "/ipc/member/change-pin", {
        body: { current_pin: currentPin, new_pin: newPin },
      });
      if (!res.ok) {
        setPinError(formatErrorMessage(res.message, res.code, "Failed to update PIN."));
      } else {
        setShowChangePin(false);
        setCurrentPin("");
        setNewPin("");
        setPinSuccess(true);
        setTimeout(() => setPinSuccess(false), 3500);
      }
    } catch {
      setPinError("Failed to reach local agent");
    } finally {
      setChangingPin(false);
    }
  };

  const handleMemberLogout = async () => {
    if (!cfg || cfg.port === 0 || loggingOut) return;
    setLoggingOut(true);
    setActionError(null);
    try {
      const res = await ipcFetch(cfg, "/ipc/member/logout");
      if (!res.ok) {
        setActionError(formatErrorMessage(res.message, res.code, "Failed to log out."));
        setConfirmLogout(false);
      }
    } catch {
      setActionError("Unable to reach local agent.");
      setConfirmLogout(false);
    } finally {
      setLoggingOut(false);
    }
  };

  const handleLockNow = async () => {
    if (!cfg || cfg.port === 0 || lockingNow) return;
    setLockingNow(true);
    setActionError(null);
    try {
      const res = await ipcFetch(cfg, "/ipc/local/lock-now");
      if (!res.ok) {
        setActionError(formatErrorMessage(res.message, res.code, "Failed to lock PC."));
      }
    } catch {
      setActionError("Unable to reach local agent.");
    } finally {
      setLockingNow(false);
    }
  };

  const handleRetrySelfTest = async () => {
    if (!cfg || cfg.port === 0 || retryingSelfTest) return;
    setRetryingSelfTest(true);
    setActionError(null);
    try {
      const res = await ipcFetch(cfg, "/ipc/selftest/retry");
      if (!res.ok) {
        setActionError(formatErrorMessage(res.message, res.code, "Self-test retry failed."));
      }
    } catch {
      setActionError("Unable to reach local agent.");
    } finally {
      setRetryingSelfTest(false);
    }
  };

  const handleFinishUninstall = async () => {
    if (uninstalling) return;
    setUninstalling(true);
    if (cfg && cfg.port > 0) {
      await ipcFetch(cfg, "/ipc/uninstall/finish").catch(() => {});
    }
    invoke("exit_app").catch(() => {});
  };

  return (
    <aside className="h-screen w-full bg-bg-surface flex flex-col justify-between select-none overflow-hidden">
      {/* Top Header */}
      <div className="px-5 pt-5 pb-4 border-b border-white/10 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-mono tabular-nums text-2xl font-bold tracking-tight text-text-primary leading-none">
            {pcLabel}
          </h1>
          <p className="text-sm font-semibold text-text-secondary truncate mt-1.5">{shopName}</p>
        </div>
        {statusBadge && (
          <span
            className={`shrink-0 px-2.5 py-1 rounded-full text-xs font-semibold ${statusBadge.className}`}
          >
            {statusBadge.label}
          </span>
        )}
      </div>

      {/* Top/Middle Banner Area (full-bleed, no padding) */}
      <div className="flex-1 min-h-0 flex flex-col">
        {(mode === "ACTIVE_GUEST" || mode === "ACTIVE_MEMBER") && (
          <div className="relative flex-1 min-h-0 bg-bg-base overflow-hidden">
            <img
              src="/promo-banner.webp"
              alt="Shop Promo Banner"
              draggable={false}
              className="w-full h-full object-cover object-center"
            />
            <div className="absolute inset-0 bg-gradient-to-b from-bg-base/85 via-bg-base/20 to-bg-base/95 flex flex-col justify-between p-5">
              <div>
                <span className="inline-block px-2.5 py-0.5 rounded-full bg-brand-primary/90 text-text-primary text-[10px] font-bold uppercase tracking-wider">
                  Weekend Promo
                </span>
                <h2 className="mt-2.5 text-xl font-bold tracking-tight text-text-primary leading-tight">
                  Top Up ₱100,
                  <br />
                  Get +30 Mins Free
                </h2>
              </div>
              <div className="space-y-1">
                <p className="text-xs font-medium text-text-primary/90">
                  Member Balance Bonus
                </p>
                <p className="text-[11px] text-text-secondary leading-snug">
                  Ask the counter to top up your account and save unused time for your next visit.
                </p>
              </div>
            </div>
          </div>
        )}

        {mode === "MAINTENANCE" && (
          <div className="rounded-2xl border border-white/10 bg-bg-base p-4 space-y-2">
            <div className="flex items-center gap-2 text-status-paused text-sm font-semibold">
              <Wrench className="w-4 h-4 shrink-0" />
              <span>Maintenance Mode</span>
            </div>
            <p className="text-xs text-text-secondary leading-relaxed">
              This PC is unlocked for owner maintenance. Lock the PC when finished.
            </p>
          </div>
        )}

        {mode === "OFFLINE_UNLOCKED" && (
          <div className="rounded-2xl border border-white/10 bg-bg-base p-4 space-y-2">
            <div className="flex items-center gap-2 text-status-warning text-sm font-semibold">
              <WifiOff className="w-4 h-4 shrink-0" />
              <span>Offline Unlocked</span>
            </div>
            <p className="text-xs text-text-secondary leading-relaxed">
              Unlocked via emergency offline code. Lock the PC when done.
            </p>
          </div>
        )}

        {mode === "ERROR_UNLOCKED" && (
          <div className="rounded-2xl border border-white/10 bg-bg-base p-4 space-y-3">
            <div className="flex items-center gap-2 text-status-danger text-sm font-semibold">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>Self-Test Failed</span>
            </div>
            <p className="text-xs text-text-secondary leading-relaxed">
              {String(data.message ?? "Check network connection and retry.")}
            </p>
            <button
              type="button"
              disabled={retryingSelfTest}
              onClick={handleRetrySelfTest}
              className="w-full py-2.5 px-3 rounded-xl bg-brand-primary hover:bg-brand-hover disabled:opacity-50 text-text-primary text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {retryingSelfTest ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              {retryingSelfTest ? "Retrying..." : "Retry Self-Test"}
            </button>
          </div>
        )}

        {actionError && (
          <div className="mt-3 rounded-xl bg-status-danger/15 px-3.5 py-2.5 text-xs text-status-danger animate-fade-in">
            {actionError}
          </div>
        )}
      </div>

      {/* Bottom Stack: Timer + Account Details + Actions */}
      <div className="px-5 py-4 border-t border-white/10 space-y-3 bg-bg-surface">
        {(mode === "ACTIVE_GUEST" || mode === "ACTIVE_MEMBER") && (
          <div className="space-y-2.5">
            {pinSuccess && (
              <div className="rounded-xl bg-status-active/15 px-3.5 py-2 flex items-center gap-2 text-xs font-medium text-status-active animate-fade-in">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>PIN updated successfully.</span>
              </div>
            )}

            <div
              className={`rounded-2xl border p-4 text-center transition-colors ${
                lowTimeAlert
                  ? "border-white/10 bg-status-danger/10"
                  : "border-white/10 bg-bg-base"
              }`}
            >
              <div
                className={`text-[11px] font-semibold uppercase tracking-wider mb-1 ${
                  lowTimeAlert ? "text-status-danger" : "text-text-secondary"
                }`}
              >
                {lowTimeAlert ? "Low Time — Save Your Work" : "Time Remaining"}
              </div>
              <div
                className={`font-mono tabular-nums text-4xl font-bold tracking-tight ${
                  lowTimeAlert ? "text-status-danger" : "text-text-primary"
                }`}
              >
                {formatCountdown(remaining)}
              </div>
              <div className="mt-2.5 pt-2.5 border-t border-white/10 flex items-center justify-between gap-2 text-xs">
                <span className="text-text-secondary flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-text-muted" />
                  Account
                </span>
                <span className="font-semibold text-text-primary truncate max-w-[140px]">
                  {mode === "ACTIVE_MEMBER" ? memberUsername : "Walk-in Guest"}
                </span>
              </div>
            </div>
          </div>
        )}

        <div className="space-y-2">
        {(mode === "ACTIVE_MEMBER" || mode === "ACTIVE_GUEST") && (
          <>
            {mode === "ACTIVE_MEMBER" && (
              <button
                type="button"
                onClick={() => {
                  setPinError(null);
                  setShowChangePin(true);
                }}
                className="w-full py-2.5 px-3.5 rounded-xl bg-bg-subtle hover:bg-border-subtle text-text-primary text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <KeyRound className="w-4 h-4 text-text-secondary" />
                Change PIN
              </button>
            )}

            {confirmLogout ? (
              <div className="rounded-xl border border-white/10 bg-bg-base p-3 space-y-2.5 animate-scale-in">
                <p className="text-xs text-text-secondary text-center">
                  {mode === "ACTIVE_MEMBER"
                    ? "Log out & save remaining time?"
                    : "End session & forfeit remaining time?"}
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={loggingOut}
                    onClick={() => setConfirmLogout(false)}
                    className="flex-1 py-2 rounded-lg bg-bg-subtle hover:bg-border-subtle text-text-secondary text-xs font-medium transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={loggingOut}
                    onClick={handleMemberLogout}
                    className="flex-1 py-2 rounded-lg bg-status-danger hover:bg-status-danger/90 disabled:opacity-50 text-text-primary text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    {loggingOut && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {loggingOut ? "Logging out..." : "Confirm"}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmLogout(true)}
                className="w-full py-2.5 px-3.5 rounded-xl bg-brand-primary hover:bg-brand-hover text-text-primary text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                Log Out
              </button>
            )}
          </>
        )}

        {(mode === "MAINTENANCE" || mode === "OFFLINE_UNLOCKED") && (
          <>
            <button
              type="button"
              disabled={lockingNow}
              onClick={handleLockNow}
              className="w-full py-2.5 px-3.5 rounded-xl bg-brand-primary hover:bg-brand-hover disabled:opacity-50 text-text-primary text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {lockingNow ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Lock className="w-4 h-4" />
              )}
              {lockingNow ? "Locking..." : "Lock PC Now"}
            </button>
            {mode === "MAINTENANCE" && (
              <button
                type="button"
                onClick={() => setShowUninstall(true)}
                className="w-full py-2.5 px-3.5 rounded-xl bg-status-danger/10 text-status-danger hover:bg-status-danger/20 text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Uninstall PisoLite
              </button>
            )}
          </>
        )}
        </div>
      </div>

      {/* Change PIN Overlay */}
      {showChangePin && (
        <div className="fixed inset-0 bg-bg-base/85 flex items-center justify-center p-4 z-50 animate-fade-in">
          <form
            onSubmit={handleChangePin}
            className="w-full rounded-2xl border border-white/10 bg-bg-surface p-4 space-y-3.5 animate-scale-in"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-text-primary">Change Member PIN</h3>
              <button
                type="button"
                onClick={() => setShowChangePin(false)}
                className="p-1 rounded-lg text-text-muted hover:text-text-primary hover:bg-bg-subtle transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2.5">
              <input
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                spellCheck={false}
                placeholder="Current PIN"
                value={currentPin}
                onChange={(e) => setCurrentPin(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-bg-base px-3.5 py-2.5 text-sm font-mono tabular-nums text-text-primary placeholder:text-text-muted focus:outline-none focus:border-brand-primary transition-colors"
              />
              <input
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                spellCheck={false}
                placeholder="New PIN (4–6 digits)"
                value={newPin}
                onChange={(e) => setNewPin(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-bg-base px-3.5 py-2.5 text-sm font-mono tabular-nums text-text-primary placeholder:text-text-muted focus:outline-none focus:border-brand-primary transition-colors"
              />
            </div>
            {pinError && <p className="text-xs text-status-danger">{pinError}</p>}
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowChangePin(false)}
                className="flex-1 py-2.5 rounded-xl bg-bg-subtle hover:bg-border-subtle text-text-secondary text-xs font-semibold transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={changingPin || !currentPin || newPin.length < 4}
                className="flex-1 py-2.5 rounded-xl bg-brand-primary hover:bg-brand-hover disabled:opacity-50 text-text-primary text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                {changingPin && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {changingPin ? "Saving..." : "Save PIN"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Uninstall Overlay (Owner-Verified via TOTP / Challenge / Recovery) */}
      {showUninstall && (
        <div className="fixed inset-0 bg-bg-base/85 flex items-center justify-center p-4 z-50 animate-fade-in">
          <div className="w-full rounded-2xl border border-white/10 bg-bg-surface p-4 space-y-3.5 animate-scale-in">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-text-primary flex items-center gap-1.5">
                <Trash2 className="w-4 h-4 text-status-danger" />
                Uninstall PisoLite
              </h3>
              {!uninstallDone && (
                <button
                  type="button"
                  onClick={() => setShowUninstall(false)}
                  className="p-1 rounded-lg text-text-muted hover:text-text-primary hover:bg-bg-subtle transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {uninstallDone ? (
              <div className="space-y-3">
                <div className="rounded-xl bg-status-active/15 px-3 py-2.5 flex items-center gap-2 text-xs font-medium text-status-active">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Owner verified. Uninstall ready to finalize.</span>
                </div>
                <button
                  type="button"
                  disabled={uninstalling}
                  onClick={handleFinishUninstall}
                  className="w-full py-2.5 rounded-xl bg-brand-primary hover:bg-brand-hover disabled:opacity-50 text-text-primary text-xs font-semibold transition-colors cursor-pointer"
                >
                  Finish &amp; Close
                </button>
              </div>
            ) : uninstallPreflightLoading ? (
              <div className="py-6 flex flex-col items-center justify-center gap-2 text-xs text-text-secondary">
                <Loader2 className="w-5 h-5 animate-spin text-brand-primary" />
                <span>Checking system state...</span>
              </div>
            ) : (
              <form onSubmit={handleExecuteUninstall} autoComplete="off" className="space-y-3">
                {deepFreezeTool && (
                  <label className="flex items-start gap-2 rounded-xl border border-white/10 bg-status-warning/10 p-2.5 text-xs text-status-warning cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmThawed}
                      onChange={(e) => setConfirmThawed(e.target.checked)}
                      className="mt-0.5 accent-brand-primary"
                    />
                    <span className="leading-snug">
                      I confirm <strong>{deepFreezeTool}</strong> is THAWED before uninstalling.
                    </span>
                  </label>
                )}

                {uninstallIsPaired && (
                  <>
                    <div className="flex gap-1 rounded-lg bg-bg-base p-1 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setUninstallMethod("totp")}
                        className={`flex-1 py-1.5 rounded-md cursor-pointer transition-colors ${
                          uninstallMethod === "totp"
                            ? "bg-bg-subtle text-text-primary font-semibold"
                            : "text-text-secondary hover:text-text-primary"
                        }`}
                      >
                        TOTP
                      </button>
                      <button
                        type="button"
                        onClick={handleRequestUninstallChallenge}
                        className={`flex-1 py-1.5 rounded-md cursor-pointer transition-colors ${
                          uninstallMethod === "challenge"
                            ? "bg-bg-subtle text-text-primary font-semibold"
                            : "text-text-secondary hover:text-text-primary"
                        }`}
                      >
                        Challenge
                      </button>
                      <button
                        type="button"
                        onClick={() => setUninstallMethod("recovery")}
                        className={`flex-1 py-1.5 rounded-md cursor-pointer transition-colors ${
                          uninstallMethod === "recovery"
                            ? "bg-bg-subtle text-text-primary font-semibold"
                            : "text-text-secondary hover:text-text-primary"
                        }`}
                      >
                        Recovery
                      </button>
                    </div>

                    {uninstallMethod === "challenge" && uninstallChallenge && (
                      <div className="rounded-xl bg-bg-base border border-white/10 p-2.5 text-center">
                        <div className="text-[10px] uppercase tracking-wider text-text-secondary">
                          Challenge Code
                        </div>
                        <div className="font-mono tabular-nums text-xl font-bold tracking-widest text-brand-primary mt-0.5">
                          {uninstallChallenge}
                        </div>
                      </div>
                    )}

                    <input
                      type={uninstallMethod === "recovery" ? "password" : "text"}
                      inputMode={uninstallMethod === "recovery" ? "text" : "numeric"}
                      autoComplete="new-password"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder={
                        uninstallMethod === "recovery"
                          ? "Recovery Password"
                          : "Enter 6-digit code"
                      }
                      value={uninstallCode}
                      onChange={(e) => setUninstallCode(e.target.value)}
                      className="w-full rounded-xl border border-white/10 bg-bg-base px-3 py-2 text-sm font-mono tabular-nums text-text-primary placeholder:text-text-muted focus:outline-none focus:border-brand-primary transition-colors"
                    />
                  </>
                )}

                {uninstallError && <p className="text-xs text-status-danger">{uninstallError}</p>}

                <div className="flex gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={uninstalling}
                    onClick={() => setShowUninstall(false)}
                    className="flex-1 py-2.5 rounded-xl bg-bg-subtle hover:bg-border-subtle text-text-secondary text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={
                      uninstalling ||
                      (Boolean(deepFreezeTool) && !confirmThawed) ||
                      (uninstallIsPaired && !uninstallCode.trim())
                    }
                    className="flex-1 py-2.5 rounded-xl bg-status-danger hover:bg-status-danger/90 disabled:opacity-50 text-text-primary text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    {uninstalling && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {uninstalling ? "Verifying..." : "Verify & Uninstall"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
