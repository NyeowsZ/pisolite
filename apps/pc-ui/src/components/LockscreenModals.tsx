import { useState } from "react";
import { Ban, ArrowRightLeft, Wrench, Loader2 } from "lucide-react";
import { formatCountdown, formatErrorMessage, ipcFetch, type IPCConfig } from "../lib/ipc";
import type { BanInfo, OfflineMethod, TransferInfo } from "../types/agent";

interface LockscreenModalsProps {
  cfg: IPCConfig | null;
  banInfo: BanInfo | null;
  onCloseBan: () => void;
  transferInfo: TransferInfo | null;
  onCloseTransfer: () => void;
  transferring: boolean;
  onConfirmTransfer: () => void;
  showOfflineModal: boolean;
  onCloseOfflineModal: () => void;
}

export function LockscreenModals({
  cfg,
  banInfo,
  onCloseBan,
  transferInfo,
  onCloseTransfer,
  transferring,
  onConfirmTransfer,
  showOfflineModal,
  onCloseOfflineModal,
}: LockscreenModalsProps) {
  const [offlineMethod, setOfflineMethod] = useState<OfflineMethod>("totp");
  const [offlineCode, setOfflineCode] = useState("");
  const [challengeCode, setChallengeCode] = useState<string | null>(null);
  const [offlineError, setOfflineError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);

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
        onCloseOfflineModal();
        setOfflineCode("");
        setChallengeCode(null);
      }
    } catch {
      setOfflineError("Unable to reach local agent");
    } finally {
      setUnlocking(false);
    }
  };

  return (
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
              onClick={onCloseBan}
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
              Already logged in on{" "}
              <span className="text-text-primary font-medium">{transferInfo.activePcLabel}</span>.
              Transfer your session to this PC? This will log out and lock{" "}
              {transferInfo.activePcLabel}.
            </p>
            {transferInfo.sourceOffline && (
              <p className="text-xs text-status-warning">
                Note: {transferInfo.activePcLabel} is currently offline. Please notify the counter.
              </p>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onCloseTransfer}
                className="flex-1 py-2 rounded-lg bg-bg-subtle text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={onConfirmTransfer}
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
                onClick={onCloseOfflineModal}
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
              placeholder={
                offlineMethod === "recovery" ? "Recovery Password" : "Enter 6-digit code"
              }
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
}
