import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { RatePreset, ShopSettings } from "@pisolite/shared";

export const DEFAULT_SHOP_SETTINGS: ShopSettings = {
  grace_minutes: 5,
  low_time_alert_minutes: 1,
  low_time_ping_enabled: false,
  wallpaper_url: null,
  wallpaper_rev: 0,
};

export const shops = pgTable("shops", {
  id: uuid("id").defaultRandom().primaryKey(),
  ownerUserId: uuid("owner_user_id").unique(),
  name: text("name").notNull(),
  planTier: text("plan_tier").notNull().default("free"),
  maxActivePcs: integer("max_active_pcs").notNull().default(1),
  ratePresets: jsonb("rate_presets").$type<RatePreset[]>().notNull().default([]),
  settings: jsonb("settings")
    .$type<ShopSettings>()
    .notNull()
    .default(DEFAULT_SHOP_SETTINGS),
  recoveryPasswordHash: text("recovery_password_hash"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const pcs = pgTable(
  "pcs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    keypadNumber: integer("keypad_number"),
    deviceSecretHash: text("device_secret_hash").notNull(),
    offlineOtpSecretEnc: text("offline_otp_secret_enc").notNull(),
    activeSessionId: uuid("active_session_id").references(
      (): AnyPgColumn => sessions.id,
      { onDelete: "set null" },
    ),
    isMaintenance: boolean("is_maintenance").notNull().default(false),
    maintenanceStartedAt: timestamp("maintenance_started_at", {
      withTimezone: true,
    }),
    lastBootId: text("last_boot_id"),
    lastLocalState: text("last_local_state"),
    lastHeartbeatAt: timestamp("last_heartbeat_at", { withTimezone: true }),
    unlinkedAt: timestamp("unlinked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("pcs_shop_id_idx").on(table.shopId),
    index("pcs_shop_heartbeat_idx").on(table.shopId, table.lastHeartbeatAt),
    uniqueIndex("pcs_shop_keypad_active_uniq")
      .on(table.shopId, table.keypadNumber)
      .where(sql`${table.unlinkedAt} IS NULL AND ${table.keypadNumber} IS NOT NULL`),
  ],
);

export const pcPairingTokens = pgTable("pc_pairing_tokens", {
  id: uuid("id").defaultRandom().primaryKey(),
  pairCode: text("pair_code").notNull().unique(),
  claimSecretHash: text("claim_secret_hash").notNull(),
  shopId: uuid("shop_id").references(() => shops.id, { onDelete: "cascade" }),
  pcId: uuid("pc_id").references(() => pcs.id, { onDelete: "cascade" }),
  plainDeviceSecretEnc: text("plain_device_secret_enc"),
  claimedAt: timestamp("claimed_at", { withTimezone: true }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const pcSignals = pgTable("pc_signals", {
  pcId: uuid("pc_id")
    .primaryKey()
    .references(() => pcs.id, { onDelete: "cascade" }),
  sessionVer: bigint("session_ver", { mode: "number" }).notNull().default(0),
  configVer: bigint("config_ver", { mode: "number" }).notNull().default(0),
  commandVer: bigint("command_ver", { mode: "number" }).notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const customerAccounts = pgTable(
  "customer_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    username: text("username").notNull(),
    pinHash: text("pin_hash").notNull(),
    balanceSeconds: integer("balance_seconds").notNull().default(0),
    status: text("status").notNull().default("active"),
    banReason: text("ban_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("customer_accounts_shop_username_lower_uniq").on(
      table.shopId,
      sql`lower(${table.username})`,
    ),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    customerAccountId: uuid("customer_account_id").references(
      () => customerAccounts.id,
      { onDelete: "set null" },
    ),
    currentPcId: uuid("current_pc_id").references(() => pcs.id, {
      onDelete: "set null",
    }),
    status: text("status").notNull(),
    remainingSeconds: integer("remaining_seconds").notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    segmentStartedAt: timestamp("segment_started_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (table) => [
    index("sessions_shop_id_idx").on(table.shopId),
    index("sessions_current_pc_id_idx").on(table.currentPcId),
    uniqueIndex("sessions_active_account_uniq")
      .on(table.customerAccountId)
      .where(sql`${table.status} IN ('active', 'paused')`),
    uniqueIndex("sessions_active_pc_uniq")
      .on(table.currentPcId)
      .where(sql`${table.status} IN ('active', 'paused')`),
  ],
);

export const salesLedger = pgTable(
  "sales_ledger",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    amountPesos: numeric("amount_pesos", { precision: 10, scale: 2 }).notNull(),
    minutesGranted: integer("minutes_granted").notNull(),
    presetSnapshot: jsonb("preset_snapshot").$type<Record<string, unknown> | null>(),
    source: text("source").notNull(),
    targetType: text("target_type").notNull(),
    sessionId: uuid("session_id").references(() => sessions.id, {
      onDelete: "set null",
    }),
    pcId: uuid("pc_id").references(() => pcs.id, { onDelete: "set null" }),
    customerAccountId: uuid("customer_account_id").references(
      () => customerAccounts.id,
      { onDelete: "set null" },
    ),
    idempotencyKey: text("idempotency_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("sales_ledger_shop_created_idx").on(table.shopId, table.createdAt),
    uniqueIndex("sales_ledger_shop_idempotency_uniq")
      .on(table.shopId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
  ],
);

export const timeLogs = pgTable(
  "time_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    pcId: uuid("pc_id")
      .notNull()
      .references(() => pcs.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id").references(() => sessions.id, {
      onDelete: "set null",
    }),
    customerAccountId: uuid("customer_account_id").references(
      () => customerAccounts.id,
      { onDelete: "set null" },
    ),
    sessionType: text("session_type").notNull(),
    secondsConsumed: integer("seconds_consumed").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("time_logs_shop_started_idx").on(table.shopId, table.startedAt)],
);

export const pcCommands = pgTable(
  "pc_commands",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    pcId: uuid("pc_id")
      .notNull()
      .references(() => pcs.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    status: text("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    ackedAt: timestamp("acked_at", { withTimezone: true }),
  },
  (table) => [index("pc_commands_pc_status_idx").on(table.pcId, table.status)],
);

export const authRateLimits = pgTable("auth_rate_limits", {
  key: text("key").primaryKey(),
  failedCount: integer("failed_count").notNull().default(0),
  windowStartedAt: timestamp("window_started_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  blockedUntil: timestamp("blocked_until", { withTimezone: true }),
});
