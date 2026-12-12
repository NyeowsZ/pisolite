"use client";

import { useMemo, useState } from "react";
import {
  CheckCircleIcon,
  MagnifyingGlassIcon,
  NoSymbolIcon,
  PlusIcon,
  UserPlusIcon,
  UsersIcon,
} from "@heroicons/react/24/outline";
import type { CustomerAccountDto, RatePreset, ShopDto } from "@pisolite/shared";
import {
  formatDuration,
  formatMinutesReadable,
  formatPesos,
  generateIdempotencyKey,
  ownerApi,
  type OwnerRequestContext,
} from "@/lib/api-client";
import type { OwnerQueryDomain } from "@/lib/realtime-client";
import {
  BadgePill,
  BTN_DESTRUCTIVE_SUBTLE,
  BTN_PRIMARY,
  BTN_SECONDARY,
  ConfirmDialog,
  EmptyState,
  INPUT_BASE,
  Modal,
  SlideOver,
  Spinner,
} from "./ui";

type AccountFilter = "all" | "active" | "playing" | "banned";

export function AccountsView({
  accounts,
  shop,
  requestCtx,
  onAfterMutation,
  onNotify,
}: {
  accounts: CustomerAccountDto[];
  shop: ShopDto | null;
  requestCtx: OwnerRequestContext;
  onAfterMutation: (domains: OwnerQueryDomain[]) => Promise<void>;
  onNotify: (
    tone: "success" | "warning" | "error" | "info",
    title: string,
    detail?: string,
  ) => void;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<AccountFilter>("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(
    null,
  );

  // Create form state
  const [newUsername, setNewUsername] = useState("");
  const [newPin, setNewPin] = useState("");
  const [newMinutes, setNewMinutes] = useState("0");
  const [newPesos, setNewPesos] = useState("0");
  const [newPresetSnapshot, setNewPresetSnapshot] = useState<Record<
    string,
    unknown
  > | null>(null);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Detail drawer state
  const [customTopupMin, setCustomTopupMin] = useState("60");
  const [customTopupPesos, setCustomTopupPesos] = useState("20");
  const [detailBusyKey, setDetailBusyKey] = useState<string | null>(null);
  const [banDialogOpen, setBanDialogOpen] = useState(false);
  const [banReason, setBanReason] = useState("");

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.id === selectedAccountId) ?? null,
    [accounts, selectedAccountId],
  );

  const stats = useMemo(() => {
    let playing = 0;
    let banned = 0;
    let totalSeconds = 0;
    for (const a of accounts) {
      if (a.active_pc_label) playing += 1;
      if (a.status === "banned") banned += 1;
      totalSeconds += a.balance_seconds;
    }
    return { total: accounts.length, playing, banned, totalSeconds };
  }, [accounts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return accounts.filter((a) => {
      if (filter === "active" && a.status !== "active") return false;
      if (filter === "banned" && a.status !== "banned") return false;
      if (filter === "playing" && !a.active_pc_label) return false;
      if (!q) return true;
      return (
        a.username.toLowerCase().includes(q) ||
        (a.active_pc_label?.toLowerCase().includes(q) ?? false) ||
        (a.ban_reason?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [accounts, search, filter]);

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateBusy(true);
    setCreateError(null);
    try {
      const initialMinutes = Math.round(Number(newMinutes || 0));
      const amountPesos = Math.round(Number(newPesos || 0));
      const res = await ownerApi.createAccount(
        {
          username: newUsername.trim(),
          pin: newPin.trim(),
          initial_minutes: initialMinutes,
          amount_pesos: amountPesos,
          ...(newPresetSnapshot ? { preset_snapshot: newPresetSnapshot } : {}),
        },
        requestCtx,
      );
      setCreateOpen(false);
      setNewUsername("");
      setNewPin("");
      setNewMinutes("0");
      setNewPesos("0");
      setNewPresetSnapshot(null);
      onNotify(
        "success",
        `Created account ${res.account.username}`,
        initialMinutes > 0
          ? `Starting balance: ${formatMinutesReadable(initialMinutes * 60)}${amountPesos > 0 ? ` • ${formatPesos(amountPesos)} recorded` : " (₱0 promo)"}`
          : "Account ready with 0m balance.",
      );
      await onAfterMutation(
        initialMinutes > 0 && amountPesos > 0
          ? ["accounts", "sales"]
          : ["accounts"],
      );
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : "Failed to create account",
      );
    } finally {
      setCreateBusy(false);
    }
  };

  const handleTopup = async (
    account: CustomerAccountDto,
    minutes: number,
    amountPesos: number,
    busyKey: string,
    presetSnapshot?: Record<string, unknown>,
  ) => {
    setDetailBusyKey(busyKey);
    try {
      const res = await ownerApi.topupAccount(
        account.id,
        {
          minutes,
          amount_pesos: amountPesos,
          ...(presetSnapshot ? { preset_snapshot: presetSnapshot } : {}),
          idempotency_key: generateIdempotencyKey(),
        },
        requestCtx,
      );
      onNotify(
        "success",
        `Topped up ${account.username} (+${minutes}m)`,
        `New balance: ${formatDuration(res.balance_seconds)}${amountPesos > 0 ? ` • ${formatPesos(amountPesos)} recorded` : " • ₱0 promo"}`,
      );
      await onAfterMutation(
        amountPesos > 0 ? ["accounts", "sales", "pcs"] : ["accounts", "pcs"],
      );
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Top-up failed");
    } finally {
      setDetailBusyKey(null);
    }
  };

  const handleSetStatus = async (
    account: CustomerAccountDto,
    status: "active" | "banned",
    reason?: string | null,
  ) => {
    setDetailBusyKey("status");
    try {
      await ownerApi.setAccountStatus(
        account.id,
        {
          status,
          ban_reason: status === "banned" ? (reason?.trim() || null) : null,
        },
        requestCtx,
      );
      setBanDialogOpen(false);
      setBanReason("");
      onNotify(
        status === "banned" ? "warning" : "success",
        status === "banned"
          ? `Banned ${account.username}`
          : `Unbanned ${account.username}`,
        status === "banned"
          ? "Active session kicked (if any) and remaining balance frozen."
          : "Login access restored with preserved balance.",
      );
      await onAfterMutation(
        status === "banned" ? ["accounts", "pcs", "usage"] : ["accounts"],
      );
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "Status update failed",
      );
    } finally {
      setDetailBusyKey(null);
    }
  };

  const applyPresetToCreate = (preset: RatePreset) => {
    setNewMinutes(String(preset.minutes));
    setNewPesos(String(preset.amount_pesos));
    setNewPresetSnapshot({
      id: preset.id,
      version: preset.version,
      label: preset.label,
    });
  };

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-card border border-border bg-surface p-4 shadow-sm">
          <p className="text-xs font-medium text-muted-foreground">
            Total Members
          </p>
          <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-foreground">
            {stats.total}
          </p>
        </div>
        <div className="rounded-card border border-border bg-surface p-4 shadow-sm">
          <p className="text-xs font-medium text-muted-foreground">
            Currently Playing
          </p>
          <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-success">
            {stats.playing}
          </p>
        </div>
        <div className="rounded-card border border-border bg-surface p-4 shadow-sm">
          <p className="text-xs font-medium text-muted-foreground">
            Combined Stored Time
          </p>
          <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-foreground">
            {formatMinutesReadable(stats.totalSeconds)}
          </p>
        </div>
        <div className="rounded-card border border-border bg-surface p-4 shadow-sm">
          <p className="text-xs font-medium text-muted-foreground">
            Suspended / Banned
          </p>
          <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-destructive">
            {stats.banned}
          </p>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["all", `All (${accounts.length})`],
              ["active", `Active (${accounts.length - stats.banned})`],
              ["playing", `Playing (${stats.playing})`],
              ["banned", `Banned (${stats.banned})`],
            ] as Array<[AccountFilter, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`rounded-input px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer ${
                filter === id
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1 sm:flex-none">
            <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search username or PC..."
              className={`pl-9 ${INPUT_BASE}`}
            />
          </div>
          <button
            type="button"
            onClick={() => {
              setCreateError(null);
              setCreateOpen(true);
            }}
            className={BTN_PRIMARY}
          >
            <UserPlusIcon className="h-4 w-4" />
            New Account
          </button>
        </div>
      </div>

      {/* Accounts List */}
      {accounts.length === 0 ? (
        <EmptyState
          icon={<UsersIcon className="h-6 w-6" />}
          title="No customer accounts yet"
          description="Create reusable username + PIN accounts for shop regulars so their unused time carries over across visits and PCs."
          action={
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className={BTN_PRIMARY}
            >
              <PlusIcon className="h-4 w-4" />
              Create First Account
            </button>
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<MagnifyingGlassIcon className="h-6 w-6" />}
          title="No matching accounts"
          description="Adjust your search query or status filter."
        />
      ) : (
        <div className="overflow-hidden rounded-card border border-border bg-surface shadow-sm">
          <div className="divide-y divide-border-subtle">
            {filtered.map((acct) => (
              <div
                key={acct.id}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedAccountId(acct.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedAccountId(acct.id);
                  }
                }}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-foreground">
                      {acct.username}
                    </span>
                    <BadgePill
                      tone={acct.status === "banned" ? "destructive" : "success"}
                    >
                      {acct.status === "banned" ? "Banned" : "Active"}
                    </BadgePill>
                    {acct.active_pc_label && (
                      <BadgePill tone="primary" className="font-mono tabular-nums">
                        Playing on {acct.active_pc_label}
                      </BadgePill>
                    )}
                  </div>
                  {acct.status === "banned" && acct.ban_reason && (
                    <p className="mt-1 text-xs text-destructive">
                      Reason: {acct.ban_reason}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-4">
                  <div className="text-right">
                    <p className="font-mono text-base font-bold tabular-nums text-foreground">
                      {formatDuration(acct.balance_seconds)}
                    </p>
                    <p className="font-mono text-xs tabular-nums text-muted-foreground">
                      {formatMinutesReadable(acct.balance_seconds)}
                    </p>
                  </div>
                  <span className="rounded-input bg-muted px-3 py-1.5 text-xs font-medium text-foreground">
                    Manage
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Create Customer Account Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Customer Account"
        description="Set a username and 4–8 digit numeric PIN. Optionally load an initial time bundle."
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleCreateAccount} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="acct-username"
                className="block text-xs font-medium text-muted-foreground"
              >
                Username (3–32 chars)
              </label>
              <input
                id="acct-username"
                type="text"
                required
                minLength={3}
                maxLength={32}
                pattern="^[a-zA-Z0-9._-]+$"
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                placeholder="juan_delacruz"
                className={`mt-1 ${INPUT_BASE}`}
              />
            </div>

            <div>
              <label
                htmlFor="acct-pin"
                className="block text-xs font-medium text-muted-foreground"
              >
                Initial PIN (4–8 digits)
              </label>
              <input
                id="acct-pin"
                type="password"
                inputMode="numeric"
                required
                pattern="^\d{4,8}$"
                value={newPin}
                onChange={(e) => setNewPin(e.target.value)}
                placeholder="1234"
                className={`mt-1 font-mono tracking-widest ${INPUT_BASE}`}
              />
            </div>
          </div>

          {(shop?.rate_presets ?? []).length > 0 && (
            <div>
              <p className="text-xs font-medium text-muted-foreground">
                Quick-Fill Starting Bundle (optional)
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setNewMinutes("0");
                    setNewPesos("0");
                    setNewPresetSnapshot(null);
                  }}
                  className="rounded-input border border-border bg-surface px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                >
                  ₱0 / 0m
                </button>
                {(shop?.rate_presets ?? []).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyPresetToCreate(preset)}
                    className="rounded-input border border-border bg-surface px-2.5 py-1.5 font-mono text-xs font-medium tabular-nums text-foreground hover:bg-muted cursor-pointer"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="acct-init-min"
                className="block text-xs font-medium text-muted-foreground"
              >
                Initial Minutes (0–10000)
              </label>
              <input
                id="acct-init-min"
                type="number"
                min={0}
                max={10000}
                value={newMinutes}
                onChange={(e) => {
                  setNewMinutes(e.target.value);
                  setNewPresetSnapshot(null);
                }}
                className={`mt-1 font-mono tabular-nums ${INPUT_BASE}`}
              />
            </div>

            <div>
              <label
                htmlFor="acct-init-pesos"
                className="block text-xs font-medium text-muted-foreground"
              >
                Cash Collected (₱)
              </label>
              <input
                id="acct-init-pesos"
                type="number"
                min={0}
                max={100000}
                value={newPesos}
                onChange={(e) => {
                  setNewPesos(e.target.value);
                  setNewPresetSnapshot(null);
                }}
                className={`mt-1 font-mono tabular-nums ${INPUT_BASE}`}
              />
            </div>
          </div>

          {Number(newMinutes) > 0 && Number(newPesos) === 0 && (
            <p className="text-xs text-muted-foreground">
              ₱0 — starting balance will be granted without recording a cash sale.
            </p>
          )}

          {createError && (
            <div className="rounded-input bg-destructive/12 px-3.5 py-2.5 text-xs font-medium text-destructive">
              {createError}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              disabled={createBusy}
              className={BTN_SECONDARY}
            >
              Cancel
            </button>
            <button type="submit" disabled={createBusy} className={BTN_PRIMARY}>
              {createBusy && <Spinner />}
              Create Account
            </button>
          </div>
        </form>
      </Modal>

      {/* Account Detail SlideOver */}
      {selectedAccount && (
        <SlideOver
          open={Boolean(selectedAccount)}
          onClose={() => setSelectedAccountId(null)}
          title={selectedAccount.username}
          subtitle={
            selectedAccount.active_pc_label
              ? `Currently playing on ${selectedAccount.active_pc_label}`
              : "Not logged in on any PC"
          }
          headerExtra={
            <BadgePill
              tone={
                selectedAccount.status === "banned" ? "destructive" : "success"
              }
            >
              {selectedAccount.status === "banned" ? "Banned" : "Active"}
            </BadgePill>
          }
        >
          <div className="space-y-6">
            {/* Balance Card */}
            <div className="rounded-card border border-border bg-surface p-4">
              <p className="text-xs font-medium text-muted-foreground">
                Remaining Time Balance
              </p>
              <p className="mt-1.5 font-mono text-3xl font-bold tracking-tight tabular-nums text-foreground">
                {formatDuration(selectedAccount.balance_seconds)}
              </p>
              <p className="mt-1 font-mono text-xs tabular-nums text-muted-foreground">
                {formatMinutesReadable(selectedAccount.balance_seconds)} stored
                {selectedAccount.active_pc_label
                  ? ` • Top-ups apply live on ${selectedAccount.active_pc_label}`
                  : ""}
              </p>
              {selectedAccount.status === "banned" && (
                <div className="mt-3 rounded-input bg-destructive/12 px-3 py-2 text-xs text-destructive">
                  <p className="font-semibold">Account Suspended</p>
                  <p className="mt-0.5">
                    {selectedAccount.ban_reason ||
                      "No ban reason specified. Balance is preserved for counter refunds."}
                  </p>
                </div>
              )}
            </div>

            {/* Top Up Time (Presets) */}
            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-foreground">
                Top Up Time
              </h3>
              <div className="grid grid-cols-2 gap-2.5">
                {(shop?.rate_presets ?? []).map((preset) => {
                  const key = `preset:${preset.id}`;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={detailBusyKey !== null}
                      onClick={() =>
                        void handleTopup(
                          selectedAccount,
                          preset.minutes,
                          preset.amount_pesos,
                          key,
                          {
                            id: preset.id,
                            version: preset.version,
                            label: preset.label,
                          },
                        )
                      }
                      className="flex min-h-[44px] flex-col items-start justify-center rounded-input border border-border bg-surface px-3.5 py-2 text-left transition-all hover:bg-muted active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 cursor-pointer"
                    >
                      <span className="flex w-full items-center justify-between gap-2 font-mono text-sm font-semibold tabular-nums text-foreground">
                        {preset.label}
                        {detailBusyKey === key && (
                          <Spinner className="h-3.5 w-3.5 text-primary" />
                        )}
                      </span>
                      <span className="font-mono text-xs tabular-nums text-muted-foreground">
                        +{preset.minutes}m • {formatPesos(preset.amount_pesos)}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Custom Top-up */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const mins = Math.round(Number(customTopupMin));
                  const pesos = Math.round(Number(customTopupPesos));
                  if (!Number.isFinite(mins) || mins < 1 || mins > 10000) {
                    onNotify("error", "Minutes must be between 1 and 10,000");
                    return;
                  }
                  if (!Number.isFinite(pesos) || pesos < 0 || pesos > 100000) {
                    onNotify("error", "Amount must be between ₱0 and ₱100,000");
                    return;
                  }
                  void handleTopup(selectedAccount, mins, pesos, "custom", {
                    label: pesos === 0 ? `Free +${mins}m` : `Custom +${mins}m`,
                  });
                }}
                className="space-y-3 rounded-card border border-border bg-surface p-3.5"
              >
                <p className="text-xs font-semibold text-foreground">
                  Custom / Free Top-Up
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label
                      htmlFor="topup-custom-min"
                      className="block text-xs text-muted-foreground"
                    >
                      Minutes (1–10000)
                    </label>
                    <input
                      id="topup-custom-min"
                      type="number"
                      min={1}
                      max={10000}
                      required
                      value={customTopupMin}
                      onChange={(e) => setCustomTopupMin(e.target.value)}
                      className={`mt-1 font-mono tabular-nums ${INPUT_BASE}`}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="topup-custom-pesos"
                      className="block text-xs text-muted-foreground"
                    >
                      Amount (₱)
                    </label>
                    <input
                      id="topup-custom-pesos"
                      type="number"
                      min={0}
                      max={100000}
                      required
                      value={customTopupPesos}
                      onChange={(e) => setCustomTopupPesos(e.target.value)}
                      className={`mt-1 font-mono tabular-nums ${INPUT_BASE}`}
                    />
                  </div>
                </div>
                {Number(customTopupPesos) === 0 && (
                  <p className="text-xs text-muted-foreground">
                    ₱0 — adds free credit without adding to cash sales.
                  </p>
                )}
                <button
                  type="submit"
                  disabled={detailBusyKey !== null}
                  className={`w-full ${BTN_PRIMARY}`}
                >
                  {detailBusyKey === "custom" && <Spinner />}
                  Apply Custom Top-Up
                </button>
              </form>
            </section>

            {/* Ban / Unban */}
            <section className="space-y-3 border-t border-border-subtle pt-5">
              <h3 className="text-sm font-semibold text-foreground">
                Account Access
              </h3>
              {selectedAccount.status === "banned" ? (
                <button
                  type="button"
                  disabled={detailBusyKey !== null}
                  onClick={() => void handleSetStatus(selectedAccount, "active")}
                  className={`w-full ${BTN_SECONDARY}`}
                >
                  {detailBusyKey === "status" ? (
                    <Spinner />
                  ) : (
                    <CheckCircleIcon className="h-4 w-4 text-success" />
                  )}
                  Unban Account &amp; Restore Access
                </button>
              ) : (
                <button
                  type="button"
                  disabled={detailBusyKey !== null}
                  onClick={() => {
                    setBanReason("");
                    setBanDialogOpen(true);
                  }}
                  className={`w-full ${BTN_DESTRUCTIVE_SUBTLE}`}
                >
                  <NoSymbolIcon className="h-4 w-4" />
                  Suspend / Ban Account
                </button>
              )}
            </section>
          </div>
        </SlideOver>
      )}

      {/* Ban Confirmation Dialog */}
      {selectedAccount && (
        <ConfirmDialog
          open={banDialogOpen}
          onClose={() => setBanDialogOpen(false)}
          onConfirm={() =>
            void handleSetStatus(selectedAccount, "banned", banReason)
          }
          busy={detailBusyKey === "status"}
          destructive
          title={`Ban ${selectedAccount.username}?`}
          description={
            selectedAccount.active_pc_label
              ? `This immediately kicks them off ${selectedAccount.active_pc_label} and freezes their remaining balance (${formatDuration(selectedAccount.balance_seconds)}).`
              : `This blocks login access and freezes their remaining balance (${formatDuration(selectedAccount.balance_seconds)}) for counter refunds.`
          }
          confirmLabel="Ban Account"
        >
          <label
            htmlFor="acct-ban-reason"
            className="block text-xs font-medium text-muted-foreground"
          >
            Ban Reason (optional)
          </label>
          <input
            id="acct-ban-reason"
            type="text"
            maxLength={255}
            value={banReason}
            onChange={(e) => setBanReason(e.target.value)}
            placeholder="e.g. Suspended by owner — see counter"
            className={`mt-1.5 ${INPUT_BASE}`}
          />
        </ConfirmDialog>
      )}
    </div>
  );
}
