"use client";

import { useEffect, useState } from "react";
import {
  ArrowsRightLeftIcon,
  BoltIcon,
  KeyIcon,
  LockClosedIcon,
  NoSymbolIcon,
  PauseIcon,
  PlayIcon,
  PowerIcon,
  TrashIcon,
  WrenchScrewdriverIcon,
} from "@heroicons/react/24/outline";
import type { PcDto, RatePreset, ShopDto } from "@pisolite/shared";
import {
  formatDuration,
  formatPesos,
  formatRelativeTime,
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
  INPUT_BASE,
  PcStatusPill,
  SlideOver,
  Spinner,
} from "./ui";

export function PcControlDrawer({
  pc,
  allPcs,
  shop,
  liveRemainingSeconds,
  hasCachedSecret,
  requestCtx,
  onClose,
  onOpenOfflineCode,
  onAfterMutation,
  onPcRenamed,
  onPcUnlinked,
  onNotify,
}: {
  pc: PcDto | null;
  allPcs: PcDto[];
  shop: ShopDto | null;
  liveRemainingSeconds: number;
  hasCachedSecret: boolean;
  requestCtx: OwnerRequestContext;
  onClose: () => void;
  onOpenOfflineCode: (pcId: string) => void;
  onAfterMutation: (domains: OwnerQueryDomain[]) => Promise<void>;
  onPcRenamed: (pcId: string, label: string) => void;
  onPcUnlinked: (pcId: string) => void;
  onNotify: (
    tone: "success" | "warning" | "error" | "info",
    title: string,
    detail?: string,
  ) => void;
}) {
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Custom / Free time grant
  const [customMinutes, setCustomMinutes] = useState("30");
  const [customPesos, setCustomPesos] = useState("0");

  // Transfer target
  const [transferTargetId, setTransferTargetId] = useState("");

  // PC Rename & Keypad #
  const [editLabel, setEditLabel] = useState("");
  const [editKeypad, setEditKeypad] = useState("");

  // Confirm modals
  const [confirmKind, setConfirmKind] = useState<
    | null
    | "kick"
    | "maintenance_enable"
    | "restart"
    | "shutdown"
    | "unlink"
    | "ban_member"
  >(null);
  const [banReason, setBanReason] = useState("");

  useEffect(() => {
    if (!pc) return;
    setEditLabel(pc.label);
    setEditKeypad(pc.keypad_number !== null ? String(pc.keypad_number) : "");
    setTransferTargetId("");
    setConfirmKind(null);
    setBanReason("");
  }, [pc?.id, pc?.label, pc?.keypad_number]);

  if (!pc) return null;

  const alertSec = (shop?.settings.low_time_alert_minutes ?? 1) * 60;
  const isLowTime =
    pc.status === "in_use" &&
    pc.active_session !== null &&
    liveRemainingSeconds > 0 &&
    liveRemainingSeconds <= alertSec;

  const isMaintenanceEffective =
    pc.is_maintenance || pc.status === "maintenance";

  const idleTransferTargets = allPcs.filter(
    (other) =>
      other.id !== pc.id &&
      !other.active_session &&
      !other.is_maintenance &&
      other.status !== "maintenance",
  );

  const runAction = async (
    key: string,
    domains: OwnerQueryDomain[],
    action: () => Promise<void>,
    successTitle?: string,
    successDetail?: string,
  ) => {
    setBusyKey(key);
    try {
      await action();
      if (successTitle) {
        onNotify("success", successTitle, successDetail);
      }
      await onAfterMutation(domains);
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "Action failed",
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleGrantPreset = (preset: RatePreset) => {
    void runAction(
      `preset:${preset.id}`,
      preset.amount_pesos > 0 ? ["pcs", "sales"] : ["pcs"],
      async () => {
        await ownerApi.grantPcTime(
          pc.id,
          {
            minutes: preset.minutes,
            amount_pesos: preset.amount_pesos,
            preset_id: preset.id,
            preset_version: preset.version,
            preset_label: preset.label,
            idempotency_key: generateIdempotencyKey(),
          },
          requestCtx,
        );
      },
      `Granted ${preset.label} to ${pc.label}`,
      preset.amount_pesos > 0
        ? `Recorded ${formatPesos(preset.amount_pesos)} cash sale`
        : "Free promo grant (no cash sale recorded)",
    );
  };

  const handleCustomGrant = (e: React.FormEvent) => {
    e.preventDefault();
    const minutes = Math.round(Number(customMinutes));
    const pesos = Math.round(Number(customPesos));
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 1440) {
      onNotify("error", "Minutes must be between 1 and 1,440");
      return;
    }
    if (!Number.isFinite(pesos) || pesos < 0 || pesos > 100000) {
      onNotify("error", "Amount must be between ₱0 and ₱100,000");
      return;
    }
    void runAction(
      "custom_grant",
      pesos > 0 ? ["pcs", "sales"] : ["pcs"],
      async () => {
        await ownerApi.grantPcTime(
          pc.id,
          {
            minutes,
            amount_pesos: pesos,
            preset_label:
              pesos === 0 ? `Free ${minutes}m` : `Custom ${minutes}m`,
            idempotency_key: generateIdempotencyKey(),
          },
          requestCtx,
        );
      },
      `Added ${minutes}m to ${pc.label}`,
      pesos === 0
        ? "₱0 — not added to cash sales"
        : `Recorded ${formatPesos(pesos)} cash sale`,
    );
  };

  const handleTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferTargetId) return;
    const targetPc = allPcs.find((p) => p.id === transferTargetId);
    void runAction("transfer", ["pcs", "usage", "accounts"], async () => {
      const res = await ownerApi.transferPc(pc.id, transferTargetId, requestCtx);
      setTransferTargetId("");
      if (res.source_was_offline) {
        onNotify(
          "warning",
          `Transferred ${formatDuration(res.remaining_seconds)} to ${targetPc?.label ?? "target PC"}`,
          `${pc.label} was offline — verify it locks once it reconnects.`,
        );
      } else {
        onNotify(
          "success",
          `Transferred session to ${targetPc?.label ?? "target PC"}`,
          `Remaining time moved: ${formatDuration(res.remaining_seconds)}`,
        );
      }
    });
  };

  const handleRenameSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const nextLabel = editLabel.trim();
    const nextKeypad =
      editKeypad.trim() === "" ? null : Number(editKeypad.trim());
    void runAction(
      "rename",
      ["pcs"],
      async () => {
        await ownerApi.patchPc(
          pc.id,
          { label: nextLabel, keypad_number: nextKeypad },
          requestCtx,
        );
        onPcRenamed(pc.id, nextLabel);
      },
      `Updated ${nextLabel}`,
      nextKeypad !== null
        ? `Assigned keypad #${nextKeypad}`
        : "Cleared keypad number",
    );
  };

  const handleConfirmedAction = async () => {
    if (!confirmKind) return;
    const kind = confirmKind;
    setBusyKey(kind);
    try {
      if (kind === "kick") {
        const res = await ownerApi.kickPc(pc.id, requestCtx);
        onNotify(
          "success",
          `Kicked / Locked ${pc.label}`,
          res.queued_lock_now
            ? "Queued 1-shot lock_now command for offline-unlocked PC."
            : res.ended
              ? "Active session ended cleanly."
              : "Lock command completed.",
        );
      } else if (kind === "maintenance_enable") {
        await ownerApi.setPcMaintenance(pc.id, true, requestCtx);
        onNotify(
          "info",
          `Maintenance enabled on ${pc.label}`,
          "PC will stay unlocked for servicing across reboots.",
        );
      } else if (kind === "restart" || kind === "shutdown") {
        const res = await ownerApi.sendPcCommand(pc.id, kind, requestCtx);
        onNotify(
          "info",
          `Queued ${kind} for ${pc.label}`,
          `Command ID ${res.command.id.slice(0, 8)} sent to agent.`,
        );
      } else if (kind === "unlink") {
        await ownerApi.unlinkPc(pc.id, requestCtx);
        onPcUnlinked(pc.id);
        onNotify(
          "warning",
          `Unlinked ${pc.label}`,
          "Device credentials revoked and local offline secret removed.",
        );
        setConfirmKind(null);
        await onAfterMutation(["pcs", "accounts", "usage"]);
        onClose();
        return;
      } else if (
        kind === "ban_member" &&
        pc.active_session?.customer_account_id
      ) {
        await ownerApi.setAccountStatus(
          pc.active_session.customer_account_id,
          {
            status: "banned",
            ban_reason: banReason.trim() || null,
          },
          requestCtx,
        );
        onNotify(
          "warning",
          `Banned ${pc.active_session.member_username ?? "member"}`,
          "Session kicked immediately and remaining balance frozen.",
        );
      }
      setConfirmKind(null);
      const affected: OwnerQueryDomain[] =
        kind === "restart" || kind === "shutdown"
          ? ["pcs"]
          : ["pcs", "accounts", "usage"];
      await onAfterMutation(affected);
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <>
      <SlideOver
        open={Boolean(pc)}
        onClose={onClose}
        title={pc.label}
        subtitle={`Last heartbeat: ${formatRelativeTime(pc.last_heartbeat_at)}${pc.keypad_number !== null ? ` • Keypad #${pc.keypad_number}` : ""}`}
        headerExtra={<PcStatusPill status={pc.status} isLowTime={isLowTime} />}
      >
        <div className="space-y-6">
          {/* Live Session Summary */}
          <div className="rounded-card border border-border bg-surface p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                Current Session
              </span>
              {pc.active_session && (
                <BadgePill
                  tone={pc.active_session.type === "member" ? "primary" : "info"}
                >
                  {pc.active_session.type === "member"
                    ? `Member: ${pc.active_session.member_username ?? "Account"}`
                    : "Guest Session"}
                </BadgePill>
              )}
            </div>
            <p
              className={`mt-2 font-mono text-3xl font-bold tracking-tight tabular-nums ${
                isLowTime
                  ? "text-destructive"
                  : pc.active_session
                    ? "text-foreground"
                    : "text-muted-foreground"
              }`}
            >
              {pc.active_session
                ? formatDuration(liveRemainingSeconds)
                : "00:00:00"}
            </p>
            {pc.status === "offline_unlocked" && (
              <p className="mt-2 rounded-input bg-warning/15 px-3 py-2 text-xs text-warning">
                PC was unlocked locally with an offline code. Use Kick / Lock Now
                to queue a 1-shot lock command once online.
              </p>
            )}
          </div>

          {/* Add Time (Guest) */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-foreground">
                Add Time (Guest)
              </h3>
              <span className="text-xs text-muted-foreground">
                1-tap shop presets
              </span>
            </div>

            {pc.active_session?.type === "member" ? (
              <div className="rounded-input bg-muted/60 px-3.5 py-2.5 text-xs text-muted-foreground">
                A member account is currently playing on this PC. Top up their
                account from the{" "}
                <span className="font-medium text-foreground">Accounts</span>{" "}
                tab instead of granting guest time.
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2.5">
                  {(shop?.rate_presets ?? []).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={busyKey !== null || isMaintenanceEffective}
                      onClick={() => handleGrantPreset(preset)}
                      className="flex min-h-[44px] flex-col items-start justify-center rounded-input border border-border bg-surface px-3.5 py-2 text-left transition-all hover:bg-muted active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 cursor-pointer"
                    >
                      <span className="flex w-full items-center justify-between gap-2 font-mono text-sm font-semibold tabular-nums text-foreground">
                        {preset.label}
                        {busyKey === `preset:${preset.id}` && (
                          <Spinner className="h-3.5 w-3.5 text-primary" />
                        )}
                      </span>
                      <span className="font-mono text-xs tabular-nums text-muted-foreground">
                        {preset.minutes}m • {formatPesos(preset.amount_pesos)}
                      </span>
                    </button>
                  ))}
                </div>

                {/* Custom / Free (₱0) Grant */}
                <form
                  onSubmit={handleCustomGrant}
                  className="rounded-card border border-border bg-surface p-3.5 space-y-3"
                >
                  <p className="text-xs font-semibold text-foreground">
                    Custom / Free Promo Time
                  </p>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="custom-grant-min"
                        className="block text-xs text-muted-foreground"
                      >
                        Minutes (1–1440)
                      </label>
                      <input
                        id="custom-grant-min"
                        type="number"
                        min={1}
                        max={1440}
                        required
                        value={customMinutes}
                        onChange={(e) => setCustomMinutes(e.target.value)}
                        className={`mt-1 font-mono tabular-nums ${INPUT_BASE}`}
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="custom-grant-pesos"
                        className="block text-xs text-muted-foreground"
                      >
                        Amount (₱)
                      </label>
                      <input
                        id="custom-grant-pesos"
                        type="number"
                        min={0}
                        max={100000}
                        required
                        value={customPesos}
                        onChange={(e) => setCustomPesos(e.target.value)}
                        className={`mt-1 font-mono tabular-nums ${INPUT_BASE}`}
                      />
                    </div>
                  </div>
                  {Number(customPesos) === 0 && (
                    <p className="text-xs text-muted-foreground">
                      ₱0 — free promo or compensation time, will not add to cash
                      sales.
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={busyKey !== null || isMaintenanceEffective}
                    className={`w-full ${BTN_PRIMARY}`}
                  >
                    {busyKey === "custom_grant" ? (
                      <Spinner />
                    ) : (
                      <BoltIcon className="h-4 w-4" />
                    )}
                    Grant Custom Time
                  </button>
                </form>
              </>
            )}
          </section>

          {/* Active Session & Lock Controls */}
          <section className="space-y-3 border-t border-border-subtle pt-5">
            <h3 className="text-sm font-semibold text-foreground">
              Session Controls
            </h3>

            <div className="grid grid-cols-2 gap-2.5">
              {pc.active_session && (
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => {
                    const willPause = pc.active_session?.status !== "paused";
                    void runAction(
                      "pause",
                      ["pcs"],
                      async () => {
                        await ownerApi.pausePc(pc.id, willPause, requestCtx);
                      },
                      willPause
                        ? `Paused ${pc.label}`
                        : `Resumed ${pc.label}`,
                    );
                  }}
                  className={BTN_SECONDARY}
                >
                  {busyKey === "pause" ? (
                    <Spinner />
                  ) : pc.active_session.status === "paused" ? (
                    <PlayIcon className="h-4 w-4" />
                  ) : (
                    <PauseIcon className="h-4 w-4" />
                  )}
                  {pc.active_session.status === "paused"
                    ? "Resume Session"
                    : "Pause Session"}
                </button>
              )}

              <button
                type="button"
                disabled={busyKey !== null || pc.is_maintenance}
                onClick={() => setConfirmKind("kick")}
                className={BTN_DESTRUCTIVE_SUBTLE}
                title={
                  pc.is_maintenance
                    ? "Disable maintenance mode instead of kicking"
                    : undefined
                }
              >
                <LockClosedIcon className="h-4 w-4" />
                Kick / Lock Now
              </button>
            </div>

            {pc.active_session?.type === "member" &&
              pc.active_session.customer_account_id && (
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => setConfirmKind("ban_member")}
                  className={`w-full ${BTN_DESTRUCTIVE_SUBTLE}`}
                >
                  <NoSymbolIcon className="h-4 w-4" />
                  Ban Logged-In Member ({pc.active_session.member_username})
                </button>
              )}

            {/* Transfer Session */}
            {pc.active_session && (
              <form
                onSubmit={handleTransfer}
                className="rounded-card border border-border bg-surface p-3.5 space-y-2.5"
              >
                <label
                  htmlFor="transfer-target-pc"
                  className="flex items-center gap-1.5 text-xs font-semibold text-foreground"
                >
                  <ArrowsRightLeftIcon className="h-4 w-4" />
                  Transfer Remaining Time to Another PC
                </label>
                {idleTransferTargets.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No idle PCs are available to receive this session.
                  </p>
                ) : (
                  <div className="flex gap-2">
                    <select
                      id="transfer-target-pc"
                      value={transferTargetId}
                      onChange={(e) => setTransferTargetId(e.target.value)}
                      required
                      className={`flex-1 ${INPUT_BASE}`}
                    >
                      <option value="">Select destination PC...</option>
                      {idleTransferTargets.map((target) => (
                        <option key={target.id} value={target.id}>
                          {target.label}
                          {target.status === "offline" ? " (Offline)" : " (Idle)"}
                        </option>
                      ))}
                    </select>
                    <button
                      type="submit"
                      disabled={!transferTargetId || busyKey !== null}
                      className={BTN_SECONDARY}
                    >
                      {busyKey === "transfer" && <Spinner />}
                      Transfer
                    </button>
                  </div>
                )}
              </form>
            )}
          </section>

          {/* Maintenance, Power & Offline Codes */}
          <section className="space-y-3 border-t border-border-subtle pt-5">
            <h3 className="text-sm font-semibold text-foreground">
              Maintenance, Power &amp; Offline Access
            </h3>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => {
                  if (!isMaintenanceEffective && pc.active_session) {
                    setConfirmKind("maintenance_enable");
                    return;
                  }
                  const nextEnabled = !isMaintenanceEffective;
                  void runAction("maintenance", ["pcs", "usage"], async () => {
                    const res = await ownerApi.setPcMaintenance(
                      pc.id,
                      nextEnabled,
                      requestCtx,
                    );
                    onNotify(
                      "info",
                      nextEnabled
                        ? `Enabled maintenance on ${pc.label}`
                        : `Exited maintenance on ${pc.label}`,
                      res.queuedLockNow
                        ? "Queued lock_now command to exit local recovery maintenance."
                        : undefined,
                    );
                  });
                }}
                className={BTN_SECONDARY}
              >
                {busyKey === "maintenance" ? (
                  <Spinner />
                ) : (
                  <WrenchScrewdriverIcon className="h-4 w-4 text-info" />
                )}
                {isMaintenanceEffective
                  ? "Exit Maintenance"
                  : "Enable Maintenance"}
              </button>

              <button
                type="button"
                onClick={() => onOpenOfflineCode(pc.id)}
                className={BTN_SECONDARY}
              >
                <KeyIcon className="h-4 w-4 text-primary" />
                Offline Code
                {!hasCachedSecret && (
                  <span className="text-xs text-muted-foreground">(sync)</span>
                )}
              </button>

              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => setConfirmKind("restart")}
                className={BTN_SECONDARY}
              >
                <PowerIcon className="h-4 w-4 text-warning" />
                Restart PC
              </button>

              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => setConfirmKind("shutdown")}
                className={BTN_DESTRUCTIVE_SUBTLE}
              >
                <PowerIcon className="h-4 w-4" />
                Shut Down PC
              </button>
            </div>
          </section>

          {/* PC Settings (Rename / Keypad #) */}
          <section className="space-y-3 border-t border-border-subtle pt-5">
            <h3 className="text-sm font-semibold text-foreground">
              PC Settings
            </h3>
            <form onSubmit={handleRenameSubmit} className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="edit-pc-label"
                    className="block text-xs text-muted-foreground"
                  >
                    PC Label
                  </label>
                  <input
                    id="edit-pc-label"
                    type="text"
                    required
                    maxLength={40}
                    value={editLabel}
                    onChange={(e) => setEditLabel(e.target.value)}
                    className={`mt-1 font-mono ${INPUT_BASE}`}
                  />
                </div>
                <div>
                  <label
                    htmlFor="edit-pc-keypad"
                    className="block text-xs text-muted-foreground"
                  >
                    Keypad # (blank to clear)
                  </label>
                  <input
                    id="edit-pc-keypad"
                    type="number"
                    min={1}
                    max={999}
                    value={editKeypad}
                    onChange={(e) => setEditKeypad(e.target.value)}
                    placeholder="None"
                    className={`mt-1 font-mono tabular-nums ${INPUT_BASE}`}
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={busyKey !== null}
                className={BTN_SECONDARY}
              >
                {busyKey === "rename" && <Spinner />}
                Save PC Details
              </button>
            </form>
          </section>

          {/* Danger Zone: Unlink */}
          <section className="space-y-2.5 border-t border-border-subtle pt-5">
            <h3 className="text-sm font-semibold text-destructive">
              Danger Zone
            </h3>
            <p className="text-xs text-muted-foreground">
              Unlinking permanently revokes this PC&apos;s device secret, kicks any
              active session, and requires re-pairing to reconnect.
            </p>
            <button
              type="button"
              disabled={busyKey !== null}
              onClick={() => setConfirmKind("unlink")}
              className={BTN_DESTRUCTIVE_SUBTLE}
            >
              <TrashIcon className="h-4 w-4" />
              Unlink {pc.label}
            </button>
          </section>
        </div>
      </SlideOver>

      {/* Confirmation Dialogs */}
      <ConfirmDialog
        open={confirmKind === "kick"}
        onClose={() => setConfirmKind(null)}
        onConfirm={() => void handleConfirmedAction()}
        busy={busyKey === "kick"}
        destructive
        title={`Kick & Lock ${pc.label}?`}
        description={
          pc.active_session?.type === "member"
            ? `This will immediately end ${pc.active_session.member_username}'s session and lock ${pc.label}. Their unused member balance will be saved.`
            : `This will immediately end any active session and lock ${pc.label}.`
        }
        confirmLabel="Kick / Lock Now"
      />

      <ConfirmDialog
        open={confirmKind === "maintenance_enable"}
        onClose={() => setConfirmKind(null)}
        onConfirm={() => void handleConfirmedAction()}
        busy={busyKey === "maintenance_enable"}
        title={`Enable Maintenance on ${pc.label}?`}
        description="This will kick the active user first (member time will be saved) and keep the PC unlocked for servicing across reboots."
        confirmLabel="Kick & Enable Maintenance"
      />

      <ConfirmDialog
        open={confirmKind === "restart"}
        onClose={() => setConfirmKind(null)}
        onConfirm={() => void handleConfirmedAction()}
        busy={busyKey === "restart"}
        title={`Restart ${pc.label}?`}
        description="Queues a remote restart command to the Windows agent. Unsaved customer work on this PC will be lost."
        confirmLabel="Queue Restart"
      />

      <ConfirmDialog
        open={confirmKind === "shutdown"}
        onClose={() => setConfirmKind(null)}
        onConfirm={() => void handleConfirmedAction()}
        busy={busyKey === "shutdown"}
        destructive
        title={`Shut Down ${pc.label}?`}
        description="Queues a remote shutdown command to the Windows agent. The machine will need to be powered back on physically."
        confirmLabel="Queue Shutdown"
      />

      <ConfirmDialog
        open={confirmKind === "unlink"}
        onClose={() => setConfirmKind(null)}
        onConfirm={() => void handleConfirmedAction()}
        busy={busyKey === "unlink"}
        destructive
        title={`Unlink ${pc.label}?`}
        description="This immediately revokes device access, ends any active session, and removes the cached offline secret from this browser."
        confirmLabel="Unlink PC"
      />

      <ConfirmDialog
        open={confirmKind === "ban_member"}
        onClose={() => setConfirmKind(null)}
        onConfirm={() => void handleConfirmedAction()}
        busy={busyKey === "ban_member"}
        destructive
        title={`Ban ${pc.active_session?.member_username ?? "Member"}?`}
        description="The member will be kicked off this PC immediately and their remaining time balance will be frozen until unbanned."
        confirmLabel="Ban Account"
      >
        <label
          htmlFor="pc-ban-reason"
          className="block text-xs font-medium text-muted-foreground"
        >
          Ban Reason (optional, shown on PC login screen)
        </label>
        <input
          id="pc-ban-reason"
          type="text"
          maxLength={255}
          value={banReason}
          onChange={(e) => setBanReason(e.target.value)}
          placeholder="e.g. Unpaid balance — please see counter"
          className={`mt-1.5 ${INPUT_BASE}`}
        />
      </ConfirmDialog>
    </>
  );
}
