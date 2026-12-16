import React, { type ReactNode } from "react";
import { View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardAwareScrollView } from "../keyboard-surfaces";
import { AuthBrandHeader } from "./AuthBrandHeader";

export interface AuthSheetLayoutProps {
  children: ReactNode;
  title?: string;
  subtitle?: string;
  onBack?: () => void;
}

export function AuthSheetLayout({
  children,
  title,
  subtitle,
  onBack,
}: AuthSheetLayoutProps) {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isCompact = height < 700;

  return (
    <View className="flex-1 bg-background">
      <KeyboardAwareScrollView
        lockScrollWhenKeyboardClosed
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1 }}
      >
        <View className="w-full max-w-md self-center flex-1">
          <AuthBrandHeader
            title={title}
            subtitle={subtitle}
            onBack={onBack}
          />

          <View
            className="mx-4 rounded-card border border-border bg-surface p-5"
            style={{
              marginBottom: Math.max(insets.bottom + 20, isCompact ? 20 : 32),
            }}
          >
            {children}
          </View>
        </View>
      </KeyboardAwareScrollView>
    </View>
  );
}
