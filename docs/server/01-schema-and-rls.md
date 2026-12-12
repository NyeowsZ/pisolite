# Server 01 — Schema, Constraints & RLS Policies

## 1. Tables & Key Constraints

### `shops`
- `id` (UUID, PK)
- `owner_user_id` (UUID, nullable during MVP single-owner `.env` auth; Unique FK -> `auth.users.id` when multi-tenant Supabase Auth is enabled later)
- `name` (text, not null)
- `plan_tier` (text, default `'free'`; `'free' | 'small_shop'`)
- `max_active_pcs` (int, default `1`; `1` for Free, `3–5` for Small Shop)
- `rate_presets` (jsonb — array of `{ id, version, label, minutes, amount_pesos }`)
- `settings` (jsonb — `{ wallpaper_url, low_time_alert_minutes: 1, low_time_ping_enabled: false, grace_minutes: 5 }`)
- `recovery_password_hash` (text, nullable until set — **`bcrypt` cost 10–12** via pure-JS `bcryptjs` on Vercel and `golang.org/x/crypto/bcrypt` in Go for guaranteed interop and zero native-addon build failures)
- `created_at`, `updated_at` (timestamptz)

### `pcs`
- `id` (UUID, PK)
- `shop_id` (UUID, FK -> `shops.id`, indexed)
- `label` (text, not null — e.g., `PC-01`)
- `keypad_number` (int — Stage 2 coin-box guardrail; enforced via **partial unique index** `UNIQUE (shop_id, keypad_number) WHERE unlinked_at IS NULL` so unlinked keypad numbers can be reused on replacement PCs)
- `device_secret_hash` (text, not null — SHA-256/HMAC hash of static `device_secret`)
- `offline_otp_secret_enc` (text, not null — server-encrypted per-PC HMAC secret)
- `active_session_id` (UUID, nullable, FK -> `sessions.id`)
- `is_maintenance` (boolean, default `false` — persists across reboots so Windows Updates / game installs / Deep Freeze thawing survive restarts seamlessly)
- `maintenance_started_at` (timestamptz, nullable — recorded when `is_maintenance` turns `true` so turning it off logs accurate `time_logs`)
- `last_boot_id` (text, nullable — per-boot RAM UUID sent by Go on handshake to distinguish true OS reboots from mid-session Wi-Fi reconnects)
- `last_local_state` (text, nullable — last Go mode reported via heartbeat, e.g., `'locked'`, `'active_guest'`, `'offline_unlocked'`, so the owner dashboard accurately reflects offline-unlocked PCs after ISP recovery)
- `last_heartbeat_at` (timestamptz, nullable, indexed with `shop_id` for slot-cap count)
- `unlinked_at` (timestamptz, nullable — soft-unlink preserves historical logs while revoking auth)
- `created_at` (timestamptz)

