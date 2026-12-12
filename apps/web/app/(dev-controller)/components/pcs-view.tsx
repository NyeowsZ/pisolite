"use client";

import { useMemo, useState } from "react";
import {
  AdjustmentsHorizontalIcon,
  BanknotesIcon,
  ClockIcon,
  CloudArrowUpIcon,
  ComputerDesktopIcon,
  MagnifyingGlassIcon,
  PlusIcon,
} from "@heroicons/react/24/outline";
import type { PcDto, PcStatus, RatePreset, ShopDto } from "@pisolite/shared";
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
  BTN_PRIMARY,
  BTN_SECONDARY,
  EmptyState,
  INPUT_BASE,
  PcStatusPill,
  Spinner,
} from "./ui";

type StatusFilter = "all" | PcStatus;
type SortMode = "label" | "keypad" | "status";

const STATUS_SORT_ORDER: Record<PcStatus, number> = {
  in_use: 0,
  paused: 1,
  offline_unlocked: 2,
  locked: 3,
  maintenance: 4,
  offline: 5,
};

export function PcsView({
  pcs,
  slotInfo,
  shop,
  todaySalesPesos,
  todayUsageSeconds,
  pendingOfflineGrantsCount,
  getLiveRemaining,
  requestCtx,
  onSelectPc,
  onOpenLinkPc,
  onGoToReports,
  onGoToOfflineTools,
  onAfterMutation,
  onNotify,
}: {
  pcs: PcDto[];
  slotInfo: { active: number; max: number };
  shop: ShopDto | null;
  todaySalesPesos: number;
  todayUsageSeconds: number;
  pendingOfflineGrantsCount: number;
  getLiveRemaining: (pc: PcDto) => number;
  requestCtx: OwnerRequestContext;
  onSelectPc: (pcId: string) => void;
  onOpenLinkPc: () => void;
  onGoToReports: () => void;
  onGoToOfflineTools: () => void;
  onAfterMutation: (domains: OwnerQueryDomain[]) => Promise<void>;
  onNotify: (
    tone: "success" | "warning" | "error" | "info",
    title: string,
    detail?: string,
  ) => void;
}) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sortBy, setSortBy] = useState<SortMode>("label");
  const [quickGrantBusy, setQuickGrantBusy] = useState<string | null>(null);

  const counts = useMemo(() => {
    const map = {
      in_use: 0,
      locked: 0,
      paused: 0,
      maintenance: 0,
      offline: 0,
      offline_unlocked: 0,
    };
    for (const pc of pcs) {
      map[pc.status] += 1;
    }
    return map;
  }, [pcs]);

  const filteredPcs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pcs
      .filter((pc) => {
        if (statusFilter !== "all" && pc.status !== statusFilter) return false;
        if (!q) return true;
        return (
          pc.label.toLowerCase().includes(q) ||
          (pc.keypad_number !== null && String(pc.keypad_number).includes(q)) ||
          (pc.active_session?.member_username?.toLowerCase().includes(q) ?? false)
        );
      })
      .sort((a, b) => {
        if (sortBy === "keypad") {
          const ka = a.keypad_number ?? 9999;
          const kb = b.keypad_number ?? 9999;
          return ka - kb || a.label.localeCompare(b.label);
        }
        if (sortBy === "status") {
          return (
            STATUS_SORT_ORDER[a.status] - STATUS_SORT_ORDER[b.status] ||
            a.label.localeCompare(b.label)
          );
        }
        return a.label.localeCompare(b.label, undefined, { numeric: true });
      });
  }, [pcs, search, statusFilter, sortBy]);

  const alertSec = (shop?.settings.low_time_alert_minutes ?? 1) * 60;
  const quickPresets = (shop?.rate_presets ?? []).slice(0, 3);

  const handleQuickGrant = async (
    e: React.MouseEvent,
    pc: PcDto,
    preset: RatePreset,
  ) => {
    e.stopPropagation();
    const busyId = `${pc.id}:${preset.id}`;
    setQuickGrantBusy(busyId);
    try {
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
      onNotify(
        "success",
        `Added ${preset.label} to ${pc.label}`,
        preset.amount_pesos > 0
          ? formatPesos(preset.amount_pesos)
          : "Free promo time",
      );
      await onAfterMutation(
        preset.amount_pesos > 0 ? ["pcs", "sales"] : ["pcs"],
      );
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Grant failed");
    } finally {
      setQuickGrantBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Overview Strip */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-card border border-border bg-surface p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>Active PC Slots</span>
            <ComputerDesktopIcon className="h-4 w-4" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-foreground">
            {slotInfo.active}{" "}
            <span className="text-base font-medium text-muted-foreground">
              / {slotInfo.max}
            </span>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {pcs.length} linked • {shop?.plan_tier ?? "free"} plan
          </p>
        </div>

        <div className="rounded-card border border-border bg-surface p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>Floor Status</span>
            <AdjustmentsHorizontalIcon className="h-4 w-4" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-success">
            {counts.in_use}{" "}
            <span className="text-sm font-medium text-muted-foreground">
              In Use
            </span>
          </p>
          <p className="mt-1 font-mono text-xs tabular-nums text-muted-foreground">
            {counts.locked} Locked • {counts.paused + counts.offline_unlocked}{" "}
            Paused/Off-Unl • {counts.offline} Offline
          </p>
        </div>

        <button
          type="button"
          onClick={onGoToReports}
          className="rounded-card border border-border bg-surface p-4 text-left shadow-sm transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>Today&apos;s Cash Sales</span>
            <BanknotesIcon className="h-4 w-4 text-success" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-success">
            {formatPesos(todaySalesPesos)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            sales_ledger (Manila day)
          </p>
        </button>

        <button
          type="button"
          onClick={onGoToReports}
          className="rounded-card border border-border bg-surface p-4 text-left shadow-sm transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>Today&apos;s Time Usage</span>
            <ClockIcon className="h-4 w-4 text-info" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-foreground">
            {formatDuration(todayUsageSeconds)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            time_logs (independent of cash)
          </p>
        </button>
      </div>

      {/* Pending Offline Grants Notice */}
      {pendingOfflineGrantsCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-warning/12 px-4 py-3 text-sm">
          <div className="flex items-center gap-2.5">
            <CloudArrowUpIcon className="h-5 w-5 shrink-0 text-warning" />
            <p className="text-xs font-medium text-foreground">
              You have{" "}
              <span className="font-mono font-bold tabular-nums">
                {pendingOfflineGrantsCount}
              </span>{" "}
              offline cash grant{pendingOfflineGrantsCount === 1 ? "" : "s"}{" "}
              waiting to sync to the sales ledger.
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToOfflineTools}
            className={BTN_SECONDARY}
          >
            Review &amp; Sync
          </button>
        </div>
      )}

      {/* Search, Status Filter & Actions */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["all", `All (${pcs.length})`],
              ["in_use", `In Use (${counts.in_use})`],
              ["locked", `Locked (${counts.locked})`],
              ["paused", `Paused (${counts.paused})`],
              ["maintenance", `Maintenance (${counts.maintenance})`],
              ["offline", `Offline (${counts.offline})`],
            ] as Array<[StatusFilter, string]>
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setStatusFilter(value)}
              className={`rounded-input px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer ${
                statusFilter === value
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1 sm:flex-none">
            <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search PC, keypad #, member..."
              className={`pl-9 ${INPUT_BASE}`}
            />
          </div>

          <select
            aria-label="Sort PCs"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortMode)}
            className="rounded-input border border-border bg-surface-elevated px-3 py-2.5 text-xs font-medium text-foreground shadow-sm focus:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="label">Sort: Label</option>
            <option value="keypad">Sort: Keypad #</option>
            <option value="status">Sort: Status</option>
          </select>

          <button type="button" onClick={onOpenLinkPc} className={BTN_PRIMARY}>
            <PlusIcon className="h-4 w-4" />
            Link PC
          </button>
        </div>
      </div>

      {/* PC Cards Grid */}
      {pcs.length === 0 ? (
        <EmptyState
          icon={<ComputerDesktopIcon className="h-6 w-6" />}
          title="No PCs linked yet"
          description="Install PisoLite on a shop PC and enter its pairing code to start controlling sessions remotely."
          action={
            <button type="button" onClick={onOpenLinkPc} className={BTN_PRIMARY}>
              <PlusIcon className="h-4 w-4" />
              Link First PC
            </button>
          }
        />
      ) : filteredPcs.length === 0 ? (
        <EmptyState
          icon={<MagnifyingGlassIcon className="h-6 w-6" />}
          title="No matching PCs"
          description="Try clearing your search query or switching status filters."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filteredPcs.map((pc) => {
            const liveSec = getLiveRemaining(pc);
            const isLowTime =
              pc.status === "in_use" &&
              pc.active_session !== null &&
              liveSec > 0 &&
              liveSec <= alertSec;
            const canQuickGrant =
              !pc.is_maintenance &&
              pc.status !== "maintenance" &&
              pc.active_session?.type !== "member";

            return (
              <div
                key={pc.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelectPc(pc.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectPc(pc.id);
                  }
                }}
                className="group flex flex-col justify-between rounded-card border border-border bg-surface p-4 text-left shadow-sm transition-all hover:shadow-md active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="truncate font-mono text-base font-bold tabular-nums text-foreground">
                        {pc.label}
                      </span>
                      {pc.keypad_number !== null && (
                        <BadgePill tone="muted" className="font-mono tabular-nums">
                          #{pc.keypad_number}
                        </BadgePill>
                      )}
                    </div>
                    <PcStatusPill status={pc.status} isLowTime={isLowTime} />
                  </div>

                  <div className="mt-4">
                    <p
                      className={`font-mono text-3xl font-bold tracking-tight tabular-nums ${
                        isLowTime
                          ? "text-destructive"
                          : pc.active_session
                            ? "text-foreground"
                            : "text-muted-foreground/60"
                      }`}
                    >
                      {pc.active_session ? formatDuration(liveSec) : "00:00:00"}
                    </p>
                    <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span className="truncate">
                        {pc.active_session
                          ? pc.active_session.type === "member"
                            ? `Member: ${pc.active_session.member_username ?? "Unknown"}`
                            : "Guest Session"
                          : pc.status === "maintenance"
                            ? "Maintenance mode active"
                            : pc.status === "offline_unlocked"
                              ? "Unlocked via offline code"
                              : "Ready for next customer"}
                      </span>
                      <span className="shrink-0 font-mono tabular-nums">
                        {formatRelativeTime(pc.last_heartbeat_at)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Quick Grant Bar */}
                <div className="mt-4 border-t border-border-subtle pt-3">
                  {canQuickGrant && quickPresets.length > 0 ? (
                    <div className="grid grid-cols-3 gap-1.5">
                      {quickPresets.map((preset) => {
                        const busyId = `${pc.id}:${preset.id}`;
                        const isBusy = quickGrantBusy === busyId;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            disabled={quickGrantBusy !== null}
                            onClick={(e) => void handleQuickGrant(e, pc, preset)}
                            className="flex min-h-[44px] items-center justify-center gap-1 rounded-input bg-muted px-2 py-2 font-mono text-xs font-semibold tabular-nums text-foreground transition-colors hover:bg-primary hover:text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 cursor-pointer"
                          >
                            {isBusy ? (
                              <Spinner className="h-3.5 w-3.5" />
                            ) : (
                              preset.label
                            )}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="flex min-h-[44px] items-center justify-between rounded-input bg-muted/50 px-3 text-xs text-muted-foreground">
                      <span>
                        {pc.active_session?.type === "member"
                          ? "Member active — open controls"
                          : "Click to open PC controls"}
                      </span>
                      <span className="font-medium text-primary">Manage</span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
