import React from "react";
import { Platform, Text, View } from "react-native";
import { useRouter, type Href } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  BanknotesIcon as BanknotesOutline,
  ComputerDesktopIcon as ComputerDesktopOutline,
  PlusIcon,
  UsersIcon as UsersOutline,
} from "react-native-heroicons/outline";
import {
  BanknotesIcon as BanknotesSolid,
  ComputerDesktopIcon as ComputerDesktopSolid,
  UsersIcon as UsersSolid,
} from "react-native-heroicons/solid";
import { AnimatedPressable } from "../common/AnimatedPressable";

export type OwnerNavTab = "home" | "sales" | "customers";

export interface BottomNavProps {
  activeTab: OwnerNavTab;
  onPressFab: () => void;
  fabBadgeCount?: number;
  onSelectTab?: (tab: OwnerNavTab) => void;
}

const supportsBoxShadow = Platform.OS !== "android" || Platform.Version >= 28;
const ACTIVE_ICON_COLOR = "#7C3AED";
const INACTIVE_ICON_COLOR = "#52525B";

export function BottomNav({
  activeTab,
  onPressFab,
  fabBadgeCount = 0,
  onSelectTab,
}: BottomNavProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const navigateTab = (tab: OwnerNavTab, href: Href) => {
    if (activeTab === tab) return;
    if (onSelectTab) {
      onSelectTab(tab);
      return;
    }
    router.replace(href);
  };

  return (
    <View
      pointerEvents="box-none"
      className="absolute left-4 right-4 flex-row items-center gap-3"
      style={{
        bottom: Math.max(insets.bottom, 14),
        zIndex: 50,
        elevation: 10,
      }}
    >
      {/* 3-Category Floating Pill Bar */}
      <View
        className="h-[62px] flex-1 flex-row items-center rounded-full border border-border bg-surface px-2"
        style={
          supportsBoxShadow
            ? ({ boxShadow: "0px 8px 16px rgba(9, 9, 11, 0.10)" } as object)
            : { elevation: 4 }
        }
      >
        <View className="flex-1 items-center">
          <AnimatedPressable
            onPress={() => navigateTab("home", "/" as Href)}
            accessibilityRole="tab"
            accessibilityState={{ selected: activeTab === "home" }}
            className={`h-12 w-full items-center justify-center gap-0.5 rounded-full ${
              activeTab === "home" ? "bg-primary/10" : ""
            }`}
          >
            {activeTab === "home" ? (
              <ComputerDesktopSolid size={20} color={ACTIVE_ICON_COLOR} />
            ) : (
              <ComputerDesktopOutline size={20} color={INACTIVE_ICON_COLOR} />
            )}
            <Text
              className={`text-[10px] ${
                activeTab === "home"
                  ? "font-bold text-primary"
                  : "font-medium text-muted-foreground"
              }`}
            >
              PCs
            </Text>
          </AnimatedPressable>
        </View>

        <View className="flex-1 items-center">
          <AnimatedPressable
            onPress={() => navigateTab("sales", "/sales" as Href)}
            accessibilityRole="tab"
            accessibilityState={{ selected: activeTab === "sales" }}
            className={`h-12 w-full items-center justify-center gap-0.5 rounded-full ${
              activeTab === "sales" ? "bg-primary/10" : ""
            }`}
          >
            {activeTab === "sales" ? (
              <BanknotesSolid size={20} color={ACTIVE_ICON_COLOR} />
            ) : (
              <BanknotesOutline size={20} color={INACTIVE_ICON_COLOR} />
            )}
            <Text
              className={`text-[10px] ${
                activeTab === "sales"
                  ? "font-bold text-primary"
                  : "font-medium text-muted-foreground"
              }`}
            >
              Sales
            </Text>
          </AnimatedPressable>
        </View>

        <View className="flex-1 items-center">
          <AnimatedPressable
            onPress={() => navigateTab("customers", "/customers" as Href)}
            accessibilityRole="tab"
            accessibilityState={{ selected: activeTab === "customers" }}
            className={`h-12 w-full items-center justify-center gap-0.5 rounded-full ${
              activeTab === "customers" ? "bg-primary/10" : ""
            }`}
          >
            {activeTab === "customers" ? (
              <UsersSolid size={20} color={ACTIVE_ICON_COLOR} />
            ) : (
              <UsersOutline size={20} color={INACTIVE_ICON_COLOR} />
            )}
            <Text
              className={`text-[10px] ${
                activeTab === "customers"
                  ? "font-bold text-primary"
                  : "font-medium text-muted-foreground"
              }`}
            >
              Members
            </Text>
          </AnimatedPressable>
        </View>
      </View>

      {/* Dedicated Actions FAB */}
      <AnimatedPressable
        accessibilityRole="button"
        accessibilityLabel="Open quick actions"
        onPress={onPressFab}
        className="relative h-[56px] w-[56px] items-center justify-center rounded-full bg-primary"
        style={
          supportsBoxShadow
            ? ({ boxShadow: "0px 6px 14px rgba(124, 58, 237, 0.30)" } as object)
            : { elevation: 5 }
        }
      >
        <PlusIcon size={24} color="#FFFFFF" strokeWidth={2.5} />

        {fabBadgeCount > 0 ? (
          <View className="absolute -top-1 -right-1 min-w-[20px] items-center justify-center rounded-full border border-surface bg-warning px-1 py-0.5">
            <Text className="text-[10px] font-bold font-mono tabular-nums text-warning-foreground">
              {fabBadgeCount}
            </Text>
          </View>
        ) : null}
      </AnimatedPressable>
    </View>
  );
}
