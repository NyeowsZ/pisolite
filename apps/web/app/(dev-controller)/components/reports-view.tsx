"use client";

import { useMemo, useState } from "react";
import {
  BanknotesIcon,
  ClockIcon,
  CloudArrowUpIcon,
} from "@heroicons/react/24/outline";
import type {
  CustomerAccountDto,
  PcDto,
  SalesEntryDto,
  UsageEntryDto,
} from "@pisolite/shared";
import {
  formatDuration,
  formatMinutesReadable,
  formatPesos,
  formatTimestamp,
  type DateRangePreset,
} from "@/lib/api-client";
import { BadgePill, BTN_SECONDARY, EmptyState, INPUT_BASE, Spinner } from "./ui";

export type ReportDateSelection =
  | { kind: "preset"; preset: DateRangePreset }
  | { kind: "custom"; fromDate: string; toDate: string };

export function ReportsView({
  pcs,
  accounts,
  sales,
  usage,
  loadingSales,
  loadingUsage,
  dateSelection,
  onChangeDateSelection,
  usagePcId,
  onChangeUsagePcId,
  pendingOfflineGrantsCount,
  syncingOfflineGrants,
  onSyncOfflineGrantsNow,
}: {
  pcs: PcDto[];
  accounts: CustomerAccountDto[];
  sales: { total_pesos: number; count: number; entries: SalesEntryDto[] };
  usage: { total_seconds: number; entries: UsageEntryDto[] };
  loadingSales: boolean;
  loadingUsage: boolean;
  dateSelection: ReportDateSelection;
  onChangeDateSelection: (next: ReportDateSelection) => void;
  usagePcId: string;
  onChangeUsagePcId: (pcId: string) => void;
  pendingOfflineGrantsCount: number;
  syncingOfflineGrants: boolean;
  onSyncOfflineGrantsNow: () => void;
}) {
  const [subTab, setSubTab] = useState<"sales" | "usage">("sales");
  const [customFrom, setCustomFrom] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [customTo, setCustomTo] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );

  const pcNameById = useMemo(
    () => new Map(pcs.map((p) => [p.id, p.label])),
    [pcs],
  );
  const accountNameById = useMemo(
    () => new Map(accounts.map((a) => [a.id, a.username])),
    [accounts],
  );

  const salesSummary = useMemo(() => {
    let cashTotal = 0;
    let offlineTotal = 0;
    let guestTotal = 0;
    let topupTotal = 0;
    let totalMinutes = 0;

    for (const e of sales.entries) {
      totalMinutes += e.minutes_granted;
      if (e.source === "offline_code") offlineTotal += e.amount_pesos;
      else cashTotal += e.amount_pesos;

      if (e.target_type === "account_topup") topupTotal += e.amount_pesos;
      else guestTotal += e.amount_pesos;
    }

    return { cashTotal, offlineTotal, guestTotal, topupTotal, totalMinutes };
  }, [sales.entries]);

  const usageSummary = useMemo(() => {
    let guestSec = 0;
    let memberSec = 0;
    let maintSec = 0;
    const perPc = new Map<string, number>();

    for (const e of usage.entries) {
      if (e.session_type === "guest") guestSec += e.seconds_consumed;
      else if (e.session_type === "member") memberSec += e.seconds_consumed;
      else maintSec += e.seconds_consumed;

      if (e.pc_id) {
        perPc.set(e.pc_id, (perPc.get(e.pc_id) ?? 0) + e.seconds_consumed);
      }
    }

    const perPcList = Array.from(perPc.entries())
      .map(([pcId, seconds]) => ({
        pcId,
        label: pcNameById.get(pcId) ?? `PC (${pcId.slice(0, 6)})`,
        seconds,
      }))
      .sort((a, b) => b.seconds - a.seconds);

    return { guestSec, memberSec, maintSec, perPcList };
  }, [usage.entries, pcNameById]);

  const applyCustomRange = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customFrom || !customTo) return;
    onChangeDateSelection({
      kind: "custom",
      fromDate: customFrom,
      toDate: customTo,
    });
  };

  return (
    <div className="space-y-6">
      {/* Pending Offline Sync Banner */}
      {pendingOfflineGrantsCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-warning/12 px-4 py-3 text-sm">
          <div className="flex items-center gap-2.5">
            <CloudArrowUpIcon className="h-5 w-5 shrink-0 text-warning" />
            <p className="text-xs font-medium text-foreground">
              <span className="font-mono font-bold tabular-nums">
                {pendingOfflineGrantsCount}
              </span>{" "}
              local offline cash grant{pendingOfflineGrantsCount === 1 ? "" : "s"}{" "}
              pending sync to `sales_ledger`.
            </p>
          </div>
          <button
            type="button"
            disabled={syncingOfflineGrants}
            onClick={onSyncOfflineGrantsNow}
            className={BTN_SECONDARY}
          >
            {syncingOfflineGrants && <Spinner />}
            Sync Now
          </button>
        </div>
      )}

      {/* Sub-tab Switcher & Date Range Controls */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="inline-flex rounded-input bg-muted p-1">
          <button
            type="button"
            onClick={() => setSubTab("sales")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition-all cursor-pointer ${
              subTab === "sales"
                ? "bg-surface text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <BanknotesIcon className="h-4 w-4 text-success" />
            Cash Sales (sales_ledger)
          </button>
          <button
            type="button"
            onClick={() => setSubTab("usage")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition-all cursor-pointer ${
              subTab === "usage"
                ? "bg-surface text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <ClockIcon className="h-4 w-4 text-info" />
            Time Usage (time_logs)
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ["today", "Today"],
              ["yesterday", "Yesterday"],
              ["7d", "Last 7 Days"],
              ["30d", "Last 30 Days"],
            ] as Array<[DateRangePreset, string]>
          ).map(([preset, label]) => {
            const active =
              dateSelection.kind === "preset" && dateSelection.preset === preset;
            return (
              <button
                key={preset}
                type="button"
                onClick={() => onChangeDateSelection({ kind: "preset", preset })}
                className={`rounded-input px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground hover:text-foreground"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Custom Date Range + Optional PC Filter */}
      <form
        onSubmit={applyCustomRange}
        className="flex flex-wrap items-end gap-3 rounded-card border border-border bg-surface p-4 shadow-sm"
      >
        <div>
          <label
            htmlFor="report-from"
            className="block text-xs font-medium text-muted-foreground"
          >
            From (Manila Date)
          </label>
          <input
            id="report-from"
            type="date"
            value={customFrom}
            onChange={(e) => setCustomFrom(e.target.value)}
            className={`mt-1 font-mono ${INPUT_BASE}`}
          />
        </div>
        <div>
          <label
            htmlFor="report-to"
            className="block text-xs font-medium text-muted-foreground"
          >
            To (Manila Date)
          </label>
          <input
            id="report-to"
            type="date"
            value={customTo}
            onChange={(e) => setCustomTo(e.target.value)}
            className={`mt-1 font-mono ${INPUT_BASE}`}
          />
        </div>
        <button type="submit" className={BTN_SECONDARY}>
          Apply Range
        </button>

        {subTab === "usage" && (
          <div className="ml-auto min-w-[180px]">
            <label
              htmlFor="usage-pc-filter"
              className="block text-xs font-medium text-muted-foreground"
            >
              Filter by PC
            </label>
            <select
              id="usage-pc-filter"
              value={usagePcId}
              onChange={(e) => onChangeUsagePcId(e.target.value)}
              className={`mt-1 ${INPUT_BASE}`}
            >
              <option value="">All PCs</option>
              {pcs.map((pc) => (
                <option key={pc.id} value={pc.id}>
                  {pc.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </form>

      {/* SALES TAB */}
      {subTab === "sales" && (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-card border border-border bg-surface p-4 shadow-sm">
              <p className="text-xs font-medium text-muted-foreground">
                Total Cash In
              </p>
              <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-success">
                {formatPesos(sales.total_pesos)}
              </p>
              <p className="mt-1 font-mono text-xs tabular-nums text-muted-foreground">
                {sales.count} paid transaction{sales.count === 1 ? "" : "s"}
              </p>
            </div>

            <div className="rounded-card border border-border bg-surface p-4 shadow-sm">
              <p className="text-xs font-medium text-muted-foreground">
                Total Time Sold
              </p>
              <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-foreground">
                {formatMinutesReadable(salesSummary.totalMinutes * 60)}
              </p>
              <p className="mt-1 font-mono text-xs tabular-nums text-muted-foreground">
                {salesSummary.totalMinutes.toLocaleString()} minutes granted
              </p>
            </div>

            <div className="rounded-card border border-border bg-surface p-4 shadow-sm">
              <p className="text-xs font-medium text-muted-foreground">
                By Source
              </p>
              <p className="mt-1.5 font-mono text-sm font-semibold tabular-nums text-foreground">
                Cash: {formatPesos(salesSummary.cashTotal)}
              </p>
              <p className="mt-1 font-mono text-xs tabular-nums text-muted-foreground">
                Offline Sync: {formatPesos(salesSummary.offlineTotal)}
              </p>
            </div>

            <div className="rounded-card border border-border bg-surface p-4 shadow-sm">
              <p className="text-xs font-medium text-muted-foreground">
                By Target
              </p>
              <p className="mt-1.5 font-mono text-sm font-semibold tabular-nums text-foreground">
                Guest: {formatPesos(salesSummary.guestTotal)}
              </p>
              <p className="mt-1 font-mono text-xs tabular-nums text-muted-foreground">
                Account Top-Up: {formatPesos(salesSummary.topupTotal)}
              </p>
            </div>
          </div>

          {loadingSales ? (
            <div className="flex items-center justify-center rounded-card border border-border bg-surface p-10 text-sm text-muted-foreground">
              <Spinner className="mr-2 h-4 w-4" />
              Loading cash sales...
            </div>
          ) : sales.entries.length === 0 ? (
            <EmptyState
              icon={<BanknotesIcon className="h-6 w-6" />}
              title="No paid sales in this range"
              description="Paid guest grants, member top-ups, and synced offline grants appear here. Free ₱0 grants are excluded."
            />
          ) : (
            <div className="overflow-x-auto rounded-card border border-border bg-surface shadow-sm">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border-subtle bg-muted/40 text-xs font-medium text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3">Time</th>
                    <th className="px-4 py-3">Target</th>
                    <th className="px-4 py-3">Preset / Minutes</th>
                    <th className="px-4 py-3">Source</th>
                    <th className="px-4 py-3 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {sales.entries.map((entry) => {
                    const presetLabel =
                      typeof entry.preset_snapshot?.label === "string"
                        ? entry.preset_snapshot.label
                        : null;
                    const targetDisplay =
                      entry.target_type === "account_topup"
                        ? accountNameById.get(entry.customer_account_id ?? "") ??
                          "Member Account"
                        : pcNameById.get(entry.pc_id ?? "") ?? "Guest PC";
                    return (
                      <tr key={entry.id} className="hover:bg-muted/30">
                        <td className="whitespace-nowrap px-4 py-3 font-mono text-xs tabular-nums text-muted-foreground">
                          {formatTimestamp(entry.created_at)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
                              {targetDisplay}
                            </span>
                            <BadgePill
                              tone={
                                entry.target_type === "account_topup"
                                  ? "primary"
                                  : "muted"
                              }
                            >
                              {entry.target_type === "account_topup"
                                ? "Top-Up"
                                : "Guest"}
                            </BadgePill>
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums text-foreground">
                          {presetLabel ? `${presetLabel} • ` : ""}
                          {entry.minutes_granted}m
                        </td>
                        <td className="px-4 py-3">
                          <BadgePill
                            tone={
                              entry.source === "offline_code"
                                ? "warning"
                                : "info"
                            }
                          >
                            {entry.source === "offline_code"
                              ? "Offline Sync"
                              : "Cash"}
                          </BadgePill>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-mono font-semibold tabular-nums text-success">
                          {formatPesos(entry.amount_pesos)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* USAGE TAB */}
      {subTab === "usage" && (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-card border border-border bg-surface p-4 shadow-sm">
              <p className="text-xs font-medium text-muted-foreground">
                Total Time Consumed
              </p>
              <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-foreground">
                {formatDuration(usage.total_seconds)}
              </p>
              <p className="mt-1 font-mono text-xs tabular-nums text-muted-foreground">
                {usage.entries.length} usage segment
                {usage.entries.length === 1 ? "" : "s"}
              </p>
            </div>
            <div className="rounded-card border border-border bg-surface p-4 shadow-sm">
              <p className="text-xs font-medium text-muted-foreground">
                Guest Usage
              </p>
              <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-foreground">
                {formatDuration(usageSummary.guestSec)}
              </p>
            </div>
            <div className="rounded-card border border-border bg-surface p-4 shadow-sm">
              <p className="text-xs font-medium text-muted-foreground">
                Member Usage
              </p>
              <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-primary">
                {formatDuration(usageSummary.memberSec)}
              </p>
            </div>
            <div className="rounded-card border border-border bg-surface p-4 shadow-sm">
              <p className="text-xs font-medium text-muted-foreground">
                Maintenance Time
              </p>
              <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-info">
                {formatDuration(usageSummary.maintSec)}
              </p>
            </div>
          </div>

          {/* Per-PC Breakdown */}
          {usageSummary.perPcList.length > 0 && (
            <div className="rounded-card border border-border bg-surface p-4 shadow-sm">
              <h3 className="text-sm font-semibold text-foreground">
                Consumption by PC
              </h3>
              <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {usageSummary.perPcList.map((row) => (
                  <div
                    key={row.pcId}
                    className="flex items-center justify-between rounded-input bg-muted/50 px-3.5 py-2.5"
                  >
                    <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
                      {row.label}
                    </span>
                    <span className="font-mono text-xs font-medium tabular-nums text-muted-foreground">
                      {formatDuration(row.seconds)} (
                      {formatMinutesReadable(row.seconds)})
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {loadingUsage ? (
            <div className="flex items-center justify-center rounded-card border border-border bg-surface p-10 text-sm text-muted-foreground">
              <Spinner className="mr-2 h-4 w-4" />
              Loading usage logs...
            </div>
          ) : usage.entries.length === 0 ? (
            <EmptyState
              icon={<ClockIcon className="h-6 w-6" />}
              title="No time consumption recorded"
              description="Settled guest, member, and maintenance segments appear here independently of cash sales."
            />
          ) : (
            <div className="overflow-x-auto rounded-card border border-border bg-surface shadow-sm">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border-subtle bg-muted/40 text-xs font-medium text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3">Started</th>
                    <th className="px-4 py-3">Ended</th>
                    <th className="px-4 py-3">PC</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3">Member</th>
                    <th className="px-4 py-3 text-right">Duration</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {usage.entries.map((entry) => (
                    <tr key={entry.id} className="hover:bg-muted/30">
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs tabular-nums text-muted-foreground">
                        {formatTimestamp(entry.started_at)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs tabular-nums text-muted-foreground">
                        {formatTimestamp(entry.ended_at)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs font-semibold tabular-nums text-foreground">
                        {entry.pc_id
                          ? pcNameById.get(entry.pc_id) ??
                            entry.pc_id.slice(0, 8)
                          : "Unknown"}
                      </td>
                      <td className="px-4 py-3">
                        <BadgePill
                          tone={
                            entry.session_type === "member"
                              ? "primary"
                              : entry.session_type === "maintenance"
                                ? "info"
                                : "muted"
                          }
                        >
                          {entry.session_type === "member"
                            ? "Member"
                            : entry.session_type === "maintenance"
                              ? "Maintenance"
                              : "Guest"}
                        </BadgePill>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {entry.customer_account_id
                          ? accountNameById.get(entry.customer_account_id) ??
                            entry.customer_account_id.slice(0, 8)
                          : "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono font-semibold tabular-nums text-foreground">
                        {formatDuration(entry.seconds_consumed)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
