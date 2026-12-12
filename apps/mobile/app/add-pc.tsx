import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Linking,
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  Camera,
  CameraView,
  useCameraPermissions,
  type BarcodeScanningResult,
} from "expo-camera";
import { Redirect, useRouter, type Href } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { SafeAreaView } from "react-native-safe-area-context";
import { KeyboardAwareScrollView } from "../components/keyboard-surfaces";
import { ownerApi, type LinkPcResponse } from "../lib/api-client";
import { useAuth } from "../lib/auth-context";
import { offlinePcSecretsStore } from "../lib/offline-store";
import {
  formatLinkPcError,
  parseKeypadNumber,
  parsePairingQrPayload,
  validatePcLabel,
} from "../lib/pc-link-utils";
import { ownerQueryKeys } from "../lib/query-keys";

type AddPcMode = "scan" | "manual";

export default function AddPcScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { status } = useAuth();

  const [mode, setMode] = useState<AddPcMode>(
    Platform.OS === "web" ? "manual" : "scan",
  );
  const [permission, requestPermission] = useCameraPermissions();
  const [appState, setAppState] = useState(AppState.currentState);
  const [torchEnabled, setTorchEnabled] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [scanNotice, setScanNotice] = useState<string | null>(null);

  // Single-scan lock to prevent duplicate live CameraView callbacks
  const scanLockRef = useRef(false);
  const submitLockRef = useRef(false);

  // Form state (used both after QR scan and in manual fallback)
  const [pairCodeInput, setPairCodeInput] = useState("");
  const [scannedFromQr, setScannedFromQr] = useState(false);
  const [labelInput, setLabelInput] = useState("");
  const [keypadInput, setKeypadInput] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [linkedResult, setLinkedResult] = useState<LinkPcResponse | null>(null);

  // Track AppState for foreground-only CameraView mounting and OS Settings permission recovery
  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      setAppState(nextState);
      if (nextState === "active" && Platform.OS !== "web") {
        void Camera.getCameraPermissionsAsync().then((latest) => {
          if (latest.granted && !permission?.granted) {
            void requestPermission();
          }
        });
      }
    });
    return () => sub.remove();
  }, [permission?.granted, requestPermission]);

  const handleResetScanner = useCallback(() => {
    scanLockRef.current = false;
    setScanNotice(null);
    setCameraError(null);
    setScannedFromQr(false);
    setPairCodeInput("");
    setFormError(null);
  }, []);

  const handleLinkAnother = useCallback(() => {
    scanLockRef.current = false;
    submitLockRef.current = false;
    setLinkedResult(null);
    setScanNotice(null);
    setCameraError(null);
    setScannedFromQr(false);
    setPairCodeInput("");
    setLabelInput("");
    setKeypadInput("");
    setFormError(null);
    setTorchEnabled(false);
  }, []);

  const handleBackToDashboard = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/" as Href);
    }
  }, [router]);

  // Android hardware back button handling
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (scannedFromQr && !linkedResult && !isSubmitting) {
        handleResetScanner();
        return true;
      }
      handleBackToDashboard();
      return true;
    });
    return () => sub.remove();
  }, [
    scannedFromQr,
    linkedResult,
    isSubmitting,
    handleResetScanner,
    handleBackToDashboard,
  ]);

  const handleBarcodeScanned = useCallback(
    (result: BarcodeScanningResult) => {
      if (scanLockRef.current || linkedResult || isSubmitting) return;
      scanLockRef.current = true;

      const parsed = parsePairingQrPayload(result.data ?? "");
      if (!parsed.ok) {
        setScanNotice(parsed.error);
        return;
      }

      setScanNotice(null);
      setFormError(null);
      setPairCodeInput(parsed.pairCode);
      setScannedFromQr(true);
      setTorchEnabled(false);

      if (parsed.suggestedLabel && !labelInput.trim()) {
        setLabelInput(parsed.suggestedLabel);
      }
      if (
        parsed.suggestedKeypadNumber !== undefined &&
        parsed.suggestedKeypadNumber !== null &&
        !keypadInput.trim()
      ) {
        setKeypadInput(String(parsed.suggestedKeypadNumber));
      }
    },
    [linkedResult, isSubmitting, labelInput, keypadInput],
  );

  const handleSubmit = useCallback(async () => {
    if (submitLockRef.current) return;

    const parsedCode = parsePairingQrPayload(pairCodeInput);
    if (!parsedCode.ok) {
      setFormError(parsedCode.error);
      return;
    }

    const validatedLabel = validatePcLabel(labelInput);
    if (!validatedLabel.ok) {
      setFormError(validatedLabel.error);
      return;
    }

    const parsedKeypad = parseKeypadNumber(keypadInput);
    if (!parsedKeypad.ok) {
      setFormError(parsedKeypad.error);
      return;
    }

    submitLockRef.current = true;
    setIsSubmitting(true);
    setFormError(null);

    try {
      const response = await ownerApi.linkPc({
        pair_code: parsedCode.pairCode,
        label: validatedLabel.value,
        ...(parsedKeypad.value !== null
          ? { keypad_number: parsedKeypad.value }
          : {}),
      });

      // Cache offline OTP secret locally (non-fatal if storage fails)
      try {
        await offlinePcSecretsStore.upsert({
          pc_id: response.pc.id,
          label: response.pc.label,
          offline_otp_secret: response.offline_otp_secret,
        });
      } catch {
        // Non-fatal: offline secrets will also sync on next refresh
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ownerQueryKeys.pcs() }),
        queryClient.invalidateQueries({
          queryKey: ownerQueryKeys.offlineSecrets(),
        }),
      ]);

      setLinkedResult(response);
    } catch (err) {
      setFormError(formatLinkPcError(err));
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  }, [pairCodeInput, labelInput, keypadInput, queryClient]);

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

  const canMountCamera =
    Platform.OS !== "web" &&
    mode === "scan" &&
    !linkedResult &&
    !scannedFromQr &&
    appState === "active" &&
    !!permission?.granted &&
    !cameraError &&
    !scanNotice;

  const isPermanentlyDenied =
    permission !== null && !permission.granted && permission.canAskAgain === false;

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "left", "right"]}>
      {/* Top Bar */}
      <View className="flex-row items-center justify-between border-b border-border bg-surface px-4 py-3">
        <Pressable
          onPress={handleBackToDashboard}
          className="min-h-[40px] items-center justify-center rounded-input border border-border bg-background px-3 py-1.5"
        >
          <Text className="text-xs font-semibold text-foreground">Back</Text>
        </Pressable>

        <Text className="text-base font-bold tracking-tight text-foreground">
          Add PC
        </Text>

        <View className="w-[56px]" />
      </View>

      <KeyboardAwareScrollView
        className="flex-1"
        contentContainerClassName="px-4 pt-4 pb-10"
      >
        {/* Success State */}
        {linkedResult ? (
          <View className="rounded-card border border-border bg-surface p-5">
            <View className="self-start rounded-full bg-success px-3 py-1">
              <Text className="text-xs font-semibold text-success-foreground">
                PC Linked
              </Text>
            </View>

            <Text className="mt-3 text-xl font-bold tracking-tight text-foreground">
              {linkedResult.pc.label} is ready
            </Text>
            <Text className="mt-1 text-sm text-muted-foreground">
              The PC agent will automatically switch to the lockscreen and sync
              with your dashboard.
            </Text>

            <View className="mt-4 rounded-input border border-border bg-background p-3.5 gap-2">
              <View className="flex-row items-center justify-between">
                <Text className="text-xs text-muted-foreground">PC Name</Text>
                <Text className="text-sm font-semibold font-mono tabular-nums text-foreground">
                  {linkedResult.pc.label}
                </Text>
              </View>
              {linkedResult.pc.keypad_number !== null ? (
                <View className="flex-row items-center justify-between">
                  <Text className="text-xs text-muted-foreground">
                    Keypad Number
                  </Text>
                  <Text className="text-sm font-semibold font-mono tabular-nums text-foreground">
                    #{linkedResult.pc.keypad_number}
                  </Text>
                </View>
              ) : null}
            </View>

            {linkedResult.slot_warning ? (
              <View className="mt-3 rounded-input border border-border bg-muted p-3">
                <Text className="text-xs font-semibold text-warning">
                  Slot Limit Notice
                </Text>
                <Text className="mt-0.5 text-xs text-muted-foreground">
                  {linkedResult.slot_warning.message}
                </Text>
              </View>
            ) : null}

            <View className="mt-5 gap-2.5">
              <Pressable
                onPress={handleLinkAnother}
                className="min-h-[44px] items-center justify-center rounded-input bg-primary px-4 py-3"
              >
                <Text className="text-sm font-semibold text-primary-foreground">
                  Link Another PC
                </Text>
              </Pressable>

              <Pressable
                onPress={handleBackToDashboard}
                className="min-h-[44px] items-center justify-center rounded-input border border-border bg-surface px-4 py-3"
              >
                <Text className="text-sm font-semibold text-foreground">
                  Back to Dashboard
                </Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <>
            {/* Segmented Mode Switcher */}
            <View className="flex-row rounded-input bg-muted p-1">
              <Pressable
                onPress={() => {
                  setMode("scan");
                  setFormError(null);
                }}
                className={`flex-1 min-h-[40px] items-center justify-center rounded-input px-3 py-2 ${
                  mode === "scan" ? "bg-surface" : ""
                }`}
              >
                <Text
                  className={`text-xs font-semibold ${
                    mode === "scan"
                      ? "text-foreground"
                      : "text-muted-foreground"
                  }`}
                >
                  Scan QR Code
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  setMode("manual");
                  setTorchEnabled(false);
                  setScanNotice(null);
                }}
                className={`flex-1 min-h-[40px] items-center justify-center rounded-input px-3 py-2 ${
                  mode === "manual" ? "bg-surface" : ""
                }`}
              >
                <Text
                  className={`text-xs font-semibold ${
                    mode === "manual"
                      ? "text-foreground"
                      : "text-muted-foreground"
                  }`}
                >
                  Manual Code
                </Text>
              </Pressable>
            </View>

            {/* Live QR Scanner Section */}
            {mode === "scan" && !scannedFromQr ? (
              <View className="mt-4 rounded-card border border-border bg-surface p-4">
                <Text className="text-sm font-semibold text-foreground">
                  Scan PC Pairing QR
                </Text>
                <Text className="mt-1 text-xs text-muted-foreground">
                  Point your camera at the QR code shown on the PisoLite PC
                  pairing screen.
                </Text>

                {Platform.OS === "web" ? (
                  <View className="mt-4 rounded-input border border-border bg-muted p-4 items-center">
                    <Text className="text-xs font-semibold text-foreground">
                      Camera scanning is available on Android & iOS
                    </Text>
                    <Text className="mt-1 text-center text-xs text-muted-foreground">
                      Switch to Manual Code to enter or paste the pairing code.
                    </Text>
                    <Pressable
                      onPress={() => setMode("manual")}
                      className="mt-3 min-h-[40px] items-center justify-center rounded-input bg-primary px-4 py-2"
                    >
                      <Text className="text-xs font-semibold text-primary-foreground">
                        Enter Code Manually
                      </Text>
                    </Pressable>
                  </View>
                ) : !permission?.granted ? (
                  <View className="mt-4 rounded-input border border-border bg-muted p-4 items-center">
                    <Text className="text-sm font-semibold text-foreground">
                      Camera Permission Needed
                    </Text>
                    <Text className="mt-1 text-center text-xs text-muted-foreground">
                      {isPermanentlyDenied
                        ? "Camera access was denied. Open app settings to enable camera permission, then return here."
                        : "Allow camera access to scan the QR code displayed on your PC."}
                    </Text>

                    <Pressable
                      onPress={() => {
                        if (isPermanentlyDenied) {
                          void Linking.openSettings();
                        } else {
                          void requestPermission();
                        }
                      }}
                      className="mt-3 min-h-[44px] w-full items-center justify-center rounded-input bg-primary px-4 py-2.5"
                    >
                      <Text className="text-xs font-semibold text-primary-foreground">
                        {isPermanentlyDenied
                          ? "Open Settings"
                          : "Allow Camera Access"}
                      </Text>
                    </Pressable>
                  </View>
                ) : scanNotice ? (
                  <View className="mt-4 rounded-input border border-border bg-muted p-4">
                    <Text className="text-xs font-semibold text-destructive">
                      Unrecognized QR Code
                    </Text>
                    <Text className="mt-1 text-xs text-muted-foreground">
                      {scanNotice}
                    </Text>
                    <Pressable
                      onPress={handleResetScanner}
                      className="mt-3 min-h-[44px] items-center justify-center rounded-input bg-primary px-4 py-2.5"
                    >
                      <Text className="text-xs font-semibold text-primary-foreground">
                        Scan Again
                      </Text>
                    </Pressable>
                  </View>
                ) : cameraError ? (
                  <View className="mt-4 rounded-input border border-border bg-muted p-4">
                    <Text className="text-xs font-semibold text-destructive">
                      Camera Unavailable
                    </Text>
                    <Text className="mt-1 text-xs text-muted-foreground">
                      {cameraError}
                    </Text>
                    <View className="mt-3 flex-row gap-2">
                      <Pressable
                        onPress={handleResetScanner}
                        className="flex-1 min-h-[40px] items-center justify-center rounded-input border border-border bg-surface px-3 py-2"
                      >
                        <Text className="text-xs font-semibold text-foreground">
                          Retry Camera
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => setMode("manual")}
                        className="flex-1 min-h-[40px] items-center justify-center rounded-input bg-primary px-3 py-2"
                      >
                        <Text className="text-xs font-semibold text-primary-foreground">
                          Manual Code
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                ) : (
                  <View className="mt-4">
                    <View className="h-[260px] w-full overflow-hidden rounded-input border border-border bg-background">
                      {canMountCamera ? (
                        <CameraView
                          style={{ flex: 1 }}
                          facing="back"
                          enableTorch={torchEnabled}
                          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                          onBarcodeScanned={handleBarcodeScanned}
                          onMountError={(e) => {
                            setCameraError(
                              e.message || "Could not start the camera.",
                            );
                          }}
                        />
                      ) : (
                        <View className="flex-1 items-center justify-center">
                          <ActivityIndicator size="small" />
                        </View>
                      )}
                    </View>

                    <View className="mt-3 flex-row items-center justify-between gap-2">
                      <Pressable
                        onPress={() => setTorchEnabled((prev) => !prev)}
                        className="min-h-[44px] flex-1 items-center justify-center rounded-input border border-border bg-background px-3 py-2"
                      >
                        <Text className="text-xs font-semibold text-foreground">
                          {torchEnabled ? "Torch: On" : "Torch: Off"}
                        </Text>
                      </Pressable>

                      <Pressable
                        onPress={() => {
                          setTorchEnabled(false);
                          setMode("manual");
                        }}
                        className="min-h-[44px] flex-1 items-center justify-center rounded-input border border-border bg-background px-3 py-2"
                      >
                        <Text className="text-xs font-semibold text-foreground">
                          Type Code Instead
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                )}
              </View>
            ) : null}

            {/* Pairing Form (shown in Manual mode OR after QR scan) */}
            {mode === "manual" || scannedFromQr ? (
              <View className="mt-4 rounded-card border border-border bg-surface p-4">
                <View className="flex-row items-center justify-between">
                  <Text className="text-sm font-semibold text-foreground">
                    {scannedFromQr ? "Confirm & Name PC" : "Manual PC Pairing"}
                  </Text>
                  {scannedFromQr ? (
                    <Pressable
                      onPress={handleResetScanner}
                      className="rounded-input border border-border bg-background px-2.5 py-1"
                    >
                      <Text className="text-xs font-medium text-foreground">
                        Scan Again
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                <Text className="mt-1 text-xs text-muted-foreground">
                  {scannedFromQr
                    ? "QR code captured. Give this PC a name to finish linking."
                    : "Enter the pairing code shown on the PC screen, or paste a pairing QR payload."}
                </Text>

                {/* Pairing Code Field */}
                <View className="mt-4">
                  <Text className="mb-1.5 text-xs font-medium text-foreground">
                    Pairing Code
                  </Text>
                  <TextInput
                    value={pairCodeInput}
                    onChangeText={(text) => {
                      setPairCodeInput(text);
                      if (formError) setFormError(null);
                    }}
                    placeholder="e.g. ABCD1234"
                    autoCapitalize="characters"
                    autoCorrect={false}
                    editable={!isSubmitting}
                    className="min-h-[44px] rounded-input border border-border bg-background px-3.5 py-2.5 font-mono text-sm text-foreground"
                  />
                </View>

                {/* PC Name Field */}
                <View className="mt-3.5">
                  <Text className="mb-1.5 text-xs font-medium text-foreground">
                    PC Name
                  </Text>
                  <TextInput
                    value={labelInput}
                    onChangeText={(text) => {
                      setLabelInput(text);
                      if (formError) setFormError(null);
                    }}
                    placeholder="e.g. PC-01"
                    autoCapitalize="characters"
                    autoCorrect={false}
                    maxLength={40}
                    editable={!isSubmitting}
                    className="min-h-[44px] rounded-input border border-border bg-background px-3.5 py-2.5 text-sm text-foreground"
                  />
                </View>

                {/* Optional Keypad Number Field */}
                <View className="mt-3.5">
                  <Text className="mb-1.5 text-xs font-medium text-foreground">
                    Keypad Number (Optional)
                  </Text>
                  <TextInput
                    value={keypadInput}
                    onChangeText={(text) => {
                      setKeypadInput(text.replace(/[^\d]/g, ""));
                      if (formError) setFormError(null);
                    }}
                    placeholder="e.g. 1"
                    keyboardType="number-pad"
                    maxLength={3}
                    editable={!isSubmitting}
                    className="min-h-[44px] rounded-input border border-border bg-background px-3.5 py-2.5 font-mono tabular-nums text-sm text-foreground"
                  />
                </View>

                {/* Error Banner */}
                {formError ? (
                  <View className="mt-3.5 rounded-input border border-border bg-muted p-3">
                    <Text className="text-xs font-medium text-destructive">
                      {formError}
                    </Text>
                  </View>
                ) : null}

                {/* Submit Button */}
                <Pressable
                  onPress={() => void handleSubmit()}
                  disabled={isSubmitting}
                  className={`mt-5 min-h-[44px] flex-row items-center justify-center gap-2 rounded-input bg-primary px-4 py-3 ${
                    isSubmitting ? "opacity-60" : ""
                  }`}
                >
                  {isSubmitting ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : null}
                  <Text className="text-sm font-semibold text-primary-foreground">
                    {isSubmitting ? "Linking PC..." : "Link PC"}
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </>
        )}
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}