### `pc_pairing_tokens`
- `id` (UUID, PK)
- `pair_code` (text, unique — short-lived QR code token displayed on screen)
- `claim_secret_hash` (text, not null — SHA-256 hash of the 32-byte RAM-only `claim_secret` returned only to the PC by `pair/init` and required via `X-Claim-Secret` on `pair/status`)
- `shop_id` (UUID, nullable, FK -> `shops.id`)
- `pc_id` (UUID, nullable, FK -> `pcs.id`)
- `plain_device_secret_enc` (text, nullable — short-lived encrypted handoff buffer; retryable for the same `pair_code` until wiped on the PC's first authenticated `POST /api/pc/handshake` or `expires_at` expiry)
- `claimed_at` (timestamptz, nullable)
- `expires_at` (timestamptz, not null — e.g., 10 min TTL)

### `pc_signals` *(Realtime Enabled — Strictly Read-Only for PCs)*
- `pc_id` (UUID, PK, FK -> `pcs.id` — initial row inserted inside the same transaction as `POST /api/owner/pcs/link` so `UPDATE pc_signals` always fires Realtime)
- `session_ver` (bigint, not null, default `0` — incremented on any session or maintenance state change)
- `config_ver` (bigint, not null, default `0` — incremented on any shop/PC config change)
- `command_ver` (bigint, not null, default `0` — incremented on any 1-shot command or unlink wakeup nudge)
- `updated_at` (timestamptz)

### `sessions` *(Server-Owned Timer Entity)*
- `id` (UUID, PK)
- `shop_id` (UUID, FK -> `shops.id`, indexed)
- `type` (text — `'guest' | 'member'`)
- `customer_account_id` (UUID, nullable, FK -> `customer_accounts.id`)
- `current_pc_id` (UUID, nullable, FK -> `pcs.id`, indexed)
- `status` (text — `'active' | 'paused' | 'ended' | 'kicked'`)
- `remaining_seconds` (int, not null — exact seconds saved when paused or started)
- `ends_at` (timestamptz, nullable — authoritative server expiry while `status = 'active'`)
- `started_at` (timestamptz, not null)
- `segment_started_at` (timestamptz, nullable — initialized to `started_at`, flushed to `time_logs` and set to `null` while paused, set to `now()` on resume or PC transfer so paused time never inflates `time_logs`)
- `ended_at` (timestamptz, nullable)
- *Constraints:*
  - Partial unique index `CREATE UNIQUE INDEX ON sessions (customer_account_id) WHERE status IN ('active', 'paused')` guarantees 1 active PC per customer account at the database level.
  - Partial unique index `CREATE UNIQUE INDEX ON sessions (current_pc_id) WHERE status IN ('active', 'paused')` guarantees at most 1 live session per PC at the database level.

### `customer_accounts`
- `id` (UUID, PK)
- `shop_id` (UUID, FK -> `shops.id`)
- `username` (text, not null — case-insensitive uniqueness enforced via `CREATE UNIQUE INDEX ON customer_accounts (shop_id, lower(username))`)
- `pin_hash` (text, not null)
- `balance_seconds` (int, not null, `>= 0` — Option A: Minutes/Seconds time bank)
- `status` (text, default `'active'` — `'active' | 'banned'`)
- `ban_reason` (text, nullable)
- `created_at`, `updated_at` (timestamptz)

### `sales_ledger` *(Money In Only)*
- `id` (UUID, PK)
- `shop_id` (UUID, FK -> `shops.id`, indexed with `created_at`)
- `amount_pesos` (numeric(10,2), `> 0` — `₱0` free/promo grants do NOT insert here)
- `minutes_granted` (int, not null — immutable snapshot at grant time)
- `preset_snapshot` (jsonb, nullable — `{ id, version, label }` preserving old promo terms)
- `source` (text — `'manual_cash' | 'offline_code'` *(future: `'coin_box' | 'qrph'`)*)
- `target_type` (text — `'guest_session' | 'account_topup'`)
- `session_id` (UUID, nullable, FK -> `sessions.id`)
- `pc_id` (UUID, nullable, FK -> `pcs.id` — recorded on guest grants and offline-code grants)
- `customer_account_id` (UUID, nullable, FK -> `customer_accounts.id`)
- `idempotency_key` (text, unique per `shop_id`, nullable — prevents duplicate offline syncs or future webhooks)
- `created_at` (timestamptz — uses `granted_at` on offline grant syncs so offline cash collected yesterday counts on yesterday's sales report)

### `time_logs` *(Time Consumption Only — Separate from Revenue)*
- `id` (UUID, PK)
- `shop_id` (UUID, FK -> `shops.id`, indexed with `started_at`)
- `pc_id` (UUID, FK -> `pcs.id`)
- `session_id` (UUID, nullable, FK -> `sessions.id`)
- `customer_account_id` (UUID, nullable, FK -> `customer_accounts.id`)
- `session_type` (text — `'guest' | 'member' | 'maintenance'`)
- `seconds_consumed` (int, not null, `>= 0`)
- `started_at` (timestamptz)
- `ended_at` (timestamptz)

### `pc_commands`
- `id` (UUID, PK)
- `pc_id` (UUID, FK -> `pcs.id`, indexed with `status`)
- `action` (text — `'lock_now' | 'restart' | 'shutdown'` — strictly 1-shot imperative commands; maintenance is stateful on `pcs.is_maintenance`, and unlink is handled globally via `401 DEVICE_UNLINKED`)
- `status` (text, default `'pending'` — `'pending' | 'acked' | 'expired'`)
- `created_at` (timestamptz)
- `acked_at` (timestamptz, nullable)

### `auth_rate_limits` *(Serverless-Safe Brute-Force Throttling)*
- `key` (text, PK — e.g., `owner_login:<ip>`, `member_auth:<pc_id>:<lower_username>`, `pair_init:<ip>`)
- `failed_count` (int, not null, default `0`)
- `window_started_at` (timestamptz, not null)
- `blocked_until` (timestamptz, nullable)

---

## 2. Row-Level Security (RLS) Boundary
- **Default Posture:** RLS enabled with **DENY ALL** for `anon` and direct client roles on every business table (`shops`, `pcs`, `pc_pairing_tokens`, `sessions`, `customer_accounts`, `sales_ledger`, `time_logs`, `pc_commands`, `auth_rate_limits`). All reads/writes go through Next.js HTTPS routes using the server-side service role after `auth` or `pcAuth` verification.
- **Single Explicit RLS Exception (`pc_signals`):**
  - SQL migration must include `ALTER PUBLICATION supabase_realtime ADD TABLE public.pc_signals;`.
  - PC Realtime JWT includes standard Supabase claims (`role = 'authenticated'`, `aud = 'authenticated'`, `sub = <pc_id>`, `iat`, `exp`) plus custom claims `scope = 'signal_readonly'` and `pc_id`. *(Note: Use legacy HS256 `SUPABASE_JWT_SECRET` or configure matching signing key if the Supabase project uses newer asymmetric JWT signing keys.)*
  - `SELECT` allowed **only** when `role = 'authenticated'` AND `jwt.scope = 'signal_readonly'` AND `pc_signals.pc_id = jwt.pc_id`.
  - `INSERT` / `UPDATE` / `DELETE` denied for PC JWTs (server-only writes via `realtime.emitSignal`).
