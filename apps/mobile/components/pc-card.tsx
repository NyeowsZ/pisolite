import React from "react";
import { Pressable, Text, View } from "react-native";
import {
  ComputerDesktopIcon,
  SignalSlashIcon,
  WrenchScrewdriverIcon,
} from "react-native-heroicons/outline";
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

const STATUS_TEXT_CLASS: Record<PcStatusBadgeTone, string> = {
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
  const isMaintenance = Boolean(pc.is_maintenance) || pc.status === "maintenance";
  const statusTone: PcStatusBadgeTone = isOffline ? "muted" : statusInfo.tone;

  return (
    <Pressable
      onPress={() => onPress(pc)}
      className={`justify-between rounded-card border border-border p-3.5 active:opacity-80 ${
        isOffline ? "bg-surface/75 opacity-75" : "bg-surface"
      }`}
      style={[
        { minHeight: 128 },
        !isOffline ? (CARD_SHADOW as object) : undefined,
      ]}
      accessibilityRole="button"
      accessibilityLabel={`Open controls for ${pc.label}, status ${statusInfo.label}`}
    >
      {/* Top row: bare colored PC icon + PC label + plain status text */}
      <View className="flex-row items-start justify-between gap-2">
        <View className="flex-row items-center gap-2">
          {isMaintenance ? (
            <WrenchScrewdriverIcon
              size={22}
              color={ICON_COLOR[statusTone]}
              strokeWidth={1.9}
            />
          ) : isOffline ? (
            <SignalSlashIcon
              size={22}
              color={ICON_COLOR[statusTone]}
              strokeWidth={1.9}
            />
          ) : (
            <ComputerDesktopIcon
              size={22}
              color={ICON_COLOR[statusTone]}
              strokeWidth={1.9}
            />
          )}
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

        <Text
          numberOfLines={1}
          className={`text-[11px] font-semibold ${STATUS_TEXT_CLASS[statusTone]}`}
        >
          {statusInfo.label}
        </Text>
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
    </Pressable>
  );
};
