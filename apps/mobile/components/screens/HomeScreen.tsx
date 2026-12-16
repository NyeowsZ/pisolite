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
import { Cog6ToothIcon } from "react-native-heroicons/outline";
import type { PcDto } from "@pisolite/shared";
import { PcCard } from "../pc-card";
import { PcControlSheet } from "../pc-control-sheet";
import { AppHeader } from "../layout/AppHeader";
import { AnimatedPressable } from "../common/AnimatedPressable";
import {
  FilterPillBar,
  type FilterPillOption,
} from "../common/FilterPillBar";
import { ShopKpiHeroCard } from "../home/ShopKpiHeroCard";
import { HomeSkeleton } from "../home/HomeSkeleton";
import { ownerApi } from "../../lib/api-client";
import { useAuth } from "../../lib/auth-context";
import {
  MOCK_SALES_SPARKLINE,
  MOCK_TODAY_REVENUE_PESOS,
  createMockPcFleet,
} from "../../lib/mock-pcs";
import {
  setMockPreviewEnabled,
  useMockPreviewEnabled,
} from "../../lib/mock-preview-store";
import { openOwnerMenu } from "../../lib/owner-menu-store";
import { offlineGrantQueue } from "../../lib/offline-store";
import {
  aggregateDashboardKpis,
  buildHourlySalesSparkline,
  computePcStatusCounts,
  filterPcsByStatus,
  getRealtimeBadgeInfo,
  getStartOfTodayIso,
  sortPcsForGrid,
  type PcStatusFilter,
} from "../../lib/pc-dashboard-utils";
import { ownerQueryKeys } from "../../lib/query-keys";
import {
  resolveAdaptiveRefetchInterval,
  useOwnerRealtime,
} from "../../lib/use-owner-realtime";

export function HomeScreen() {
  const router = useRouter();
  const { status, token, shop, logout } = useAuth();
  const isAuthenticated = status === "authenticated";

  const [pendingGrantsCount, setPendingGrantsCount] = useState(0);
  const [selectedPcId, setSelectedPcId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<PcStatusFilter>("all");
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [isRefreshing, setIsRefreshing] = useState(false);
  const mockPreviewEnabled = useMockPreviewEnabled() && __DEV__;
  const [mockStartedAtMs, setMockStartedAtMs] = useState<number>(() => Date.now());
  const mockPcs = useMemo(() => createMockPcFleet(), []);

  useEffect(() => {
    if (mockPreviewEnabled) {
      setMockStartedAtMs(Date.now());
    }
  }, [mockPreviewEnabled]);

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

  const livePcs = useMemo(() => pcsQuery.data?.pcs ?? [], [pcsQuery.data?.pcs]);
  const pcs = mockPreviewEnabled ? mockPcs : livePcs;
  const syncedAtMs = mockPreviewEnabled
    ? mockStartedAtMs
    : pcsQuery.dataUpdatedAt || nowMs;
  const todayRevenuePesos = mockPreviewEnabled
    ? MOCK_TODAY_REVENUE_PESOS
    : (salesQuery.data?.total_pesos ?? 0);

  const sparklinePoints = useMemo(
    () =>
      mockPreviewEnabled
        ? MOCK_SALES_SPARKLINE
        : buildHourlySalesSparkline(salesQuery.data?.entries ?? []),
    [mockPreviewEnabled, salesQuery.data?.entries],
  );

  const kpis = useMemo(
    () => aggregateDashboardKpis(pcs, todayRevenuePesos, pendingGrantsCount),
    [pcs, todayRevenuePesos, pendingGrantsCount],
  );

  const statusCounts = useMemo(() => computePcStatusCounts(pcs), [pcs]);

  const filteredPcs = useMemo(
    () => sortPcsForGrid(filterPcsByStatus(pcs, statusFilter)),
    [pcs, statusFilter],
  );

  const filterOptions = useMemo<readonly FilterPillOption<PcStatusFilter>[]>(() => {
    const allOptions: FilterPillOption<PcStatusFilter>[] = [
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
    ];
    return allOptions.filter(
      (opt) => opt.value === "all" || (opt.count ?? 0) > 0,
    );
  }, [statusCounts]);

  useEffect(() => {
    if (statusFilter !== "all" && statusCounts[statusFilter] === 0) {
      setStatusFilter("all");
    }
  }, [statusFilter, statusCounts]);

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
      {/* Category 1: Header & Menu Trigger */}
      <AppHeader
        title="PisoLite"
        subtitle={shop?.name}
        showLogo
        statusTone={realtimeBadge.tone}
        rightElement={
          <AnimatedPressable
            onPress={openOwnerMenu}
            accessibilityRole="button"
            accessibilityLabel="Open shop menu and settings"
            className="h-9 w-9 items-center justify-center rounded-full"
          >
            <Cog6ToothIcon size={23} color="#52525B" strokeWidth={1.8} />
          </AnimatedPressable>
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
        {/* Mock Preview Banner */}
        {mockPreviewEnabled ? (
          <View className="mx-4 mt-3 flex-row items-center justify-between rounded-input border border-primary/30 bg-primary/10 px-3.5 py-2.5">
            <View className="flex-1 pr-2">
              <Text className="text-xs font-semibold text-primary">
                Mock Preview Mode (8 sample PCs)
              </Text>
              <Text className="text-[11px] text-muted-foreground">
                Showing all station states with live ticking timers
              </Text>
            </View>
            <AnimatedPressable
              onPress={() => setMockPreviewEnabled(false)}
              className="rounded-full bg-surface px-3 py-1 border border-border"
            >
              <Text className="text-xs font-semibold text-foreground">
                Exit
              </Text>
            </AnimatedPressable>
          </View>
        ) : null}

        {/* Shop Snapshot (Hero KPI Card) */}
        <View className="px-4 pt-4">
          <ShopKpiHeroCard
            kpis={kpis}
            sparklinePoints={sparklinePoints}
            onPressSales={() => router.push("/sales" as Href)}
          />
        </View>

        {/* PC Status Filter Bar */}
        <View className="mt-5">
          <View className="mb-2.5 flex-row items-center justify-between px-4">
            <Text className="text-base font-semibold text-foreground">
              Shop PCs ({filteredPcs.length})
            </Text>
            {pcsQuery.isFetching && !isRefreshing ? (
              <ActivityIndicator size="small" />
            ) : null}
          </View>

          {filterOptions.length > 1 ? (
            <FilterPillBar
              value={statusFilter}
              options={filterOptions}
              onChange={setStatusFilter}
              accessibilityLabel="Filter PCs by status"
            />
          ) : null}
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
            <View className="flex-row flex-wrap -mx-1.5">
              {filteredPcs.map((pc) => (
                <View key={pc.id} className="w-1/2 p-1.5">
                  <PcCard
                    pc={pc}
                    syncedAtMs={syncedAtMs}
                    nowMs={nowMs}
                    onPress={(selected) => setSelectedPcId(selected.id)}
                  />
                </View>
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
    </View>
  );
}

export default HomeScreen;
