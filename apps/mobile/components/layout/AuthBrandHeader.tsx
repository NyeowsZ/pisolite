import React from "react";
import { Image, Text, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChevronLeftIcon } from "react-native-heroicons/outline";
import { AnimatedPressable } from "../common/AnimatedPressable";

const APP_LOGO = require("../../assets/images/logo.png");

export interface AuthBrandHeaderProps {
  title?: string;
  subtitle?: string;
  onBack?: () => void;
}

export function AuthBrandHeader({
  title = "PisoLite",
  subtitle = "Owner Control Portal",
  onBack,
}: AuthBrandHeaderProps) {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isCompact = height < 700;

  return (
    <View
      className="bg-background px-5"
      style={{
        paddingTop: insets.top + (isCompact ? 16 : 28),
        paddingBottom: isCompact ? 18 : 24,
      }}
    >
      {onBack ? (
        <View className="mb-4 flex-row items-center">
          <AnimatedPressable
            onPress={onBack}
            accessibilityLabel="Back"
            className="h-9 w-9 items-center justify-center rounded-full border border-border bg-surface"
          >
            <ChevronLeftIcon size={18} color="#09090B" strokeWidth={2.2} />
          </AnimatedPressable>
        </View>
      ) : null}

      <View className="flex-row items-center gap-3.5">
        <Image
          source={APP_LOGO}
          accessibilityLabel="PisoLite logo"
          resizeMode="contain"
          className="rounded-card"
          style={{
            width: isCompact ? 44 : 50,
            height: isCompact ? 44 : 50,
          }}
        />
        <View className="flex-1">
          <Text
            numberOfLines={1}
            className="text-2xl font-bold tracking-tight text-foreground"
          >
            {title}
          </Text>
          <Text
            numberOfLines={1}
            className="mt-0.5 text-xs font-medium text-muted-foreground"
          >
            {subtitle}
          </Text>
        </View>
      </View>
    </View>
  );
}
