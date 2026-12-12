import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import { Redirect, useRouter } from "expo-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaView } from "react-native-safe-area-context";
import { ownerApi } from "../lib/api-client";
import { useAuth } from "../lib/auth-context";
import { offlineGrantQueue, type OfflineGrantEntry } from "../lib/offline-store";
import {
  aggregateSalesSummary,
  aggregateUsageSummary,
  buildOfflineGrantSyncPayload,
  filterSalesEntries,
  formatDurationHours,
  formatSalesSourceLabel,
  formatSalesTargetLabel,
  getSalesDateRange,
  reconcileOfflineGrantSyncResult,
  type SalesPeriodPreset,
  type SalesSourceFilter,
} from "../lib/owner-screens-utils";
import { formatPeso } from "../lib/pc-dashboard-utils";
import { ownerQueryKeys } from "../lib/query-keys";

const PERIOD_OPTIONS: ReadonlyArray<{ key: SalesPeriodPreset; label: string }> = [
  { key: "today", label: "Today" },
  { key: "7d", label: "7 Days" },
  { key: "30d", label: "30 Days" },
];

const SOURCE_FILTERS: ReadonlyArray<{ key: SalesSourceFilter; label: string }> = [
  { key: "all", label: "All" },
  { key: "remote_owner", label: "Remote" },
  { key: "manual_cash", label: "Cash" },
  { key: "offline_code", label: "Offline" },
];

type LedgerTab = "sales" | "usage";

function formatShortTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function SalesAndUsageScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { status } = useAuth();
  const isAuthenticated = status === "authenticated";

  const [period, setPeriod] = useState<SalesPeriodPreset>("today");
  const [activeTab, setActiveTab] = useState<LedgerTab>("sales");
  const [sourceFilter, setSourceFilter] = useState<SalesSourceFilter>("all");
  const [pendingGrants, setPendingGrants] = useState<OfflineGrantEntry[]>([]);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const dateRange = useMemo(() => getSalesDateRange(period), [period]);

  const loadPendingGrants = useCallback(async () => {
    const unsynced = await offlineGrantQueue.listUnsynced();
    setPendingGrants(unsynced);
  }, []);

  useEffect(() => {
    if (!isAuthenticated) return;
    void loadPendingGrants();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void loadPendingGrants();
      }
    });
    return () => sub.remove();
  }, [isAuthenticated, loadPendingGrants]);

  const salesQuery = useQuery({
    queryKey: ownerQueryKeys.sales({ from: dateRange.from }),
    queryFn: () => ownerApi.getSales({ from: dateRange.from }),
    enabled: isAuthenticated,
  });

  const usageQuery = useQuery({
    queryKey: ownerQueryKeys.timeLogs({ from: dateRange.from }),
    queryFn: () => ownerApi.getUsage({ from: dateRange.from }),
    enabled: isAuthenticated,
  });

  const syncMutation = useMutation({
    mutationFn: async () => {
      const unsynced = await offlineGrantQueue.listUnsynced();
      const payload = buildOfflineGrantSyncPayload(unsynced);
      if (payload.length === 0) {
        return {
          syncedKeys: [] as string[],
          summaryMessage: "No pending offline grants to sync.",
        };
      }
      const response = await ownerApi.syncOfflineGrants(payload);
      const reconciled = reconcileOfflineGrantSyncResult(payload, response);
      await offlineGrantQueue.markSynced(reconciled.syncedKeys);
      await offlineGrantQueue.clearSynced();
      return reconciled;
    },
    onSuccess: async (result) => {
      setSyncError(null);
      setSyncNotice(result.summaryMessage);
      await loadPendingGrants();
      await queryClient.invalidateQueries({ queryKey: ownerQueryKeys.sales() });
    },
    onError: (err) => {
      setSyncNotice(null);
      setSyncError(
        err instanceof Error
          ? err.message
          : "Could not sync offline grants. Try again when online.",
      );
    },
  });

  const salesSummary = useMemo(
    () => aggregateSalesSummary(salesQuery.data?.entries ?? []),
    [salesQuery.data?.entries],
  );

  const usageSummary = useMemo(
    () => aggregateUsageSummary(usageQuery.data?.entries ?? []),
    [usageQuery.data?.entries],
  );

  const filteredSales = useMemo(
    () => filterSalesEntries(salesQuery.data?.entries ?? [], sourceFilter),
    [salesQuery.data?.entries, sourceFilter],
  );

  const pendingTotalPesos = useMemo(
    () => pendingGrants.reduce((sum, item) => sum + item.amount_pesos, 0),
    [pendingGrants],
  );

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([
        salesQuery.refetch(),
        usageQuery.refetch(),
        loadPendingGrants(),
      ]);
    } finally {
      setIsRefreshing(false);
    }
  }, [salesQuery, usageQuery, loadPendingGrants]);

  if (status === "unauthenticated") {
    return <Redirect href="/login" />;
  }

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
              Sales &amp; Usage
            </Text>
            <Text className="text-xs text-muted-foreground">
              Cash Ledger &amp; PC Time Logs
            </Text>
          </View>
        </View>
      </View>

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
        {/* Offline Cash Grant Queue Sync Banner */}
        {pendingGrants.length > 0 ? (
          <View className="mb-4 rounded-card border border-border bg-surface p-4">
            <View className="flex-row items-center justify-between gap-2">
              <Text className="text-sm font-bold text-foreground">
                Pending Offline Cash Grants
              </Text>
              <View className="rounded-full bg-warning px-2.5 py-0.5">
                <Text className="text-xs font-semibold font-mono tabular-nums text-warning-foreground">
                  {pendingGrants.length} queued
                </Text>
              </View>
            </View>
            <Text className="mt-1 text-xs text-muted-foreground">
              Total queued:{" "}
              <Text className="font-mono tabular-nums font-semibold text-foreground">
                {formatPeso(pendingTotalPesos)}
              </Text>{" "}
              waiting to upload to your shop ledger.
            </Text>

            <Pressable
              onPress={() => syncMutation.mutate()}
              disabled={syncMutation.isPending}
              className="mt-3 min-h-[44px] flex-row items-center justify-center gap-2 rounded-input bg-primary px-4"
            >
              {syncMutation.isPending ? (
                <ActivityIndicator size="small" color="#ffffff" />
              ) : null}
              <Text className="text-xs font-semibold text-primary-foreground">
                {syncMutation.isPending
                  ? "Syncing Offline Grants..."
                  : "Sync Offline Grants"}
              </Text>
            </Pressable>
          </View>
        ) : null}

        {syncNotice ? (
          <View className="mb-3 rounded-input bg-success p-3">
            <Text className="text-xs font-semibold text-success-foreground">
              {syncNotice}
            </Text>
          </View>
        ) : null}

        {syncError ? (
          <View className="mb-3 rounded-input bg-destructive p-3">
            <Text className="text-xs font-semibold text-destructive-foreground">
              {syncError}
            </Text>
          </View>
        ) : null}

        {/* Period Selector */}
        <View className="flex-row gap-2">
          {PERIOD_OPTIONS.map((opt) => {
            const active = period === opt.key;
            return (
              <Pressable
                key={opt.key}
                onPress={() => setPeriod(opt.key)}
                className={`flex-1 min-h-[40px] items-center justify-center rounded-input px-3 ${
                  active ? "bg-primary" : "border border-border bg-surface"
                }`}
              >
                <Text
                  className={`text-xs font-semibold ${
                    active ? "text-primary-foreground" : "text-foreground"
                  }`}
                >
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Summary Cards */}
        <View className="mt-4 flex-row gap-2.5">
          <View className="flex-1 rounded-card border border-border bg-surface p-3.5">
            <Text className="text-xs text-muted-foreground">Revenue</Text>
            <Text
              numberOfLines={1}
              className="mt-1 text-lg font-bold font-mono tabular-nums text-foreground"
            >
              {formatPeso(salesSummary.totalPesos)}
            </Text>
          </View>

          <View className="flex-1 rounded-card border border-border bg-surface p-3.5">
            <Text className="text-xs text-muted-foreground">Hours Granted</Text>
            <Text className="mt-1 text-lg font-bold font-mono tabular-nums text-foreground">
              {formatDurationHours(salesSummary.totalMinutes)}
            </Text>
          </View>

          <View className="flex-1 rounded-card border border-border bg-surface p-3.5">
            <Text className="text-xs text-muted-foreground">Transactions</Text>
            <Text className="mt-1 text-lg font-bold font-mono tabular-nums text-foreground">
              {salesSummary.transactionCount}
            </Text>
          </View>
        </View>

        {/* Clear Separation: Cash Sales vs Time Usage Tabs */}
        <View className="mt-5 flex-row rounded-input border border-border bg-surface p-1">
          <Pressable
            onPress={() => setActiveTab("sales")}
            className={`flex-1 min-h-[40px] items-center justify-center rounded-input ${
              activeTab === "sales" ? "bg-primary" : ""
            }`}
          >
            <Text
              className={`text-xs font-semibold ${
                activeTab === "sales"
                  ? "text-primary-foreground"
                  : "text-muted-foreground"
              }`}
            >
              Cash Sales ({salesSummary.transactionCount})
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setActiveTab("usage")}
            className={`flex-1 min-h-[40px] items-center justify-center rounded-input ${
              activeTab === "usage" ? "bg-primary" : ""
            }`}
          >
            <Text
              className={`text-xs font-semibold ${
                activeTab === "usage"
                  ? "text-primary-foreground"
                  : "text-muted-foreground"
              }`}
            >
              Time Usage ({usageSummary.totalHours}h)
            </Text>
          </Pressable>
        </View>

        {/* Cash Sales Tab */}
        {activeTab === "sales" ? (
          <View className="mt-3">
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerClassName="gap-2 pb-2"
            >
              {SOURCE_FILTERS.map((sf) => {
                const active = sourceFilter === sf.key;
                return (
                  <Pressable
                    key={sf.key}
                    onPress={() => setSourceFilter(sf.key)}
                    className={`min-h-[34px] items-center justify-center rounded-input px-3 ${
                      active ? "bg-primary" : "border border-border bg-surface"
                    }`}
                  >
                    <Text
                      className={`text-xs font-semibold ${
                        active ? "text-primary-foreground" : "text-foreground"
                      }`}
                    >
                      {sf.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {salesQuery.isPending ? (
              <View className="mt-8 items-center">
                <ActivityIndicator size="large" />
              </View>
            ) : filteredSales.length === 0 ? (
              <View className="mt-2 items-center rounded-card border border-border bg-surface p-6">
                <Text className="text-sm font-semibold text-foreground">
                  No sales recorded
                </Text>
                <Text className="mt-1 text-xs text-muted-foreground">
                  Transactions for this period will appear here.
                </Text>
              </View>
            ) : (
              <View className="mt-2 gap-2.5">
                {filteredSales.map((entry) => (
                  <View
                    key={entry.id}
                    className="rounded-card border border-border bg-surface p-3.5"
                  >
                    <View className="flex-row items-center justify-between">
                      <Text className="text-base font-bold font-mono tabular-nums text-foreground">
                        {formatPeso(entry.amount_pesos)}
                      </Text>
                      <View className="rounded-full bg-muted px-2.5 py-0.5">
                        <Text className="text-[11px] font-semibold text-foreground">
                          {formatSalesSourceLabel(entry.source)}
                        </Text>
                      </View>
                    </View>
                    <View className="mt-1 flex-row items-center justify-between">
                      <Text className="text-xs text-muted-foreground">
                        {formatSalesTargetLabel(entry.target_type)} •{" "}
                        <Text className="font-mono tabular-nums text-foreground">
                          +{entry.minutes_granted}m
                        </Text>
                      </Text>
                      <Text className="text-[11px] text-muted-foreground">
                        {formatShortTimestamp(entry.created_at)}
                      </Text>
                    </View>
                  </View>
                ))}
              </View>
            )}
          </View>
        ) : null}

        {/* Time Usage Tab */}
        {activeTab === "usage" ? (
          <View className="mt-3">
            {usageQuery.isPending ? (
              <View className="mt-8 items-center">
                <ActivityIndicator size="large" />
              </View>
            ) : (usageQuery.data?.entries.length ?? 0) === 0 ? (
              <View className="mt-2 items-center rounded-card border border-border bg-surface p-6">
                <Text className="text-sm font-semibold text-foreground">
                  No usage logs recorded
                </Text>
                <Text className="mt-1 text-xs text-muted-foreground">
                  Completed PC sessions for this period will appear here.
                </Text>
              </View>
            ) : (
              <View className="mt-2 gap-2.5">
                {(usageQuery.data?.entries ?? []).map((log) => (
                  <View
                    key={log.id}
                    className="rounded-card border border-border bg-surface p-3.5"
                  >
                    <View className="flex-row items-center justify-between">
                      <Text className="text-sm font-bold text-foreground capitalize">
                        {log.session_type} Session
                      </Text>
                      <Text className="text-sm font-bold font-mono tabular-nums text-foreground">
                        {Math.max(1, Math.round(log.seconds_consumed / 60))} min
                      </Text>
                    </View>
                    <Text className="mt-1 text-[11px] text-muted-foreground">
                      {formatShortTimestamp(log.started_at)} →{" "}
                      {formatShortTimestamp(log.ended_at)}
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}
