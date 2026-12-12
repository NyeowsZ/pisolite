"use client";

import { useState } from "react";
import {
  KeyIcon,
  MoonIcon,
  SunIcon,
  WifiIcon,
} from "@heroicons/react/24/outline";
import { ownerApi } from "@/lib/api-client";
import { BTN_PRIMARY, BTN_SECONDARY, INPUT_BASE, Spinner } from "./ui";

export function LoginView({
  darkMode,
  onToggleTheme,
  cachedSecretsCount,
  pendingGrantsCount,
  onAuthenticated,
  onOpenOfflineMode,
}: {
  darkMode: boolean;
  onToggleTheme: () => void;
  cachedSecretsCount: number;
  pendingGrantsCount: number;
  onAuthenticated: (token: string, expiresAt: string) => void;
  onOpenOfflineMode: () => void;
}) {
  const [username, setUsername] = useState("owner");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await ownerApi.login({
        username: username.trim(),
        password,
      });
      setPassword("");
      onAuthenticated(res.token, res.expires_at);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Sign in failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-background p-6">
      <div className="w-full max-w-md space-y-4">
        <div className="rounded-card border border-border bg-surface p-6 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <img
                src="/logo.png"
                alt="PisoLite"
                className="h-10 w-10 shrink-0 rounded-xl shadow-sm"
              />
              <div>
                <h1 className="text-xl font-bold tracking-tight text-foreground">
                  PisoLite Admin
                </h1>
                <p className="text-xs text-muted-foreground">
                  Owner Operations Console
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleTheme}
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

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="owner-username"
                className="block text-xs font-medium text-muted-foreground"
              >
                Owner Username
              </label>
              <input
                id="owner-username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                autoComplete="username"
                placeholder="owner"
                className={`mt-1.5 ${INPUT_BASE}`}
              />
            </div>

            <div>
              <label
                htmlFor="owner-password"
                className="block text-xs font-medium text-muted-foreground"
              >
                Password
              </label>
              <input
                id="owner-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
                placeholder="Enter owner password"
                className={`mt-1.5 ${INPUT_BASE}`}
              />
            </div>

            {errorMsg && (
              <div className="rounded-input bg-destructive/12 px-3.5 py-2.5 text-xs font-medium text-destructive">
                {errorMsg}
              </div>
            )}

            <button type="submit" disabled={busy} className={`w-full ${BTN_PRIMARY}`}>
              {busy && <Spinner />}
              {busy ? "Signing in..." : "Sign In"}
            </button>
          </form>
        </div>

        <div className="rounded-card border border-border bg-surface p-4 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-input bg-muted text-foreground">
                <WifiIcon className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-foreground">
                  ISP Down? Offline Unlock Codes
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {cachedSecretsCount > 0
                    ? `${cachedSecretsCount} PC secret${cachedSecretsCount === 1 ? "" : "s"} cached locally${pendingGrantsCount > 0 ? ` • ${pendingGrantsCount} grant${pendingGrantsCount === 1 ? "" : "s"} queued` : ""}. Generate 6-digit TOTP or Challenge codes without internet.`
                    : "Sign in once while online to cache PC offline secrets on this browser."}
                </p>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenOfflineMode}
            className={`mt-3 w-full ${BTN_SECONDARY}`}
          >
            <KeyIcon className="h-4 w-4" />
            Open Offline Code Generator
          </button>
        </div>
      </div>
    </main>
  );
}
