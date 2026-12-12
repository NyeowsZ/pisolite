export interface RatePreset {
  id: string;
  label: string;
  minutes: number;
  amount_pesos: number;
  version: number;
}

export interface ShopSettings {
  grace_minutes: number;
  low_time_alert_minutes: number;
  low_time_ping_enabled: boolean;
  wallpaper_url: string | null;
  wallpaper_rev: number;
}

export interface ShopDto {
  id: string;
  name: string;
  plan_tier: string;
  max_active_pcs: number;
  rate_presets: RatePreset[];
  settings: ShopSettings;
  has_recovery_password: boolean;
}

export type PcStatus =
  | "offline"
  | "maintenance"
  | "offline_unlocked"
  | "in_use"
  | "paused"
  | "locked";

export type PcLocalState =
  | "locked"
  | "active_guest"
  | "active_member"
  | "paused"
  | "maintenance"
  | "offline_unlocked"
  | "slot_blocked"
  | "error_unlocked"
  | "pairing"
  | "selftest";

export interface PcSessionDto {
  id: string;
  type: "guest" | "member";
  status: "active" | "paused";
  remaining_seconds: number;
  customer_account_id?: string | null;
  member_username?: string | null;
}

export interface PcDto {
  id: string;
  label: string;
  keypad_number: number | null;
  status: PcStatus;
  is_maintenance: boolean;
  last_heartbeat_at: string | null;
  active_session: PcSessionDto | null;
}

export interface SignalVersions {
  session_ver: number;
  config_ver: number;
  command_ver: number;
}

export interface PcCommandDto {
  id: string;
  action: "lock_now" | "restart" | "shutdown";
  created_at: string;
}

export interface CustomerAccountDto {
  id: string;
  username: string;
  balance_seconds: number;
  status: "active" | "banned";
  ban_reason: string | null;
  active_pc_label?: string | null;
}

export interface SalesEntryDto {
  id: string;
  pc_id: string | null;
  customer_account_id: string | null;
  source: "manual_cash" | "remote_owner" | "offline_code";
  target_type: "guest_session" | "account_topup";
  amount_pesos: number;
  minutes_granted: number;
  preset_snapshot: Record<string, unknown> | null;
  created_at: string;
}

export interface UsageEntryDto {
  id: string;
  pc_id: string | null;
  session_id: string | null;
  customer_account_id: string | null;
  session_type: "guest" | "member" | "maintenance";
  started_at: string;
  ended_at: string;
  seconds_consumed: number;
}

export type OwnerRealtimeEventType =
  | "pc_updated"
  | "account_updated"
  | "shop_updated"
  | "sales_updated";

export interface OwnerRealtimeSignal {
  event: OwnerRealtimeEventType;
  pc_id?: string;
  account_id?: string;
  updated_at: string;
}

// Local Go <-> Tauri IPC Contract DTOs
export type IpcMode =
  | "PAIRING"
  | "SELFTEST"
  | "LOCKED"
  | "ACTIVE_GUEST"
  | "ACTIVE_MEMBER"
  | "PAUSED"
  | "MAINTENANCE"
  | "OFFLINE_UNLOCKED"
  | "SLOT_BLOCKED"
  | "ERROR_UNLOCKED";

export interface IpcStateUpdateEnvelope<T = Record<string, unknown>> {
  type: "STATE_UPDATE";
  seq: number;
  mode: IpcMode;
  data: T;
}

export interface IpcTimerTickEnvelope {
  type: "TIMER_TICK";
  seq: number;
  data: {
    remaining_seconds: number;
    low_time_alert: boolean;
    trigger_ping: boolean;
  };
}

export interface IpcUninstallPromptEnvelope {
  type: "UNINSTALL_PROMPT";
  seq: number;
}

export type IpcWsEnvelope =
  | IpcStateUpdateEnvelope
  | IpcTimerTickEnvelope
  | IpcUninstallPromptEnvelope;

export type IpcActionResult<T = Record<string, unknown>> =
  | ({ ok: true } & T)
  | { ok: false; code: string; message?: string; [key: string]: unknown };
