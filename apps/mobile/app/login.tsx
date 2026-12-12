import { useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { Redirect, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { ApiError } from "../lib/api-client";
import { useAuth } from "../lib/auth-context";

export default function LoginScreen() {
  const router = useRouter();
  const {
    status,
    shop,
    hasCachedOfflineSecret,
    offlineSecrets,
    sessionExpiredNotice,
    clearSessionExpiredNotice,
    login,
  } = useAuth();

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitLockRef = useRef(false);

  if (status === "authenticated") {
    return <Redirect href="/" />;
  }

  async function handleSubmit() {
    if (submitLockRef.current || isSubmitting) {
      return;
    }

    const trimmedUser = username.trim();
    if (!trimmedUser || !password) {
      setErrorMessage("Enter your owner username and password.");
      return;
    }

    submitLockRef.current = true;
    setIsSubmitting(true);
    setErrorMessage(null);
    clearSessionExpiredNotice();

    try {
      await login(trimmedUser, password);
      router.replace("/");
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === "NETWORK_ERROR" || err.isTimeout) {
          setErrorMessage(
            hasCachedOfflineSecret
              ? "Cannot reach server. You can use the Offline Code Generator below."
              : "Cannot reach server. Check your internet connection and try again.",
          );
        } else {
          setErrorMessage(err.message || "Invalid credentials.");
        }
      } else {
        setErrorMessage("Sign in failed. Please try again.");
      }
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <SafeAreaView className="flex-1 bg-background">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }}
          keyboardShouldPersistTaps="handled"
          className="px-5 py-6"
        >
          <View className="w-full max-w-md self-center">
            <View className="mb-6">
              <Text className="text-3xl font-bold tracking-tight text-foreground">
                PisoLite Owner
              </Text>
              <Text className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                {shop?.name
                  ? `Sign in to manage ${shop.name}`
                  : "Sign in to control your shop PCs, sales, and member accounts."}
              </Text>
            </View>

            {sessionExpiredNotice ? (
              <View className="mb-4 rounded-input border border-border bg-muted px-4 py-3">
                <Text className="text-xs font-medium text-foreground">
                  {sessionExpiredNotice}
                </Text>
              </View>
            ) : null}

            <View className="rounded-card border border-border bg-surface p-5">
              <Text className="text-xs font-medium text-muted-foreground">
                Username or Email
              </Text>
              <TextInput
                value={username}
                onChangeText={(text) => {
                  setUsername(text);
                  if (errorMessage) setErrorMessage(null);
                }}
                placeholder="owner"
                autoCapitalize="none"
                autoCorrect={false}
                editable={!isSubmitting}
                returnKeyType="next"
                className="mt-1.5 min-h-[44px] rounded-input border border-border bg-background px-3.5 py-2.5 text-base text-foreground"
              />

              <Text className="mt-4 text-xs font-medium text-muted-foreground">
                Password
              </Text>
              <TextInput
                value={password}
                onChangeText={(text) => {
                  setPassword(text);
                  if (errorMessage) setErrorMessage(null);
                }}
                placeholder="Enter password"
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                editable={!isSubmitting}
                returnKeyType="done"
                onSubmitEditing={() => void handleSubmit()}
                className="mt-1.5 min-h-[44px] rounded-input border border-border bg-background px-3.5 py-2.5 text-base text-foreground"
              />

              {errorMessage ? (
                <View className="mt-4 rounded-input bg-destructive px-3.5 py-2.5">
                  <Text className="text-xs font-medium text-destructive-foreground">
                    {errorMessage}
                  </Text>
                </View>
              ) : null}

              <Pressable
                onPress={() => void handleSubmit()}
                disabled={isSubmitting}
                className="mt-5 min-h-[44px] flex-row items-center justify-center rounded-input bg-primary px-4 py-3"
              >
                {isSubmitting ? (
                  <ActivityIndicator size="small" />
                ) : (
                  <Text className="text-sm font-semibold text-primary-foreground">
                    Sign In
                  </Text>
                )}
              </Pressable>
            </View>

            <View className="mt-5 rounded-card border border-border bg-surface p-5">
              <View className="flex-row items-center justify-between">
                <Text className="text-base font-semibold text-foreground">
                  ISP Down / Offline Mode
                </Text>
                <View
                  className={`rounded-full px-2.5 py-0.5 ${
                    hasCachedOfflineSecret ? "bg-warning" : "bg-muted"
                  }`}
                >
                  <Text
                    className={`text-xs font-medium ${
                      hasCachedOfflineSecret
                        ? "text-warning-foreground"
                        : "text-muted-foreground"
                    }`}
                  >
                    {hasCachedOfflineSecret
                      ? `${offlineSecrets.length} PCs Ready`
                      : "Not Cached"}
                  </Text>
                </View>
              </View>

              <Text className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                {hasCachedOfflineSecret
                  ? "Generate 6-digit TOTP or Challenge-Response unlock codes and queue offline cash grants without internet or login."
                  : "Sign in online once while your PCs are linked to cache their offline unlock secrets on this phone."}
              </Text>

              {hasCachedOfflineSecret ? (
                <Pressable
                  onPress={() => router.push("/offline")}
                  className="mt-4 min-h-[44px] items-center justify-center rounded-input border border-border bg-muted px-4 py-3"
                >
                  <Text className="text-sm font-semibold text-foreground">
                    Offline Code Generator
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
