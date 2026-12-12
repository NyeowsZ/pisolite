import { z } from "zod";

const usernameSchema = z
  .string()
  .trim()
  .min(3, "Username must be 3–32 characters")
  .max(32, "Username must be 3–32 characters")
  .regex(/^[a-zA-Z0-9._-]+$/, "Username may only contain letters, numbers, ., _, -");

const pinSchema = z
  .string()
  .regex(/^\d{4,8}$/, "PIN must be 4–8 numeric digits");

export const ratePresetSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().trim().min(1).max(64),
  minutes: z.number().int().positive().max(1440),
  amount_pesos: z.number().int().nonnegative().max(100000),
  version: z.number().int().positive().default(1),
});

export const shopSettingsPatchSchema = z.object({
  grace_minutes: z.number().int().min(1).max(60).optional(),
  low_time_alert_minutes: z.number().int().min(1).max(30).optional(),
  low_time_ping_enabled: z.boolean().optional(),
  wallpaper_url: z.string().url().max(2048).nullable().optional(),
});

// --- Owner Endpoints ---

export const ownerLoginSchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(256),
});

export const ownerShopPatchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  rate_presets: z.array(ratePresetSchema).max(20).optional(),
  settings: shopSettingsPatchSchema.optional(),
  recovery_password: z.string().min(8).max(128).optional(),
});

export const ownerLinkPcSchema = z.object({
  pair_code: z.string().trim().min(4).max(32),
  label: z.string().trim().min(1).max(40),
  keypad_number: z.number().int().min(1).max(999).nullable().optional(),
});

export const ownerPatchPcSchema = z.object({
  label: z.string().trim().min(1).max(40).optional(),
  keypad_number: z.number().int().min(1).max(999).nullable().optional(),
});

export const ownerGrantTimeSchema = z.object({
  minutes: z.number().int().positive().max(1440),
  amount_pesos: z.number().int().nonnegative().max(100000),
  preset_id: z.string().max(64).optional(),
  preset_version: z.number().int().positive().optional(),
  preset_label: z.string().max(64).optional(),
  idempotency_key: z.string().min(1).max(128).optional(),
});

export const ownerPausePcSchema = z.object({
  paused: z.boolean(),
});

export const ownerTransferPcSchema = z.object({
  to_pc_id: z.string().uuid(),
});

export const ownerMaintenanceSchema = z.object({
  enabled: z.boolean(),
});

export const ownerPcCommandSchema = z.object({
  action: z.enum(["restart", "shutdown"]),
});

export const ownerOfflineGrantItemSchema = z.object({
  idempotency_key: z.string().min(1).max(128),
  pc_id: z.string().uuid(),
  amount_pesos: z.number().int().positive().max(100000),
  minutes_granted: z.number().int().positive().max(1440),
  granted_at: z.string().datetime(),
});

export const ownerOfflineGrantsSyncSchema = z.object({
  grants: z.array(ownerOfflineGrantItemSchema).min(1).max(200),
});

export const ownerCreateAccountSchema = z.object({
  username: usernameSchema,
  pin: pinSchema,
  initial_minutes: z.number().int().nonnegative().max(10000).optional(),
  amount_pesos: z.number().int().nonnegative().max(100000).optional(),
  preset_snapshot: z.record(z.unknown()).optional(),
});

export const ownerTopupAccountSchema = z.object({
  minutes: z.number().int().positive().max(10000),
  amount_pesos: z.number().int().nonnegative().max(100000),
  preset_snapshot: z.record(z.unknown()).optional(),
  idempotency_key: z.string().min(1).max(128).optional(),
});

export const ownerAccountStatusSchema = z.object({
  status: z.enum(["active", "banned"]),
  ban_reason: z.string().trim().max(255).nullable().optional(),
});

// --- PC Agent Endpoints ---

export const pcLocalStateSchema = z.enum([
  "locked",
  "active_guest",
  "active_member",
  "paused",
  "maintenance",
  "offline_unlocked",
  "slot_blocked",
  "error_unlocked",
  "pairing",
  "selftest",
]);

export const pendingMemberLogoutSchema = z.object({
  session_id: z.string().uuid(),
  remaining_seconds: z.number().int().nonnegative(),
});

export const pcHandshakeSchema = z.object({
  boot_id: z.string().uuid(),
  local_state: pcLocalStateSchema,
  pending_member_logout: pendingMemberLogoutSchema.optional(),
});

export const pcHeartbeatSchema = z.object({
  local_state: pcLocalStateSchema,
  active_session_id: z.string().uuid().nullable().optional(),
  refresh_token: z.boolean().optional(),
});

export const pcMemberLoginSchema = z.object({
  username: usernameSchema,
  pin: pinSchema,
});

export const pcMemberTransferConfirmSchema = z.object({
  username: usernameSchema,
  pin: pinSchema,
});

export const pcMemberLogoutSchema = z.object({
  session_id: z.string().uuid().optional(),
  remaining_seconds: z.number().int().nonnegative().optional(),
});

export const pcMemberChangePinSchema = z.object({
  current_pin: pinSchema,
  new_pin: pinSchema,
});
