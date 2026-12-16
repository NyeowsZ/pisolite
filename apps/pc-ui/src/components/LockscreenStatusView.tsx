import type { ReactNode } from "react";
import { KeyRound, CheckCircle2, XCircle, Clock } from "lucide-react";
import { formatCountdown, ipcFetch, type IPCConfig, type PCMode } from "../lib/ipc";
import type { SelfTestStep } from "../types/agent";
import { PairingQRCode } from "./PairingQRCode";

const NEON_DARK_GRADIENT =
  "radial-gradient(ellipse at 15% 20%, rgba(124, 58, 237, 0.36), transparent 52%), radial-gradient(ellipse at 80% 85%, rgba(168, 85, 247, 0.24), transparent 50%), linear-gradient(135deg, #07050f 0%, #120926 52%, #090613 100%)";

interface LockscreenStatusViewProps {
  cfg: IPCConfig | null;
  mode: PCMode;
  shopName: string;
  pcLabel: string;
  isOnline: boolean;
  data: Record<string, unknown>;
  remaining: number;
  wallpaperUrl: string | null;
  onOpenOfflineUnlock: () => void;
  modals: ReactNode;
}

export function LockscreenStatusView({
  cfg,
  mode,
  shopName,
  pcLabel,
  isOnline,
  data,
  remaining,
  wallpaperUrl,
  onOpenOfflineUnlock,
  modals,
}: LockscreenStatusViewProps) {
  const selfTestSteps = (Array.isArray(data.steps) ? data.steps : []) as SelfTestStep[];

  return (
    <main
      className="h-screen w-screen bg-bg-base text-text-primary flex flex-col justify-between p-8 bg-cover bg-center relative"
      style={{
        backgroundImage: wallpaperUrl
          ? `linear-gradient(135deg, rgba(7,5,15,0.82), rgba(18,9,38,0.9)), url(${wallpaperUrl})`
          : NEON_DARK_GRADIENT,
      }}
    >
      <header className="flex items-center justify-between">
        <div>
          <p className="text-xs uppercase tracking-widest text-text-secondary">{shopName}</p>
          <h1 className="text-3xl font-bold tracking-tight">{pcLabel}</h1>
        </div>
        <span
          className={`px-3 py-1 rounded-full text-xs font-medium ${
            isOnline
              ? "bg-status-active/15 text-status-active"
              : "bg-status-warning/15 text-status-warning"
          }`}
        >
          {isOnline ? "Online" : "Offline"}
        </span>
      </header>

      <section className="max-w-3xl w-full mx-auto grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
        {mode === "PAIRING" && (
          <div className="md:col-span-2 rounded-2xl border border-border-subtle bg-bg-surface p-8 grid grid-cols-1 md:grid-cols-[1fr_auto] gap-8 items-center">
            <div className="text-left space-y-4">
              <div className="space-y-1.5">
                <h2 className="text-2xl font-semibold tracking-tight">Pair This PC</h2>
                <p className="text-sm text-text-secondary leading-relaxed">
                  Scan the QR code with your PisoLite Owner App or enter the pairing code below in
                  the web controller.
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
                <p className="text-xs font-mono text-text-muted break-all">
                  {String(data.qr_payload)}
                </p>
              )}
            </div>
            <div className="flex justify-center md:justify-end">
              <PairingQRCode
                payload={
                  String(data.qr_payload || "").trim() || String(data.pair_code || "").trim()
                }
                size={200}
              />
            </div>
          </div>
        )}

        {mode === "SELFTEST" && (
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
        )}

        {mode === "PAUSED" && (
          <div className="md:col-span-2 rounded-2xl border border-white/10 bg-bg-surface p-8 text-center space-y-3">
            <h2 className="text-xl font-semibold text-status-paused">Session Paused by Owner</h2>
            <div className="font-mono tabular-nums text-5xl font-bold">
              {formatCountdown(Number(data.remaining_seconds ?? remaining))}
            </div>
          </div>
        )}

        {mode === "SLOT_BLOCKED" && (
          <div className="md:col-span-2 rounded-2xl border border-white/10 bg-bg-surface p-8 text-center space-y-3">
            <h2 className="text-xl font-semibold text-status-danger">Active PC Limit Reached</h2>
            <p className="text-sm text-text-secondary">
              Active PCs: {String(data.active_count ?? 0)} / {String(data.max_active_pcs ?? 0)}.
              Turn off another PC or upgrade your plan on the owner app.
            </p>
          </div>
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
              onOpenOfflineUnlock();
            }
          }}
          className="inline-flex items-center gap-1.5 text-text-secondary hover:text-text-primary"
        >
          <KeyRound className="w-3.5 h-3.5" />
          Owner Offline Unlock
        </button>
      </footer>

      {modals}
    </main>
  );
}
