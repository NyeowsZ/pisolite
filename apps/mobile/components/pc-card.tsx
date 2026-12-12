import React from "react";
import { Pressable, Text, View } from "react-native";
import type { PcDto } from "@pisolite/shared";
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
  success: "bg-success",
  muted: "bg-muted",
  warning: "bg-warning",
  info: "bg-info",
  destructive: "bg-destructive",
};

const BADGE_TEXT_CLASS: Record<PcStatusBadgeTone, string> = {
  success: "text-success-foreground",
  muted: "text-muted-foreground",
  warning: "text-warning-foreground",
  info: "text-info-foreground",
  destructive: "text-destructive-foreground",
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

  return (
    <Pressable
      onPress={() => onPress(pc)}
      className="min-h-[88px] rounded-card border border-border bg-surface p-4 active:opacity-80"
      accessibilityRole="button"
      accessibilityLabel={`Open controls for ${pc.label}, status ${statusInfo.label}`}
    >
      <View className="flex-row items-start justify-between gap-2">
        <View className="flex-1">
          <View className="flex-row items-center gap-2">
            <Text className="text-base font-bold font-mono tabular-nums text-foreground">
              {pc.label}
            </Text>
            {pc.keypad_number !== null && pc.keypad_number !== undefined ? (
              <Text className="text-xs font-mono tabular-nums text-muted-foreground">
                #{String(pc.keypad_number).padStart(2, "0")}
              </Text>
            ) : null}
          </View>
          <Text
            numberOfLines={1}
            className="mt-1 text-xs text-muted-foreground"
          >
            {subtitle}
          </Text>
        </View>

        {/* Text-only status pill (no leading dot per DESIGN_CONTEXT.md) */}
        <View
          className={`rounded-full px-2.5 py-1 ${BADGE_BG_CLASS[statusInfo.tone]}`}
        >
          <Text
            className={`text-xs font-semibold ${BADGE_TEXT_CLASS[statusInfo.tone]}`}
          >
            {statusInfo.label}
          </Text>
        </View>
      </View>

      <View className="mt-3 flex-row items-center justify-between border-t border-border-subtle pt-2.5">
        <Text className="text-xs text-muted-foreground">
          {pc.active_session ? "Time Remaining" : "Tap to control"}
        </Text>
        <Text
          className={`text-base font-bold font-mono tabular-nums ${
            statusInfo.isLowTime ? "text-destructive" : "text-foreground"
          }`}
        >
          {remainingSeconds !== undefined
            ? formatRemainingTime(remainingSeconds)
            : "--:--:--"}
        </Text>
      </View>
    </Pressable>
  );
};
