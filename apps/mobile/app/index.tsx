import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import { Redirect, useRouter, type Href } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { SafeAreaView } from "react-native-safe-area-context";
import type { PcDto } from "@pisolite/shared";
import { PcCard } from "../components/pc-card";
import { PcControlSheet } from "../components/pc-control-sheet";
import { ownerApi } from "../lib/api-client";
import { useAuth } from "../lib/auth-context";
import { offlineGrantQueue } from "../lib/offline-store";
import {
  aggregateDashboardKpis,
  formatPeso,
  getRealtimeBadgeInfo,
  getStartOfTodayIso,
} from "../lib/pc-dashboard-utils";
import { ownerQueryKeys } from "../lib/query-keys";
import {
  resolveAdaptiveRefetchInterval,
  useOwnerRealtime,
} from "../lib/use-owner-realtime";

const REALTIME_BG_CLASS = {
  success: "bg-success",
  warning: "bg-warning",
  destructive: "bg-destructive",
} as const;

const REALTIME_TEXT_CLASS = {
  success: "text-success-foreground",
  warning: "text-warning-foreground",
  destructive: "text-destructive-foreground",
} as const;

export default function OwnerHomeScreen() {
  const router = useRouter();
  const { status, token, shop, logout } = useAuth();
  const isAuthenticated = status === "authenticated";

  const [pendingGrantsCount, setPendingGrantsCount] = useState(0);
  const [selectedPcId, setSelectedPcId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [isRefreshing, setIsRefreshing] = useState(false);

  const todayFromIso = useMemo(() => getStartOfTodayIso(), []);

  const realtime = useOwnerRealtime({
    isAuthenticated,
    authToken: token,
    onUnauthorized: () => {
      void logout();
    },
  });

  const pcsQuery = useQuery({
    queryKey: ownerQueryKeys.pcs(),
    queryFn: () => ownerApi.getPcs(),
    enabled: isAuthenticated,
    refetchInterval: resolveAdaptiveRefetchInterval(
      realtime.isRealtimeSubscribed,
      10_000,
    ),
  });

  const salesQuery = useQuery({
    queryKey: ownerQueryKeys.sales({ from: todayFromIso }),
    queryFn: () => ownerApi.getSales({ from: todayFromIso }),
    enabled: isAuthenticated,
    refetchInterval: resolveAdaptiveRefetchInterval(
      realtime.isRealtimeSubscribed,
      30_000,
    ),
  });

  const refreshPendingGrants = useCallback(async () => {
    const entries = await offlineGrantQueue.listUnsynced();
    setPendingGrantsCount(entries.length);
  }, []);

  useEffect(() => {
    if (!isAuthenticated) return;
    void refreshPendingGrants();
  }, [isAuthenticated, refreshPendingGrants]);

  // Wall-clock 1-second ticker that pauses in background and snaps to Date.now() on resume
  useEffect(() => {
    if (!isAuthenticated) return;

    let timer: ReturnType<typeof setInterval> | null = null;
    const startTicker = () => {
      if (timer) return;
      setNowMs(Date.now());
      timer = setInterval(() => setNowMs(Date.now()), 1000);
    };
    const stopTicker = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };

    if (AppState.currentState === "active") {
      startTicker();
    }

    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        startTicker();
        void refreshPendingGrants();
      } else {
        stopTicker();
      }
    });

    return () => {
      stopTicker();
      sub.remove();
    };
  }, [isAuthenticated, refreshPendingGrants]);

  const pcs = pcsQuery.data?.pcs ?? [];
  const syncedAtMs = pcsQuery.dataUpdatedAt || nowMs;
  const todayRevenuePesos = salesQuery.data?.total_pesos ?? 0;

  const kpis = useMemo(
    () => aggregateDashboardKpis(pcs, todayRevenuePesos, pendingGrantsCount),
    [pcs, todayRevenuePesos, pendingGrantsCount],
  );

  const selectedPc: PcDto | null = useMemo(
    () => (selectedPcId ? pcs.find((p) => p.id === selectedPcId) ?? null : null),
    [pcs, selectedPcId],
  );

  const realtimeBadge = getRealtimeBadgeInfo(realtime.status);

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([
        pcsQuery.refetch(),
        salesQuery.refetch(),
        refreshPendingGrants(),
      ]);
      setNowMs(Date.now());
    } finally {
      setIsRefreshing(false);
    }
  }, [pcsQuery, salesQuery, refreshPendingGrants]);

  const handleOpenStubRoute = useCallback(
    (label: string, path: string) => {
      Alert.alert(
        label,
        `${label} (${path}) will be wired in the next phase.`,
      );
    },
    [],
  );

  if (status === "booting") {
    return (
      <SafeAreaView className="flex-1 items-center justify-center bg-background">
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
    <SafeAreaView className="flex-1 bg-background" edges={["top", "left", "right"]}>
      <ScrollView
        className="flex-1"
        contentContainerClassName="px-4 pt-4 pb-8"
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => void handleRefresh()}
          />
        }
      >
        {/* Top Header */}
        <View className="flex-row items-center justify-between gap-3">
          <View className="flex-1">
            <Text
              numberOfLines={1}
              className="text-2xl font-bold tracking-tight text-foreground"
            >
              {shop?.name ?? "PisoLite Owner"}
            </Text>
            <Text className="mt-0.5 text-xs text-muted-foreground">
              Live PC Dashboard
            </Text>
          </View>

          <View className="flex-row items-center gap-2">
            {/* Text-only realtime status pill (tappable to reconnect) */}
            <Pressable
              onPress={() => {
                if (!realtime.isRealtimeSubscribed) {
                  realtime.reconnect();
                }
              }}
              className={`rounded-full px-3 py-1 ${REALTIME_BG_CLASS[realtimeBadge.tone]}`}
              accessibilityLabel={`Connection status: ${realtimeBadge.label}`}
            >
              <Text
                className={`text-xs font-semibold ${REALTIME_TEXT_CLASS[realtimeBadge.tone]}`}
              >
                {realtimeBadge.label}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => void logout()}
              className="min-h-[32px] items-center justify-center rounded-input border border-border bg-surface px-2.5 py-1"
            >
              <Text className="text-xs font-medium text-foreground">
                Sign Out
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Quick Navigation Strip */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          className="mt-4 -mx-4 px-4"
          contentContainerClassName="gap-2 pr-8"
        >
          <Pressable
            onPress={() => router.push("/offline" as Href)}
            className="min-h-[40px] flex-row items-center gap-1.5 rounded-input bg-primary px-3.5 py-2"
          >
            <Text className="text-xs font-semibold text-primary-foreground">
              Offline Codes
            </Text>
            {pendingGrantsCount > 0 ? (
              <View className="rounded-full bg-surface px-1.5 py-0.5">
                <Text className="text-[11px] font-bold font-mono tabular-nums text-foreground">
                  {pendingGrantsCount}
                </Text>
              </View>
            ) : null}
          </Pressable>

          <Pressable
            onPress={() => router.push("/add-pc" as Href)}
            className="min-h-[40px] items-center justify-center rounded-input border border-border bg-surface px-3.5 py-2"
          >
            <Text className="text-xs font-semibold text-foreground">
              + Add PC
            </Text>
          </Pressable>

          <Pressable
            onPress={() => handleOpenStubRoute("Customers", "/customers")}
            className="min-h-[40px] items-center justify-center rounded-input border border-border bg-surface px-3.5 py-2"
          >
            <Text className="text-xs font-semibold text-foreground">
              Customers
            </Text>
          </Pressable>

          <Pressable
            onPress={() => handleOpenStubRoute("Sales", "/sales")}
            className="min-h-[40px] items-center justify-center rounded-input border border-border bg-surface px-3.5 py-2"
          >
            <Text className="text-xs font-semibold text-foreground">Sales</Text>
          </Pressable>

          <Pressable
            onPress={() => handleOpenStubRoute("Settings", "/settings")}
            className="min-h-[40px] items-center justify-center rounded-input border border-border bg-surface px-3.5 py-2"
          >
            <Text className="text-xs font-semibold text-foreground">
              Settings
            </Text>
          </Pressable>
        </ScrollView>

        {/* Summary KPI Strip */}
        <View className="mt-4 flex-row gap-2.5">
          <View className="flex-1 rounded-card border border-border bg-surface p-3.5">
            <Text className="text-xs text-muted-foreground">Online PCs</Text>
            <Text className="mt-1 text-lg font-bold font-mono tabular-nums text-foreground">
              {kpis.onlinePcs}/{kpis.totalPcs}
            </Text>
          </View>

          <View className="flex-1 rounded-card border border-border bg-surface p-3.5">
            <Text className="text-xs text-muted-foreground">Active</Text>
            <Text className="mt-1 text-lg font-bold font-mono tabular-nums text-foreground">
              {kpis.activeSessions}
            </Text>
          </View>

          <View className="flex-1 rounded-card border border-border bg-surface p-3.5">
            <Text className="text-xs text-muted-foreground">Today Sales</Text>
            <Text
              numberOfLines={1}
              className="mt-1 text-lg font-bold font-mono tabular-nums text-foreground"
            >
              {formatPeso(kpis.todayRevenuePesos)}
            </Text>
          </View>
        </View>

        {/* PC Grid / List Header */}
        <View className="mt-5 flex-row items-center justify-between">
          <Text className="text-base font-semibold text-foreground">
            Shop PCs ({pcs.length})
          </Text>
          {pcsQuery.isFetching && !isRefreshing ? (
            <ActivityIndicator size="small" />
          ) : null}
        </View>

        {/* Error State */}
        {pcsQuery.isError ? (
          <View className="mt-3 rounded-card border border-border bg-surface p-4">
            <Text className="text-sm font-semibold text-destructive">
              Could not load PCs
            </Text>
            <Text className="mt-1 text-xs text-muted-foreground">
              {pcsQuery.error instanceof Error
                ? pcsQuery.error.message
                : "Check your connection and pull to refresh."}
            </Text>
            <Pressable
              onPress={() => void pcsQuery.refetch()}
              className="mt-3 min-h-[40px] items-center justify-center rounded-input bg-primary px-4 py-2"
            >
              <Text className="text-xs font-semibold text-primary-foreground">
                Retry
              </Text>
            </Pressable>
          </View>
        ) : null}

        {/* Loading State */}
        {pcsQuery.isPending ? (
          <View className="mt-6 items-center justify-center py-10">
            <ActivityIndicator size="large" />
            <Text className="mt-3 text-xs text-muted-foreground">
              Loading live PCs...
            </Text>
          </View>
        ) : null}

        {/* Empty State */}
        {!pcsQuery.isPending && !pcsQuery.isError && pcs.length === 0 ? (
          <View className="mt-3 rounded-card border border-border bg-surface p-5 items-center">
            <Text className="text-sm font-semibold text-foreground">
              No PCs linked yet
            </Text>
            <Text className="mt-1 text-center text-xs text-muted-foreground">
              Pair your first PC agent using + Add PC to start monitoring live
              sessions.
            </Text>
            <Pressable
              onPress={() => router.push("/add-pc" as Href)}
              className="mt-3 min-h-[40px] items-center justify-center rounded-input bg-primary px-4 py-2"
            >
              <Text className="text-xs font-semibold text-primary-foreground">
                + Add PC
              </Text>
            </Pressable>
          </View>
        ) : null}

        {/* PC Cards List */}
        {pcs.length > 0 ? (
          <View className="mt-3 gap-3">
            {pcs.map((pc) => (
              <PcCard
                key={pc.id}
                pc={pc}
                syncedAtMs={syncedAtMs}
                nowMs={nowMs}
                onPress={(selected) => setSelectedPcId(selected.id)}
              />
            ))}
          </View>
        ) : null}
      </ScrollView>

      {/* PC Control Sheet */}
      <PcControlSheet
        pc={selectedPc}
        visible={selectedPc !== null}
        syncedAtMs={syncedAtMs}
        nowMs={nowMs}
        ratePresets={shop?.rate_presets}
        onClose={() => setSelectedPcId(null)}
        onOpenOfflineCode={(pc) => {
          router.push({
            pathname: "/offline",
            params: { pcId: pc.id },
          } as Href);
        }}
      />
    </SafeAreaView>
  );
}
