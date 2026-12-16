import React from "react";
import { View } from "react-native";

export function HomeSkeleton() {
  return (
    <View className="gap-3">
      {[0, 1, 2].map((idx) => (
        <View
          key={idx}
          className="min-h-[88px] rounded-card border border-border bg-surface p-4"
        >
          <View className="flex-row items-center justify-between">
            <View className="gap-2">
              <View className="h-4 w-20 rounded-full bg-muted" />
              <View className="h-3 w-32 rounded-full bg-muted" />
            </View>
            <View className="h-6 w-16 rounded-full bg-muted" />
          </View>
          <View className="mt-3 flex-row items-center justify-between border-t border-border-subtle pt-2.5">
            <View className="h-3 w-24 rounded-full bg-muted" />
            <View className="h-4 w-16 rounded-full bg-muted" />
          </View>
        </View>
      ))}
    </View>
  );
}
