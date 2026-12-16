import React from "react";
import { Text, View } from "react-native";
import { ChevronRightIcon } from "react-native-heroicons/outline";
import { AnimatedPressable } from "../common/AnimatedPressable";
import { CARD_SHADOW } from "../common/cardStyles";
import {
  formatPeso,
  type DashboardKpiSummary,
  type PcStatusFilter,
} from "../../lib/pc-dashboard-utils";

export interface ShopKpiHeroCardProps {
  kpis: DashboardKpiSummary;
  activeFilter: PcStatusFilter;
  onSelectFilter: (filter: PcStatusFilter) => void;
  onPressSales: () => void;
}

export function ShopKpiHeroCard({
  kpis,
  activeFilter,
  onSelectFilter,
  onPressSales,
}: ShopKpiHeroCardProps) {
  const readyPcs = Math.max(0, kpis.onlinePcs - kpis.activeSessions);

  const toggleFilter = (target: PcStatusFilter) => {
    onSelectFilter(activeFilter === target ? "all" : target);
  };

  return (
    <View
      className="rounded-card border border-border bg-surface p-4"
      style={CARD_SHADOW as object}
    >
      {/* Tappable Today's Cash Sales Row */}
      <AnimatedPressable
        onPress={onPressSales}
        accessibilityRole="button"
        accessibilityLabel="Open sales ledger"
        className="flex-row items-center justify-between gap-3"
      >
        <View className="flex-1">
          <Text className="text-xs font-medium text-muted-foreground">
            Today&apos;s Cash Sales
          </Text>
          <Text
            numberOfLines={1}
            className={`mt-1 text-3xl font-bold font-mono tabular-nums tracking-tight ${
              kpis.todayRevenuePesos === 0
                ? "text-muted-foreground/50"
                : "text-foreground"
            }`}
          >
            {formatPeso(kpis.todayRevenuePesos)}
          </Text>
        </View>

        <View className="flex-row items-center gap-0.5">
          <Text className="text-xs font-semibold text-primary">Ledger</Text>
          <ChevronRightIcon size={14} color="#7C3AED" strokeWidth={2.2} />
        </View>
      </AnimatedPressable>

      {/* Interactive 4-Column Fleet Counters (tap to filter PCs) */}
      <View className="mt-4 flex-row border-t border-border-subtle pt-3">
        <AnimatedPressable
          onPress={() => toggleFilter("in_use")}
          accessibilityRole="button"
          accessibilityState={{ selected: activeFilter === "in_use" }}
          className={`flex-1 items-center rounded-input py-1.5 ${
            activeFilter === "in_use" ? "bg-success/10" : ""
          } ${kpis.inUsePcs === 0 ? "opacity-55" : ""}`}
        >
          <Text className="text-[11px] font-medium text-muted-foreground">
            Active
          </Text>
          <Text
            className={`mt-0.5 text-base font-bold font-mono tabular-nums ${
              kpis.inUsePcs === 0 ? "text-muted-foreground" : "text-success"
            }`}
          >
            {kpis.inUsePcs}
          </Text>
        </AnimatedPressable>

        <AnimatedPressable
          onPress={() => toggleFilter("locked")}
          accessibilityRole="button"
          accessibilityState={{ selected: activeFilter === "locked" }}
          className={`flex-1 items-center rounded-input py-1.5 ${
            activeFilter === "locked" ? "bg-primary/10" : ""
          } ${readyPcs === 0 ? "opacity-55" : ""}`}
        >
          <Text className="text-[11px] font-medium text-muted-foreground">
            Ready
          </Text>
          <Text
            className={`mt-0.5 text-base font-bold font-mono tabular-nums ${
              readyPcs === 0 ? "text-muted-foreground" : "text-foreground"
            }`}
          >
            {readyPcs}
          </Text>
        </AnimatedPressable>

        <AnimatedPressable
          onPress={() => toggleFilter("paused")}
          accessibilityRole="button"
          accessibilityState={{ selected: activeFilter === "paused" }}
          className={`flex-1 items-center rounded-input py-1.5 ${
            activeFilter === "paused" ? "bg-warning/10" : ""
          } ${kpis.pausedPcs === 0 ? "opacity-55" : ""}`}
        >
          <Text className="text-[11px] font-medium text-muted-foreground">
            Paused
          </Text>
          <Text
            className={`mt-0.5 text-base font-bold font-mono tabular-nums ${
              kpis.pausedPcs === 0 ? "text-muted-foreground" : "text-warning"
            }`}
          >
            {kpis.pausedPcs}
          </Text>
        </AnimatedPressable>

        <AnimatedPressable
          onPress={() => toggleFilter("offline")}
          accessibilityRole="button"
          accessibilityState={{ selected: activeFilter === "offline" }}
          className={`flex-1 items-center rounded-input py-1.5 ${
            activeFilter === "offline" ? "bg-muted" : ""
          } ${kpis.offlinePcs === 0 ? "opacity-55" : ""}`}
        >
          <Text className="text-[11px] font-medium text-muted-foreground">
            Offline
          </Text>
          <Text className="mt-0.5 text-base font-bold font-mono tabular-nums text-muted-foreground">
            {kpis.offlinePcs}
          </Text>
        </AnimatedPressable>
      </View>

      {kpis.pendingOfflineGrants > 0 ? (
        <AnimatedPressable
          onPress={onPressSales}
          className="mt-2.5 flex-row items-center justify-between border-t border-border-subtle pt-2.5"
        >
          <Text className="text-[11px] font-medium text-warning">
            {kpis.pendingOfflineGrants} offline grant
            {kpis.pendingOfflineGrants === 1 ? "" : "s"} pending sync
          </Text>
          <Text className="text-[11px] font-semibold text-primary">
            Review
          </Text>
        </AnimatedPressable>
      ) : null}
    </View>
  );
}
