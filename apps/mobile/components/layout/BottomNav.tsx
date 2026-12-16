import React, { useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { useRouter, type Href } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  BanknotesIcon as BanknotesOutline,
  ComputerDesktopIcon as ComputerDesktopOutline,
  KeyIcon,
  PlusIcon,
  QrCodeIcon,
  UserPlusIcon,
  UsersIcon as UsersOutline,
  XMarkIcon,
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
  fabBadgeCount?: number;
  onSelectTab?: (tab: OwnerNavTab) => void;
  onAddPc?: () => void;
  onOpenOfflineCodes?: () => void;
  onNewMember?: () => void;
}

const supportsBoxShadow = Platform.OS !== "android" || Platform.Version >= 28;
const ACTIVE_ICON_COLOR = "#7C3AED";
const INACTIVE_ICON_COLOR = "#52525B";

export function BottomNav({
  activeTab,
  fabBadgeCount = 0,
  onSelectTab,
  onAddPc,
  onOpenOfflineCodes,
  onNewMember,
}: BottomNavProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [fabOpen, setFabOpen] = useState(false);

  const navigateTab = (tab: OwnerNavTab, href: Href) => {
    setFabOpen(false);
    if (activeTab === tab) return;
    if (onSelectTab) {
      onSelectTab(tab);
      return;
    }
    router.replace(href);
  };

  const runBubbleAction = (fn?: () => void, fallbackHref?: Href) => {
    setFabOpen(false);
    if (fn) {
      fn();
    } else if (fallbackHref) {
      router.push(fallbackHref);
    }
  };

  const bottomOffset = Math.max(insets.bottom, 14);

  return (
    <>
      {/* Backdrop when FAB bubbles are open */}
      {fabOpen ? (
        <Pressable
          onPress={() => setFabOpen(false)}
          className="absolute inset-0 bg-black/25"
          style={{ zIndex: 45 }}
        />
      ) : null}

      {/* Floating Speed-Dial Bubbles above the FAB */}
      {fabOpen ? (
        <View
          pointerEvents="box-none"
          className="absolute right-4 items-end gap-3"
          style={{
            bottom: bottomOffset + 70,
            zIndex: 55,
            elevation: 12,
          }}
        >
          {/* Bubble: New Member */}
          <AnimatedPressable
            onPress={() => runBubbleAction(onNewMember, "/customers" as Href)}
            className="flex-row items-center gap-2.5"
          >
            <View
              className="rounded-input border border-border bg-surface px-3 py-1.5"
              style={
                supportsBoxShadow
                  ? ({ boxShadow: "0px 4px 10px rgba(9, 9, 11, 0.12)" } as object)
                  : { elevation: 3 }
              }
            >
              <Text className="text-xs font-semibold text-foreground">
                Members
              </Text>
            </View>
            <View
              className="h-12 w-12 items-center justify-center rounded-full border border-border bg-surface"
              style={
                supportsBoxShadow
                  ? ({ boxShadow: "0px 4px 12px rgba(9, 9, 11, 0.14)" } as object)
                  : { elevation: 4 }
              }
            >
              <UserPlusIcon size={20} color="#7C3AED" strokeWidth={2} />
            </View>
          </AnimatedPressable>

          {/* Bubble: Offline Codes */}
          <AnimatedPressable
            onPress={() =>
              runBubbleAction(onOpenOfflineCodes, "/offline" as Href)
            }
            className="flex-row items-center gap-2.5"
          >
            <View
              className="flex-row items-center gap-1.5 rounded-input border border-border bg-surface px-3 py-1.5"
              style={
                supportsBoxShadow
                  ? ({ boxShadow: "0px 4px 10px rgba(9, 9, 11, 0.12)" } as object)
                  : { elevation: 3 }
              }
            >
              <Text className="text-xs font-semibold text-foreground">
                Offline Codes
              </Text>
              {fabBadgeCount > 0 ? (
                <Text className="text-[11px] font-bold font-mono tabular-nums text-warning">
                  ({fabBadgeCount})
                </Text>
              ) : null}
            </View>
            <View
              className="h-12 w-12 items-center justify-center rounded-full border border-border bg-surface"
              style={
                supportsBoxShadow
                  ? ({ boxShadow: "0px 4px 12px rgba(9, 9, 11, 0.14)" } as object)
                  : { elevation: 4 }
              }
            >
              <KeyIcon size={20} color="#7C3AED" strokeWidth={2} />
            </View>
          </AnimatedPressable>

          {/* Bubble: Add / Pair PC */}
          <AnimatedPressable
            onPress={() => runBubbleAction(onAddPc, "/add-pc" as Href)}
            className="flex-row items-center gap-2.5"
          >
            <View
              className="rounded-input border border-border bg-surface px-3 py-1.5"
              style={
                supportsBoxShadow
                  ? ({ boxShadow: "0px 4px 10px rgba(9, 9, 11, 0.12)" } as object)
                  : { elevation: 3 }
              }
            >
              <Text className="text-xs font-semibold text-foreground">
                Add / Pair PC
              </Text>
            </View>
            <View
              className="h-12 w-12 items-center justify-center rounded-full bg-primary"
              style={
                supportsBoxShadow
                  ? ({
                      boxShadow: "0px 4px 12px rgba(124, 58, 237, 0.30)",
                    } as object)
                  : { elevation: 4 }
              }
            >
              <QrCodeIcon size={20} color="#FFFFFF" strokeWidth={2} />
            </View>
          </AnimatedPressable>
        </View>
      ) : null}

      {/* Bottom 3-Tab Bar + Speed-Dial FAB */}
      <View
        pointerEvents="box-none"
        className="absolute left-4 right-4 flex-row items-center gap-3"
        style={{
          bottom: bottomOffset,
          zIndex: 50,
          elevation: 10,
        }}
      >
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

        {/* Speed-Dial FAB */}
        <AnimatedPressable
          accessibilityRole="button"
          accessibilityLabel={fabOpen ? "Close quick actions" : "Open quick actions"}
          onPress={() => setFabOpen((prev) => !prev)}
          className={`relative h-[56px] w-[56px] items-center justify-center rounded-full ${
            fabOpen ? "bg-foreground" : "bg-primary"
          }`}
          style={
            supportsBoxShadow
              ? ({ boxShadow: "0px 6px 14px rgba(124, 58, 237, 0.30)" } as object)
              : { elevation: 5 }
          }
        >
          {fabOpen ? (
            <XMarkIcon size={24} color="#FFFFFF" strokeWidth={2.5} />
          ) : (
            <PlusIcon size={24} color="#FFFFFF" strokeWidth={2.5} />
          )}

          {!fabOpen && fabBadgeCount > 0 ? (
            <View className="absolute -top-1 -right-1 min-w-[20px] items-center justify-center rounded-full border border-surface bg-warning px-1 py-0.5">
              <Text className="text-[10px] font-bold font-mono tabular-nums text-warning-foreground">
                {fabBadgeCount}
              </Text>
            </View>
          ) : null}
        </AnimatedPressable>
      </View>
    </>
  );
}
