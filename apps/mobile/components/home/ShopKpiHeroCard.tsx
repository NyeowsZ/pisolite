import React from "react";
import { Text, View } from "react-native";
import { AnimatedPressable } from "../common/AnimatedPressable";
import { CARD_SHADOW } from "../common/cardStyles";
import { formatPeso, type DashboardKpiSummary } from "../../lib/pc-dashboard-utils";

export interface ShopKpiHeroCardProps {
  kpis: DashboardKpiSummary;
  onPressSales: () => void;
}

export function ShopKpiHeroCard({ kpis, onPressSales }: ShopKpiHeroCardProps) {
  return (
    <View
      className="rounded-card border border-border bg-surface p-4"
      style={CARD_SHADOW as object}
    >
      <View className="flex-row items-center justify-between gap-2">
        <View className="flex-1">
          <Text className="text-xs font-medium text-muted-foreground">
            Today&apos;s Cash Sales
          </Text>
          <Text
            numberOfLines={1}
            className="mt-1 text-2xl font-bold font-mono tabular-nums tracking-tight text-foreground"
          >
            {formatPeso(kpis.todayRevenuePesos)}
          </Text>
        </View>

        <AnimatedPressable
          onPress={onPressSales}
          accessibilityRole="button"
          accessibilityLabel="View sales ledger"
          className="min-h-[36px] items-center justify-center rounded-full bg-muted px-3.5 py-1.5"
        >
          <Text className="text-xs font-semibold text-foreground">
            Ledger
          </Text>
        </AnimatedPressable>
      </View>

      <View className="mt-4 flex-row gap-2.5 border-t border-border-subtle pt-3.5">
        <View className="flex-1 rounded-input bg-background px-3 py-2.5">
          <Text className="text-[11px] font-medium text-muted-foreground">
            Online PCs
          </Text>
          <Text className="mt-0.5 text-base font-bold font-mono tabular-nums text-foreground">
            {kpis.onlinePcs}/{kpis.totalPcs}
          </Text>
        </View>

        <View className="flex-1 rounded-input bg-background px-3 py-2.5">
          <Text className="text-[11px] font-medium text-muted-foreground">
            Active
          </Text>
          <Text className="mt-0.5 text-base font-bold font-mono tabular-nums text-foreground">
            {kpis.activeSessions}
          </Text>
        </View>

        <View className="flex-1 rounded-input bg-background px-3 py-2.5">
          <Text className="text-[11px] font-medium text-muted-foreground">
            Offline
          </Text>
          <Text className="mt-0.5 text-base font-bold font-mono tabular-nums text-foreground">
            {kpis.offlinePcs}
          </Text>
        </View>
      </View>
    </View>
  );
}
