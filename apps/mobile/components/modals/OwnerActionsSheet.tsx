import React from "react";
import { Modal, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AnimatedPressable } from "../common/AnimatedPressable";

export interface OwnerActionsSheetProps {
  visible: boolean;
  pendingGrantsCount: number;
  isRealtimeLive: boolean;
  onClose: () => void;
  onAddPc: () => void;
  onOpenOfflineCodes: () => void;
  onOpenSettings: () => void;
  onRefresh: () => void;
  onReconnectRealtime: () => void;
  onSignOut: () => void;
}

interface ActionRowProps {
  title: string;
  subtitle: string;
  badgeText?: string;
  tone?: "default" | "primary" | "destructive";
  onPress: () => void;
}

function ActionRow({
  title,
  subtitle,
  badgeText,
  tone = "default",
  onPress,
}: ActionRowProps) {
  const containerClass =
    tone === "primary"
      ? "border-primary bg-primary"
      : "border-border bg-background";
  const titleClass =
    tone === "primary"
      ? "text-primary-foreground"
      : tone === "destructive"
        ? "text-destructive"
        : "text-foreground";
  const subtitleClass =
    tone === "primary"
      ? "text-primary-foreground/80"
      : "text-muted-foreground";

  return (
    <AnimatedPressable
      onPress={onPress}
      accessibilityRole="button"
      className={`min-h-[54px] flex-row items-center justify-between gap-3 rounded-input border px-4 py-3 ${containerClass}`}
    >
      <View className="flex-1">
        <Text className={`text-sm font-semibold ${titleClass}`}>{title}</Text>
        <Text className={`mt-0.5 text-xs ${subtitleClass}`}>{subtitle}</Text>
      </View>

      {badgeText ? (
        <View className="rounded-full bg-surface px-2 py-0.5">
          <Text className="text-xs font-bold font-mono tabular-nums text-foreground">
            {badgeText}
          </Text>
        </View>
      ) : null}
    </AnimatedPressable>
  );
}

export function OwnerActionsSheet({
  visible,
  pendingGrantsCount,
  isRealtimeLive,
  onClose,
  onAddPc,
  onOpenOfflineCodes,
  onOpenSettings,
  onRefresh,
  onReconnectRealtime,
  onSignOut,
}: OwnerActionsSheetProps) {
  const insets = useSafeAreaInsets();

  const runAndClose = (fn: () => void) => {
    onClose();
    fn();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View className="flex-1 justify-end bg-black/50">
        <Pressable className="flex-1" onPress={onClose} />

        <View
          className="rounded-t-[24px] border-t border-border bg-surface px-5 pt-4"
          style={{ paddingBottom: Math.max(insets.bottom + 16, 24) }}
        >
          <View className="mb-4 flex-row items-center justify-between">
            <View>
              <Text className="text-lg font-bold tracking-tight text-foreground">
                Quick Actions
              </Text>
              <Text className="mt-0.5 text-xs text-muted-foreground">
                Shop tools, pairing, and session utilities
              </Text>
            </View>
            <AnimatedPressable
              onPress={onClose}
              accessibilityLabel="Close actions"
              className="min-h-[36px] items-center justify-center rounded-full bg-muted px-3.5 py-1.5"
            >
              <Text className="text-xs font-semibold text-foreground">
                Close
              </Text>
            </AnimatedPressable>
          </View>

          <View className="gap-2.5">
            <ActionRow
              title="Add / Pair PC"
              subtitle="Scan QR code or enter pairing code for a new PC"
              tone="primary"
              onPress={() => runAndClose(onAddPc)}
            />

            <ActionRow
              title="Offline Code Generator"
              subtitle="Generate 6-digit TOTP or Challenge-Response unlock codes"
              badgeText={
                pendingGrantsCount > 0 ? String(pendingGrantsCount) : undefined
              }
              onPress={() => runAndClose(onOpenOfflineCodes)}
            />

            <ActionRow
              title="Shop Settings"
              subtitle="Rate presets, shop profile, and app preferences"
              onPress={() => runAndClose(onOpenSettings)}
            />

            <ActionRow
              title="Refresh Live Data"
              subtitle="Sync PCs, active timers, and today's cash sales"
              onPress={() => runAndClose(onRefresh)}
            />

            {!isRealtimeLive ? (
              <ActionRow
                title="Reconnect Live WebSocket"
                subtitle="Restore instant realtime PC updates"
                onPress={() => runAndClose(onReconnectRealtime)}
              />
            ) : null}

            <ActionRow
              title="Sign Out"
              subtitle="End owner session on this device"
              tone="destructive"
              onPress={() => runAndClose(onSignOut)}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}
