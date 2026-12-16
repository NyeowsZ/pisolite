import React from "react";
import { ScrollView, Text, View } from "react-native";
import { AnimatedPressable } from "./AnimatedPressable";

export interface FilterPillOption<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly count?: number;
}

export interface FilterPillBarProps<T extends string> {
  readonly value: T;
  readonly options: readonly FilterPillOption<T>[];
  readonly onChange: (value: T) => void;
  readonly accessibilityLabel?: string;
}

export function FilterPillBar<T extends string>({
  value,
  options,
  onChange,
  accessibilityLabel = "Filter options",
}: FilterPillBarProps<T>) {
  if (options.length === 0) {
    return null;
  }

  return (
    <View className="mb-3" accessibilityLabel={accessibilityLabel}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: 16,
          gap: 8,
        }}
      >
        {options.map((option) => {
          const isSelected = value === option.value;
          return (
            <AnimatedPressable
              key={option.value}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              onPress={() => onChange(option.value)}
              className={`min-h-[36px] flex-row items-center gap-1.5 rounded-full border px-3.5 py-1.5 ${
                isSelected
                  ? "border-primary bg-primary"
                  : "border-border bg-surface"
              }`}
            >
              <Text
                className={`text-xs font-semibold ${
                  isSelected ? "text-primary-foreground" : "text-foreground"
                }`}
              >
                {option.label}
              </Text>
              {typeof option.count === "number" ? (
                <Text
                  className={`text-[11px] font-semibold font-mono tabular-nums ${
                    isSelected
                      ? "text-primary-foreground/80"
                      : "text-muted-foreground"
                  }`}
                >
                  {option.count}
                </Text>
              ) : null}
            </AnimatedPressable>
          );
        })}
      </ScrollView>
    </View>
  );
}
