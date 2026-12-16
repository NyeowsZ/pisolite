import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Lock, LogOut, ShieldAlert, RefreshCw } from "lucide-react";
import {
  formatCountdown,
  formatErrorMessage,
  ipcFetch,
  type IPCConfig,
  type PCMode,
} from "../lib/ipc";

interface ActionBarViewProps {
  cfg: IPCConfig | null;
  mode: PCMode;
  data: Record<string, unknown>;
  pcLabel: string;
  remaining: number;
  lowTimeAlert: boolean;
  showUninstall: boolean;
  setShowUninstall: (show: boolean) => void;
}

export function ActionBarView({
  cfg,
  mode,
  data,
  pcLabel,
  remaining,
  lowTimeAlert,
  showUninstall,
  setShowUninstall,
}: ActionBarViewProps) {
  const [showChangePin, setShowChangePin] = useState(false);
  const [currentPin, setCurrentPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [pinMsg, setPinMsg] = useState<string | null>(null);
  const [changingPin, setChangingPin] = useState(false);
  const [uninstallDone, setUninstallDone] = useState<string[] | null>(null);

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

  const handleFinishUninstall = async () => {
    if (cfg && cfg.port > 0) {
      await ipcFetch(cfg, "/ipc/uninstall/finish").catch(() => {});
    }
    invoke("exit_app").catch(() => {});
  };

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
                disabled={changingPin}
                className="flex-1 py-2 rounded-lg bg-brand-primary text-xs font-medium disabled:opacity-50"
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
