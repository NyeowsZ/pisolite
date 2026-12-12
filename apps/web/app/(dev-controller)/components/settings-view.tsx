"use client";

import { useEffect, useState } from "react";
import {
  ArrowDownIcon,
  ArrowPathIcon,
  ArrowUpIcon,
  CheckIcon,
  PhotoIcon,
  PlusIcon,
  ShieldCheckIcon,
  SignalIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import type { RatePreset, ShopDto } from "@pisolite/shared";
import {
  formatPesos,
  formatRelativeTime,
  nextRatePresetVersion,
  ownerApi,
  type OwnerRequestContext,
} from "@/lib/api-client";
import type {
  OwnerQueryDomain,
  RealtimeStatusSnapshot,
} from "@/lib/realtime-client";
import {
  BadgePill,
  BTN_DESTRUCTIVE_SUBTLE,
  BTN_PRIMARY,
  BTN_SECONDARY,
  INPUT_BASE,
  Spinner,
} from "./ui";

export function SettingsView({
  shop,
  slotInfo,
  realtimeStatus,
  cachedSecretsCount,
  secretsSyncedAt,
  syncingSecrets,
  requestCtx,
  onSyncSecrets,
  onAfterMutation,
  onNotify,
}: {
  shop: ShopDto | null;
  slotInfo: { active: number; max: number };
  realtimeStatus: RealtimeStatusSnapshot;
  cachedSecretsCount: number;
  secretsSyncedAt: string | null;
  syncingSecrets: boolean;
  requestCtx: OwnerRequestContext;
  onSyncSecrets: () => void;
  onAfterMutation: (domains: OwnerQueryDomain[]) => Promise<void>;
  onNotify: (
    tone: "success" | "warning" | "error" | "info",
    title: string,
    detail?: string,
  ) => void;
}) {
  // General & Lockscreen Settings
  const [shopName, setShopName] = useState("");
  const [graceMinutes, setGraceMinutes] = useState("5");
  const [lowTimeAlertMin, setLowTimeAlertMin] = useState("1");
  const [lowTimePing, setLowTimePing] = useState(false);
  const [wallpaperUrl, setWallpaperUrl] = useState("");
  const [savingGeneral, setSavingGeneral] = useState(false);

  // Rate Presets CRUD
  const [presets, setPresets] = useState<RatePreset[]>([]);
  const [newLabel, setNewLabel] = useState("");
  const [newMinutes, setNewMinutes] = useState("60");
  const [newPesos, setNewPesos] = useState("20");
  const [savingPresets, setSavingPresets] = useState(false);

  // Recovery Password
  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [recoveryConfirm, setRecoveryConfirm] = useState("");
  const [savingRecovery, setSavingRecovery] = useState(false);

  useEffect(() => {
    if (!shop) return;
    setShopName(shop.name);
    setGraceMinutes(String(shop.settings.grace_minutes));
    setLowTimeAlertMin(String(shop.settings.low_time_alert_minutes));
    setLowTimePing(shop.settings.low_time_ping_enabled);
    setWallpaperUrl(shop.settings.wallpaper_url ?? "");
    setPresets(shop.rate_presets);
  }, [shop]);

  const handleSaveGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingGeneral(true);
    try {
      const trimmedWallpaper = wallpaperUrl.trim();
      await ownerApi.patchShop(
        {
          name: shopName.trim(),
          settings: {
            grace_minutes: Math.round(Number(graceMinutes)),
            low_time_alert_minutes: Math.round(Number(lowTimeAlertMin)),
            low_time_ping_enabled: lowTimePing,
            wallpaper_url: trimmedWallpaper.length > 0 ? trimmedWallpaper : null,
          },
        },
        requestCtx,
      );
      onNotify(
        "success",
        "Saved shop profile & lockscreen settings",
        "Config signal broadcasted to all linked PCs.",
      );
      await onAfterMutation(["shop"]);
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "Failed to save settings",
      );
    } finally {
      setSavingGeneral(false);
    }
  };

  const handleAddPreset = () => {
    const mins = Math.round(Number(newMinutes));
    const pesos = Math.round(Number(newPesos));
    if (!Number.isFinite(mins) || mins < 1 || mins > 1440) {
      onNotify("error", "Preset minutes must be 1–1,440");
      return;
    }
    if (!Number.isFinite(pesos) || pesos < 0 || pesos > 100000) {
      onNotify("error", "Preset amount must be ₱0–₱100,000");
      return;
    }
    if (presets.length >= 20) {
      onNotify("error", "Maximum of 20 rate presets allowed");
      return;
    }

    const label =
      newLabel.trim() ||
      (pesos === 0 ? `Free / ${mins}m` : `₱${pesos} / ${mins}m`);
    const id = `preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    setPresets((prev) => [
      ...prev,
      { id, label, minutes: mins, amount_pesos: pesos, version: 1 },
    ]);
    setNewLabel("");
  };

  const updatePresetField = (
    idx: number,
    patch: Partial<Pick<RatePreset, "label" | "minutes" | "amount_pesos">>,
  ) => {
    setPresets((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, ...patch } : item)),
    );
  };

  const movePreset = (idx: number, delta: -1 | 1) => {
    setPresets((prev) => {
      const target = idx + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item!);
      return copy;
    });
  };

  const removePreset = (idx: number) => {
    setPresets((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSavePresets = async () => {
    setSavingPresets(true);
    try {
      const originalById = new Map(
        (shop?.rate_presets ?? []).map((p) => [p.id, p]),
      );
      const versionedPresets: RatePreset[] = presets.map((p) => ({
        id: p.id,
        label: p.label.trim(),
        minutes: Math.round(Number(p.minutes)),
        amount_pesos: Math.round(Number(p.amount_pesos)),
        version: nextRatePresetVersion(originalById.get(p.id), {
          label: p.label.trim(),
          minutes: Math.round(Number(p.minutes)),
          amount_pesos: Math.round(Number(p.amount_pesos)),
        }),
      }));

      await ownerApi.patchShop(
        { rate_presets: versionedPresets },
        requestCtx,
      );
      onNotify(
        "success",
        "Saved rate & promo presets",
        "Modified presets bumped version cleanly; PC lockscreens updated.",
      );
      await onAfterMutation(["shop"]);
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "Failed to save rate presets",
      );
    } finally {
      setSavingPresets(false);
    }
  };

  const handleSaveRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (recoveryPassword.length < 8) {
      onNotify("error", "Recovery password must be at least 8 characters");
      return;
    }
    if (recoveryPassword !== recoveryConfirm) {
      onNotify("error", "Recovery passwords do not match");
      return;
    }
    setSavingRecovery(true);
    try {
      await ownerApi.patchShop(
        { recovery_password: recoveryPassword },
        requestCtx,
      );
      setRecoveryPassword("");
      setRecoveryConfirm("");
      onNotify(
        "success",
        "Updated offline recovery password",
        "PC agents will sync the new bcrypt hash on next config refresh.",
      );
      await onAfterMutation(["shop"]);
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "Failed to update recovery password",
      );
    } finally {
      setSavingRecovery(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Plan, Slots & Diagnostics Strip */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-card border border-border bg-surface p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">
              Plan &amp; Active Slots
            </h2>
            <BadgePill tone="primary" className="uppercase">
              {shop?.plan_tier ?? "free"}
            </BadgePill>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-foreground">
            {slotInfo.active} / {slotInfo.max}{" "}
            <span className="text-sm font-normal text-muted-foreground">
              concurrent active PCs
            </span>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Shop ID:{" "}
            <span className="font-mono text-foreground">
              {shop?.id ?? "—"}
            </span>
          </p>
        </div>

        <div className="rounded-card border border-border bg-surface p-5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <SignalIcon className="h-4 w-4 text-primary" />
              Live Sync &amp; Offline Cache
            </h2>
            <BadgePill
              tone={
                realtimeStatus.mode === "connected"
                  ? "success"
                  : realtimeStatus.mode === "connecting"
                    ? "info"
                    : "muted"
              }
            >
              {realtimeStatus.mode === "connected"
                ? "Realtime Broadcast"
                : realtimeStatus.mode === "connecting"
                  ? "Connecting"
                  : "Polling Mode"}
            </BadgePill>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {realtimeStatus.channel
              ? `Channel: ${realtimeStatus.channel}`
              : realtimeStatus.reason ?? "Adaptive polling fallback active (10s)"}
          </p>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3 text-xs">
            <span className="text-muted-foreground">
              Offline OTP secrets cached:{" "}
              <strong className="font-mono tabular-nums text-foreground">
                {cachedSecretsCount}
              </strong>
              {secretsSyncedAt
                ? ` (${formatRelativeTime(secretsSyncedAt)})`
                : ""}
            </span>
            <button
              type="button"
              disabled={syncingSecrets}
              onClick={onSyncSecrets}
              className={BTN_SECONDARY}
            >
              {syncingSecrets ? (
                <Spinner />
              ) : (
                <ArrowPathIcon className="h-3.5 w-3.5" />
              )}
              Sync Secrets
            </button>
          </div>
        </div>
      </div>

      {/* Shop Profile & Lockscreen Settings */}
      <form
        onSubmit={handleSaveGeneral}
        className="space-y-5 rounded-card border border-border bg-surface p-5 shadow-sm"
      >
        <div>
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            Shop Profile &amp; Lockscreen Settings
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Changes automatically increment PC config versions so lockscreens
            update live.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label
              htmlFor="shop-name"
              className="block text-xs font-medium text-muted-foreground"
            >
              Shop Name
            </label>
            <input
              id="shop-name"
              type="text"
              required
              maxLength={80}
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
              className={`mt-1.5 ${INPUT_BASE}`}
            />
          </div>

          <div>
            <label
              htmlFor="grace-minutes"
              className="block text-xs font-medium text-muted-foreground"
            >
              Post-Session Grace Cleanup Window (1–60 min)
            </label>
            <input
              id="grace-minutes"
              type="number"
              min={1}
              max={60}
              required
              value={graceMinutes}
              onChange={(e) => setGraceMinutes(e.target.value)}
              className={`mt-1.5 font-mono tabular-nums ${INPUT_BASE}`}
            />
          </div>

          <div>
            <label
              htmlFor="low-time-alert"
              className="block text-xs font-medium text-muted-foreground"
            >
              Low-Time Alert Threshold (1–30 min)
            </label>
            <input
              id="low-time-alert"
              type="number"
              min={1}
              max={30}
              required
              value={lowTimeAlertMin}
              onChange={(e) => setLowTimeAlertMin(e.target.value)}
              className={`mt-1.5 font-mono tabular-nums ${INPUT_BASE}`}
            />
          </div>

          <div className="sm:col-span-2">
            <label className="flex items-center justify-between gap-4 rounded-input border border-border bg-muted/40 px-4 py-3 cursor-pointer">
              <div>
                <p className="text-sm font-medium text-foreground">
                  Low-Time Audio Ping on PCs
                </p>
                <p className="text-xs text-muted-foreground">
                  Play a subtle alert sound on the PC ActionBar when remaining
                  time hits the threshold.
                </p>
              </div>
              <input
                type="checkbox"
                checked={lowTimePing}
                onChange={(e) => setLowTimePing(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
            </label>
          </div>

          <div className="sm:col-span-2">
            <div className="flex items-center justify-between">
              <label
                htmlFor="wallpaper-url"
                className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
              >
                <PhotoIcon className="h-4 w-4" />
                Custom Lockscreen Wallpaper HTTPS URL (optional)
              </label>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                Rev v{shop?.settings.wallpaper_rev ?? 0}
              </span>
            </div>
            <div className="mt-1.5 flex gap-2">
              <input
                id="wallpaper-url"
                type="url"
                maxLength={2048}
                value={wallpaperUrl}
                onChange={(e) => setWallpaperUrl(e.target.value)}
                placeholder="https://example.com/shop-wallpaper.jpg (leave blank for default)"
                className={`flex-1 ${INPUT_BASE}`}
              />
              {wallpaperUrl && (
                <button
                  type="button"
                  onClick={() => setWallpaperUrl("")}
                  className={BTN_SECONDARY}
                >
                  Clear
                </button>
              )}
            </div>
            {wallpaperUrl.startsWith("https://") && (
              <div className="mt-3 overflow-hidden rounded-input border border-border bg-muted/40">
                <img
                  src={wallpaperUrl}
                  alt="Lockscreen wallpaper preview"
                  className="h-32 w-full object-cover"
                />
              </div>
            )}
          </div>
        </div>

        <div className="flex justify-end">
          <button type="submit" disabled={savingGeneral} className={BTN_PRIMARY}>
            {savingGeneral ? <Spinner /> : <CheckIcon className="h-4 w-4" />}
            Save Profile &amp; Lockscreen
          </button>
        </div>
      </form>

      {/* Rate & Promo Presets Editor */}
      <section className="space-y-4 rounded-card border border-border bg-surface p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              Rate &amp; Promo Presets
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Displayed on PC lockscreens and as 1-tap quick grants. Editing a
              preset automatically bumps its version without altering historical
              sales.
            </p>
          </div>
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {presets.length} / 20 presets
          </span>
        </div>

        <div className="space-y-2.5">
          {presets.map((preset, idx) => (
            <div
              key={preset.id}
              className="grid gap-2 rounded-input border border-border bg-background p-3 sm:grid-cols-12 sm:items-center"
            >
              <div className="sm:col-span-5">
                <label className="block text-[11px] text-muted-foreground">
                  Label (v{preset.version})
                </label>
                <input
                  type="text"
                  maxLength={64}
                  value={preset.label}
                  onChange={(e) =>
                    updatePresetField(idx, { label: e.target.value })
                  }
                  className={`mt-1 ${INPUT_BASE}`}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-muted-foreground">
                  Minutes
                </label>
                <input
                  type="number"
                  min={1}
                  max={1440}
                  value={preset.minutes}
                  onChange={(e) =>
                    updatePresetField(idx, { minutes: Number(e.target.value) })
                  }
                  className={`mt-1 font-mono tabular-nums ${INPUT_BASE}`}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-muted-foreground">
                  Pesos (₱)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100000}
                  value={preset.amount_pesos}
                  onChange={(e) =>
                    updatePresetField(idx, {
                      amount_pesos: Number(e.target.value),
                    })
                  }
                  className={`mt-1 font-mono tabular-nums ${INPUT_BASE}`}
                />
              </div>
              <div className="flex items-center justify-end gap-1 sm:col-span-3 sm:pt-4">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => movePreset(idx, -1)}
                  aria-label="Move preset up"
                  className={BTN_SECONDARY}
                >
                  <ArrowUpIcon className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={idx === presets.length - 1}
                  onClick={() => movePreset(idx, 1)}
                  aria-label="Move preset down"
                  className={BTN_SECONDARY}
                >
                  <ArrowDownIcon className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => removePreset(idx)}
                  aria-label="Remove preset"
                  className={BTN_DESTRUCTIVE_SUBTLE}
                >
                  <TrashIcon className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Add New Preset Row */}
        <div className="rounded-input border border-dashed border-border p-3.5">
          <p className="text-xs font-medium text-muted-foreground">
            Add New Rate / Promo Preset
          </p>
          <div className="mt-2 grid gap-2.5 sm:grid-cols-12 sm:items-end">
            <div className="sm:col-span-5">
              <label
                htmlFor="new-preset-label"
                className="block text-[11px] text-muted-foreground"
              >
                Label (auto-filled if blank)
              </label>
              <input
                id="new-preset-label"
                type="text"
                maxLength={64}
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder="e.g. ₱50 / 3hr Promo"
                className={`mt-1 ${INPUT_BASE}`}
              />
            </div>
            <div className="sm:col-span-2">
              <label
                htmlFor="new-preset-min"
                className="block text-[11px] text-muted-foreground"
              >
                Minutes
              </label>
              <input
                id="new-preset-min"
                type="number"
                min={1}
                max={1440}
                value={newMinutes}
                onChange={(e) => setNewMinutes(e.target.value)}
                className={`mt-1 font-mono tabular-nums ${INPUT_BASE}`}
              />
            </div>
            <div className="sm:col-span-2">
              <label
                htmlFor="new-preset-pesos"
                className="block text-[11px] text-muted-foreground"
              >
                Pesos (₱)
              </label>
              <input
                id="new-preset-pesos"
                type="number"
                min={0}
                max={100000}
                value={newPesos}
                onChange={(e) => setNewPesos(e.target.value)}
                className={`mt-1 font-mono tabular-nums ${INPUT_BASE}`}
              />
            </div>
            <div className="sm:col-span-3">
              <button
                type="button"
                onClick={handleAddPreset}
                className={`w-full ${BTN_SECONDARY}`}
              >
                <PlusIcon className="h-4 w-4" />
                Add Preset
              </button>
            </div>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Preview:{" "}
            <span className="font-mono tabular-nums text-foreground">
              {newLabel.trim() ||
                (Number(newPesos) === 0
                  ? `Free / ${newMinutes}m`
                  : `${formatPesos(Number(newPesos || 0))} / ${newMinutes}m`)}
            </span>
          </p>
        </div>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            disabled={savingPresets}
            onClick={() => setPresets(shop?.rate_presets ?? [])}
            className={BTN_SECONDARY}
          >
            Reset Unsaved
          </button>
          <button
            type="button"
            disabled={savingPresets}
            onClick={() => void handleSavePresets()}
            className={BTN_PRIMARY}
          >
            {savingPresets ? <Spinner /> : <CheckIcon className="h-4 w-4" />}
            Save Rate Presets
          </button>
        </div>
      </section>

      {/* Offline Recovery Password */}
      <form
        onSubmit={handleSaveRecovery}
        className="space-y-4 rounded-card border border-border bg-surface p-5 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-1.5 text-base font-semibold tracking-tight text-foreground">
              <ShieldCheckIcon className="h-5 w-5 text-primary" />
              Offline Recovery Password
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Used on PCs to enter local maintenance mode or uninstall the agent
              when internet is unavailable.
            </p>
          </div>
          <BadgePill tone={shop?.has_recovery_password ? "success" : "warning"}>
            {shop?.has_recovery_password ? "Configured" : "Not Set"}
          </BadgePill>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="recovery-pass"
              className="block text-xs font-medium text-muted-foreground"
            >
              New Recovery Password (min 8 chars)
            </label>
            <input
              id="recovery-pass"
              type="password"
              minLength={8}
              maxLength={128}
              required
              value={recoveryPassword}
              onChange={(e) => setRecoveryPassword(e.target.value)}
              placeholder="Enter strong password"
              className={`mt-1.5 ${INPUT_BASE}`}
            />
          </div>
          <div>
            <label
              htmlFor="recovery-pass-confirm"
              className="block text-xs font-medium text-muted-foreground"
            >
              Confirm Recovery Password
            </label>
            <input
              id="recovery-pass-confirm"
              type="password"
              minLength={8}
              maxLength={128}
              required
              value={recoveryConfirm}
              onChange={(e) => setRecoveryConfirm(e.target.value)}
              placeholder="Re-enter password"
              className={`mt-1.5 ${INPUT_BASE}`}
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingRecovery}
            className={BTN_PRIMARY}
          >
            {savingRecovery && <Spinner />}
            Update Recovery Password
          </button>
        </div>
      </form>
    </div>
  );
}
