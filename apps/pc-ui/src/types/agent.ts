export interface RatePreset {
  label: string;
  minutes: number;
  price: number;
}

export interface SelfTestStep {
  name: string;
  status: "pending" | "pass" | "fail";
  detail?: string;
}

export interface BanInfo {
  reason: string;
  balanceSeconds: number;
}

export interface TransferInfo {
  activePcLabel: string;
  sourceOffline: boolean;
}

export type OfflineMethod = "totp" | "challenge" | "recovery";
