import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Lock,
  LogOut,
  ShieldAlert,
  KeyRound,
  Wrench,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Clock,
  Ban,
  ArrowRightLeft,
  Loader2,
} from "lucide-react";
import {
  buildWallpaperUrl,
  buildWSUrl,
  formatCountdown,
  formatErrorMessage,
  ipcFetch,
  isLockscreenMode,
  playLowTimePing,
  type IPCConfig,
  type PCMode,
  type WSEnvelope,
} from "./lib/ipc";
import { PairingQRCode } from "./components/PairingQRCode";

interface RatePreset {
  label: string;
  minutes: number;
  price: number;
}

interface SelfTestStep {
  name: string;
  status: "pending" | "pass" | "fail";
  detail?: string;
}

export default function App() {
  const [cfg, setCfg] = useState<IPCConfig | null>(null);
  const [mode, setMode] = useState<PCMode>("LOCKED");
  const [data, setData] = useState<Record<string, unknown>>({});
  const [remaining, setRemaining] = useState<number>(0);
  const [lowTimeAlert, setLowTimeAlert] = useState<boolean>(false);

  // Member login & modals
  const [username, setUsername] = useState("");
  const [pin, setPin] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [changingPin, setChangingPin] = useState(false);
  const [banInfo, setBanInfo] = useState<{ reason: string; balanceSeconds: number } | null>(null);
  const [transferInfo, setTransferInfo] = useState<{
    activePcLabel: string;
    sourceOffline: boolean;
  } | null>(null);

  // Change PIN modal
  const [showChangePin, setShowChangePin] = useState(false);
  const [currentPin, setCurrentPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [pinMsg, setPinMsg] = useState<string | null>(null);

  // Offline unlock modal
  const [showOfflineModal, setShowOfflineModal] = useState(false);
  const [offlineMethod, setOfflineMethod] = useState<"totp" | "challenge" | "recovery">("totp");
  const [offlineCode, setOfflineCode] = useState("");
  const [challengeCode, setChallengeCode] = useState<string | null>(null);
  const [offlineError, setOfflineError] = useState<string | null>(null);

  // Uninstall modal
  const [showUninstall, setShowUninstall] = useState(false);
  const [uninstallDone, setUninstallDone] = useState<string[] | null>(null);

  useEffect(() => {
    invoke<IPCConfig>("get_ipc_config")
      .then((c) => setCfg(c))
      .catch(() => {
        setCfg({ port: 0, token: "" });
      });
  }, []);

  useEffect(() => {
    invoke("sync_windows_for_mode", { locked: isLockscreenMode(mode) }).catch(() => {});
  }, [mode]);

  useEffect(() => {
    if (!cfg || cfg.port === 0) return;

    let ws: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let closed = false;

    const connect = () => {
      if (closed) return;
      ws = new WebSocket(buildWSUrl(cfg));
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as WSEnvelope;
          if (msg.type === "STATE_UPDATE" && msg.mode) {
            setMode(msg.mode);
            setData(msg.data ?? {});
            if (typeof msg.data?.remaining_seconds === "number") {
              setRemaining(msg.data.remaining_seconds);
            }
            setLowTimeAlert(Boolean(msg.data?.low_time_alert));
          } else if (msg.type === "TIMER_TICK" && msg.data) {
            if (typeof msg.data.remaining_seconds === "number") {
              setRemaining(msg.data.remaining_seconds);
            }
            setLowTimeAlert(Boolean(msg.data.low_time_alert));
            if (msg.data.trigger_ping) {
              playLowTimePing();
            }
          } else if (msg.type === "UNINSTALL_PROMPT") {
            setShowUninstall(true);
            invoke("set_dialog_visible", { visible: true }).catch(() => {});
          }
        } catch {
          // Ignore malformed frame
        }
      };
      ws.onclose = () => {
        if (!closed) {
          timer = setTimeout(connect, 500);
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (timer) clearTimeout(timer);
      ws?.close();
    };
  }, [cfg]);

  const handleMemberLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cfg || cfg.port === 0 || loggingIn) return;
    setLoggingIn(true);
    setLoginError(null);
    setBanInfo(null);
    setTransferInfo(null);
    try {
      const res = await ipcFetch(cfg, "/ipc/member/login", {
        body: { username: username.trim(), pin },
      });
      if (!res.ok) {
        if (res.code === "ACCOUNT_BANNED") {
          setBanInfo({
            reason: String(res.reason ?? "Account suspended by shop owner."),
            balanceSeconds: Number(res.balance_seconds ?? 0),
          });
        } else if (res.code === "MEMBER_ACTIVE_ELSEWHERE") {
          setTransferInfo({
            activePcLabel: String(res.active_pc_label ?? "another PC"),
            sourceOffline: Boolean(res.source_offline),
          });
        } else {
          setLoginError(formatErrorMessage(res.message, res.code, "Login failed."));
        }
      } else {
        setUsername("");
        setPin("");
      }
    } catch {
      setLoginError("Unable to reach local agent");
    } finally {
      setLoggingIn(false);
    }
  };

  const handleConfirmTransfer = async () => {
    if (!cfg || cfg.port === 0 || transferring) return;
    setTransferring(true);
    try {
      const res = await ipcFetch(cfg, "/ipc/member/transfer-confirm", {
        body: { username: username.trim(), pin },
      });
      if (!res.ok) {
        setTransferInfo(null);
        setLoginError(formatErrorMessage(res.message, res.code, "Transfer failed."));
      } else {
        setTransferInfo(null);
        setUsername("");
        setPin("");
      }
    } catch {
      setTransferInfo(null);
      setLoginError("Transfer request failed");
    } finally {
      setTransferring(false);
    }
  };

  const handleChangePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cfg || cfg.port === 0 || changingPin) return;
    setChangingPin(true);
    setPinMsg(null);
    try {
      const res = await ipcFetch(cfg, "/ipc/member/change-pin", {
        body: { current_pin: currentPin, new_pin: newPin },
      });
      if (!res.ok) {
        setPinMsg(formatErrorMessage(res.message, res.code, "Failed to update PIN."));
      } else {
        setShowChangePin(false);
        setCurrentPin("");
        setNewPin("");
      }
    } catch {
      setPinMsg("Failed to reach local agent");
    } finally {
      setChangingPin(false);
    }
  };

  const handleRequestChallenge = async () => {
    if (!cfg || cfg.port === 0) return;
    const res = await ipcFetch(cfg, "/ipc/offline/challenge");
    if (res.ok && typeof res.challenge_code === "string") {
      setChallengeCode(res.challenge_code);
      setOfflineMethod("challenge");
    }
  };

  const handleOfflineUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cfg || cfg.port === 0 || unlocking) return;
    setUnlocking(true);
    setOfflineError(null);
    try {
      const res = await ipcFetch(cfg, "/ipc/offline/unlock", {
        body: {
          method: offlineMethod,
          code: offlineCode.trim(),
          challenge_code: challengeCode ?? undefined,
        },
      });
      if (!res.ok) {
        setOfflineError(formatErrorMessage(res.message, res.code, "Invalid code."));
      } else {
        setShowOfflineModal(false);
        setOfflineCode("");
        setChallengeCode(null);
      }
    } catch {
      setOfflineError("Unable to reach local agent");
    } finally {
      setUnlocking(false);
    }
  };

  const handleFinishUninstall = async () => {
    if (cfg && cfg.port > 0) {
      await ipcFetch(cfg, "/ipc/uninstall/finish").catch(() => {});
    }
    invoke("exit_app").catch(() => {});
  };

  const pcLabel = String(data.pc_label ?? "PC-01");
  const shopName = String(data.shop_name ?? "PisoLite Shop");
  const isOnline = data.is_online !== false;
  const presets = (Array.isArray(data.rate_presets) ? data.rate_presets : []) as RatePreset[];
  const selfTestSteps = (Array.isArray(data.steps) ? data.steps : []) as SelfTestStep[];
  const hasWallpaper = Boolean(data.has_wallpaper) && cfg !== null && cfg.port > 0;
  const wallpaperUrl = hasWallpaper ? buildWallpaperUrl(cfg, Number(data.wallpaper_rev ?? 0)) : null;

  if (!isLockscreenMode(mode)) {
    return (
      <aside className="h-screen w-full bg-bg-surface border-l border-border-subtle p-4 flex flex-col justify-between">
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold tracking-tight text-text-primary">{pcLabel}</span>
            <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-bg-subtle text-text-secondary">
              {mode === "ACTIVE_MEMBER"
                ? String(data.member_username ?? "Member")
                : mode === "ACTIVE_GUEST"
                  ? "Guest"
                  : mode === "MAINTENANCE"
                    ? "Maintenance"
                    : mode === "OFFLINE_UNLOCKED"
                      ? "Offline Unlock"
                      : "Self-Test Error"}
            </span>
          </div>

          {(mode === "ACTIVE_GUEST" || mode === "ACTIVE_MEMBER") && (
            <div
              className={`rounded-xl border p-4 text-center ${
                lowTimeAlert
                  ? "border-white/10 bg-status-danger/10 animate-pulse"
                  : "border-border-subtle bg-bg-base"
              }`}
            >
              <div className="text-xs uppercase tracking-wider text-text-secondary mb-1">
                Time Remaining
              </div>
              <div
                className={`font-mono tabular-nums text-3xl font-bold ${
                  lowTimeAlert ? "text-status-danger" : "text-text-primary"
                }`}
              >
                {formatCountdown(remaining)}
              </div>
            </div>
          )}

          {mode === "ERROR_UNLOCKED" && (
            <div className="rounded-xl border border-white/10 bg-bg-base p-3 space-y-2">
              <div className="flex items-center gap-2 text-status-warning text-sm font-medium">
                <ShieldAlert className="w-4 h-4" />
                <span>Self-Test Failed</span>
              </div>
              <p className="text-xs text-text-secondary">{String(data.message ?? "Check connection")}</p>
              <button
                type="button"
                onClick={() => cfg && ipcFetch(cfg, "/ipc/selftest/retry")}
                className="w-full py-2 px-3 rounded-lg bg-brand-primary hover:bg-brand-hover text-text-primary text-xs font-medium flex items-center justify-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry Self-Test
              </button>
            </div>
          )}
        </div>

        <div className="space-y-2">
          {mode === "ACTIVE_MEMBER" && (
            <>
              <button
                type="button"
                onClick={() => setShowChangePin(true)}
                className="w-full py-2 px-3 rounded-lg border border-border-subtle hover:bg-bg-subtle text-text-secondary text-xs font-medium"
              >
                Change PIN
              </button>
              <button
                type="button"
                onClick={() => cfg && ipcFetch(cfg, "/ipc/member/logout")}
                className="w-full py-2.5 px-3 rounded-lg bg-bg-subtle hover:bg-border-subtle text-text-primary text-sm font-medium flex items-center justify-center gap-2"
              >
                <LogOut className="w-4 h-4" />
                Log Out
              </button>
            </>
          )}
          {(mode === "MAINTENANCE" || mode === "OFFLINE_UNLOCKED") && (
            <>
              <button
                type="button"
                onClick={() => cfg && ipcFetch(cfg, "/ipc/local/lock-now")}
                className="w-full py-2.5 px-3 rounded-lg bg-brand-primary hover:bg-brand-hover text-text-primary text-sm font-medium flex items-center justify-center gap-2"
              >
                <Lock className="w-4 h-4" />
                Lock PC Now
              </button>
              {mode === "MAINTENANCE" && (
                <button
                  type="button"
                  onClick={() => setShowUninstall(true)}
                  className="w-full py-2 px-3 rounded-lg bg-status-danger/10 text-status-danger hover:bg-status-danger/20 text-xs font-medium"
                >
                  Uninstall PisoLite
                </button>
              )}
            </>
          )}
        </div>

        {showChangePin && (
          <div className="fixed inset-0 bg-bg-base/85 flex items-center justify-center p-4 z-50">
            <form
              onSubmit={handleChangePin}
              className="w-full max-w-xs rounded-xl border border-border-subtle bg-bg-surface p-4 space-y-3"
            >
              <h3 className="text-sm font-semibold">Change Member PIN</h3>
              <input
                type="password"
                placeholder="Current PIN"
                value={currentPin}
                onChange={(e) => setCurrentPin(e.target.value)}
                className="w-full rounded-lg border border-border-subtle bg-bg-base px-3 py-2 text-xs font-mono"
              />
              <input
                type="password"
                placeholder="New PIN (4-6 digits)"
                value={newPin}
                onChange={(e) => setNewPin(e.target.value)}
                className="w-full rounded-lg border border-border-subtle bg-bg-base px-3 py-2 text-xs font-mono"
              />
              {pinMsg && <p className="text-xs text-status-danger">{pinMsg}</p>}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowChangePin(false)}
                  className="flex-1 py-2 rounded-lg bg-bg-subtle text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2 rounded-lg bg-brand-primary text-xs font-medium"
                >
                  Save PIN
                </button>
              </div>
            </form>
          </div>
        )}

        {showUninstall && (
          <div className="fixed inset-0 bg-bg-base/85 flex items-center justify-center p-4 z-50">
            <div className="w-full max-w-xs rounded-xl border border-border-subtle bg-bg-surface p-4 space-y-3">
              <h3 className="text-sm font-semibold">Uninstall PisoLite</h3>
              {uninstallDone ? (
                <>
                  <p className="text-xs text-status-active">Uninstall complete.</p>
                  <button
                    type="button"
                    onClick={handleFinishUninstall}
                    className="w-full py-2 rounded-lg bg-brand-primary text-xs font-medium"
                  >
                    Finish &amp; Close
                  </button>
                </>
              ) : (
                <>
                  <p className="text-xs text-text-secondary">
                    Ensure Deep Freeze is THAWED before uninstalling.
                  </p>
                  <button
                    type="button"
                    onClick={() => setUninstallDone(["Policies restored", "Service removed"])}
                    className="w-full py-2 rounded-lg bg-status-danger text-xs font-medium"
                  >
                    Confirm Uninstall
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowUninstall(false)}
                    className="w-full py-2 rounded-lg bg-bg-subtle text-xs"
                  >
                    Cancel
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </aside>
    );
  }

  const neonDarkGradient =
    "radial-gradient(ellipse at 15% 20%, rgba(124, 58, 237, 0.36), transparent 52%), radial-gradient(ellipse at 80% 85%, rgba(168, 85, 247, 0.24), transparent 50%), linear-gradient(135deg, #07050f 0%, #120926 52%, #090613 100%)";

  const displayRates: RatePreset[] = [
    { label: "15 mins", minutes: 15, price: 5 },
    { label: "30 mins", minutes: 30, price: 10 },
    { label: "1 hour", minutes: 60, price: 20 },
    { label: "3 hours", minutes: 180, price: 50 },
  ];

  const lockscreenModals = (
    <>
      {banInfo && (
        <div className="fixed inset-0 bg-bg-base/85 flex items-center justify-center p-4 z-50 animate-fade-in">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-bg-surface p-6 space-y-4 animate-scale-in">
            <div className="flex items-center gap-2 text-status-danger font-semibold">
              <Ban className="w-5 h-5" />
              <span>Account Suspended / Banned</span>
            </div>
            <p className="text-sm text-text-secondary">{banInfo.reason}</p>
            <div className="rounded-lg bg-bg-base border border-border-subtle p-3 text-xs">
              Frozen Remaining Time:{" "}
              <span className="font-mono tabular-nums font-semibold text-text-primary">
                {formatCountdown(banInfo.balanceSeconds)}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setBanInfo(null)}
              className="w-full py-2 rounded-lg bg-bg-subtle text-sm"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {transferInfo && (
        <div className="fixed inset-0 bg-bg-base/85 flex items-center justify-center p-4 z-50 animate-fade-in">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-bg-surface p-6 space-y-4 animate-scale-in">
            <div className="flex items-center gap-2 text-brand-primary font-semibold">
              <ArrowRightLeft className="w-5 h-5" />
              <span>Transfer Active Session?</span>
            </div>
            <p className="text-sm text-text-secondary">
              Already logged in on <span className="text-text-primary font-medium">{transferInfo.activePcLabel}</span>.
              Transfer your session to this PC? This will log out and lock {transferInfo.activePcLabel}.
            </p>
            {transferInfo.sourceOffline && (
              <p className="text-xs text-status-warning">
                Note: {transferInfo.activePcLabel} is currently offline. Please notify the counter.
              </p>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setTransferInfo(null)}
                className="flex-1 py-2 rounded-lg bg-bg-subtle text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmTransfer}
                disabled={transferring}
                className="flex-1 py-2 rounded-lg bg-brand-primary hover:bg-brand-hover disabled:opacity-50 text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                {transferring && <Loader2 className="w-4 h-4 animate-spin" />}
                {transferring ? "Transferring..." : "Confirm Transfer"}
              </button>
            </div>
          </div>
        </div>
      )}

      {showOfflineModal && (
        <div className="fixed inset-0 bg-bg-base/80 flex items-center justify-center p-4 z-50 animate-fade-in">
          <form
            onSubmit={handleOfflineUnlock}
            autoComplete="off"
            className="w-full max-w-md rounded-2xl border border-white/10 bg-bg-surface p-6 space-y-4 animate-scale-in"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold flex items-center gap-2">
                <Wrench className="w-4 h-4 text-brand-primary" />
                Owner Offline Unlock
              </h3>
              <button
                type="button"
                onClick={() => setShowOfflineModal(false)}
                className="text-xs text-text-secondary hover:text-text-primary cursor-pointer"
              >
                Cancel
              </button>
            </div>

            <div className="flex gap-1 rounded-lg bg-bg-base p-1 text-xs">
              <button
                type="button"
                onClick={() => setOfflineMethod("totp")}
                className={`flex-1 py-1.5 rounded-md cursor-pointer transition-colors ${offlineMethod === "totp" ? "bg-bg-subtle text-text-primary font-medium" : "text-text-secondary hover:text-text-primary"}`}
              >
                6-Digit TOTP
              </button>
              <button
                type="button"
                onClick={handleRequestChallenge}
                className={`flex-1 py-1.5 rounded-md cursor-pointer transition-colors ${offlineMethod === "challenge" ? "bg-bg-subtle text-text-primary font-medium" : "text-text-secondary hover:text-text-primary"}`}
              >
                Challenge
              </button>
              <button
                type="button"
                onClick={() => setOfflineMethod("recovery")}
                className={`flex-1 py-1.5 rounded-md cursor-pointer transition-colors ${offlineMethod === "recovery" ? "bg-bg-subtle text-text-primary font-medium" : "text-text-secondary hover:text-text-primary"}`}
              >
                Recovery
              </button>
            </div>

            {offlineMethod === "challenge" && challengeCode && (
              <div className="rounded-lg bg-bg-base border border-border-subtle p-3 text-center">
                <div className="text-xs text-text-secondary">Challenge Code</div>
                <div className="font-mono tabular-nums text-2xl font-bold tracking-widest text-brand-primary">
                  {challengeCode}
                </div>
              </div>
            )}

            <input
              type={offlineMethod === "recovery" ? "password" : "text"}
              placeholder={offlineMethod === "recovery" ? "Recovery Password" : "Enter 6-digit code"}
              value={offlineCode}
              onChange={(e) => setOfflineCode(e.target.value)}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              className="w-full rounded-lg border border-transparent bg-bg-base px-3.5 py-2.5 text-sm font-mono tabular-nums text-text-primary placeholder:text-text-muted focus:outline-none focus:border-white/10"
            />
            {offlineError && <p className="text-xs text-status-danger">{offlineError}</p>}
            <button
              type="submit"
              disabled={unlocking || !offlineCode.trim()}
              className="w-full py-2.5 rounded-lg bg-brand-primary hover:bg-brand-hover disabled:opacity-50 text-sm font-medium text-text-primary inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {unlocking && <Loader2 className="w-4 h-4 animate-spin" />}
              {unlocking ? "Verifying..." : "Unlock"}
            </button>
          </form>
        </div>
      )}
    </>
  );

  if (mode === "LOCKED") {
    return (
      <main
        className="h-screen w-screen text-text-primary flex flex-col md:flex-row overflow-hidden bg-cover bg-center relative"
        style={{
          backgroundImage: wallpaperUrl
            ? `linear-gradient(135deg, rgba(7,5,15,0.78), rgba(18,9,38,0.88)), url(${wallpaperUrl})`
            : neonDarkGradient,
        }}
      >
        {/* Left Half: Branding + Rates */}
        <section className="flex-1 flex flex-col justify-between p-8 lg:p-12 overflow-y-auto">
          <header className="flex items-center justify-between">
            <div>
              <p className="text-xs uppercase tracking-widest text-text-secondary">{shopName}</p>
              <h1 className="text-4xl font-bold tracking-tight text-text-primary mt-1">{pcLabel}</h1>
            </div>
          </header>

          <div className="my-auto py-8 max-w-sm space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-widest text-text-secondary">
              Rates
            </h2>
            <div className="divide-y divide-white/10">
              {displayRates.map((p, idx) => (
                <div
                  key={idx}
                  className="py-3.5 flex items-baseline justify-between"
                >
                  <span className="text-base font-medium text-text-primary">{p.label}</span>
                  <span className="font-mono tabular-nums text-lg font-semibold text-brand-primary">
                    ₱{p.price}
                  </span>
                </div>
              ))}
            </div>

            {Boolean(data.grace_cleanup_active) && (
              <div className="rounded-lg bg-status-warning/10 p-3 text-xs text-status-warning">
                Session ended — pay at counter within {String(data.grace_minutes ?? 5)} mins to keep your apps open.
              </div>
            )}
          </div>

          <div className="text-xs text-text-muted">PisoLite</div>
        </section>

        {/* Right Half Sidebar: Flat Member Login */}
        <aside className="w-full md:w-[400px] lg:w-[440px] shrink-0 border-t md:border-t-0 md:border-l border-white/8 bg-bg-surface p-8 lg:p-10 flex flex-col justify-between">
          <div />

          <form onSubmit={handleMemberLogin} autoComplete="off" className="space-y-6">
            <div className="space-y-1.5">
              <h2 className="text-2xl font-semibold tracking-tight text-text-primary">
                Member Login
              </h2>
              <p className="text-sm text-text-secondary leading-relaxed">
                Sign in with your shop account to continue using your saved time balance.
              </p>
            </div>

            <div className="space-y-4">
              <div className="relative">
                <input
                  id="member-username"
                  type="text"
                  placeholder=" "
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  disabled={!isOnline}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  className="peer w-full rounded-xl border border-white/10 bg-bg-base px-4 pt-6 pb-2.5 text-base text-text-primary focus:outline-none focus:border-brand-primary disabled:opacity-50 transition-colors"
                />
                <label
                  htmlFor="member-username"
                  className="pointer-events-none absolute left-4 top-2 text-xs font-medium text-text-secondary transition-all duration-150 peer-placeholder-shown:top-4 peer-placeholder-shown:text-sm peer-placeholder-shown:font-normal peer-placeholder-shown:text-text-muted peer-focus:top-2 peer-focus:text-xs peer-focus:font-medium peer-focus:text-brand-primary"
                >
                  Username
                </label>
              </div>

              <div className="relative">
                <input
                  id="member-pin"
                  type="password"
                  placeholder=" "
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  disabled={!isOnline}
                  autoComplete="new-password"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  className="peer w-full rounded-xl border border-white/10 bg-bg-base px-4 pt-6 pb-2.5 text-base font-mono tabular-nums text-text-primary focus:outline-none focus:border-brand-primary disabled:opacity-50 transition-colors"
                />
                <label
                  htmlFor="member-pin"
                  className="pointer-events-none absolute left-4 top-2 text-xs font-medium text-text-secondary transition-all duration-150 peer-placeholder-shown:top-4 peer-placeholder-shown:text-sm peer-placeholder-shown:font-normal peer-placeholder-shown:text-text-muted peer-focus:top-2 peer-focus:text-xs peer-focus:font-medium peer-focus:text-brand-primary"
                >
                  PIN
                </label>
              </div>
            </div>

            {loginError && <p className="text-xs text-status-danger">{loginError}</p>}

            <button
              type="submit"
              disabled={!isOnline || loggingIn || !username.trim() || !pin}
              className="w-full py-3 rounded-xl bg-brand-primary hover:bg-brand-hover disabled:opacity-50 text-sm font-medium text-text-primary inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {loggingIn && <Loader2 className="w-4 h-4 animate-spin" />}
              {loggingIn ? "Signing in..." : isOnline ? "Log In" : "Offline"}
            </button>

            <p className="text-xs text-text-muted leading-relaxed">
              Playing as a guest? Pay at the counter and your session will start automatically.
            </p>
          </form>

          <div className="flex justify-end text-xs">
            <button
              type="button"
              onClick={() => setShowOfflineModal(true)}
              className="text-text-secondary hover:text-text-primary cursor-pointer"
            >
              Offline Unlock
            </button>
          </div>
        </aside>
        {lockscreenModals}
      </main>
    );
  }

  return (
    <main
      className="h-screen w-screen bg-bg-base text-text-primary flex flex-col justify-between p-8 bg-cover bg-center relative"
      style={{
        backgroundImage: wallpaperUrl
          ? `linear-gradient(135deg, rgba(7,5,15,0.82), rgba(18,9,38,0.9)), url(${wallpaperUrl})`
          : neonDarkGradient,
      }}
    >
      <header className="flex items-center justify-between">
        <div>
          <p className="text-xs uppercase tracking-widest text-text-secondary">{shopName}</p>
          <h1 className="text-3xl font-bold tracking-tight">{pcLabel}</h1>
        </div>
        <span
          className={`px-3 py-1 rounded-full text-xs font-medium ${
            isOnline ? "bg-status-active/15 text-status-active" : "bg-status-warning/15 text-status-warning"
          }`}
        >
          {isOnline ? "Online" : "Offline"}
        </span>
      </header>

      <section className="max-w-3xl w-full mx-auto grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
        {mode === "PAIRING" ? (
          <div className="md:col-span-2 rounded-2xl border border-border-subtle bg-bg-surface p-8 grid grid-cols-1 md:grid-cols-[1fr_auto] gap-8 items-center">
            <div className="text-left space-y-4">
              <div className="space-y-1.5">
                <h2 className="text-2xl font-semibold tracking-tight">Pair This PC</h2>
                <p className="text-sm text-text-secondary leading-relaxed">
                  Scan the QR code with your PisoLite Owner App or enter the pairing code below in the web controller.
                </p>
              </div>
              <div className="pt-2">
                <div className="text-xs uppercase tracking-wider text-text-muted mb-1">
                  Pairing Code
                </div>
                <div className="font-mono tabular-nums text-4xl font-bold tracking-widest text-brand-primary">
                  {String(data.pair_code ?? "------")}
                </div>
              </div>
              {Boolean(data.qr_payload) && (
                <p className="text-xs font-mono text-text-muted break-all">{String(data.qr_payload)}</p>
              )}
            </div>
            <div className="flex justify-center md:justify-end">
              <PairingQRCode
                payload={
                  String(data.qr_payload || "").trim() ||
                  String(data.pair_code || "").trim()
                }
                size={200}
              />
            </div>
          </div>
        ) : mode === "SELFTEST" ? (
          <div className="md:col-span-2 rounded-2xl border border-border-subtle bg-bg-surface p-8 space-y-4">
            <h2 className="text-xl font-semibold">Pre-Lock Self-Test</h2>
            <div className="space-y-2.5">
              {selfTestSteps.map((st, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between rounded-lg bg-bg-base border border-border-subtle px-4 py-2.5 text-sm"
                >
                  <span>{st.name}</span>
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                    {st.status === "pass" ? (
                      <CheckCircle2 className="w-4 h-4 text-status-active" />
                    ) : st.status === "fail" ? (
                      <XCircle className="w-4 h-4 text-status-danger" />
                    ) : (
                      <Clock className="w-4 h-4 text-text-muted" />
                    )}
                    {st.status.toUpperCase()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : mode === "PAUSED" ? (
          <div className="md:col-span-2 rounded-2xl border border-white/10 bg-bg-surface p-8 text-center space-y-3">
            <h2 className="text-xl font-semibold text-status-paused">Session Paused by Owner</h2>
            <div className="font-mono tabular-nums text-5xl font-bold">
              {formatCountdown(Number(data.remaining_seconds ?? remaining))}
            </div>
          </div>
        ) : mode === "SLOT_BLOCKED" ? (
          <div className="md:col-span-2 rounded-2xl border border-white/10 bg-bg-surface p-8 text-center space-y-3">
            <h2 className="text-xl font-semibold text-status-danger">Active PC Limit Reached</h2>
            <p className="text-sm text-text-secondary">
              Active PCs: {String(data.active_count ?? 0)} / {String(data.max_active_pcs ?? 0)}. Turn off another PC or upgrade your plan on the owner app.
            </p>
          </div>
        ) : (
          <>
            <div className="rounded-2xl border border-border-subtle bg-bg-surface/90 p-6 space-y-4">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-text-secondary">
                Rates
              </h2>
              <div className="space-y-2">
                {presets.length === 0 ? (
                  <p className="text-sm text-text-muted">Ask the counter to add time to this PC.</p>
                ) : (
                  presets.map((p, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between py-2 px-3 rounded-lg bg-bg-subtle/60"
                    >
                      <span className="text-sm font-medium">{p.label}</span>
                      <span className="font-mono tabular-nums text-sm font-semibold text-brand-primary">
                        ₱{p.price}
                      </span>
                    </div>
                  ))
                )}
              </div>
              {Boolean(data.grace_cleanup_active) && (
                <div className="rounded-lg bg-status-warning/10 p-3 text-xs text-status-warning">
                  Session ended — pay at counter within {String(data.grace_minutes ?? 5)} mins to keep your apps open.
                </div>
              )}
            </div>

            <form
              onSubmit={handleMemberLogin}
              className="rounded-2xl border border-border-subtle bg-bg-surface/90 p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold uppercase tracking-wider text-text-secondary">
                  Member Login
                </h2>
                {!isOnline && <span className="text-xs text-status-warning">Offline</span>}
              </div>
              <div className="space-y-3">
                <input
                  type="text"
                  placeholder="Username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  disabled={!isOnline}
                  className="w-full rounded-lg border border-border-subtle bg-bg-base px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-white/25 disabled:opacity-50"
                />
                <input
                  type="password"
                  placeholder="PIN"
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  disabled={!isOnline}
                  className="w-full rounded-lg border border-border-subtle bg-bg-base px-3 py-2 text-sm font-mono tabular-nums text-text-primary placeholder:text-text-muted focus:outline-none focus:border-white/25 disabled:opacity-50"
                />
              </div>
              {loginError && <p className="text-xs text-status-danger">{loginError}</p>}
              <button
                type="submit"
                disabled={!isOnline || !username.trim() || !pin}
                className="w-full py-2.5 rounded-lg bg-brand-primary hover:bg-brand-hover disabled:opacity-50 text-sm font-medium text-text-primary"
              >
                Log In
              </button>
            </form>
          </>
        )}
      </section>

      <footer className="flex items-center justify-between text-xs text-text-muted">
        <span>PisoLite PC Agent</span>
        <button
          type="button"
          onClick={() => {
            if (mode === "PAIRING" && cfg && cfg.port > 0) {
              void ipcFetch(cfg, "/ipc/offline/unlock", {
                method: "POST",
                body: { method: "unpaired", code: "" },
              });
            } else {
              setShowOfflineModal(true);
            }
          }}
          className="inline-flex items-center gap-1.5 text-text-secondary hover:text-text-primary"
        >
          <KeyRound className="w-3.5 h-3.5" />
          Owner Offline Unlock
        </button>
      </footer>

      {lockscreenModals}
    </main>
  );
}
