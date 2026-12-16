import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter, type Href } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "../lib/auth-context";
import {
  DEFAULT_OFFLINE_PRESETS,
  TOTP_WINDOW_MINUTES,
  computeOfflineChallengeResponse,
  createOfflineGrantDraft,
  formatSixDigitCode,
  getTotpSnapshot,
  normalizeChallengeInput,
  type OfflineRatePreset,
  type TotpSnapshot,
} from "../lib/offline-codes";
import { offlineGrantQueue } from "../lib/offline-store";

type GeneratorMode = "totp" | "challenge";

export default function OfflineCodeGeneratorScreen() {
  const router = useRouter();
  const { pcId: initialPcId } = useLocalSearchParams<{ pcId?: string }>();
  const { status, shop, offlineSecrets, hasCachedOfflineSecret } = useAuth();

  const [selectedPcId, setSelectedPcId] = useState<string>(
    initialPcId || offlineSecrets[0]?.pc_id || "",
  );
  const [mode, setMode] = useState<GeneratorMode>("totp");
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Challenge-Response state
  const [challengeInput, setChallengeInput] = useState("");
  const [challengeCode, setChallengeCode] = useState<string | null>(null);
  const [challengeError, setChallengeError] = useState<string | null>(null);

  // Offline Cash Grant Queue prompt state
  const [showGrantPrompt, setShowGrantPrompt] = useState(false);
  const [selectedMinutes, setSelectedMinutes] = useState<string>("60");
  const [selectedAmount, setSelectedAmount] = useState<string>("20");
  const [pendingCount, setPendingCount] = useState<number>(0);
  const [grantError, setGrantError] = useState<string | null>(null);
  const [grantSuccess, setGrantSuccess] = useState<string | null>(null);
  const [isQueueingGrant, setIsQueueingGrant] = useState(false);
  const grantLockRef = useRef(false);

  // Keep selectedPcId synced when offlineSecrets loads or route param changes
  useEffect(() => {
    if (
      initialPcId &&
      offlineSecrets.some((pc) => pc.pc_id === initialPcId)
    ) {
      setSelectedPcId(initialPcId);
      return;
    }
    if (!selectedPcId && offlineSecrets.length > 0) {
      setSelectedPcId(offlineSecrets[0]!.pc_id);
    }
  }, [initialPcId, offlineSecrets, selectedPcId]);

  const selectedPc = useMemo(
    () =>
      offlineSecrets.find((pc) => pc.pc_id === selectedPcId) ??
      offlineSecrets[0] ??
      null,
    [offlineSecrets, selectedPcId],
  );

  const presets: readonly OfflineRatePreset[] = useMemo(() => {
    if (shop?.rate_presets && shop.rate_presets.length > 0) {
      return shop.rate_presets.map((p) => ({
        label: p.label,
        minutes: p.minutes,
        amount_pesos: p.amount_pesos,
      }));
    }
    return DEFAULT_OFFLINE_PRESETS;
  }, [shop]);

  const loadPendingCount = useCallback(async () => {
    const unsynced = await offlineGrantQueue.listUnsynced();
    setPendingCount(unsynced.length);
  }, []);

  useEffect(() => {
    void loadPendingCount();
  }, [loadPendingCount]);

  // Wall-clock AppState-resilient timer (anchored to Date.now(), never drifts on background)
  useEffect(() => {
    const syncClock = () => setNowMs(Date.now());
    syncClock();

    const interval = setInterval(syncClock, 500);
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        syncClock();
      }
    });

    return () => {
      clearInterval(interval);
      sub.remove();
    };
  }, []);

  const totpSnapshot: TotpSnapshot | null = useMemo(() => {
    if (!selectedPc) return null;
    try {
      return getTotpSnapshot(selectedPc.offline_otp_secret, nowMs);
    } catch {
      return null;
    }
  }, [selectedPc, nowMs]);

  function handleSelectPreset(preset: OfflineRatePreset) {
    setSelectedMinutes(String(preset.minutes));
    setSelectedAmount(String(preset.amount_pesos));
    setGrantError(null);
    setGrantSuccess(null);
  }

  function handleComputeChallenge() {
    if (!selectedPc) return;
    setChallengeError(null);
    setGrantSuccess(null);

    try {
      const result = computeOfflineChallengeResponse(
        selectedPc.offline_otp_secret,
        challengeInput,
      );
      setChallengeInput(result.normalizedChallenge);
      setChallengeCode(result.code);
      setShowGrantPrompt(true);
    } catch (err) {
      setChallengeCode(null);
      setChallengeError(
        err instanceof Error ? err.message : "Invalid challenge code.",
      );
    }
  }

  async function handleQueueOfflineGrant() {
    if (!selectedPc || grantLockRef.current || isQueueingGrant) {
      return;
    }

    grantLockRef.current = true;
    setIsQueueingGrant(true);
    setGrantError(null);
    setGrantSuccess(null);

    try {
      const minutes = Number(selectedMinutes);
      const amountPesos = Number(selectedAmount);
      const draft = createOfflineGrantDraft({
        pcId: selectedPc.pc_id,
        minutes,
        amountPesos,
      });

      await offlineGrantQueue.enqueue(draft);
      await loadPendingCount();
      setGrantSuccess(
        `Queued ${draft.minutes_granted}m (₱${draft.amount_pesos}) for ${selectedPc.label}. Will sync when online.`,
      );
      setShowGrantPrompt(false);
    } catch (err) {
      setGrantError(
        err instanceof Error ? err.message : "Failed to queue offline cash grant.",
      );
    } finally {
      grantLockRef.current = false;
      setIsQueueingGrant(false);
    }
  }

  if (!hasCachedOfflineSecret || !selectedPc) {
    return (
      <SafeAreaView className="flex-1 bg-background px-5 py-6 justify-center">
        <View className="rounded-card border border-border bg-surface p-6">
          <Text className="text-xl font-bold tracking-tight text-foreground">
            No Cached Offline Secrets
          </Text>
          <Text className="mt-2 text-sm leading-relaxed text-muted-foreground">
            Sign in online at least once after linking your PCs so this phone
            can cache their offline unlock secrets.
          </Text>
          <Pressable
            onPress={() =>
              router.replace(
                (status === "authenticated" ? "/" : "/login") as Href,
              )
            }
            className="mt-5 min-h-[44px] items-center justify-center rounded-input bg-primary px-4 py-3"
          >
            <Text className="text-sm font-semibold text-primary-foreground">
              {status === "authenticated" ? "Back to Dashboard" : "Back to Sign In"}
            </Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  const progressRatio = totpSnapshot
    ? totpSnapshot.secondsRemaining / totpSnapshot.periodSeconds
    : 0;

  return (
    <SafeAreaView className="flex-1 bg-background">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: 32 }}
          className="flex-1 px-5 py-4"
        >
          {/* Header */}
          <View className="flex-row items-center justify-between">
            <View className="flex-1 pr-3">
              <Text className="text-2xl font-bold tracking-tight text-foreground">
                Offline Code Generator
              </Text>
              <Text className="mt-0.5 text-xs text-muted-foreground">
                Pure offline mode · No internet required
              </Text>
            </View>
            <Pressable
              onPress={() =>
                router.canGoBack()
                  ? router.back()
                  : router.replace(
                      (status === "authenticated" ? "/" : "/login") as Href,
                    )
              }
              className="min-h-[44px] justify-center rounded-input border border-border bg-surface px-3.5 py-2"
            >
              <Text className="text-xs font-medium text-foreground">Back</Text>
            </Pressable>
          </View>

          {/* Pending Queue Status Pill */}
          <View className="mt-4 flex-row items-center justify-between rounded-input border border-border bg-surface px-4 py-3">
            <Text className="text-xs font-medium text-muted-foreground">
              Pending Offline Cash Grants
            </Text>
            <View
              className={`rounded-full px-2.5 py-0.5 ${
                pendingCount > 0 ? "bg-warning" : "bg-muted"
              }`}
            >
              <Text
                className={`text-xs font-semibold font-mono tabular-nums ${
                  pendingCount > 0
                    ? "text-warning-foreground"
                    : "text-muted-foreground"
                }`}
              >
                {pendingCount} queued
              </Text>
            </View>
          </View>

          {/* PC Selector */}
          <View className="mt-5">
            <Text className="text-xs font-medium text-muted-foreground">
              Select PC
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              className="mt-2"
            >
              <View className="flex-row gap-2">
                {offlineSecrets.map((pc) => {
                  const active = pc.pc_id === selectedPc.pc_id;
                  return (
                    <Pressable
                      key={pc.pc_id}
                      onPress={() => {
                        setSelectedPcId(pc.pc_id);
                        setChallengeCode(null);
                        setChallengeError(null);
                        setGrantSuccess(null);
                      }}
                      className={`min-h-[44px] items-center justify-center rounded-input border px-4 py-2 ${
                        active
                          ? "border-border bg-primary"
                          : "border-border bg-surface"
                      }`}
                    >
                      <Text
                        className={`text-sm font-semibold font-mono tabular-nums ${
                          active
                            ? "text-primary-foreground"
                            : "text-foreground"
                        }`}
                      >
                        {pc.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>
          </View>

          {/* Mode Toggle */}
          <View className="mt-5 flex-row rounded-input border border-border bg-muted p-1">
            <Pressable
              onPress={() => setMode("totp")}
              className={`min-h-[44px] flex-1 items-center justify-center rounded-input px-3 py-2 ${
                mode === "totp" ? "bg-surface" : ""
              }`}
            >
              <Text
                className={`text-xs font-semibold ${
                  mode === "totp" ? "text-foreground" : "text-muted-foreground"
                }`}
              >
                6-Digit TOTP
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setMode("challenge")}
              className={`min-h-[44px] flex-1 items-center justify-center rounded-input px-3 py-2 ${
                mode === "challenge" ? "bg-surface" : ""
              }`}
            >
              <Text
                className={`text-xs font-semibold ${
                  mode === "challenge"
                    ? "text-foreground"
                    : "text-muted-foreground"
                }`}
              >
                Challenge-Response
              </Text>
            </Pressable>
          </View>

          {/* Generator Card */}
          {mode === "totp" ? (
            <View className="mt-5 rounded-card border border-border bg-surface p-5">
              <View className="flex-row items-center justify-between">
                <Text className="text-sm font-semibold text-foreground">
                  Live TOTP for{" "}
                  <Text className="font-mono tabular-nums">
                    {selectedPc.label}
                  </Text>
                </Text>
                <View className="rounded-full bg-muted px-2.5 py-0.5">
                  <Text className="text-xs font-mono tabular-nums text-muted-foreground">
                    {totpSnapshot ? `${totpSnapshot.secondsRemaining}s` : "--"}
                  </Text>
                </View>
              </View>

              <View className="mt-5 items-center rounded-input bg-muted py-6">
                <Text className="text-4xl font-bold font-mono tabular-nums tracking-widest text-foreground">
                  {totpSnapshot
                    ? formatSixDigitCode(totpSnapshot.code)
                    : "--- ---"}
                </Text>
                <Text className="mt-2 text-xs text-muted-foreground">
                  Valid within ±{TOTP_WINDOW_MINUTES} min clock drift
                </Text>
              </View>

              {/* Wall-clock progress bar */}
              <View className="mt-4 h-2 w-full overflow-hidden rounded-full bg-muted">
                <View
                  style={{ width: `${Math.max(0, Math.min(100, progressRatio * 100))}%` }}
                  className="h-full rounded-full bg-primary"
                />
              </View>

              <Pressable
                onPress={() => {
                  setShowGrantPrompt(true);
                  setGrantSuccess(null);
                  setGrantError(null);
                }}
                className="mt-5 min-h-[44px] items-center justify-center rounded-input bg-primary px-4 py-3"
              >
                <Text className="text-sm font-semibold text-primary-foreground">
                  Log Offline Cash Grant
                </Text>
              </Pressable>
            </View>
          ) : (
            <View className="mt-5 rounded-card border border-border bg-surface p-5">
              <Text className="text-sm font-semibold text-foreground">
                Challenge-Response for{" "}
                <Text className="font-mono tabular-nums">
                  {selectedPc.label}
                </Text>
              </Text>
              <Text className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Use this when the PC CMOS clock is wrong. Enter the 4-character
                challenge shown on the PC lockscreen.
              </Text>

              <Text className="mt-4 text-xs font-medium text-muted-foreground">
                PC Challenge Code
              </Text>
              <TextInput
                value={challengeInput}
                onChangeText={(text) => {
                  setChallengeInput(normalizeChallengeInput(text));
                  if (challengeError) setChallengeError(null);
                }}
                placeholder="e.g. 7K4M"
                autoCapitalize="characters"
                autoCorrect={false}
                maxLength={12}
                className="mt-1.5 min-h-[44px] rounded-input border border-border bg-background px-3.5 py-2.5 text-lg font-mono tabular-nums tracking-widest text-foreground"
              />

              <Text className="mt-4 text-xs font-medium text-muted-foreground">
                Duration / Rate Preset
              </Text>
              <View className="mt-2 flex-row flex-wrap gap-2">
                {presets.map((preset) => {
                  const isSelected =
                    selectedMinutes === String(preset.minutes) &&
                    selectedAmount === String(preset.amount_pesos);
                  return (
                    <Pressable
                      key={`${preset.label}-${preset.minutes}`}
                      onPress={() => handleSelectPreset(preset)}
                      className={`min-h-[44px] items-center justify-center rounded-input border px-3.5 py-2 ${
                        isSelected
                          ? "border-border bg-primary"
                          : "border-border bg-muted"
                      }`}
                    >
                      <Text
                        className={`text-xs font-semibold font-mono tabular-nums ${
                          isSelected
                            ? "text-primary-foreground"
                            : "text-foreground"
                        }`}
                      >
                        {preset.label} · ₱{preset.amount_pesos}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {challengeError ? (
                <View className="mt-3 rounded-input bg-destructive px-3.5 py-2.5">
                  <Text className="text-xs font-medium text-destructive-foreground">
                    {challengeError}
                  </Text>
                </View>
              ) : null}

              <Pressable
                onPress={handleComputeChallenge}
                className="mt-4 min-h-[44px] items-center justify-center rounded-input bg-primary px-4 py-3"
              >
                <Text className="text-sm font-semibold text-primary-foreground">
                  Generate Response Code
                </Text>
              </Pressable>

              {challengeCode ? (
                <View className="mt-4 items-center rounded-input bg-muted py-5">
                  <Text className="text-xs text-muted-foreground">
                    Enter this 6-digit response on {selectedPc.label}
                  </Text>
                  <Text className="mt-1 text-4xl font-bold font-mono tabular-nums tracking-widest text-foreground">
                    {formatSixDigitCode(challengeCode)}
                  </Text>
                </View>
              ) : null}
            </View>
          )}

          {grantSuccess ? (
            <View className="mt-4 rounded-input bg-success px-4 py-3">
              <Text className="text-xs font-medium text-success-foreground">
                {grantSuccess}
              </Text>
            </View>
          ) : null}

          {/* Offline Cash Grant Queue Prompt */}
          {showGrantPrompt ? (
            <View className="mt-5 rounded-card border border-border bg-surface p-5">
              <View className="flex-row items-center justify-between">
                <Text className="text-base font-semibold text-foreground">
                  Log Offline Cash Grant
                </Text>
                <Text className="text-xs font-mono tabular-nums text-muted-foreground">
                  {selectedPc.label}
                </Text>
              </View>
              <Text className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Save this cash payment to the local queue so it syncs to your
                sales ledger once internet returns.
              </Text>

              <View className="mt-3 flex-row flex-wrap gap-2">
                {presets.map((preset) => {
                  const isSelected =
                    selectedMinutes === String(preset.minutes) &&
                    selectedAmount === String(preset.amount_pesos);
                  return (
                    <Pressable
                      key={`grant-${preset.label}-${preset.minutes}`}
                      onPress={() => handleSelectPreset(preset)}
                      className={`min-h-[44px] items-center justify-center rounded-input border px-3 py-2 ${
                        isSelected
                          ? "border-border bg-primary"
                          : "border-border bg-muted"
                      }`}
                    >
                      <Text
                        className={`text-xs font-semibold font-mono tabular-nums ${
                          isSelected
                            ? "text-primary-foreground"
                            : "text-foreground"
                        }`}
                      >
                        {preset.label} · ₱{preset.amount_pesos}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View className="mt-4 flex-row gap-3">
                <View className="flex-1">
                  <Text className="text-xs font-medium text-muted-foreground">
                    Minutes
                  </Text>
                  <TextInput
                    value={selectedMinutes}
                    onChangeText={setSelectedMinutes}
                    keyboardType="numeric"
                    editable={!isQueueingGrant}
                    className="mt-1 min-h-[44px] rounded-input border border-border bg-background px-3 py-2 text-base font-mono tabular-nums text-foreground"
                  />
                </View>
                <View className="flex-1">
                  <Text className="text-xs font-medium text-muted-foreground">
                    Amount (PHP)
                  </Text>
                  <TextInput
                    value={selectedAmount}
                    onChangeText={setSelectedAmount}
                    keyboardType="numeric"
                    editable={!isQueueingGrant}
                    className="mt-1 min-h-[44px] rounded-input border border-border bg-background px-3 py-2 text-base font-mono tabular-nums text-foreground"
                  />
                </View>
              </View>

              {grantError ? (
                <View className="mt-3 rounded-input bg-destructive px-3.5 py-2.5">
                  <Text className="text-xs font-medium text-destructive-foreground">
                    {grantError}
                  </Text>
                </View>
              ) : null}

              <View className="mt-4 flex-row gap-3">
                <Pressable
                  onPress={() => setShowGrantPrompt(false)}
                  disabled={isQueueingGrant}
                  className="min-h-[44px] flex-1 items-center justify-center rounded-input border border-border bg-surface px-4 py-3"
                >
                  <Text className="text-sm font-medium text-foreground">
                    Dismiss
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => void handleQueueOfflineGrant()}
                  disabled={isQueueingGrant}
                  className="min-h-[44px] flex-1 items-center justify-center rounded-input bg-primary px-4 py-3"
                >
                  {isQueueingGrant ? (
                    <ActivityIndicator size="small" />
                  ) : (
                    <Text className="text-sm font-semibold text-primary-foreground">
                      Queue Grant
                    </Text>
                  )}
                </Pressable>
              </View>
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
