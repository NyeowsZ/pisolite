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
  onBack?: () => void;
  rightElement?: ReactNode;
}

export function AppHeader({
  title,
  subtitle,
  showLogo = false,
  onBack,
  rightElement,
}: AppHeaderProps) {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isCompact = height < 700;

  return (
    <View
      className="bg-primary px-5"
      style={{
        paddingTop: insets.top + (isCompact ? 10 : 16),
        paddingBottom: isCompact ? 18 : 24,
      }}
    >
      <View className="flex-row items-center justify-between gap-3">
        <View className="flex-1 flex-row items-center gap-3">
          {onBack ? (
            <AnimatedPressable
              onPress={onBack}
              accessibilityLabel="Back"
              className="h-9 w-9 items-center justify-center rounded-full border border-primary-foreground/20 bg-primary-foreground/15"
            >
              <ChevronLeftIcon size={18} color="#FFFFFF" strokeWidth={2.2} />
            </AnimatedPressable>
          ) : null}

          {showLogo ? (
            <Image
              source={APP_LOGO}
              accessibilityLabel="PisoLite logo"
              resizeMode="contain"
              className="rounded-input"
              style={{ width: 38, height: 38 }}
            />
          ) : null}

          <View className="flex-1">
            <Text
              numberOfLines={1}
              className="text-lg font-bold tracking-tight text-primary-foreground"
            >
              {title}
            </Text>
            {subtitle ? (
              <Text
                numberOfLines={1}
                className="mt-0.5 text-xs font-medium text-primary-foreground/80"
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
