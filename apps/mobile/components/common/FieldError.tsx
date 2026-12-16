import React from "react";
import { Text, View } from "react-native";

export interface FieldErrorProps {
  message?: string;
}

export function FieldError({ message }: FieldErrorProps) {
  if (!message) {
    return null;
  }

  return (
    <View className="mt-1.5 px-1">
      <Text className="text-xs font-medium text-destructive">{message}</Text>
    </View>
  );
}
