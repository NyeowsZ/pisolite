import React from "react";
import { Platform, Text, View } from "react-native";
import { useRouter, type Href } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AnimatedPressable } from "../common/AnimatedPressable";

export type OwnerNavTab = "home" | "sales" | "customers" | "settings";

export interface BottomNavProps {
  activeTab: OwnerNavTab;
}

const supportsBoxShadow = Platform.OS !== "android" || Platform.Version >= 28;

export function BottomNav({ activeTab }: BottomNavProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const navigateTab = (tab: OwnerNavTab, href: Href) => {
    if (activeTab === tab) return;
    router.push(href);
  };

  return (
    <View
      pointerEvents="box-none"
      className="absolute left-4 right-4 flex-row items-end px-2.5 pb-2"
      style={{
        bottom: Math.max(insets.bottom, 12),
        height: 80,
        zIndex: 50,
        elevation: 10,
      }}
    >
      {/* Floating pill background */}
      <View
        pointerEvents="none"
        className="absolute bottom-0 left-0 right-0 h-[64px] rounded-full border border-border bg-surface"
        style={
          supportsBoxShadow
            ? ({ boxShadow: "0px 8px 16px rgba(9, 9, 11, 0.10)" } as object)
            : { elevation: 4 }
        }
      />

      {/* Home */}
      <View className="flex-1 items-center">
        <AnimatedPressable
          onPress={() => navigateTab("home", "/" as Href)}
          accessibilityRole="tab"
          accessibilityState={{ selected: activeTab === "home" }}
          className="h-12 w-full items-center justify-center"
        >
          <Text
            className={`text-xs ${
              activeTab === "home"
                ? "font-bold text-primary"
                : "font-medium text-muted-foreground"
            }`}
          >
            Home
          </Text>
        </AnimatedPressable>
      </View>

      {/* Sales */}
      <View className="flex-1 items-center">
        <AnimatedPressable
          onPress={() => navigateTab("sales", "/sales" as Href)}
          accessibilityRole="tab"
          accessibilityState={{ selected: activeTab === "sales" }}
          className="h-12 w-full items-center justify-center"
        >
          <Text
            className={`text-xs ${
              activeTab === "sales"
                ? "font-bold text-primary"
                : "font-medium text-muted-foreground"
            }`}
          >
            Sales
          </Text>
        </AnimatedPressable>
      </View>

      {/* Center FAB: + Add PC */}
      <AnimatedPressable
        accessibilityRole="button"
        accessibilityLabel="Add PC"
        onPress={() => router.push("/add-pc" as Href)}
        className="w-[72px] items-center gap-1"
      >
        <View
          className="h-[52px] w-[52px] items-center justify-center rounded-full bg-primary"
          style={
            supportsBoxShadow
              ? ({ boxShadow: "0px 4px 10px rgba(124, 58, 237, 0.28)" } as object)
              : { elevation: 4 }
          }
        >
          <View className="absolute h-[2px] w-5 rounded-full bg-primary-foreground" />
          <View className="absolute h-5 w-[2px] rounded-full bg-primary-foreground" />
        </View>
        <Text className="text-[10px] font-semibold text-primary">Add PC</Text>
      </AnimatedPressable>

      {/* Customers */}
      <View className="flex-1 items-center">
        <AnimatedPressable
          onPress={() => navigateTab("customers", "/customers" as Href)}
          accessibilityRole="tab"
          accessibilityState={{ selected: activeTab === "customers" }}
          className="h-12 w-full items-center justify-center"
        >
          <Text
            className={`text-xs ${
              activeTab === "customers"
                ? "font-bold text-primary"
                : "font-medium text-muted-foreground"
            }`}
          >
            Members
          </Text>
        </AnimatedPressable>
      </View>

      {/* Settings */}
      <View className="flex-1 items-center">
        <AnimatedPressable
          onPress={() => navigateTab("settings", "/settings" as Href)}
          accessibilityRole="tab"
          accessibilityState={{ selected: activeTab === "settings" }}
          className="h-12 w-full items-center justify-center"
        >
          <Text
            className={`text-xs ${
              activeTab === "settings"
                ? "font-bold text-primary"
                : "font-medium text-muted-foreground"
            }`}
          >
            Settings
          </Text>
        </AnimatedPressable>
      </View>
    </View>
  );
}
