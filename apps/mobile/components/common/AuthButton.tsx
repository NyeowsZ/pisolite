import React from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { AnimatedPressable } from "./AnimatedPressable";

export interface AuthButtonProps {
  label: string;
  variant?: "primary" | "secondary";
  onPress: () => void;
  isLoading?: boolean;
  disabled?: boolean;
}

export function AuthButton({
  label,
  variant = "primary",
  onPress,
  isLoading = false,
  disabled = false,
}: AuthButtonProps) {
  const isPrimary = variant === "primary";
  const isActionDisabled = disabled || isLoading;

  return (
    <AnimatedPressable
      onPress={onPress}
      disabled={isActionDisabled}
      accessibilityRole="button"
      className={`min-h-[44px] w-full flex-row items-center justify-center rounded-input px-4 py-3 ${
        isPrimary
          ? "bg-primary"
          : "border border-border bg-muted"
      } ${isActionDisabled ? "opacity-60" : "opacity-100"}`}
    >
      {isLoading ? (
        <ActivityIndicator
          size="small"
          color={isPrimary ? "#FFFFFF" : undefined}
        />
      ) : (
        <View className="flex-row items-center justify-center gap-1.5">
          <Text
            className={`text-sm font-semibold ${
              isPrimary ? "text-primary-foreground" : "text-foreground"
            }`}
          >
            {label}
          </Text>
        </View>
      )}
    </AnimatedPressable>
  );
}
