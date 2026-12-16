import React, { type ReactNode } from "react";
import { Image, Text, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChevronLeftIcon } from "react-native-heroicons/outline";
import { AnimatedPressable } from "../common/AnimatedPressable";

const APP_LOGO = require("../../assets/images/logo.png");

export interface AppHeaderProps {
  title: string;
  subtitle?: string;
  showLogo?: boolean;
  statusTone?: "success" | "warning" | "destructive";
  onBack?: () => void;
  rightElement?: ReactNode;
}

const STATUS_DOT_BG: Record<NonNullable<AppHeaderProps["statusTone"]>, string> = {
  success: "bg-success",
  warning: "bg-warning",
  destructive: "bg-destructive",
};

export function AppHeader({
  title,
  subtitle,
  showLogo = false,
  statusTone,
  onBack,
  rightElement,
}: AppHeaderProps) {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isCompact = height < 700;

  return (
    <View
      className="border-b border-border-subtle bg-surface px-4"
      style={{
        paddingTop: insets.top + (isCompact ? 8 : 12),
        paddingBottom: isCompact ? 12 : 14,
      }}
    >
      <View className="flex-row items-center justify-between gap-3">
        <View className="flex-1 flex-row items-center gap-3">
          {onBack ? (
            <AnimatedPressable
              onPress={onBack}
              accessibilityLabel="Back"
              className="h-9 w-9 items-center justify-center rounded-full border border-border bg-background"
            >
              <ChevronLeftIcon size={18} color="#09090B" strokeWidth={2.2} />
            </AnimatedPressable>
          ) : null}

          {showLogo ? (
            <View className="relative" style={{ width: 34, height: 34 }}>
              <Image
                source={APP_LOGO}
                accessibilityLabel="PisoLite logo"
                resizeMode="contain"
                className="rounded-input"
                style={{ width: 34, height: 34 }}
              />
              {statusTone ? (
                <View
                  className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-surface ${STATUS_DOT_BG[statusTone]}`}
                />
              ) : null}
            </View>
          ) : null}

          <View className="flex-1">
            <Text
              numberOfLines={1}
              className="text-xl font-bold tracking-tight text-foreground"
            >
              {title}
            </Text>
            {subtitle ? (
              <Text
                numberOfLines={1}
                className="mt-0.5 text-xs font-medium text-muted-foreground"
              >
                {subtitle}
              </Text>
            ) : null}
          </View>
        </View>

        {rightElement ? (
          <View className="flex-row items-center gap-2">{rightElement}</View>
        ) : null}
      </View>
    </View>
  );
}
