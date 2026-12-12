import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import type { PcDto, RatePreset } from "@pisolite/shared";
import { ApiError, ownerApi } from "../lib/api-client";
import { ownerQueryKeys } from "../lib/query-keys";
import {
  classifyPcStatus,
  computeWallClockRemainingSeconds,
  formatPeso,
  formatRemainingTime,
  getSessionDisplayLabel,
  resolveRatePresets,
  validateGrantInput,
  type PcStatusBadgeTone,
} from "../lib/pc-dashboard-utils";
import {
  KeyboardAwareModalContainer,
  useKeyboardAwareScroll,
  type KeyboardTargetView,
} from "./keyboard-surfaces";

export interface PcControlSheetProps {
  pc: PcDto | null;
  visible: boolean;
  syncedAtMs: number;
  nowMs: number;
  ratePresets?: ReadonlyArray<RatePreset> | null;
  onClose: () => void;
  onOpenOfflineCode: (pc: PcDto) => void;
}

type ConfirmAction = "kick" | "restart" | "shutdown" | null;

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

function createIdempotencyKey(pcId: string): string {
  return `mob-${pcId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

interface CustomGrantFieldsProps {
  minutesInput: string;
  amountInput: string;
  onChangeMinutes: (v: string) => void;
  onChangeAmount: (v: string) => void;
  disabled: boolean;
  isActiveSession: boolean;
  onSubmit: () => void;
}

const CustomGrantFields: React.FC<CustomGrantFieldsProps> = ({
  minutesInput,
  amountInput,
  onChangeMinutes,
  onChangeAmount,
  disabled,
  isActiveSession,
  onSubmit,
}) => {
  const fieldsRef = useRef<KeyboardTargetView | null>(null);
  const keyboardAwareScroll = useKeyboardAwareScroll();

  return (
    <View ref={fieldsRef} className="mt-3">
      <Text className="text-xs font-medium text-muted-foreground">
        Custom {isActiveSession ? "Extension" : "Grant"}
      </Text>
      <View className="mt-2 flex-row gap-2.5">
        <View className="flex-1">
          <Text className="mb-1 text-xs text-muted-foreground">Minutes</Text>
          <TextInput
            value={minutesInput}
            onChangeText={onChangeMinutes}
            keyboardType="number-pad"
            placeholder="60"
            editable={!disabled}
            onFocus={() =>
              keyboardAwareScroll?.scrollToTarget(fieldsRef.current, 24)
            }
            className="min-h-[44px] rounded-input border border-border bg-background px-3 py-2 text-sm font-mono tabular-nums text-foreground focus:border-primary"
          />
        </View>
        <View className="flex-1">
          <Text className="mb-1 text-xs text-muted-foreground">Amount (₱)</Text>
          <TextInput
            value={amountInput}
            onChangeText={onChangeAmount}
            keyboardType="decimal-pad"
            placeholder="20"
            editable={!disabled}
            onFocus={() =>
              keyboardAwareScroll?.scrollToTarget(fieldsRef.current, 24)
            }
            className="min-h-[44px] rounded-input border border-border bg-background px-3 py-2 text-sm font-mono tabular-nums text-foreground focus:border-primary"
          />
        </View>
      </View>
      <Pressable
        onPress={onSubmit}
        disabled={disabled}
        className="mt-2.5 min-h-[44px] items-center justify-center rounded-input bg-primary px-4 py-2.5 active:opacity-85 disabled:opacity-50"
      >
        <Text className="text-sm font-semibold text-primary-foreground">
          {isActiveSession ? "Extend Custom Time" : "Grant Custom Time"}
        </Text>
      </Pressable>
    </View>
  );
};

export const PcControlSheet: React.FC<PcControlSheetProps> = ({
  pc,
  visible,
  syncedAtMs,
  nowMs,
  ratePresets,
  onClose,
  onOpenOfflineCode,
}) => {
  const queryClient = useQueryClient();
  const [minutesInput, setMinutesInput] = useState("60");
  const [amountInput, setAmountInput] = useState("20");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  useEffect(() => {
    if (visible) {
      setConfirmAction(null);
      setFeedback(null);
    }
  }, [visible, pc?.id]);

  if (!pc) {
    return null;
  }

  const presets = resolveRatePresets(ratePresets);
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
  const isBusy = busyAction !== null;

  const invalidateAfterMutation = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ownerQueryKeys.pcs() }),
      queryClient.invalidateQueries({ queryKey: ownerQueryKeys.sales() }),
    ]);
  };

  const runAction = async (
    actionKey: string,
    fn: () => Promise<void>,
    successMsg: string,
  ) => {
    if (isBusy) return;
    setBusyAction(actionKey);
    setFeedback(null);
    setConfirmAction(null);
    try {
      await fn();
      await invalidateAfterMutation();
      setFeedback({ type: "success", message: successMsg });
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Action failed. Please try again.";
      setFeedback({ type: "error", message });
    } finally {
      setBusyAction(null);
    }
  };

  const handlePresetGrant = (preset: RatePreset) => {
    void runAction(
      `preset-${preset.id}`,
      async () => {
        await ownerApi.addTime(pc.id, {
          minutes: preset.minutes,
          amount_pesos: preset.amount_pesos,
          preset_id: preset.id,
          preset_version: preset.version,
          preset_label: preset.label,
          idempotency_key: createIdempotencyKey(pc.id),
        });
      },
      `Granted ${preset.label} (${formatPeso(preset.amount_pesos)}) to ${pc.label}.`,
    );
  };

  const handleCustomGrant = () => {
    const validated = validateGrantInput(minutesInput, amountInput);
    if (!validated.ok) {
      setFeedback({ type: "error", message: validated.error });
      return;
    }

    void runAction(
      "custom-grant",
      async () => {
        await ownerApi.addTime(pc.id, {
          minutes: validated.minutes,
          amount_pesos: validated.amountPesos,
          idempotency_key: createIdempotencyKey(pc.id),
        });
      },
      `Granted ${validated.minutes}m (${formatPeso(validated.amountPesos)}) to ${pc.label}.`,
    );
  };

  const handleTogglePause = () => {
    const isPaused = pc.status === "paused" || pc.active_session?.status === "paused";
    void runAction(
      "pause-toggle",
      async () => {
        if (isPaused) {
          await ownerApi.resumePc(pc.id);
        } else {
          await ownerApi.pausePc(pc.id, true);
        }
      },
      isPaused ? `Resumed ${pc.label}.` : `Paused ${pc.label}.`,
    );
  };

  const handleToggleMaintenance = () => {
    const nextEnabled = !pc.is_maintenance;
    void runAction(
      "maintenance",
      async () => {
        await ownerApi.setMaintenance(pc.id, nextEnabled);
      },
      nextEnabled
        ? `${pc.label} set to Maintenance Mode.`
        : `${pc.label} exited Maintenance Mode.`,
    );
  };

  const handleConfirmedDangerAction = () => {
    if (confirmAction === "kick") {
      void runAction(
        "kick",
        async () => {
          await ownerApi.kickPc(pc.id);
        },
        `Ended session and locked ${pc.label}.`,
      );
    } else if (confirmAction === "restart") {
      void runAction(
        "restart",
        async () => {
          await ownerApi.sendPowerCommand(pc.id, "restart");
        },
        `Sent Restart command to ${pc.label}.`,
      );
    } else if (confirmAction === "shutdown") {
      void runAction(
        "shutdown",
        async () => {
          await ownerApi.sendPowerCommand(pc.id, "shutdown");
        },
        `Sent Shutdown command to ${pc.label}.`,
      );
    }
  };

  const header = (
    <View className="flex-row items-start justify-between border-b border-border-subtle pb-3">
      <View className="flex-1 pr-3">
        <View className="flex-row items-center gap-2">
          <Text className="text-xl font-bold tracking-tight font-mono tabular-nums text-foreground">
            {pc.label}
          </Text>
          <View
            className={`rounded-full px-2.5 py-0.5 ${BADGE_BG_CLASS[statusInfo.tone]}`}
          >
            <Text
              className={`text-xs font-semibold ${BADGE_TEXT_CLASS[statusInfo.tone]}`}
            >
              {statusInfo.label}
            </Text>
          </View>
        </View>
        <Text className="mt-1 text-xs text-muted-foreground">
          {getSessionDisplayLabel(pc)}
          {remainingSeconds !== undefined
            ? ` • ${formatRemainingTime(remainingSeconds)}`
            : ""}
        </Text>
      </View>

      <Pressable
        onPress={onClose}
        disabled={isBusy}
        className="min-h-[36px] items-center justify-center rounded-input bg-muted px-3 py-1.5"
      >
        <Text className="text-xs font-semibold text-foreground">Close</Text>
      </Pressable>
    </View>
  );

  return (
    <KeyboardAwareModalContainer
      visible={visible}
      onRequestClose={onClose}
      header={header}
    >
      {feedback ? (
        <View
          className={`mb-3 rounded-input px-3 py-2.5 ${
            feedback.type === "error" ? "bg-destructive/15" : "bg-success/15"
          }`}
        >
          <Text
            className={`text-xs font-medium ${
              feedback.type === "error" ? "text-destructive" : "text-success"
            }`}
          >
            {feedback.message}
          </Text>
        </View>
      ) : null}

      {isBusy ? (
        <View className="mb-3 flex-row items-center gap-2 rounded-input bg-muted px-3 py-2">
          <ActivityIndicator size="small" />
          <Text className="text-xs text-muted-foreground">
            Sending command to {pc.label}...
          </Text>
        </View>
      ) : null}

      {/* Grant / Extend Time Section */}
      <View>
        <Text className="text-sm font-semibold text-foreground">
          {pc.active_session ? "Extend Session Time" : "Grant Time"}
        </Text>
        <View className="mt-2 flex-row flex-wrap gap-2">
          {presets.map((preset) => (
            <Pressable
              key={preset.id}
              onPress={() => handlePresetGrant(preset)}
              disabled={isBusy}
              className="min-h-[44px] min-w-[76px] flex-1 items-center justify-center rounded-input border border-border bg-muted px-3 py-2 active:opacity-80 disabled:opacity-50"
            >
              <Text className="text-sm font-bold font-mono tabular-nums text-foreground">
                {preset.label}
              </Text>
              <Text className="text-xs font-mono tabular-nums text-muted-foreground">
                {formatPeso(preset.amount_pesos)}
              </Text>
            </Pressable>
          ))}
        </View>

        <CustomGrantFields
          minutesInput={minutesInput}
          amountInput={amountInput}
          onChangeMinutes={setMinutesInput}
          onChangeAmount={setAmountInput}
          disabled={isBusy}
          isActiveSession={Boolean(pc.active_session)}
          onSubmit={handleCustomGrant}
        />
      </View>

      {/* Active Session Controls */}
      {pc.active_session ? (
        <View className="mt-5 border-t border-border-subtle pt-4">
          <Text className="text-sm font-semibold text-foreground">
            Session Controls
          </Text>
          <View className="mt-2 flex-row gap-2.5">
            <Pressable
              onPress={handleTogglePause}
              disabled={isBusy}
              className="min-h-[44px] flex-1 items-center justify-center rounded-input border border-border bg-muted px-3 py-2.5 disabled:opacity-50"
            >
              <Text className="text-xs font-semibold text-foreground">
                {pc.status === "paused" ? "Resume Timer" : "Pause Timer"}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setConfirmAction("kick")}
              disabled={isBusy}
              className="min-h-[44px] flex-1 items-center justify-center rounded-input bg-destructive px-3 py-2.5 disabled:opacity-50"
            >
              <Text className="text-xs font-semibold text-destructive-foreground">
                End Session / Lock
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* Inline Confirmation Guard (No Nested Modal!) */}
      {confirmAction ? (
        <View className="mt-4 rounded-input border border-border bg-muted p-3.5">
          <Text className="text-xs font-semibold text-foreground">
            {confirmAction === "kick"
              ? `End active session and lock ${pc.label}?`
              : confirmAction === "restart"
                ? `Restart ${pc.label} now?`
                : `Shut down ${pc.label} now?`}
          </Text>
          <Text className="mt-1 text-xs text-muted-foreground">
            {pc.active_session
              ? "This PC currently has an active customer session."
              : "This command will execute immediately on the PC agent."}
          </Text>
          <View className="mt-3 flex-row gap-2">
            <Pressable
              onPress={() => setConfirmAction(null)}
              disabled={isBusy}
              className="min-h-[40px] flex-1 items-center justify-center rounded-input border border-border bg-surface px-3 py-2"
            >
              <Text className="text-xs font-medium text-foreground">Cancel</Text>
            </Pressable>
            <Pressable
              onPress={handleConfirmedDangerAction}
              disabled={isBusy}
              className="min-h-[40px] flex-1 items-center justify-center rounded-input bg-destructive px-3 py-2"
            >
              <Text className="text-xs font-semibold text-destructive-foreground">
                Confirm
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* Power, Maintenance & Quick Offline Code */}
      <View className="mt-5 border-t border-border-subtle pt-4">
        <Text className="text-sm font-semibold text-foreground">
          PC Actions
        </Text>
        <View className="mt-2 flex-row gap-2">
          <Pressable
            onPress={handleToggleMaintenance}
            disabled={isBusy}
            className="min-h-[44px] flex-1 items-center justify-center rounded-input border border-border bg-muted px-2.5 py-2 disabled:opacity-50"
          >
            <Text className="text-xs font-semibold text-foreground">
              {pc.is_maintenance ? "Exit Maint." : "Maintenance"}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setConfirmAction("restart")}
            disabled={isBusy}
            className="min-h-[44px] flex-1 items-center justify-center rounded-input border border-border bg-muted px-2.5 py-2 disabled:opacity-50"
          >
            <Text className="text-xs font-semibold text-foreground">
              Restart
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setConfirmAction("shutdown")}
            disabled={isBusy}
            className="min-h-[44px] flex-1 items-center justify-center rounded-input border border-border bg-muted px-2.5 py-2 disabled:opacity-50"
          >
            <Text className="text-xs font-semibold text-destructive">
              Shutdown
            </Text>
          </Pressable>
        </View>

        <Pressable
          onPress={() => {
            onClose();
            onOpenOfflineCode(pc);
          }}
          disabled={isBusy}
          className="mt-3 min-h-[44px] items-center justify-center rounded-input border border-border bg-surface px-4 py-2.5 active:opacity-80"
        >
          <Text className="text-xs font-semibold text-foreground">
            Quick Offline Code for {pc.label}
          </Text>
        </Pressable>
      </View>
    </KeyboardAwareModalContainer>
  );
};
