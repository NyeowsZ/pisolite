import React from "react";
import {
  TouchableOpacity,
  type StyleProp,
  type TouchableOpacityProps,
  type ViewStyle,
} from "react-native";

export interface AnimatedPressableProps
  extends Omit<TouchableOpacityProps, "style"> {
  style?: StyleProp<ViewStyle>;
  opacityTo?: number;
}

export function AnimatedPressable({
  style,
  opacityTo = 0.72,
  ...rest
}: AnimatedPressableProps) {
  return <TouchableOpacity activeOpacity={opacityTo} {...rest} style={style} />;
}
