import React, { useRef, useState } from "react";
import { Keyboard, Text, View } from "react-native";
import { Redirect, useRouter, type Href } from "expo-router";
import { ApiError } from "../../lib/api-client";
import { useAuth } from "../../lib/auth-context";
import { AuthSheetLayout } from "../layout/AuthSheetLayout";
import { LoginNarrationHeader } from "../common/LoginNarrationHeader";
import {
  FloatingInput,
  type FloatingInputHandle,
} from "../common/FloatingInput";
import { AuthButton } from "../common/AuthButton";
import { OfflineModeCard } from "../auth/OfflineModeCard";

export function LoginScreen() {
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
  const [usernameError, setUsernameError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitLockRef = useRef(false);
  const passwordInputRef = useRef<FloatingInputHandle | null>(null);

  if (status === "authenticated") {
    return <Redirect href={"/" as Href} />;
  }

  async function handleSubmit() {
    if (submitLockRef.current || isSubmitting) {
      return;
    }

    Keyboard.dismiss();
    setUsernameError("");
    setPasswordError("");
    setFormError(null);

    const trimmedUser = username.trim();
    if (!trimmedUser) {
      setUsernameError("Please enter your owner username or email.");
      return;
    }
    if (!password) {
      setPasswordError("Please enter your password.");
      return;
    }

    submitLockRef.current = true;
    setIsSubmitting(true);
    clearSessionExpiredNotice();

    try {
      await login(trimmedUser, password);
      setPassword("");
      router.replace("/" as Href);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === "NETWORK_ERROR" || err.isTimeout) {
          setFormError(
            hasCachedOfflineSecret
              ? "Cannot reach server. You can use the Offline Code Generator below."
              : "Cannot reach server. Check your internet connection and try again.",
          );
        } else if (err.status === 401) {
          setPasswordError(err.message || "Invalid credentials.");
        } else {
          setFormError(err.message || "Invalid credentials.");
        }
      } else {
        setFormError("Sign in failed. Please try again.");
      }
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <AuthSheetLayout
      title="PisoLite"
      subtitle={shop?.name ? shop.name : "Owner Control Portal"}
    >
      <View className="px-0.5">
        <LoginNarrationHeader
          title="Welcome!"
          subtitle={
            shop?.name
              ? `Sign in to manage ${shop.name}, PCs, sales, and member accounts.`
              : "Sign in to control your shop PCs, cash sales, and member accounts."
          }
        />
      </View>

      {sessionExpiredNotice ? (
        <View className="mb-4 rounded-input border border-border bg-muted px-3.5 py-2.5">
          <Text className="text-xs font-medium text-foreground">
            {sessionExpiredNotice}
          </Text>
        </View>
      ) : null}

      <View>
        <FloatingInput
          label="Username or Email"
          value={username}
          onChangeText={(text) => {
            setUsername(text);
            if (usernameError) setUsernameError("");
            if (formError) setFormError(null);
          }}
          error={usernameError}
          autoCapitalize="none"
          autoCorrect={false}
          editable={!isSubmitting}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => passwordInputRef.current?.focus()}
        />

        <FloatingInput
          inputRef={passwordInputRef}
          label="Password"
          value={password}
          onChangeText={(text) => {
            setPassword(text);
            if (passwordError) setPasswordError("");
            if (formError) setFormError(null);
          }}
          error={passwordError}
          isPassword
          autoCapitalize="none"
          autoCorrect={false}
          editable={!isSubmitting}
          returnKeyType="done"
          onSubmitEditing={() => void handleSubmit()}
        />
      </View>

      {formError ? (
        <View className="mb-3 rounded-input bg-destructive px-3.5 py-2.5">
          <Text className="text-xs font-medium text-destructive-foreground">
            {formError}
          </Text>
        </View>
      ) : null}

      <View className="mt-2">
        <AuthButton
          label="Sign In"
          variant="primary"
          disabled={isSubmitting}
          isLoading={isSubmitting}
          onPress={() => void handleSubmit()}
        />
      </View>

      <OfflineModeCard
        hasCachedOfflineSecret={hasCachedOfflineSecret}
        cachedPcCount={offlineSecrets.length}
        onOpenOfflineGenerator={() => router.push("/offline")}
      />
    </AuthSheetLayout>
  );
}

export default LoginScreen;
