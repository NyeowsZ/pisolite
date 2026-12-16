import { Platform } from "react-native";

const supportsBoxShadow = Platform.OS !== "android" || Platform.Version >= 28;

export const CARD_SHADOW = supportsBoxShadow
  ? ({ boxShadow: "0px 3px 10px rgba(9, 9, 11, 0.07)" } as const)
  : ({ elevation: 2 } as const);
