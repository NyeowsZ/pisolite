import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import type { RatePreset } from "../types/agent";

const NEON_DARK_GRADIENT =
  "radial-gradient(ellipse at 15% 20%, rgba(124, 58, 237, 0.36), transparent 52%), radial-gradient(ellipse at 80% 85%, rgba(168, 85, 247, 0.24), transparent 50%), linear-gradient(135deg, #07050f 0%, #120926 52%, #090613 100%)";

const DISPLAY_RATES: RatePreset[] = [
  { label: "15 mins", minutes: 15, price: 5 },
  { label: "30 mins", minutes: 30, price: 10 },
  { label: "1 hour", minutes: 60, price: 20 },
  { label: "3 hours", minutes: 180, price: 50 },
];

interface LockedScreenViewProps {
  shopName: string;
  pcLabel: string;
  isOnline: boolean;
  data: Record<string, unknown>;
  wallpaperUrl: string | null;
  username: string;
  onUsernameChange: (value: string) => void;
  pin: string;
  onPinChange: (value: string) => void;
  loginError: string | null;
  loggingIn: boolean;
  onMemberLogin: (e: React.FormEvent) => void;
  onOpenOfflineUnlock: () => void;
  modals: ReactNode;
}

export function LockedScreenView({
  shopName,
  pcLabel,
  isOnline,
  data,
  wallpaperUrl,
  username,
  onUsernameChange,
  pin,
  onPinChange,
  loginError,
  loggingIn,
  onMemberLogin,
  onOpenOfflineUnlock,
  modals,
}: LockedScreenViewProps) {
  return (
    <main
      className="h-screen w-screen text-text-primary flex flex-col md:flex-row overflow-hidden bg-cover bg-center relative"
      style={{
        backgroundImage: wallpaperUrl
          ? `linear-gradient(135deg, rgba(7,5,15,0.78), rgba(18,9,38,0.88)), url(${wallpaperUrl})`
          : NEON_DARK_GRADIENT,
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
            {DISPLAY_RATES.map((p, idx) => (
              <div key={idx} className="py-3.5 flex items-baseline justify-between">
                <span className="text-base font-medium text-text-primary">{p.label}</span>
                <span className="font-mono tabular-nums text-lg font-semibold text-brand-primary">
                  ₱{p.price}
                </span>
              </div>
            ))}
          </div>

          {Boolean(data.grace_cleanup_active) && (
            <div className="rounded-lg bg-status-warning/10 p-3 text-xs text-status-warning">
              Session ended — pay at counter within {String(data.grace_minutes ?? 5)} mins to keep
              your apps open.
            </div>
          )}
        </div>

        <div className="text-xs text-text-muted">PisoLite</div>
      </section>

      {/* Right Half Sidebar: Flat Member Login */}
      <aside className="w-full md:w-[400px] lg:w-[440px] shrink-0 border-t md:border-t-0 md:border-l border-white/8 bg-bg-surface p-8 lg:p-10 flex flex-col justify-between">
        <div />

        <form onSubmit={onMemberLogin} autoComplete="off" className="space-y-6">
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
                onChange={(e) => onUsernameChange(e.target.value)}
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
                onChange={(e) => onPinChange(e.target.value)}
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
            onClick={onOpenOfflineUnlock}
            className="text-text-secondary hover:text-text-primary cursor-pointer"
          >
            Offline Unlock
          </button>
        </div>
      </aside>
      {modals}
    </main>
  );
}
