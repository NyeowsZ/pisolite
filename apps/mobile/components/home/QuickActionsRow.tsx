import React from "react";
import { ScrollView, Text, View } from "react-native";
import { AnimatedPressable } from "../common/AnimatedPressable";

export interface QuickActionsRowProps {
  pendingGrantsCount: number;
  onOpenOfflineCodes: () => void;
  onOpenAddPc: () => void;
  onOpenCustomers: () => void;
  onOpenSales: () => void;
  onOpenSettings: () => void;
}

export function QuickActionsRow({
  pendingGrantsCount,
  onOpenOfflineCodes,
  onOpenAddPc,
  onOpenCustomers,
  onOpenSales,
  onOpenSettings,
}: QuickActionsRowProps) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
    >
      <AnimatedPressable
        onPress={onOpenOfflineCodes}
        className="min-h-[40px] flex-row items-center gap-1.5 rounded-input bg-primary px-3.5 py-2"
      >
        <Text className="text-xs font-semibold text-primary-foreground">
          Offline Codes
        </Text>
        {pendingGrantsCount > 0 ? (
          <View className="rounded-full bg-surface px-1.5 py-0.5">
            <Text className="text-[11px] font-bold font-mono tabular-nums text-foreground">
              {pendingGrantsCount}
            </Text>
          </View>
        ) : null}
      </AnimatedPressable>

      <AnimatedPressable
        onPress={onOpenAddPc}
        className="min-h-[40px] items-center justify-center rounded-input border border-border bg-surface px-3.5 py-2"
      >
        <Text className="text-xs font-semibold text-foreground">+ Add PC</Text>
      </AnimatedPressable>

      <AnimatedPressable
        onPress={onOpenCustomers}
        className="min-h-[40px] items-center justify-center rounded-input border border-border bg-surface px-3.5 py-2"
      >
        <Text className="text-xs font-semibold text-foreground">Members</Text>
      </AnimatedPressable>

      <AnimatedPressable
        onPress={onOpenSales}
        className="min-h-[40px] items-center justify-center rounded-input border border-border bg-surface px-3.5 py-2"
      >
        <Text className="text-xs font-semibold text-foreground">Sales</Text>
      </AnimatedPressable>

      <AnimatedPressable
        onPress={onOpenSettings}
        className="min-h-[40px] items-center justify-center rounded-input border border-border bg-surface px-3.5 py-2"
      >
        <Text className="text-xs font-semibold text-foreground">Settings</Text>
      </AnimatedPressable>
    </ScrollView>
  );
}
