import React from "react";
import { Text, View } from "react-native";
import {
  BanknotesIcon,
  ChevronRightIcon,
} from "react-native-heroicons/outline";
import { AnimatedPressable } from "../common/AnimatedPressable";
import { CARD_SHADOW } from "../common/cardStyles";
import {
  formatPeso,
  type DashboardKpiSummary,
} from "../../lib/pc-dashboard-utils";

export interface ShopKpiHeroCardProps {
  kpis: DashboardKpiSummary;
  onPressSales: () => void;
}

export function ShopKpiHeroCard({ kpis, onPressSales }: ShopKpiHeroCardProps) {
  const total = Math.max(kpis.totalPcs, 1);
  const readyPcs = Math.max(0, kpis.onlinePcs - kpis.activeSessions);
  const activePct = Math.round((kpis.inUsePcs / total) * 100);
  const pausedPct = Math.round((kpis.pausedPcs / total) * 100);
  const readyPct = Math.max(
    0,
    Math.min(100 - activePct - pausedPct, Math.round((readyPcs / total) * 100)),
  );
  const utilizationPct =
    kpis.totalPcs > 0
      ? Math.round((kpis.activeSessions / kpis.totalPcs) * 100)
      : 0;

  return (
    <View
      className="rounded-card border border-border bg-surface p-4"
      style={CARD_SHADOW as object}
    >
      {/* Top: Today's Cash Sales + Ledger Link */}
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1">
          <View className="flex-row items-center gap-1.5">
            <BanknotesIcon size={15} color="#7C3AED" strokeWidth={2} />
            <Text className="text-xs font-medium text-muted-foreground">
              Today&apos;s Cash Sales
            </Text>
          </View>
          <Text
            numberOfLines={1}
            className="mt-1 text-3xl font-bold font-mono tabular-nums tracking-tight text-foreground"
          >
            {formatPeso(kpis.todayRevenuePesos)}
          </Text>
        </View>

        <AnimatedPressable
          onPress={onPressSales}
          accessibilityRole="button"
          accessibilityLabel="View sales ledger"
          className="min-h-[36px] flex-row items-center gap-0.5 px-1 py-1"
        >
          <Text className="text-xs font-semibold text-primary">Ledger</Text>
          <ChevronRightIcon size={14} color="#7C3AED" strokeWidth={2.2} />
        </AnimatedPressable>
      </View>

      {/* Fleet Occupancy Bar */}
      <View className="mt-4">
        <View className="mb-1.5 flex-row items-center justify-between">
          <Text className="text-[11px] font-medium text-muted-foreground">
            Fleet Occupancy ({kpis.onlinePcs}/{kpis.totalPcs} online)
          </Text>
          <Text className="text-[11px] font-semibold font-mono tabular-nums text-foreground">
            {utilizationPct}% in use
          </Text>
        </View>

        <View className="h-2 w-full flex-row overflow-hidden rounded-full bg-muted">
          {activePct > 0 ? (
            <View
              className="h-full bg-success"
              style={{ width: `${activePct}%` }}
            />
          ) : null}
          {pausedPct > 0 ? (
            <View
              className="h-full bg-warning"
              style={{ width: `${pausedPct}%` }}
            />
          ) : null}
          {readyPct > 0 ? (
            <View
              className="h-full bg-primary/35"
              style={{ width: `${readyPct}%` }}
            />
          ) : null}
        </View>
      </View>

      {/* 4-Column Operational Breakdown */}
      <View className="mt-4 flex-row border-t border-border-subtle pt-3.5">
        <View className="flex-1 items-center border-r border-border-subtle pr-2">
          <Text className="text-[11px] font-medium text-muted-foreground">
            Active
          </Text>
          <Text className="mt-0.5 text-base font-bold font-mono tabular-nums text-success">
            {kpis.inUsePcs}
          </Text>
        </View>

        <View className="flex-1 items-center border-r border-border-subtle px-2">
          <Text className="text-[11px] font-medium text-muted-foreground">
            Ready
          </Text>
          <Text className="mt-0.5 text-base font-bold font-mono tabular-nums text-foreground">
            {readyPcs}
          </Text>
        </View>

        <View className="flex-1 items-center border-r border-border-subtle px-2">
          <Text className="text-[11px] font-medium text-muted-foreground">
            Paused
          </Text>
          <Text className="mt-0.5 text-base font-bold font-mono tabular-nums text-warning">
            {kpis.pausedPcs}
          </Text>
        </View>

        <View className="flex-1 items-center pl-2">
          <Text className="text-[11px] font-medium text-muted-foreground">
            Offline
          </Text>
          <Text className="mt-0.5 text-base font-bold font-mono tabular-nums text-muted-foreground">
            {kpis.offlinePcs}
          </Text>
        </View>
      </View>

      {kpis.pendingOfflineGrants > 0 ? (
        <View className="mt-3 border-t border-border-subtle pt-2.5 flex-row items-center justify-between">
          <Text className="text-[11px] font-medium text-warning">
            {kpis.pendingOfflineGrants} offline grant
            {kpis.pendingOfflineGrants === 1 ? "" : "s"} pending sync
          </Text>
          <AnimatedPressable onPress={onPressSales}>
            <Text className="text-[11px] font-semibold text-primary">
              Review
            </Text>
          </AnimatedPressable>
        </View>
      ) : null}
    </View>
  );
}
