import React, { type ReactNode } from "react";
import { Modal, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ArrowPathIcon,
  ArrowRightOnRectangleIcon,
  BeakerIcon,
  Cog6ToothIcon,
  KeyIcon,
  QrCodeIcon,
  SignalIcon,
  XMarkIcon,
} from "react-native-heroicons/outline";
import { AnimatedPressable } from "../common/AnimatedPressable";

export interface OwnerActionsSheetProps {
  visible: boolean;
  pendingGrantsCount: number;
  isRealtimeLive: boolean;
  mockPreviewEnabled: boolean;
  onClose: () => void;
  onAddPc: () => void;
  onOpenOfflineCodes: () => void;
  onOpenSettings: () => void;
  onRefresh: () => void;
  onReconnectRealtime: () => void;
  onToggleMockPreview: () => void;
  onSignOut: () => void;
}

interface ActionRowProps {
  icon: ReactNode;
  title: string;
  subtitle: string;
  badgeText?: string;
  tone?: "default" | "primary" | "destructive";
  onPress: () => void;
}

function ActionRow({
  icon,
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
  const iconBoxClass =
    tone === "primary" ? "bg-primary-foreground/15" : "bg-surface";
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
      className={`min-h-[56px] flex-row items-center justify-between gap-3 rounded-input border px-3.5 py-3 ${containerClass}`}
    >
      <View className="flex-1 flex-row items-center gap-3">
        <View
          className={`h-9 w-9 items-center justify-center rounded-input ${iconBoxClass}`}
        >
          {icon}
        </View>
        <View className="flex-1">
          <Text className={`text-sm font-semibold ${titleClass}`}>{title}</Text>
          <Text className={`mt-0.5 text-xs ${subtitleClass}`}>{subtitle}</Text>
        </View>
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
  mockPreviewEnabled,
  onClose,
  onAddPc,
  onOpenOfflineCodes,
  onOpenSettings,
  onRefresh,
  onReconnectRealtime,
  onToggleMockPreview,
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
              className="h-9 w-9 items-center justify-center rounded-full bg-muted"
            >
              <XMarkIcon size={18} color="#52525B" />
            </AnimatedPressable>
          </View>

          <View className="gap-2.5">
            <ActionRow
              icon={<QrCodeIcon size={20} color="#FFFFFF" />}
              title="Add / Pair PC"
              subtitle="Scan QR code or enter pairing code for a new PC"
              tone="primary"
              onPress={() => runAndClose(onAddPc)}
            />

            <ActionRow
              icon={<KeyIcon size={20} color="#7C3AED" />}
              title="Offline Code Generator"
              subtitle="Generate 6-digit TOTP or Challenge-Response unlock codes"
              badgeText={
                pendingGrantsCount > 0 ? String(pendingGrantsCount) : undefined
              }
              onPress={() => runAndClose(onOpenOfflineCodes)}
            />

            <ActionRow
              icon={<Cog6ToothIcon size={20} color="#52525B" />}
              title="Shop Settings"
              subtitle="Rate presets, shop profile, and app preferences"
              onPress={() => runAndClose(onOpenSettings)}
            />

            <ActionRow
              icon={<ArrowPathIcon size={20} color="#52525B" />}
              title="Refresh Live Data"
              subtitle="Sync PCs, active timers, and today's cash sales"
              onPress={() => runAndClose(onRefresh)}
            />

            {!isRealtimeLive ? (
              <ActionRow
                icon={<SignalIcon size={20} color="#B45309" />}
                title="Reconnect Live WebSocket"
                subtitle="Restore instant realtime PC updates"
                onPress={() => runAndClose(onReconnectRealtime)}
              />
            ) : null}

            <ActionRow
              icon={<BeakerIcon size={20} color="#7C3AED" />}
              title={
                mockPreviewEnabled ? "Exit Mock PC Preview" : "Preview Mock PCs"
              }
              subtitle={
                mockPreviewEnabled
                  ? "Return to your live shop PCs"
                  : "Populate Home with 8 sample PCs across all states"
              }
              onPress={() => runAndClose(onToggleMockPreview)}
            />

            <ActionRow
              icon={<ArrowRightOnRectangleIcon size={20} color="#DC2626" />}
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
