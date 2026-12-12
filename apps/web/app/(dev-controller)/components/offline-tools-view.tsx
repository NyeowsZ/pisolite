"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowPathIcon,
  ClipboardDocumentCheckIcon,
  ClipboardDocumentIcon,
  CloudArrowUpIcon,
  KeyIcon,
  PlusIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import {
  CHALLENGE_ALPHABET,
  generateChallengeResponse,
  generateOfflineTotp,
  type RatePreset,
} from "@pisolite/shared";
import {
  formatPesos,
  formatRelativeTime,
  formatTimestamp,
} from "@/lib/api-client";
import type {
  CachedPcSecret,
  QueuedOfflineGrant,
} from "@/lib/offline-store";
import {
  BadgePill,
  BTN_DESTRUCTIVE_SUBTLE,
  BTN_PRIMARY,
  BTN_SECONDARY,
  EmptyState,
  INPUT_BASE,
  Spinner,
} from "./ui";

export function OfflineToolsView({
  isAuthenticated,
  cachedSecrets,
  secretsSyncedAt,
  initialPcId,
  ratePresets,
  grantQueue,
  syncingSecrets,
  syncingGrants,
  onSyncSecrets,
  onLogOfflineGrant,
  onRemoveGrant,
  onClearSyncedGrants,
  onSyncGrantsNow,
  onNotify,
}: {
  isAuthenticated: boolean;
  cachedSecrets: CachedPcSecret[];
  secretsSyncedAt: string | null;
  initialPcId?: string | null;
  ratePresets: RatePreset[];
  grantQueue: QueuedOfflineGrant[];
  syncingSecrets: boolean;
  syncingGrants: boolean;
  onSyncSecrets?: () => void;
  onLogOfflineGrant: (input: {
    pc_id: string;
    pc_label: string;
    amount_pesos: number;
    minutes_granted: number;
  }) => void;
  onRemoveGrant: (idempotencyKey: string) => void;
  onClearSyncedGrants: () => void;
  onSyncGrantsNow?: () => void;
  onNotify: (
    tone: "success" | "warning" | "error" | "info",
    title: string,
    detail?: string,
  ) => void;
}) {
  const [selectedPcId, setSelectedPcId] = useState<string>(
    initialPcId ?? cachedSecrets[0]?.pc_id ?? "",
  );
  const [mode, setMode] = useState<"totp" | "challenge">("totp");
  const [challenge, setChallenge] = useState("");
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // Offline cash grant logging form
  const [grantMinutes, setGrantMinutes] = useState("60");
  const [grantPesos, setGrantPesos] = useState("20");

  useEffect(() => {
    const id = setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (initialPcId && cachedSecrets.some((s) => s.pc_id === initialPcId)) {
      setSelectedPcId(initialPcId);
    } else if (
      !cachedSecrets.some((s) => s.pc_id === selectedPcId) &&
      cachedSecrets.length > 0
    ) {
      setSelectedPcId(cachedSecrets[0]!.pc_id);
    }
  }, [initialPcId, cachedSecrets, selectedPcId]);

  const activeSecret = useMemo(
    () => cachedSecrets.find((s) => s.pc_id === selectedPcId) ?? null,
    [cachedSecrets, selectedPcId],
  );

  const totpCode = useMemo(() => {
    if (!activeSecret) return null;
    try {
      return generateOfflineTotp(activeSecret.offline_otp_secret, nowSec);
    } catch {
      return null;
    }
  }, [activeSecret, nowSec]);

  const secondsLeftInBucket = 60 - (nowSec % 60);

  const cleanChallenge = useMemo(() => {
    const allowed = new Set(CHALLENGE_ALPHABET.split(""));
    return challenge
      .toUpperCase()
      .split("")
      .filter((ch) => allowed.has(ch))
      .join("")
      .slice(0, 8);
  }, [challenge]);

  const challengeCode = useMemo(() => {
    if (!activeSecret || cleanChallenge.length < 4) return null;
    try {
      return generateChallengeResponse(
        activeSecret.offline_otp_secret,
        cleanChallenge,
      );
    } catch {
      return null;
    }
  }, [activeSecret, cleanChallenge]);

  const pendingGrants = useMemo(
    () => grantQueue.filter((g) => !g.synced),
    [grantQueue],
  );
  const syncedGrants = useMemo(
    () => grantQueue.filter((g) => g.synced),
    [grantQueue],
  );

  const copyToClipboard = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      setTimeout(() => setCopiedCode(null), 1500);
      onNotify("success", `Copied code ${code}`);
    } catch {
      onNotify("info", `Code: ${code}`);
    }
  };

  const handleLogGrant = (minutes: number, pesos: number) => {
    if (!activeSecret) return;
    if (minutes < 1 || minutes > 1440 || pesos < 1 || pesos > 100000) {
      onNotify(
        "error",
        "Offline cash grants require 1–1440 minutes and at least ₱1",
      );
      return;
    }
    onLogOfflineGrant({
      pc_id: activeSecret.pc_id,
      pc_label: activeSecret.label,
      amount_pesos: pesos,
      minutes_granted: minutes,
    });
    onNotify(
      "success",
      `Queued offline cash grant for ${activeSecret.label}`,
      `${minutes}m • ${formatPesos(pesos)} saved locally`,
    );
  };

  const formatCodeSpaced = (code: string) =>
    code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {/* LEFT: Pure-Offline Code Generator */}
      <div className="space-y-5">
        <div className="rounded-card border border-border bg-surface p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold tracking-tight text-foreground">
                Pure-Offline Unlock Code Generator
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Computes 6-digit HMAC-SHA256 codes locally — works with zero
                internet.
              </p>
            </div>
            {isAuthenticated && onSyncSecrets && (
              <button
                type="button"
                disabled={syncingSecrets}
                onClick={onSyncSecrets}
                className={BTN_SECONDARY}
              >
                {syncingSecrets ? (
                  <Spinner />
                ) : (
                  <ArrowPathIcon className="h-4 w-4" />
                )}
                Sync Secrets
              </button>
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <BadgePill tone={cachedSecrets.length > 0 ? "success" : "warning"}>
              {cachedSecrets.length} PC secret
              {cachedSecrets.length === 1 ? "" : "s"} cached
            </BadgePill>
            {secretsSyncedAt && (
              <span>Last synced {formatRelativeTime(secretsSyncedAt)}</span>
            )}
          </div>

          {cachedSecrets.length === 0 ? (
            <div className="mt-5">
              <EmptyState
                icon={<KeyIcon className="h-6 w-6" />}
                title="No cached PC secrets"
                description={
                  isAuthenticated
                    ? "Link a PC or click Sync Secrets above to cache offline OTP secrets locally."
                    : "Sign in once while online to cache your shop's PC secrets in this browser."
                }
              />
            </div>
          ) : (
            <div className="mt-5 space-y-5">
              {/* PC Picker */}
              <div>
                <label
                  htmlFor="offline-pc-select"
                  className="block text-xs font-medium text-muted-foreground"
                >
                  Target PC
                </label>
                <select
                  id="offline-pc-select"
                  value={selectedPcId}
                  onChange={(e) => setSelectedPcId(e.target.value)}
                  className={`mt-1.5 font-mono ${INPUT_BASE}`}
                >
                  {cachedSecrets.map((s) => (
                    <option key={s.pc_id} value={s.pc_id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Mode Switcher */}
              <div className="flex rounded-input bg-muted p-1">
                <button
                  type="button"
                  onClick={() => setMode("totp")}
                  className={`flex-1 rounded-lg py-2 text-xs font-semibold transition-all cursor-pointer ${
                    mode === "totp"
                      ? "bg-surface text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  1-Way TOTP (Default)
                </button>
                <button
                  type="button"
                  onClick={() => setMode("challenge")}
                  className={`flex-1 rounded-lg py-2 text-xs font-semibold transition-all cursor-pointer ${
                    mode === "challenge"
                      ? "bg-surface text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Challenge-Response (Clock-Free)
                </button>
              </div>

              {mode === "totp" ? (
                <div className="rounded-card bg-muted/50 p-5 text-center">
                  <p className="text-xs font-medium text-muted-foreground">
                    Type this 6-digit code on {activeSecret?.label}
                  </p>
                  <p className="mt-3 font-mono text-4xl font-bold tracking-[0.22em] tabular-nums text-foreground">
                    {totpCode ? formatCodeSpaced(totpCode) : "------"}
                  </p>

                  {/* 60s Countdown Bar */}
                  <div className="mx-auto mt-4 max-w-xs">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-border">
                      <div
                        className="h-full rounded-full bg-primary transition-all duration-1000"
                        style={{
                          width: `${Math.round((secondsLeftInBucket / 60) * 100)}%`,
                        }}
                      />
                    </div>
                    <p className="mt-1.5 font-mono text-xs tabular-nums text-muted-foreground">
                      Refreshes in {secondsLeftInBucket}s • Valid ±4 min on PC
                    </p>
                  </div>

                  {totpCode && (
                    <button
                      type="button"
                      onClick={() => void copyToClipboard(totpCode)}
                      className={`mt-4 ${BTN_SECONDARY}`}
                    >
                      {copiedCode === totpCode ? (
                        <ClipboardDocumentCheckIcon className="h-4 w-4 text-success" />
                      ) : (
                        <ClipboardDocumentIcon className="h-4 w-4" />
                      )}
                      {copiedCode === totpCode ? "Copied" : "Copy Code"}
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-4 rounded-card bg-muted/50 p-5">
                  <div>
                    <label
                      htmlFor="offline-challenge-input"
                      className="block text-xs font-medium text-muted-foreground"
                    >
                      4-Character Challenge Code from Locked PC
                    </label>
                    <input
                      id="offline-challenge-input"
                      type="text"
                      value={challenge}
                      onChange={(e) => setChallenge(e.target.value.toUpperCase())}
                      placeholder="e.g. K7M2"
                      maxLength={8}
                      autoComplete="off"
                      spellCheck={false}
                      className={`mt-1.5 text-center font-mono text-lg font-bold uppercase tracking-[0.25em] ${INPUT_BASE}`}
                    />
                    <p className="mt-1 text-xs text-muted-foreground">
                      Uses unambiguous alphabet (excludes 0, 1, I, O). Works even
                      if the PC&apos;s clock is wrong.
                    </p>
                  </div>

                  <div className="rounded-input bg-surface p-4 text-center">
                    <p className="text-xs font-medium text-muted-foreground">
                      6-Digit Response Code
                    </p>
                    <p className="mt-2 font-mono text-3xl font-bold tracking-[0.22em] tabular-nums text-foreground">
                      {challengeCode ? formatCodeSpaced(challengeCode) : "------"}
                    </p>
                    {challengeCode && (
                      <button
                        type="button"
                        onClick={() => void copyToClipboard(challengeCode)}
                        className={`mt-3 ${BTN_SECONDARY}`}
                      >
                        {copiedCode === challengeCode ? (
                          <ClipboardDocumentCheckIcon className="h-4 w-4 text-success" />
                        ) : (
                          <ClipboardDocumentIcon className="h-4 w-4" />
                        )}
                        {copiedCode === challengeCode ? "Copied" : "Copy Response"}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Quick Log Offline Cash Grant */}
              <div className="border-t border-border-subtle pt-4 space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">
                    Log Offline Cash Collected
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Record cash collected for {activeSecret?.label} into the
                    local queue so it syncs to `sales_ledger` once online.
                  </p>
                </div>

                {ratePresets.filter((p) => p.amount_pesos > 0).length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {ratePresets
                      .filter((p) => p.amount_pesos > 0)
                      .map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() =>
                            handleLogGrant(preset.minutes, preset.amount_pesos)
                          }
                          className="min-h-[44px] rounded-input border border-border bg-surface px-3 py-2 font-mono text-xs font-semibold tabular-nums text-foreground transition-colors hover:bg-muted cursor-pointer"
                        >
                          + Log {preset.label}
                        </button>
                      ))}
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleLogGrant(
                      Math.round(Number(grantMinutes)),
                      Math.round(Number(grantPesos)),
                    );
                  }}
                  className="grid grid-cols-3 gap-2 items-end"
                >
                  <div>
                    <label
                      htmlFor="offline-grant-min"
                      className="block text-xs text-muted-foreground"
                    >
                      Minutes
                    </label>
                    <input
                      id="offline-grant-min"
                      type="number"
                      min={1}
                      max={1440}
                      required
                      value={grantMinutes}
                      onChange={(e) => setGrantMinutes(e.target.value)}
                      className={`mt-1 font-mono tabular-nums ${INPUT_BASE}`}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="offline-grant-pesos"
                      className="block text-xs text-muted-foreground"
                    >
                      Amount (₱)
                    </label>
                    <input
                      id="offline-grant-pesos"
                      type="number"
                      min={1}
                      max={100000}
                      required
                      value={grantPesos}
                      onChange={(e) => setGrantPesos(e.target.value)}
                      className={`mt-1 font-mono tabular-nums ${INPUT_BASE}`}
                    />
                  </div>
                  <button type="submit" className={BTN_PRIMARY}>
                    <PlusIcon className="h-4 w-4" />
                    Queue
                  </button>
                </form>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* RIGHT: Offline Grant Sync Queue */}
      <div className="space-y-5">
        <div className="rounded-card border border-border bg-surface p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold tracking-tight text-foreground">
                Offline Cash Grant Queue
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Idempotent sync to{" "}
                <code className="font-mono text-foreground">
                  POST /api/owner/offline-grants/sync
                </code>
                .
              </p>
            </div>
            <div className="flex items-center gap-2">
              {syncedGrants.length > 0 && (
                <button
                  type="button"
                  onClick={onClearSyncedGrants}
                  className={BTN_SECONDARY}
                >
                  Clear Synced
                </button>
              )}
              {isAuthenticated && onSyncGrantsNow && (
                <button
                  type="button"
                  disabled={syncingGrants || pendingGrants.length === 0}
                  onClick={onSyncGrantsNow}
                  className={BTN_PRIMARY}
                >
                  {syncingGrants ? (
                    <Spinner />
                  ) : (
                    <CloudArrowUpIcon className="h-4 w-4" />
                  )}
                  Sync Pending ({pendingGrants.length})
                </button>
              )}
            </div>
          </div>

          {!isAuthenticated && pendingGrants.length > 0 && (
            <p className="mt-3 rounded-input bg-info/12 px-3.5 py-2.5 text-xs text-info">
              Sign in when internet returns to upload these{" "}
              {pendingGrants.length} queued grant
              {pendingGrants.length === 1 ? "" : "s"} to your shop&apos;s sales
              ledger.
            </p>
          )}

          {grantQueue.length === 0 ? (
            <div className="mt-5">
              <EmptyState
                icon={<CloudArrowUpIcon className="h-6 w-6" />}
                title="Offline grant queue is empty"
                description="When you unlock a PC offline for a paying customer, log the cash amount on the left to queue it here."
              />
            </div>
          ) : (
            <div className="mt-4 divide-y divide-border-subtle rounded-card border border-border-subtle">
              {grantQueue.map((item) => (
                <div
                  key={item.idempotency_key}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                        {item.pc_label}
                      </span>
                      <BadgePill tone={item.synced ? "success" : "warning"}>
                        {item.synced ? "Synced" : "Pending"}
                      </BadgePill>
                    </div>
                    <p className="mt-0.5 font-mono text-xs tabular-nums text-muted-foreground">
                      {formatTimestamp(item.granted_at)} • {item.minutes_granted}m
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-sm font-bold tabular-nums text-success">
                      {formatPesos(item.amount_pesos)}
                    </span>
                    {!item.synced && (
                      <button
                        type="button"
                        onClick={() => onRemoveGrant(item.idempotency_key)}
                        aria-label="Delete queued grant"
                        className={BTN_DESTRUCTIVE_SUBTLE}
                      >
                        <TrashIcon className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
