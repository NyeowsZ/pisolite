import { Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { PcStatus } from "@pisolite/shared";

const INITIAL_STATUS: PcStatus = "locked";

export default function OwnerHomeScreen() {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: "#09090B" }}>
      <View className="flex-1 bg-background items-center justify-center px-6">
        <View className="w-full max-w-sm rounded-card border border-border bg-surface p-6">
          <View className="flex-row items-center justify-between">
            <Text className="text-2xl font-bold tracking-tight text-foreground">
              PisoLite Owner
            </Text>
            <View className="rounded-full border border-border bg-muted px-2.5 py-0.5">
              <Text className="text-xs font-medium text-muted-foreground">
                {INITIAL_STATUS}
              </Text>
            </View>
          </View>

          <Text className="mt-2 text-sm leading-relaxed text-muted-foreground">
            Production Android Owner Controller scaffold ready for Phase 4.2
            API, SecureStore, Realtime, and QR pairing integration.
          </Text>

          <View className="mt-5 rounded-input bg-primary px-4 py-3">
            <Text className="text-center text-sm font-medium text-primary-foreground">
              Owner Shell Initialized
            </Text>
          </View>
        </View>
      </View>
    </SafeAreaView>
  );
}
