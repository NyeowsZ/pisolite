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
    <View className="flex-1 bg-primary">
      <KeyboardAwareScrollView
        lockScrollWhenKeyboardClosed
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1 }}
      >
        <View className="bg-primary">
          <AuthBrandHeader
            title={title}
            subtitle={subtitle}
            onBack={onBack}
          />
          <View className="h-7 rounded-t-[28px] bg-surface" />
        </View>

        <View
          className="flex-1 bg-surface px-5"
          style={{
            paddingTop: isCompact ? 0 : 4,
            paddingBottom: Math.max(insets.bottom + 20, isCompact ? 24 : 36),
          }}
        >
          <View className="w-full max-w-md self-center">{children}</View>
        </View>
      </KeyboardAwareScrollView>
    </View>
  );
}
