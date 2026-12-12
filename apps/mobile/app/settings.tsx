import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { Redirect, useRouter } from "expo-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaView } from "react-native-safe-area-context";
import type { RatePreset } from "@pisolite/shared";
import { KeyboardAwareScrollView } from "../components/keyboard-surfaces";
import { ownerApi } from "../lib/api-client";
import { getDetectedApiUrl } from "../lib/api-url";
import { useAuth } from "../lib/auth-context";
import { offlinePcSecretsStore } from "../lib/offline-store";
import { validateShopSettingsInput } from "../lib/owner-screens-utils";
import { ownerQueryKeys } from "../lib/query-keys";

export default function ShopSettingsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { status, offlineSecrets, refreshOfflineSecrets, logout } = useAuth();
  const isAuthenticated = status === "authenticated";

  const [shopName, setShopName] = useState("");
  const [graceMinutes, setGraceMinutes] = useState("5");
  const [lowTimeAlertMinutes, setLowTimeAlertMinutes] = useState("5");
  const [lowTimePingEnabled, setLowTimePingEnabled] = useState(true);
  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [ratePresets, setRatePresets] = useState<RatePreset[]>([]);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const apiUrl = useMemo(() => getDetectedApiUrl(), []);

  const shopQuery = useQuery({
    queryKey: ownerQueryKeys.shop(),
    queryFn: () => ownerApi.getShop(),
    enabled: isAuthenticated,
  });

  useEffect(() => {
    const shop = shopQuery.data?.shop;
    if (!shop) return;
    setShopName(shop.name);
    setGraceMinutes(String(shop.settings.grace_minutes));
    setLowTimeAlertMinutes(String(shop.settings.low_time_alert_minutes));
    setLowTimePingEnabled(shop.settings.low_time_ping_enabled);
    setRatePresets(shop.rate_presets);
  }, [shopQuery.data?.shop]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const validated = validateShopSettingsInput({
        name: shopName,
        graceMinutesText: graceMinutes,
        lowTimeAlertMinutesText: lowTimeAlertMinutes,
        ratePresets,
      });
      if (!validated.valid) {
        throw new Error(validated.error ?? "Invalid shop settings.");
      }

      return ownerApi.updateShop({
        name: validated.name,
        rate_presets: validated.rate_presets,
        settings: {
          grace_minutes: validated.grace_minutes,
          low_time_alert_minutes: validated.low_time_alert_minutes,
          low_time_ping_enabled: lowTimePingEnabled,
        },
        ...(recoveryPassword.trim().length > 0
          ? { recovery_password: recoveryPassword.trim() }
          : {}),
      });
    },
    onSuccess: async () => {
      setSaveError(null);
      setSaveMessage("Shop settings saved.");
      setRecoveryPassword("");
      await queryClient.invalidateQueries({ queryKey: ownerQueryKeys.shop() });
    },
    onError: (err) => {
      setSaveMessage(null);
      setSaveError(
        err instanceof Error ? err.message : "Could not save shop settings.",
      );
    },
  });

  const resyncSecretsMutation = useMutation({
    mutationFn: async () => {
      const res = await ownerApi.getOfflineSecrets();
      await offlinePcSecretsStore.upsertMany(res.pcs);
      await refreshOfflineSecrets();
      return res.pcs.length;
    },
    onSuccess: (count) => {
      Alert.alert(
        "Offline Secrets Synced",
        `Cached offline OTP secrets for ${count} PC${count === 1 ? "" : "s"}.`,
      );
    },
    onError: (err) => {
      Alert.alert(
        "Sync Failed",
        err instanceof Error ? err.message : "Could not sync offline secrets.",
      );
    },
  });

  const handleUpdatePreset = useCallback(
    (index: number, patch: Partial<RatePreset>) => {
      setRatePresets((prev) =>
        prev.map((item, idx) =>
          idx === index ? { ...item, ...patch } : item,
        ),
      );
    },
    [],
  );

  const handleAddPreset = useCallback(() => {
    setRatePresets((prev) => [
      ...prev,
      {
        id: `preset-${Date.now()}`,
        label: "1 Hour",
        minutes: 60,
        amount_pesos: 20,
        version: 1,
      },
    ]);
  }, []);

  const handleRemovePreset = useCallback((index: number) => {
    setRatePresets((prev) => prev.filter((_, idx) => idx !== index));
  }, []);

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([shopQuery.refetch(), refreshOfflineSecrets()]);
    } finally {
      setIsRefreshing(false);
    }
  }, [shopQuery, refreshOfflineSecrets]);

  if (status === "unauthenticated") {
    return <Redirect href="/login" />;
  }

  const shop = shopQuery.data?.shop;

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "left", "right"]}>
      {/* Header */}
      <View className="flex-row items-center justify-between border-b border-border bg-surface px-4 py-3">
        <View className="flex-row items-center gap-3">
          <Pressable
            onPress={() => router.back()}
            className="min-h-[40px] items-center justify-center rounded-input border border-border bg-background px-3"
          >
            <Text className="text-xs font-semibold text-foreground">Back</Text>
          </Pressable>
          <View>
            <Text className="text-lg font-bold tracking-tight text-foreground">
              Shop Settings
            </Text>
            <Text className="text-xs text-muted-foreground">
              Rates, Alerts &amp; Offline Secrets
            </Text>
          </View>
        </View>
      </View>

      <KeyboardAwareScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 36 }}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => void handleRefresh()}
          />
        }
      >
        {shopQuery.isPending ? (
          <View className="my-10 items-center">
            <ActivityIndicator size="large" />
            <Text className="mt-3 text-xs text-muted-foreground">
              Loading shop settings...
            </Text>
          </View>
        ) : null}

        {saveMessage ? (
          <View className="mb-3 rounded-input bg-success p-3">
            <Text className="text-xs font-semibold text-success-foreground">
              {saveMessage}
            </Text>
          </View>
        ) : null}

        {saveError ? (
          <View className="mb-3 rounded-input bg-destructive p-3">
            <Text className="text-xs font-semibold text-destructive-foreground">
              {saveError}
            </Text>
          </View>
        ) : null}

        {/* General Settings */}
        <View className="rounded-card border border-border bg-surface p-4 gap-3">
          <Text className="text-sm font-bold text-foreground">
            General &amp; Session Rules
          </Text>

          <View>
            <Text className="mb-1 text-xs font-semibold text-foreground">
              Shop Name
            </Text>
            <TextInput
              value={shopName}
              onChangeText={setShopName}
              placeholder="My PisoNet Shop"
              className="min-h-[44px] rounded-input border border-border bg-background px-3.5 text-sm text-foreground focus:border-primary"
            />
          </View>

          <View className="flex-row gap-2.5">
            <View className="flex-1">
              <Text className="mb-1 text-xs font-semibold text-foreground">
                Grace Period (min)
              </Text>
              <TextInput
                value={graceMinutes}
                onChangeText={setGraceMinutes}
                keyboardType="number-pad"
                className="min-h-[44px] rounded-input border border-border bg-background px-3.5 font-mono text-sm text-foreground focus:border-primary"
              />
            </View>

            <View className="flex-1">
              <Text className="mb-1 text-xs font-semibold text-foreground">
                Low-Time Alert (min)
              </Text>
              <TextInput
                value={lowTimeAlertMinutes}
                onChangeText={setLowTimeAlertMinutes}
                keyboardType="number-pad"
                className="min-h-[44px] rounded-input border border-border bg-background px-3.5 font-mono text-sm text-foreground focus:border-primary"
              />
            </View>
          </View>

          <View className="flex-row items-center justify-between pt-1">
            <View className="flex-1 pr-3">
              <Text className="text-xs font-semibold text-foreground">
                Low-Time Audio/Visual Ping
              </Text>
              <Text className="text-[11px] text-muted-foreground">
                Notify players when remaining time drops below alert threshold.
              </Text>
            </View>
            <Switch
              value={lowTimePingEnabled}
              onValueChange={setLowTimePingEnabled}
            />
          </View>

          <View>
            <View className="mb-1 flex-row items-center justify-between">
              <Text className="text-xs font-semibold text-foreground">
                Recovery Password (Optional)
              </Text>
              <Text className="text-[11px] text-muted-foreground">
                {shop?.has_recovery_password ? "Configured" : "Not set"}
              </Text>
            </View>
            <TextInput
              value={recoveryPassword}
              onChangeText={setRecoveryPassword}
              placeholder="Leave blank to keep current"
              secureTextEntry
              className="min-h-[44px] rounded-input border border-border bg-background px-3.5 text-sm text-foreground focus:border-primary"
            />
          </View>
        </View>

        {/* Pricing Presets */}
        <View className="mt-4 rounded-card border border-border bg-surface p-4 gap-3">
          <View className="flex-row items-center justify-between">
            <Text className="text-sm font-bold text-foreground">
              Pricing Presets
            </Text>
            <Pressable
              onPress={handleAddPreset}
              className="min-h-[34px] items-center justify-center rounded-input border border-border bg-background px-3"
            >
              <Text className="text-xs font-semibold text-foreground">
                + Add Preset
              </Text>
            </Pressable>
          </View>

          {ratePresets.map((preset, index) => (
            <View
              key={preset.id}
              className="rounded-input border border-border bg-background p-3 gap-2"
            >
              <View className="flex-row items-center gap-2">
                <TextInput
                  value={preset.label}
                  onChangeText={(text) =>
                    handleUpdatePreset(index, { label: text })
                  }
                  placeholder="Label (e.g. 1 Hour)"
                  className="flex-1 min-h-[40px] rounded-input border border-border bg-surface px-3 text-xs text-foreground focus:border-primary"
                />
                {ratePresets.length > 1 ? (
                  <Pressable
                    onPress={() => handleRemovePreset(index)}
                    className="min-h-[40px] items-center justify-center rounded-input border border-border bg-surface px-3"
                  >
                    <Text className="text-xs font-semibold text-destructive">
                      Remove
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              <View className="flex-row gap-2">
                <View className="flex-1">
                  <Text className="mb-1 text-[11px] text-muted-foreground">
                    Minutes
                  </Text>
                  <TextInput
                    value={String(preset.minutes)}
                    onChangeText={(text) =>
                      handleUpdatePreset(index, {
                        minutes: Number.parseInt(text, 10) || 0,
                      })
                    }
                    keyboardType="number-pad"
                    className="min-h-[40px] rounded-input border border-border bg-surface px-3 font-mono text-xs text-foreground focus:border-primary"
                  />
                </View>

                <View className="flex-1">
                  <Text className="mb-1 text-[11px] text-muted-foreground">
                    Amount (PHP)
                  </Text>
                  <TextInput
                    value={String(preset.amount_pesos)}
                    onChangeText={(text) =>
                      handleUpdatePreset(index, {
                        amount_pesos: Number.parseInt(text, 10) || 0,
                      })
                    }
                    keyboardType="number-pad"
                    className="min-h-[40px] rounded-input border border-border bg-surface px-3 font-mono text-xs text-foreground focus:border-primary"
                  />
                </View>
              </View>
            </View>
          ))}

          <Pressable
            onPress={() => {
              setSaveMessage(null);
              setSaveError(null);
              saveMutation.mutate();
            }}
            disabled={saveMutation.isPending}
            className="mt-1 min-h-[44px] flex-row items-center justify-center gap-2 rounded-input bg-primary px-4"
          >
            {saveMutation.isPending ? (
              <ActivityIndicator size="small" color="#ffffff" />
            ) : null}
            <Text className="text-sm font-semibold text-primary-foreground">
              {saveMutation.isPending ? "Saving..." : "Save Shop Settings"}
            </Text>
          </Pressable>
        </View>

        {/* Offline OTP Secrets */}
        <View className="mt-4 rounded-card border border-border bg-surface p-4">
          <View className="flex-row items-center justify-between">
            <Text className="text-sm font-bold text-foreground">
              Offline OTP Secrets
            </Text>
            <View className="rounded-full bg-muted px-2.5 py-0.5">
              <Text className="text-xs font-semibold font-mono tabular-nums text-foreground">
                {offlineSecrets.length} PCs cached
              </Text>
            </View>
          </View>
          <Text className="mt-1 text-xs text-muted-foreground">
            Re-sync per-PC offline secrets from the server so you can generate
            offline unlock codes when internet is down.
          </Text>
          <Pressable
            onPress={() => resyncSecretsMutation.mutate()}
            disabled={resyncSecretsMutation.isPending}
            className="mt-3 min-h-[44px] flex-row items-center justify-center gap-2 rounded-input border border-border bg-background px-4"
          >
            {resyncSecretsMutation.isPending ? (
              <ActivityIndicator size="small" />
            ) : null}
            <Text className="text-xs font-semibold text-foreground">
              {resyncSecretsMutation.isPending
                ? "Re-syncing..."
                : "Re-sync Offline Secrets"}
            </Text>
          </Pressable>
        </View>

        {/* Server & Account Info */}
        <View className="mt-4 rounded-card border border-border bg-surface p-4 gap-2">
          <Text className="text-sm font-bold text-foreground">
            Connection &amp; Account
          </Text>
          <Text className="text-xs text-muted-foreground">
            API Server:{" "}
            <Text className="font-mono text-foreground">{apiUrl}</Text>
          </Text>
          {shop ? (
            <Text className="text-xs text-muted-foreground">
              Plan:{" "}
              <Text className="font-semibold text-foreground uppercase">
                {shop.plan_tier}
              </Text>{" "}
              • Max Active PCs:{" "}
              <Text className="font-mono tabular-nums text-foreground">
                {shop.max_active_pcs}
              </Text>
            </Text>
          ) : null}

          <Pressable
            onPress={() => void logout()}
            className="mt-2 min-h-[44px] items-center justify-center rounded-input bg-destructive px-4"
          >
            <Text className="text-sm font-semibold text-destructive-foreground">
              Sign Out
            </Text>
          </Pressable>
        </View>
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}
