import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import { Redirect, useRouter, type Href } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { SafeAreaView } from "react-native-safe-area-context";
import type { PcDto } from "@pisolite/shared";
import { PcCard } from "../pc-card";
import { PcControlSheet } from "../pc-control-sheet";
import { AppHeader } from "../layout/AppHeader";
import { BottomNav } from "../layout/BottomNav";
import { AnimatedPressable } from "../common/AnimatedPressable";
import {
  FilterPillBar,
  type FilterPillOption,
} from "../common/FilterPillBar";
import { ShopKpiHeroCard } from "../home/ShopKpiHeroCard";
import { QuickActionsRow } from "../home/QuickActionsRow";
import { HomeSkeleton } from "../home/HomeSkeleton";
import { ownerApi } from "../../lib/api-client";
import { useAuth } from "../../lib/auth-context";
import { offlineGrantQueue } from "../../lib/offline-store";
import {
  aggregateDashboardKpis,
  computePcStatusCounts,
  filterPcsByStatus,
  getRealtimeBadgeInfo,
  getStartOfTodayIso,
  type PcStatusFilter,
} from "../../lib/pc-dashboard-utils";
import { ownerQueryKeys } from "../../lib/query-keys";
import {
  resolveAdaptiveRefetchInterval,
  useOwnerRealtime,
} from "../../lib/use-owner-realtime";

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

