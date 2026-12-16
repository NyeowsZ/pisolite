import React from "react";
import { View } from "react-native";

export function HomeSkeleton() {
  return (
    <View className="flex-row flex-wrap -mx-1.5">
      {[0, 1, 2, 3].map((idx) => (
        <View key={idx} className="w-1/2 p-1.5">
          <View
            className="justify-between rounded-card border border-border bg-surface p-3.5"
            style={{ minHeight: 132 }}
          >
            <View className="flex-row items-center justify-between">
              <View className="h-8 w-8 rounded-input bg-muted" />
              <View className="h-5 w-14 rounded-full bg-muted" />
            </View>
            <View className="mt-4 gap-1.5 border-t border-border-subtle pt-2.5">
              <View className="h-3 w-20 rounded-full bg-muted" />
              <View className="h-5 w-24 rounded-full bg-muted" />
            </View>
          </View>
        </View>
      ))}
    </View>
  );
}
