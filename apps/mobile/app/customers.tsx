import { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { Redirect, useRouter } from "expo-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaView } from "react-native-safe-area-context";
import type { CustomerAccountDto, RatePreset } from "@pisolite/shared";
import { KeyboardAwareModalContainer } from "../components/keyboard-surfaces";
import { ownerApi } from "../lib/api-client";
import { useAuth } from "../lib/auth-context";
import {
  filterCustomerAccounts,
  formatBalanceMinutes,
  validateNewAccountInput,
  validateTopupInput,
  type AccountStatusFilter,
} from "../lib/owner-screens-utils";
import { formatPeso } from "../lib/pc-dashboard-utils";
import { ownerQueryKeys } from "../lib/query-keys";

const STATUS_FILTERS: ReadonlyArray<{ key: AccountStatusFilter; label: string }> = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "banned", label: "Banned" },
];

export default function CustomersScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { status, shop } = useAuth();
  const isAuthenticated = status === "authenticated";

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<AccountStatusFilter>("all");
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Create Account modal state
  const [createVisible, setCreateVisible] = useState(false);
  const [newUsername, setNewUsername] = useState("");
  const [newPin, setNewPin] = useState("");
  const [newInitialMinutes, setNewInitialMinutes] = useState("");
  const [newInitialPesos, setNewInitialPesos] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);

  // Top-Up modal state
  const [topupAccountTarget, setTopupAccountTarget] =
    useState<CustomerAccountDto | null>(null);
  const [topupMinutes, setTopupMinutes] = useState("60");
  const [topupPesos, setTopupPesos] = useState("20");
  const [topupError, setTopupError] = useState<string | null>(null);

  const accountsQuery = useQuery({
    queryKey: ownerQueryKeys.accounts(),
    queryFn: () => ownerApi.getAccounts(),
    enabled: isAuthenticated,
  });

  const ratePresets: RatePreset[] = shop?.rate_presets ?? [];

  const filteredAccounts = useMemo(
    () =>
      filterCustomerAccounts(
        accountsQuery.data?.accounts ?? [],
        searchQuery,
        statusFilter,
      ),
    [accountsQuery.data?.accounts, searchQuery, statusFilter],
  );

  const createMutation = useMutation({
    mutationFn: async () => {
      const validated = validateNewAccountInput({
        username: newUsername,
        pin: newPin,
        initialMinutesText: newInitialMinutes,
        amountPesosText: newInitialPesos,
      });
      if (!validated.valid) {
        throw new Error(validated.error ?? "Invalid account details.");
      }
      return ownerApi.createAccount({
        username: validated.username,
        pin: validated.pin,
        ...(validated.initial_minutes !== undefined
          ? {
              initial_minutes: validated.initial_minutes,
              amount_pesos: validated.amount_pesos ?? 0,
            }
          : {}),
      });
    },
    onSuccess: async () => {
      setCreateVisible(false);
      setNewUsername("");
      setNewPin("");
      setNewInitialMinutes("");
      setNewInitialPesos("");
      setCreateError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ownerQueryKeys.accounts() }),
        queryClient.invalidateQueries({ queryKey: ownerQueryKeys.sales() }),
      ]);
    },
    onError: (err) => {
      setCreateError(
        err instanceof Error ? err.message : "Could not create customer account.",
      );
    },
  });

  const topupMutation = useMutation({
    mutationFn: async () => {
      if (!topupAccountTarget) {
        throw new Error("No customer selected.");
      }
      const validated = validateTopupInput(topupMinutes, topupPesos);
      if (!validated.valid) {
        throw new Error(validated.error ?? "Invalid top-up values.");
      }
      return ownerApi.topupAccount(topupAccountTarget.id, {
        minutes: validated.minutes,
        amount_pesos: validated.amount_pesos,
      });
    },
    onSuccess: async () => {
      setTopupAccountTarget(null);
      setTopupError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ownerQueryKeys.accounts() }),
        queryClient.invalidateQueries({ queryKey: ownerQueryKeys.sales() }),
      ]);
    },
    onError: (err) => {
      setTopupError(
        err instanceof Error ? err.message : "Could not top up account.",
      );
    },
  });

  const toggleStatusMutation = useMutation({
    mutationFn: async (account: CustomerAccountDto) => {
      if (account.status === "banned") {
        return ownerApi.unbanAccount(account.id);
      }
      return ownerApi.banAccount(account.id, "Banned by shop owner");
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ownerQueryKeys.accounts() });
    },
    onError: (err) => {
      Alert.alert(
        "Action Failed",
        err instanceof Error ? err.message : "Could not update account status.",
      );
    },
  });

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await accountsQuery.refetch();
    } finally {
      setIsRefreshing(false);
    }
  }, [accountsQuery]);

  const openTopupModal = useCallback(
    (account: CustomerAccountDto) => {
      setTopupAccountTarget(account);
      setTopupError(null);
      const firstPreset = ratePresets[0];
      if (firstPreset) {
        setTopupMinutes(String(firstPreset.minutes));
        setTopupPesos(String(firstPreset.amount_pesos));
      } else {
        setTopupMinutes("60");
        setTopupPesos("20");
      }
    },
    [ratePresets],
  );

  const confirmToggleBan = useCallback(
    (account: CustomerAccountDto) => {
      const nextAction = account.status === "banned" ? "Unban" : "Ban";
      Alert.alert(
        `${nextAction} ${account.username}?`,
        account.status === "banned"
          ? "This customer will be able to log in to shop PCs again."
          : "This customer will be blocked from logging in to shop PCs.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: nextAction,
            style: account.status === "banned" ? "default" : "destructive",
            onPress: () => toggleStatusMutation.mutate(account),
          },
        ],
      );
    },
    [toggleStatusMutation],
  );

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
              Customer Accounts
            </Text>
            <Text className="text-xs text-muted-foreground font-mono tabular-nums">
              {accountsQuery.data?.accounts.length ?? 0} total members
            </Text>
          </View>
        </View>

        <Pressable
          onPress={() => {
            setCreateError(null);
            setCreateVisible(true);
          }}
          className="min-h-[40px] items-center justify-center rounded-input bg-primary px-3.5"
        >
          <Text className="text-xs font-semibold text-primary-foreground">
            + New
          </Text>
        </Pressable>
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
        {/* Search & Status Filters */}
        <TextInput
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="Search by username or active PC..."
          autoCapitalize="none"
          autoCorrect={false}
          className="min-h-[44px] rounded-input border border-border bg-surface px-3.5 text-sm text-foreground focus:border-primary"
        />

        <View className="mt-3 flex-row gap-2">
          {STATUS_FILTERS.map((item) => {
            const active = statusFilter === item.key;
            return (
              <Pressable
                key={item.key}
                onPress={() => setStatusFilter(item.key)}
                className={`min-h-[36px] items-center justify-center rounded-input px-3.5 py-1.5 ${
                  active
                    ? "bg-primary"
                    : "border border-border bg-surface"
                }`}
              >
                <Text
                  className={`text-xs font-semibold ${
                    active ? "text-primary-foreground" : "text-foreground"
                  }`}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Loading / Error / Empty */}
        {accountsQuery.isPending ? (
          <View className="mt-10 items-center">
            <ActivityIndicator size="large" />
            <Text className="mt-3 text-xs text-muted-foreground">
              Loading customer accounts...
            </Text>
          </View>
        ) : null}

        {accountsQuery.isError ? (
          <View className="mt-4 rounded-card border border-border bg-surface p-4">
            <Text className="text-sm font-semibold text-destructive">
              Could not load accounts
            </Text>
            <Text className="mt-1 text-xs text-muted-foreground">
              {accountsQuery.error instanceof Error
                ? accountsQuery.error.message
                : "Please check your connection and try again."}
            </Text>
            <Pressable
              onPress={() => void accountsQuery.refetch()}
              className="mt-3 min-h-[44px] items-center justify-center rounded-input bg-primary px-4"
            >
              <Text className="text-xs font-semibold text-primary-foreground">
                Retry
              </Text>
            </Pressable>
          </View>
        ) : null}

        {!accountsQuery.isPending &&
        !accountsQuery.isError &&
        filteredAccounts.length === 0 ? (
          <View className="mt-4 items-center rounded-card border border-border bg-surface p-6">
            <Text className="text-sm font-semibold text-foreground">
              No customer accounts found
            </Text>
            <Text className="mt-1 text-center text-xs text-muted-foreground">
              {searchQuery.trim()
                ? "Try a different search term or clear filters."
                : "Tap + New to register a member account."}
            </Text>
          </View>
        ) : null}

        {/* Accounts List */}
        {filteredAccounts.length > 0 ? (
          <View className="mt-4 gap-3">
            {filteredAccounts.map((account) => {
              const isBanned = account.status === "banned";
              return (
                <View
                  key={account.id}
                  className="rounded-card border border-border bg-surface p-4"
                >
                  <View className="flex-row items-start justify-between gap-2">
                    <View className="flex-1">
                      <View className="flex-row items-center gap-2">
                        <Text className="text-base font-bold text-foreground">
                          {account.username}
                        </Text>
                        {account.active_pc_label ? (
                          <View className="rounded-full bg-info px-2 py-0.5">
                            <Text className="text-[11px] font-semibold font-mono text-info-foreground">
                              {account.active_pc_label}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                      <Text className="mt-1 text-xs text-muted-foreground">
                        Remaining Balance:{" "}
                        <Text className="font-mono tabular-nums font-semibold text-foreground">
                          {formatBalanceMinutes(account.balance_seconds)}
                        </Text>
                      </Text>
                    </View>

                    <View
                      className={`rounded-full px-2.5 py-1 ${
                        isBanned ? "bg-destructive" : "bg-success"
                      }`}
                    >
                      <Text
                        className={`text-xs font-semibold ${
                          isBanned
                            ? "text-destructive-foreground"
                            : "text-success-foreground"
                        }`}
                      >
                        {isBanned ? "Banned" : "Active"}
                      </Text>
                    </View>
                  </View>

                  <View className="mt-3 flex-row gap-2">
                    <Pressable
                      onPress={() => openTopupModal(account)}
                      disabled={isBanned}
                      className={`flex-1 min-h-[44px] items-center justify-center rounded-input px-3 ${
                        isBanned ? "bg-muted" : "bg-primary"
                      }`}
                    >
                      <Text
                        className={`text-xs font-semibold ${
                          isBanned
                            ? "text-muted-foreground"
                            : "text-primary-foreground"
                        }`}
                      >
                        Top Up Balance
                      </Text>
                    </Pressable>

                    <Pressable
                      onPress={() => confirmToggleBan(account)}
                      disabled={toggleStatusMutation.isPending}
                      className="min-h-[44px] items-center justify-center rounded-input border border-border bg-background px-4"
                    >
                      <Text
                        className={`text-xs font-semibold ${
                          isBanned ? "text-foreground" : "text-destructive"
                        }`}
                      >
                        {isBanned ? "Unban" : "Ban"}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              );
            })}
          </View>
        ) : null}
      </ScrollView>

      {/* Create Customer Account Modal */}
      <KeyboardAwareModalContainer
        visible={createVisible}
        onRequestClose={() => setCreateVisible(false)}
        header={
          <View className="flex-row items-center justify-between">
            <Text className="text-lg font-bold tracking-tight text-foreground">
              New Customer Account
            </Text>
            <Pressable
              onPress={() => setCreateVisible(false)}
              className="rounded-input border border-border px-2.5 py-1"
            >
              <Text className="text-xs font-semibold text-muted-foreground">
                Close
              </Text>
            </Pressable>
          </View>
        }
      >
        <View className="gap-3">
          {createError ? (
            <View className="rounded-input bg-destructive p-3">
              <Text className="text-xs font-medium text-destructive-foreground">
                {createError}
              </Text>
            </View>
          ) : null}

          <View>
            <Text className="mb-1 text-xs font-semibold text-foreground">
              Username
            </Text>
            <TextInput
              value={newUsername}
              onChangeText={setNewUsername}
              placeholder="e.g. juan_gamer"
              autoCapitalize="none"
              autoCorrect={false}
              className="min-h-[44px] rounded-input border border-border bg-background px-3.5 text-sm text-foreground focus:border-primary"
            />
          </View>

          <View>
            <Text className="mb-1 text-xs font-semibold text-foreground">
              PIN (4–8 digits)
            </Text>
            <TextInput
              value={newPin}
              onChangeText={setNewPin}
              placeholder="1234"
              keyboardType="number-pad"
              secureTextEntry
              maxLength={8}
              className="min-h-[44px] rounded-input border border-border bg-background px-3.5 font-mono text-sm text-foreground focus:border-primary"
            />
          </View>

          <View className="flex-row gap-2.5">
            <View className="flex-1">
              <Text className="mb-1 text-xs font-semibold text-foreground">
                Initial Mins (Optional)
              </Text>
              <TextInput
                value={newInitialMinutes}
                onChangeText={setNewInitialMinutes}
                placeholder="60"
                keyboardType="number-pad"
                className="min-h-[44px] rounded-input border border-border bg-background px-3.5 font-mono text-sm text-foreground focus:border-primary"
              />
            </View>

            <View className="flex-1">
              <Text className="mb-1 text-xs font-semibold text-foreground">
                PHP Amount
              </Text>
              <TextInput
                value={newInitialPesos}
                onChangeText={setNewInitialPesos}
                placeholder="20"
                keyboardType="number-pad"
                className="min-h-[44px] rounded-input border border-border bg-background px-3.5 font-mono text-sm text-foreground focus:border-primary"
              />
            </View>
          </View>

          {ratePresets.length > 0 ? (
            <View>
              <Text className="mb-1.5 text-xs text-muted-foreground">
                Quick Initial Top-Up Presets
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {ratePresets.map((preset) => (
                  <Pressable
                    key={preset.id}
                    onPress={() => {
                      setNewInitialMinutes(String(preset.minutes));
                      setNewInitialPesos(String(preset.amount_pesos));
                    }}
                    className="min-h-[36px] items-center justify-center rounded-input border border-border bg-background px-3 py-1.5"
                  >
                    <Text className="text-xs font-medium text-foreground">
                      {preset.label} ({formatPeso(preset.amount_pesos)})
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}

          <Pressable
            onPress={() => {
              setCreateError(null);
              createMutation.mutate();
            }}
            disabled={createMutation.isPending}
            className="mt-2 min-h-[44px] flex-row items-center justify-center gap-2 rounded-input bg-primary px-4"
          >
            {createMutation.isPending ? (
              <ActivityIndicator size="small" color="#ffffff" />
            ) : null}
            <Text className="text-sm font-semibold text-primary-foreground">
              {createMutation.isPending ? "Creating..." : "Create Account"}
            </Text>
          </Pressable>
        </View>
      </KeyboardAwareModalContainer>

      {/* Top-Up Balance Modal */}
      <KeyboardAwareModalContainer
        visible={topupAccountTarget !== null}
        onRequestClose={() => setTopupAccountTarget(null)}
        header={
          <View className="flex-row items-center justify-between">
            <View>
              <Text className="text-lg font-bold tracking-tight text-foreground">
                Top Up Balance
              </Text>
              {topupAccountTarget ? (
                <Text className="text-xs text-muted-foreground">
                  {topupAccountTarget.username} • Current:{" "}
                  <Text className="font-mono tabular-nums">
                    {formatBalanceMinutes(topupAccountTarget.balance_seconds)}
                  </Text>
                </Text>
              ) : null}
            </View>
            <Pressable
              onPress={() => setTopupAccountTarget(null)}
              className="rounded-input border border-border px-2.5 py-1"
            >
              <Text className="text-xs font-semibold text-muted-foreground">
                Close
              </Text>
            </Pressable>
          </View>
        }
      >
        <View className="gap-3">
          {topupError ? (
            <View className="rounded-input bg-destructive p-3">
              <Text className="text-xs font-medium text-destructive-foreground">
                {topupError}
              </Text>
            </View>
          ) : null}

          {ratePresets.length > 0 ? (
            <View>
              <Text className="mb-1.5 text-xs font-semibold text-foreground">
                Quick Presets
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {ratePresets.map((preset) => (
                  <Pressable
                    key={preset.id}
                    onPress={() => {
                      setTopupMinutes(String(preset.minutes));
                      setTopupPesos(String(preset.amount_pesos));
                    }}
                    className="min-h-[44px] items-center justify-center rounded-input border border-border bg-background px-3.5 py-2"
                  >
                    <Text className="text-xs font-semibold text-foreground">
                      {preset.label}
                    </Text>
                    <Text className="text-[11px] font-mono tabular-nums text-muted-foreground">
                      {formatPeso(preset.amount_pesos)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}

          <View className="flex-row gap-2.5">
            <View className="flex-1">
              <Text className="mb-1 text-xs font-semibold text-foreground">
                Minutes to Add
              </Text>
              <TextInput
                value={topupMinutes}
                onChangeText={setTopupMinutes}
                keyboardType="number-pad"
                className="min-h-[44px] rounded-input border border-border bg-background px-3.5 font-mono text-sm text-foreground focus:border-primary"
              />
            </View>

            <View className="flex-1">
              <Text className="mb-1 text-xs font-semibold text-foreground">
                PHP Amount
              </Text>
              <TextInput
                value={topupPesos}
                onChangeText={setTopupPesos}
                keyboardType="number-pad"
                className="min-h-[44px] rounded-input border border-border bg-background px-3.5 font-mono text-sm text-foreground focus:border-primary"
              />
            </View>
          </View>

          <Pressable
            onPress={() => {
              setTopupError(null);
              topupMutation.mutate();
            }}
            disabled={topupMutation.isPending}
            className="mt-2 min-h-[44px] flex-row items-center justify-center gap-2 rounded-input bg-primary px-4"
          >
            {topupMutation.isPending ? (
              <ActivityIndicator size="small" color="#ffffff" />
            ) : null}
            <Text className="text-sm font-semibold text-primary-foreground">
              {topupMutation.isPending ? "Applying Top-Up..." : "Confirm Top-Up"}
            </Text>
          </Pressable>
        </View>
      </KeyboardAwareModalContainer>
    </SafeAreaView>
  );
}