export function HomeScreen() {
  const router = useRouter();
  const { status, token, shop, logout } = useAuth();
  const isAuthenticated = status === "authenticated";

  const [pendingGrantsCount, setPendingGrantsCount] = useState(0);
  const [selectedPcId, setSelectedPcId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<PcStatusFilter>("all");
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

  const pcs = useMemo(() => pcsQuery.data?.pcs ?? [], [pcsQuery.data?.pcs]);
  const syncedAtMs = pcsQuery.dataUpdatedAt || nowMs;
  const todayRevenuePesos = salesQuery.data?.total_pesos ?? 0;

  const kpis = useMemo(
    () => aggregateDashboardKpis(pcs, todayRevenuePesos, pendingGrantsCount),
    [pcs, todayRevenuePesos, pendingGrantsCount],
  );

  const statusCounts = useMemo(() => computePcStatusCounts(pcs), [pcs]);

  const filteredPcs = useMemo(
    () => filterPcsByStatus(pcs, statusFilter),
    [pcs, statusFilter],
  );

  const filterOptions = useMemo<readonly FilterPillOption<PcStatusFilter>[]>(
    () => [
      { value: "all", label: "All", count: statusCounts.all },
      { value: "in_use", label: "In Use", count: statusCounts.in_use },
      { value: "locked", label: "Locked", count: statusCounts.locked },
      { value: "paused", label: "Paused", count: statusCounts.paused },
      {
        value: "maintenance",
        label: "Maintenance",
        count: statusCounts.maintenance,
      },
      { value: "offline", label: "Offline", count: statusCounts.offline },
    ],
    [statusCounts],
  );

  const selectedPc: PcDto | null = useMemo(
    () =>
      selectedPcId ? pcs.find((p) => p.id === selectedPcId) ?? null : null,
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
    <View className="flex-1 bg-background">
      {/* Category 1: Header & Connection Status */}
      <AppHeader
        title={shop?.name ?? "PisoLite Owner"}
        subtitle="Live PC Dashboard"
        showLogo
        rightElement={
          <>
            <AnimatedPressable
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
            </AnimatedPressable>

            <AnimatedPressable
              onPress={() => void logout()}
              className="min-h-[32px] items-center justify-center rounded-input border border-primary-foreground/25 bg-primary-foreground/15 px-2.5 py-1"
            >
              <Text className="text-xs font-semibold text-primary-foreground">
                Sign Out
              </Text>
            </AnimatedPressable>
          </>
        }
      />

      <ScrollView
        className="flex-1"
        contentContainerStyle={{ paddingBottom: 112 }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => void handleRefresh()}
          />
        }
      >
        {/* Category 2: Shop Snapshot (Hero KPI Card) */}
        <View className="px-4 pt-4">
          <ShopKpiHeroCard
            kpis={kpis}
            onPressSales={() => router.push("/sales" as Href)}
          />
        </View>

        {/* Category 3: Quick Actions Strip */}
        <View className="mt-4">
          <QuickActionsRow
            pendingGrantsCount={pendingGrantsCount}
            onOpenOfflineCodes={() => router.push("/offline" as Href)}
            onOpenAddPc={() => router.push("/add-pc" as Href)}
            onOpenCustomers={() => router.push("/customers" as Href)}
            onOpenSales={() => router.push("/sales" as Href)}
            onOpenSettings={() => router.push("/settings" as Href)}
          />
        </View>

        {/* Category 4: PC Status Filter Bar */}
        <View className="mt-5">
          <View className="mb-2.5 flex-row items-center justify-between px-4">
            <Text className="text-base font-semibold text-foreground">
              Shop PCs ({filteredPcs.length})
            </Text>
            {pcsQuery.isFetching && !isRefreshing ? (
              <ActivityIndicator size="small" />
            ) : null}
          </View>

          <FilterPillBar
            value={statusFilter}
            options={filterOptions}
            onChange={setStatusFilter}
            accessibilityLabel="Filter PCs by status"
          />
        </View>

        {/* Category 5: Live PC Fleet List */}
        <View className="px-4">
          {pcsQuery.isError ? (
            <View className="rounded-card border border-border bg-surface p-4">
              <Text className="text-sm font-semibold text-destructive">
                Could not load PCs
              </Text>
              <Text className="mt-1 text-xs text-muted-foreground">
                {pcsQuery.error instanceof Error
                  ? pcsQuery.error.message
                  : "Check your connection and pull to refresh."}
              </Text>
              <AnimatedPressable
                onPress={() => void pcsQuery.refetch()}
                className="mt-3 min-h-[44px] items-center justify-center rounded-input bg-primary px-4 py-2"
              >
                <Text className="text-xs font-semibold text-primary-foreground">
                  Retry
                </Text>
              </AnimatedPressable>
            </View>
          ) : null}

          {pcsQuery.isPending ? <HomeSkeleton /> : null}

          {!pcsQuery.isPending && !pcsQuery.isError && pcs.length === 0 ? (
            <View className="items-center rounded-card border border-border bg-surface p-5">
              <Text className="text-sm font-semibold text-foreground">
                No PCs linked yet
              </Text>
              <Text className="mt-1 text-center text-xs text-muted-foreground">
                Pair your first PC agent using + Add PC to start monitoring live
                sessions.
              </Text>
              <AnimatedPressable
                onPress={() => router.push("/add-pc" as Href)}
                className="mt-3 min-h-[44px] items-center justify-center rounded-input bg-primary px-4 py-2"
              >
                <Text className="text-xs font-semibold text-primary-foreground">
                  + Add PC
                </Text>
              </AnimatedPressable>
            </View>
          ) : null}

          {!pcsQuery.isPending &&
          !pcsQuery.isError &&
          pcs.length > 0 &&
          filteredPcs.length === 0 ? (
            <View className="items-center rounded-card border border-border bg-surface p-5">
              <Text className="text-sm font-semibold text-foreground">
                No PCs match this filter
              </Text>
              <Text className="mt-1 text-center text-xs text-muted-foreground">
                Switch back to All to view all {pcs.length} linked PCs.
              </Text>
              <AnimatedPressable
                onPress={() => setStatusFilter("all")}
                className="mt-3 min-h-[40px] items-center justify-center rounded-input bg-muted px-4 py-2"
              >
                <Text className="text-xs font-semibold text-foreground">
                  Show All PCs
                </Text>
              </AnimatedPressable>
            </View>
          ) : null}

          {filteredPcs.length > 0 ? (
            <View className="gap-3">
              {filteredPcs.map((pc) => (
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
        </View>
      </ScrollView>

      {/* Category 6: PC Control Sheet */}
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

      {/* Category 7: Floating Bottom Navigation */}
      <BottomNav activeTab="home" />
    </View>
  );
}

export default HomeScreen;
