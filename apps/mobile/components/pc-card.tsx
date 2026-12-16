import React from "react";
import { Pressable, Text, View } from "react-native";
import { ComputerDesktopIcon } from "react-native-heroicons/outline";
import type { PcDto } from "@pisolite/shared";
import { CARD_SHADOW } from "./common/cardStyles";
import {
  classifyPcStatus,
  computeWallClockRemainingSeconds,
  formatRemainingTime,
  getSessionDisplayLabel,
  type PcStatusBadgeTone,
} from "../lib/pc-dashboard-utils";

export interface PcCardProps {
  pc: PcDto;
  syncedAtMs: number;
  nowMs: number;
  onPress: (pc: PcDto) => void;
}

const BADGE_BG_CLASS: Record<PcStatusBadgeTone, string> = {
  success: "bg-success/15",
  muted: "bg-muted",
  warning: "bg-warning/15",
  info: "bg-info/15",
  destructive: "bg-destructive/15",
};

const BADGE_TEXT_CLASS: Record<PcStatusBadgeTone, string> = {
  success: "text-success",
  muted: "text-muted-foreground",
  warning: "text-warning",
  info: "text-info",
  destructive: "text-destructive",
};

const ICON_COLOR: Record<PcStatusBadgeTone, string> = {
  success: "#047857",
  muted: "#71717A",
  warning: "#B45309",
  info: "#0369A1",
  destructive: "#DC2626",
};

export const PcCard: React.FC<PcCardProps> = ({
  pc,
  syncedAtMs,
  nowMs,
  onPress,
}) => {
  const isTicking =
    pc.status === "in_use" && pc.active_session?.status === "active";

  const remainingSeconds = pc.active_session
    ? computeWallClockRemainingSeconds(
        pc.active_session.remaining_seconds,
        syncedAtMs,
        nowMs,
        isTicking,
      )
    : undefined;

  const statusInfo = classifyPcStatus(pc, remainingSeconds);
  const subtitle = getSessionDisplayLabel(pc);

  const isOffline = pc.status === "offline";
  const isActive = statusInfo.tone === "success";
  const isWarning = statusInfo.tone === "warning";
  const isInfo = statusInfo.tone === "info";

  // Reserve red strictly for low-time / urgent states; offline PCs stay calm & muted
  const pillTone: PcStatusBadgeTone = isOffline ? "muted" : statusInfo.tone;
  const iconTone: PcStatusBadgeTone = isOffline ? "muted" : statusInfo.tone;

  // Crisp white cards with subtle elevation; offline PCs stay flat & recessed
  const boxSurfaceClass = statusInfo.isLowTime
    ? "border-destructive/40 bg-surface"
    : isOffline
      ? "border-border bg-surface/75 opacity-75"
      : isWarning
        ? "border-warning/40 bg-surface"
        : isInfo
          ? "border-info/40 bg-surface"
          : isActive
            ? "border-success/40 bg-surface"
            : "border-border bg-surface";

  const topAccentClass = statusInfo.isLowTime
    ? "bg-destructive"
    : isActive
      ? "bg-success"
      : isWarning
        ? "bg-warning"
        : isInfo
          ? "bg-info"
          : "bg-transparent";

  return (
    <Pressable
      onPress={() => onPress(pc)}
      className={`overflow-hidden rounded-card border active:opacity-80 ${boxSurfaceClass}`}
      style={[
        { minHeight: 132 },
        !isOffline ? (CARD_SHADOW as object) : undefined,
      ]}
      accessibilityRole="button"
      accessibilityLabel={`Open controls for ${pc.label}, status ${statusInfo.label}`}
    >
      {/* Subtle 3px top status accent bar */}
      <View className={`h-[3px] w-full ${topAccentClass}`} />

      <View className="flex-1 justify-between p-3.5">
        {/* Top row: Icon + PC Label + Keypad */}
        <View className="flex-row items-start justify-between gap-2">
          <View className="flex-row items-center gap-2">
            <View className="h-8 w-8 items-center justify-center rounded-input bg-background">
              <ComputerDesktopIcon
                size={18}
                color={ICON_COLOR[iconTone]}
              />
            </View>
            <View>
              <Text
                numberOfLines={1}
                className="text-sm font-bold font-mono tabular-nums text-foreground"
              >
                {pc.label}
              </Text>
              {pc.keypad_number !== null && pc.keypad_number !== undefined ? (
                <Text className="text-[10px] font-mono tabular-nums text-muted-foreground">
                  #{String(pc.keypad_number).padStart(2, "0")}
                </Text>
              ) : null}
            </View>
          </View>

          {/* Text-only status pill */}
          <View
            className={`rounded-full px-2 py-0.5 ${BADGE_BG_CLASS[pillTone]}`}
          >
            <Text
              className={`text-[10px] font-semibold ${BADGE_TEXT_CLASS[pillTone]}`}
            >
              {statusInfo.label}
            </Text>
          </View>
        </View>

        {/* Bottom: Session subtitle + prominent tabular timer */}
        <View className="mt-3 border-t border-border-subtle pt-2.5">
          <Text
            numberOfLines={1}
            className="text-[11px] font-medium text-muted-foreground"
          >
            {subtitle}
          </Text>
          <Text
            numberOfLines={1}
            className={`mt-0.5 text-lg font-bold font-mono tabular-nums ${
              statusInfo.isLowTime
                ? "text-destructive"
                : isOffline
                  ? "text-muted-foreground"
                  : "text-foreground"
            }`}
          >
            {remainingSeconds !== undefined
              ? formatRemainingTime(remainingSeconds)
              : "--:--:--"}
          </Text>
        </View>
      </View>
    </Pressable>
  );
};
