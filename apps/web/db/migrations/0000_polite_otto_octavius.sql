CREATE TABLE "auth_rate_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"failed_count" integer DEFAULT 0 NOT NULL,
	"window_started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"blocked_until" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "customer_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"username" text NOT NULL,
	"pin_hash" text NOT NULL,
	"balance_seconds" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"ban_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pc_commands" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pc_id" uuid NOT NULL,
	"action" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"acked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "pc_pairing_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pair_code" text NOT NULL,
	"claim_secret_hash" text NOT NULL,
	"shop_id" uuid,
	"pc_id" uuid,
	"plain_device_secret_enc" text,
	"claimed_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "pc_pairing_tokens_pair_code_unique" UNIQUE("pair_code")
);
--> statement-breakpoint
CREATE TABLE "pc_signals" (
	"pc_id" uuid PRIMARY KEY NOT NULL,
	"session_ver" bigint DEFAULT 0 NOT NULL,
	"config_ver" bigint DEFAULT 0 NOT NULL,
	"command_ver" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pcs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"label" text NOT NULL,
	"keypad_number" integer,
	"device_secret_hash" text NOT NULL,
	"offline_otp_secret_enc" text NOT NULL,
	"active_session_id" uuid,
	"is_maintenance" boolean DEFAULT false NOT NULL,
	"maintenance_started_at" timestamp with time zone,
	"last_boot_id" text,
	"last_local_state" text,
	"last_heartbeat_at" timestamp with time zone,
	"unlinked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sales_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"amount_pesos" numeric(10, 2) NOT NULL,
	"minutes_granted" integer NOT NULL,
	"preset_snapshot" jsonb,
	"source" text NOT NULL,
	"target_type" text NOT NULL,
	"session_id" uuid,
	"pc_id" uuid,
	"customer_account_id" uuid,
	"idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"type" text NOT NULL,
	"customer_account_id" uuid,
	"current_pc_id" uuid,
	"status" text NOT NULL,
	"remaining_seconds" integer NOT NULL,
	"ends_at" timestamp with time zone,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"segment_started_at" timestamp with time zone,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "shops" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_user_id" uuid,
	"name" text NOT NULL,
	"plan_tier" text DEFAULT 'free' NOT NULL,
	"max_active_pcs" integer DEFAULT 1 NOT NULL,
	"rate_presets" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"settings" jsonb DEFAULT '{"grace_minutes":5,"low_time_alert_minutes":1,"low_time_ping_enabled":false,"wallpaper_url":null,"wallpaper_rev":0}'::jsonb NOT NULL,
	"recovery_password_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shops_owner_user_id_unique" UNIQUE("owner_user_id")
);
--> statement-breakpoint
CREATE TABLE "time_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"pc_id" uuid NOT NULL,
	"session_id" uuid,
	"customer_account_id" uuid,
	"session_type" text NOT NULL,
	"seconds_consumed" integer NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "customer_accounts" ADD CONSTRAINT "customer_accounts_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pc_commands" ADD CONSTRAINT "pc_commands_pc_id_pcs_id_fk" FOREIGN KEY ("pc_id") REFERENCES "public"."pcs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pc_pairing_tokens" ADD CONSTRAINT "pc_pairing_tokens_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pc_pairing_tokens" ADD CONSTRAINT "pc_pairing_tokens_pc_id_pcs_id_fk" FOREIGN KEY ("pc_id") REFERENCES "public"."pcs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pc_signals" ADD CONSTRAINT "pc_signals_pc_id_pcs_id_fk" FOREIGN KEY ("pc_id") REFERENCES "public"."pcs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pcs" ADD CONSTRAINT "pcs_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pcs" ADD CONSTRAINT "pcs_active_session_id_sessions_id_fk" FOREIGN KEY ("active_session_id") REFERENCES "public"."sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_ledger" ADD CONSTRAINT "sales_ledger_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_ledger" ADD CONSTRAINT "sales_ledger_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_ledger" ADD CONSTRAINT "sales_ledger_pc_id_pcs_id_fk" FOREIGN KEY ("pc_id") REFERENCES "public"."pcs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_ledger" ADD CONSTRAINT "sales_ledger_customer_account_id_customer_accounts_id_fk" FOREIGN KEY ("customer_account_id") REFERENCES "public"."customer_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_customer_account_id_customer_accounts_id_fk" FOREIGN KEY ("customer_account_id") REFERENCES "public"."customer_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_current_pc_id_pcs_id_fk" FOREIGN KEY ("current_pc_id") REFERENCES "public"."pcs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_logs" ADD CONSTRAINT "time_logs_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_logs" ADD CONSTRAINT "time_logs_pc_id_pcs_id_fk" FOREIGN KEY ("pc_id") REFERENCES "public"."pcs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_logs" ADD CONSTRAINT "time_logs_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_logs" ADD CONSTRAINT "time_logs_customer_account_id_customer_accounts_id_fk" FOREIGN KEY ("customer_account_id") REFERENCES "public"."customer_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "customer_accounts_shop_username_lower_uniq" ON "customer_accounts" USING btree ("shop_id",lower("username"));--> statement-breakpoint
CREATE INDEX "pc_commands_pc_status_idx" ON "pc_commands" USING btree ("pc_id","status");--> statement-breakpoint
CREATE INDEX "pcs_shop_id_idx" ON "pcs" USING btree ("shop_id");--> statement-breakpoint
CREATE INDEX "pcs_shop_heartbeat_idx" ON "pcs" USING btree ("shop_id","last_heartbeat_at");--> statement-breakpoint
CREATE UNIQUE INDEX "pcs_shop_keypad_active_uniq" ON "pcs" USING btree ("shop_id","keypad_number") WHERE "pcs"."unlinked_at" IS NULL AND "pcs"."keypad_number" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "sales_ledger_shop_created_idx" ON "sales_ledger" USING btree ("shop_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_ledger_shop_idempotency_uniq" ON "sales_ledger" USING btree ("shop_id","idempotency_key") WHERE "sales_ledger"."idempotency_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "sessions_shop_id_idx" ON "sessions" USING btree ("shop_id");--> statement-breakpoint
CREATE INDEX "sessions_current_pc_id_idx" ON "sessions" USING btree ("current_pc_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_active_account_uniq" ON "sessions" USING btree ("customer_account_id") WHERE "sessions"."status" IN ('active', 'paused');--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_active_pc_uniq" ON "sessions" USING btree ("current_pc_id") WHERE "sessions"."status" IN ('active', 'paused');--> statement-breakpoint
CREATE INDEX "time_logs_shop_started_idx" ON "time_logs" USING btree ("shop_id","started_at");