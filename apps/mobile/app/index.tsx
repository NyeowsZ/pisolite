import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { Redirect, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "../lib/auth-context";
import { offlineGrantQueue } from "../lib/offline-store";

export default function OwnerHomeScreen() {
  const router = useRouter();
  const { status, shop, offlineSecrets, hasCachedOfflineSecret, logout } = useAuth();
  const [pendingGrantsCount, setPendingGrantsCount] = useState(0);

  useEffect(() => {
    if (status !== "authenticated") return;
    let active = true;
    void offlineGrantQueue.listUnsynced().then((entries) => {
      if (active) setPendingGrantsCount(entries.length);
    });
    return () => {
      active = false;
    };
  }, [status]);

  if (status === "booting") {
    return (
      <SafeAreaView className="flex-1 bg-background items-center justify-center">
        <ActivityIndicator size="large" />
        <Text className="mt-3 text-sm text-muted-foreground">
          Checking session...
        </Text>
      </SafeAreaView>
    );
  }

  if (status === "unauthenticated") {
    return <Redirect href="/login" />;
  }

  return (
    <SafeAreaView className="flex-1 bg-background">
      <View className="flex-1 px-5 py-6 justify-between">
        <View>
          <View className="flex-row items-center justify-between">
            <View>
              <Text className="text-2xl font-bold tracking-tight text-foreground">
                {shop?.name ?? "PisoLite Owner"}
              </Text>
              <Text className="mt-1 text-sm text-muted-foreground">
                Owner Controller Shell
              </Text>
            </View>
            <View className="rounded-full bg-success px-3 py-1">
              <Text className="text-xs font-medium text-success-foreground">
                Authenticated
              </Text>
            </View>
          </View>

          <View className="mt-6 rounded-card border border-border bg-surface p-5">
            <Text className="text-base font-semibold text-foreground">
              Offline Readiness
            </Text>
            <Text className="mt-1 text-sm leading-relaxed text-muted-foreground">
              Cached PC offline secrets allow generating 6-digit TOTP and
              Challenge-Response unlock codes even without internet.
            </Text>

            <View className="mt-4 flex-row gap-3">
              <View className="flex-1 rounded-input bg-muted p-3">
                <Text className="text-xs text-muted-foreground">Cached PCs</Text>
                <Text className="mt-1 text-xl font-bold font-mono tabular-nums text-foreground">
                  {offlineSecrets.length}
                </Text>
              </View>
              <View className="flex-1 rounded-input bg-muted p-3">
                <Text className="text-xs text-muted-foreground">Queued Grants</Text>
                <Text className="mt-1 text-xl font-bold font-mono tabular-nums text-foreground">
                  {pendingGrantsCount}
                </Text>
              </View>
            </View>

            <Pressable
              onPress={() => router.push("/offline")}
              disabled={!hasCachedOfflineSecret}
              className={`mt-4 min-h-[44px] items-center justify-center rounded-input px-4 py-3 ${
                hasCachedOfflineSecret ? "bg-primary" : "bg-muted"
              }`}
            >
              <Text
                className={`text-sm font-semibold ${
                  hasCachedOfflineSecret
                    ? "text-primary-foreground"
                    : "text-muted-foreground"
                }`}
              >
                {hasCachedOfflineSecret
                  ? "Open Offline Code Generator"
                  : "No Cached PC Secrets Yet"}
              </Text>
            </Pressable>
          </View>
        </View>

        <Pressable
          onPress={() => void logout()}
          className="min-h-[44px] items-center justify-center rounded-input border border-border bg-surface px-4 py-3"
        >
          <Text className="text-sm font-medium text-foreground">Sign Out</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}
