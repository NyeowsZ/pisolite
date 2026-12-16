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
      className="bg-primary px-5"
      style={{
        paddingTop: insets.top + (isCompact ? 12 : 20),
        paddingBottom: isCompact ? 22 : 30,
      }}
    >
      <View
        className="flex-row items-center justify-between"
        style={{ height: 36, marginBottom: isCompact ? 6 : 10 }}
      >
        {onBack ? (
          <AnimatedPressable
            onPress={onBack}
            accessibilityLabel="Back"
            className="h-9 w-9 items-center justify-center rounded-full border border-primary-foreground/20 bg-primary-foreground/15"
          >
            <ChevronLeftIcon size={18} color="#FFFFFF" strokeWidth={2.2} />
          </AnimatedPressable>
        ) : (
          <View className="h-9 w-9" />
        )}
        <View className="h-9 w-9" />
      </View>

      <View className="items-center justify-center">
        <Image
          source={APP_LOGO}
          accessibilityLabel="PisoLite logo"
          resizeMode="contain"
          className="mb-2.5 rounded-card"
          style={{
            width: isCompact ? 48 : 56,
            height: isCompact ? 48 : 56,
          }}
        />
        <Text
          numberOfLines={1}
          className="text-center text-2xl font-bold tracking-tight text-primary-foreground"
        >
          {title}
        </Text>
        <Text
          numberOfLines={1}
          className="mt-0.5 text-center text-xs font-medium text-primary-foreground/80"
        >
          {subtitle}
        </Text>
      </View>
    </View>
  );
}
