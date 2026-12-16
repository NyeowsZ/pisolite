import React from "react";
import { Text, View, useWindowDimensions } from "react-native";

export interface LoginNarrationHeaderProps {
  title: string;
  subtitle: string;
}

export function LoginNarrationHeader({
  title,
  subtitle,
}: LoginNarrationHeaderProps) {
  const { height } = useWindowDimensions();
  const isCompact = height < 700;

  return (
    <View className={isCompact ? "mb-4" : "mb-6"}>
      <Text className="text-xl font-bold tracking-tight text-foreground">
        {title}
      </Text>
      <Text className="mt-1 text-xs leading-relaxed text-muted-foreground">
        {subtitle}
      </Text>
    </View>
  );
}
