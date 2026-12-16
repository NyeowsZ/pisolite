import React from "react";
import { Text, View } from "react-native";
import { AuthButton } from "../common/AuthButton";

export interface OfflineModeCardProps {
  hasCachedOfflineSecret: boolean;
  cachedPcCount: number;
  onOpenOfflineGenerator: () => void;
}

export function OfflineModeCard({
  hasCachedOfflineSecret,
  cachedPcCount,
  onOpenOfflineGenerator,
}: OfflineModeCardProps) {
  return (
    <View className="mt-6 rounded-card border border-border bg-background p-4">
      <View className="flex-row items-center justify-between gap-2">
        <Text className="text-sm font-semibold text-foreground">
          ISP Down / Offline Mode
        </Text>
        <View
          className={`rounded-full px-2.5 py-0.5 ${
            hasCachedOfflineSecret ? "bg-warning" : "bg-muted"
          }`}
        >
          <Text
            className={`text-xs font-medium ${
              hasCachedOfflineSecret
                ? "text-warning-foreground"
                : "text-muted-foreground"
            }`}
          >
            {hasCachedOfflineSecret
              ? `${cachedPcCount} PCs Ready`
              : "Not Cached"}
          </Text>
        </View>
      </View>

      <Text className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
        {hasCachedOfflineSecret
          ? "Generate 6-digit TOTP or Challenge-Response unlock codes and queue offline cash grants without internet or login."
          : "Sign in online once while your PCs are linked to cache their offline unlock secrets on this phone."}
      </Text>

      {hasCachedOfflineSecret ? (
        <View className="mt-3.5">
          <AuthButton
            label="Offline Code Generator"
            variant="secondary"
            onPress={onOpenOfflineGenerator}
          />
        </View>
      ) : null}
    </View>
  );
}
