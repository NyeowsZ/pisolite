import React, { type ReactNode } from "react";
import { Modal, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ArrowPathIcon,
  ArrowRightOnRectangleIcon,
  BeakerIcon,
  Cog6ToothIcon,
  SignalIcon,
} from "react-native-heroicons/outline";
import { AnimatedPressable } from "../common/AnimatedPressable";

export interface OwnerActionsSheetProps {
  visible: boolean;
  isRealtimeLive: boolean;
  mockPreviewEnabled: boolean;
  onClose: () => void;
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
  tone?: "default" | "destructive";
  onPress: () => void;
}

function ActionRow({
  icon,
  title,
  subtitle,
  tone = "default",
  onPress,
}: ActionRowProps) {
  const titleClass =
    tone === "destructive" ? "text-destructive" : "text-foreground";

  return (
    <AnimatedPressable
      onPress={onPress}
      accessibilityRole="button"
      className="min-h-[54px] flex-row items-center gap-3 rounded-input border border-border-subtle bg-surface px-3.5 py-3"
    >
      {icon}
      <View className="flex-1">
        <Text className={`text-sm font-semibold ${titleClass}`}>{title}</Text>
        <Text className="mt-0.5 text-xs text-muted-foreground">{subtitle}</Text>
      </View>
    </AnimatedPressable>
  );
}

export function OwnerActionsSheet({
  visible,
  isRealtimeLive,
  mockPreviewEnabled,
  onClose,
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
          className="rounded-t-[24px] bg-background px-5 pt-5"
          style={{ paddingBottom: Math.max(insets.bottom + 16, 24) }}
        >
          <View className="mb-4">
            <Text className="text-lg font-bold tracking-tight text-foreground">
              Shop Menu &amp; Tools
            </Text>
            <Text className="mt-0.5 text-xs text-muted-foreground">
              Settings, diagnostics, and session controls
            </Text>
          </View>

          <View className="gap-2.5">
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

            {__DEV__ ? (
              <ActionRow
                icon={<BeakerIcon size={20} color="#7C3AED" />}
                title={
                  mockPreviewEnabled
                    ? "Exit Mock PC Preview"
                    : "Preview Mock PCs"
                }
                subtitle={
                  mockPreviewEnabled
                    ? "Return to your live shop PCs"
                    : "Populate Home with sample PCs across all states"
                }
                onPress={() => runAndClose(onToggleMockPreview)}
              />
            ) : null}

            <ActionRow
              icon={<ArrowRightOnRectangleIcon size={20} color="#DC2626" />}
              title="Sign Out"
              subtitle="End owner session on this device"
              tone="destructive"
              onPress={() => runAndClose(onSignOut)}
            />
          </View>

          {/* Bottom Cancel / Return Button */}
          <AnimatedPressable
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Cancel"
            className="mt-3 min-h-[44px] items-center justify-center px-4 py-2.5"
          >
            <Text className="text-sm font-semibold text-muted-foreground">
              Cancel
            </Text>
          </AnimatedPressable>
        </View>
      </View>
    </Modal>
  );
}
