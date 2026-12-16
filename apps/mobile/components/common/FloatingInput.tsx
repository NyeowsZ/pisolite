import React, { type ComponentRef, useEffect, useRef, useState } from "react";
import {
  Animated,
  Platform,
  Text,
  TextInput,
  type TextInputProps,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from "react-native";
import {
  type KeyboardTargetView,
  useKeyboardAwareScroll,
} from "../keyboard-surfaces";
import { EyeIcon, EyeSlashIcon } from "react-native-heroicons/outline";
import { FieldError } from "./FieldError";

export type FloatingInputHandle = ComponentRef<typeof TextInput>;

export interface FloatingInputProps extends TextInputProps {
  label: string;
  error?: string;
  isPassword?: boolean;
  rightElement?: React.ReactNode;
  inputRef?: React.RefObject<FloatingInputHandle | null>;
}

export function FloatingInput({
  label,
  error,
  isPassword = false,
  secureTextEntry,
  rightElement,
  value,
  defaultValue,
  onChangeText,
  onFocus,
  onBlur,
  editable = true,
  inputRef: externalInputRef,
  ...rest
}: FloatingInputProps) {
  const { height } = useWindowDimensions();
  const isCompact = height < 700;
  const keyboardAwareScroll = useKeyboardAwareScroll();

  const [isFocused, setIsFocused] = useState(false);
  const [internalValue, setInternalValue] = useState(
    defaultValue !== undefined ? String(defaultValue) : "",
  );
  const [showPassword, setShowPassword] = useState(false);
  const internalInputRef = useRef<FloatingInputHandle | null>(null);
  const containerRef = useRef<KeyboardTargetView | null>(null);

  const setCombinedInputRef = (node: FloatingInputHandle | null) => {
    internalInputRef.current = node;
    if (externalInputRef) {
      (
        externalInputRef as React.MutableRefObject<FloatingInputHandle | null>
      ).current = node;
    }
  };

  const isControlled = value !== undefined;
  const activeValue = isControlled
    ? value !== null
      ? String(value)
      : ""
    : internalValue;
  const hasValue = activeValue.length > 0;
  const isFloating = isFocused || hasValue;
  const isError = Boolean(error && error.length > 0);
  const isPasswordField = isPassword || Boolean(secureTextEntry);

  const animatedProgress = useRef(
    new Animated.Value(isFloating ? 1 : 0),
  ).current;

  useEffect(() => {
    Animated.timing(animatedProgress, {
      toValue: isFloating ? 1 : 0,
      duration: 160,
      useNativeDriver: false,
    }).start();
  }, [isFloating, animatedProgress]);

  const labelTranslateY = animatedProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, isCompact ? -11 : -12],
  });

  const labelFontSize = animatedProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [isCompact ? 13.5 : 14.5, isCompact ? 10.5 : 11],
  });

  const handleChangeText = (text: string) => {
    if (!isControlled) {
      setInternalValue(text);
    }
    onChangeText?.(text);
  };

  const hasRightAction = Boolean(rightElement || isPasswordField);

  const boxBorderClass = isError
    ? "border-destructive"
    : isFocused
      ? "border-primary"
      : "border-border";

  const labelColorClass = isError
    ? "text-destructive"
    : isFocused
      ? "text-primary"
      : "text-muted-foreground";

  return (
    <View ref={containerRef} className={isCompact ? "mb-2.5" : "mb-3.5"}>
      <TouchableOpacity
        activeOpacity={1}
        disabled={!editable}
        onPress={() => internalInputRef.current?.focus()}
        className={`relative justify-center rounded-input bg-surface px-3.5 ${
          isFocused ? "border-[1.5px]" : "border"
        } ${boxBorderClass}`}
        style={{ height: isCompact ? 50 : 54 }}
      >
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: 14,
            right: hasRightAction ? 64 : 14,
            top: 0,
            bottom: 0,
            justifyContent: "center",
            transform: [{ translateY: labelTranslateY }],
          }}
        >
          <Animated.Text
            numberOfLines={1}
            className={`font-medium ${labelColorClass}`}
            style={{
              fontSize: labelFontSize,
              includeFontPadding: false,
            }}
          >
            {label}
          </Animated.Text>
        </Animated.View>

        <View
          style={{
            marginTop: isFloating ? (isCompact ? 14 : 16) : 0,
            paddingRight: hasRightAction ? 52 : 0,
          }}
        >
          <TextInput
            ref={setCombinedInputRef}
            value={activeValue}
            onChangeText={handleChangeText}
            editable={editable}
            onFocus={(e) => {
              setIsFocused(true);
              keyboardAwareScroll?.scrollToTarget(containerRef.current);
              onFocus?.(e);
            }}
            onBlur={(e) => {
              setIsFocused(false);
              onBlur?.(e);
            }}
            secureTextEntry={isPasswordField ? !showPassword : false}
            className="p-0 m-0 text-foreground"
            style={{
              fontSize: isCompact ? 14 : 15,
              height: isCompact ? 22 : 24,
              includeFontPadding: false,
              ...(Platform.OS === "web" ? ({ outlineWidth: 0 } as object) : {}),
            }}
            {...rest}
          />
        </View>

        {hasRightAction ? (
          <View className="absolute right-3 top-0 bottom-0 flex-row items-center">
            {rightElement}
            {!rightElement && isPasswordField ? (
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={() => setShowPassword((prev) => !prev)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityLabel={
                  showPassword ? "Hide password" : "Show password"
                }
                className="p-1.5"
              >
                {showPassword ? (
                  <EyeSlashIcon size={18} color="#52525B" />
                ) : (
                  <EyeIcon size={18} color="#52525B" />
                )}
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}
      </TouchableOpacity>

      <FieldError message={error} />
    </View>
  );
}
