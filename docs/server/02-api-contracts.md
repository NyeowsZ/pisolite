# Server 02 — API Contracts & Error Codes

## Standard Response & Error Format
- All endpoints return JSON.
- Standard error shape: `{ "error": { "code": "ERROR_CODE", "message": "Human readable detail", "meta"?: {} } }`
- Core error codes:
  - `UNAUTHORIZED` (`401`) — Missing/invalid Owner JWT or `device_secret`
  - `DEVICE_UNLINKED` (`401`) — PC has been unlinked/revoked
  - `FORBIDDEN` (`403`) — Cross-shop access attempt
  - `SLOT_CAP_REACHED` (`403`) — Active concurrent PC limit reached (`meta: { active_count, max_active_pcs }`)
  - `NOT_FOUND` (`404`) — Resource missing
  - `ACCOUNT_BANNED` (`403`) — Member login blocked (`meta: { reason, balance_seconds }`)
  - `CONFLICT` (`409`) — Unique constraint conflict (e.g., duplicate customer username or duplicate active `keypad_number`)
  - `MEMBER_ACTIVE_ELSEWHERE` (`409`) — Member already active on another PC (`meta: { active_pc_id, active_pc_label, source_offline }`)
  - `INVALID_STATE` (`409`) — Invalid transition (e.g., granting guest time on a member/maintenance PC, or transferring an offline/empty session)
  - `RATE_LIMITED` (`429`) — Temporary brute-force throttle on login / auth endpoints
  - `SERVICE_UNAVAILABLE` (`503`) — Optional Realtime Broadcast disabled or unconfigured (`REALTIME_ENABLED !== 'true'`)

---

## 1. Owner Endpoints *(Header: `Authorization: Bearer <owner_jwt>`)*

### Auth (MVP Simplified — `.env` Credentials)
- **`POST /api/owner/login`** *(Unauthenticated, rate-limited)*
  - Body: `{ username, password }`.
  - Validates against server `.env` (`OWNER_USERNAME`, `OWNER_PASSWORD`) with simple IP/username brute-force throttling (`429 RATE_LIMITED`) and returns a signed `{ token: <owner_jwt> }` bound to the seeded shop.
  - *(Note — Deferred: Multi-tenant Supabase Auth signup + `POST /api/owner/shop` first-run onboarding will drop cleanly into `auth` later without changing downstream routes.)*
- **`POST /api/owner/realtime/token`**
  - Requires valid Owner JWT and verifies the authenticated `shop_id` still exists in `shops` (`401 UNAUTHORIZED` if missing); guards with 4-var Realtime feature gate (`REALTIME_ENABLED === 'true'` + `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET` — returns `503 SERVICE_UNAVAILABLE` if disabled/unconfigured so Web/Expo cleanly fall back to polling).
  - Returns `{ token, channel: "shop:<shop_id>", expires_at }` carrying `{ role: 'authenticated', aud: 'authenticated', sub: shop_id, user_role: 'OWNER', shop_id }` (6h TTL).

### Shop & Settings
- **`GET /api/owner/shop`**
  - Returns `{ shop: { id, name, plan_tier, max_active_pcs, rate_presets, settings, has_recovery_password } }`.
- **`PATCH /api/owner/shop`**
  - Body: partial `{ name?, rate_presets?, settings?, recovery_password? }`.
  - Emits `config` signal to all active linked PCs in the shop.

### PC Management & QR Pairing
- **`GET /api/owner/pcs`**
  - Returns `{ active_slot_count, max_active_pcs, pcs: [{ id, label, keypad_number, status, is_maintenance, last_heartbeat_at, active_session: null | { id, type, status, remaining_seconds, customer_account_id?, member_username? } }] }` *(includes `customer_account_id` so the PC Control Sheet can invoke **Ban Logged-In Account**)*.
  - Computed `status`: `'offline'` (heartbeat > 90s ago) | `'maintenance'` (`pcs.is_maintenance = true OR pcs.last_local_state = 'maintenance'`) | `'offline_unlocked'` *(reported via heartbeat `local_state` after ISP reconnect)* | `'in_use'` | `'paused'` | `'locked'`.
- **`GET /api/owner/pcs/offline-secrets`**
  - Returns `{ pcs: [{ pc_id, label, offline_otp_secret }] }` (decrypted on-the-fly for the authenticated owner; called on fresh phone sign-in or manual cache refresh, kept separate from high-frequency dashboard polling).
- **`POST /api/owner/pcs/link`**
  - Body: `{ pair_code, label, keypad_number? }`.
  - Locks `pc_pairing_tokens FOR UPDATE` checking `pc_id IS NULL AND expires_at > now()` (prevents double-link races), inserts `pcs` + initial `pc_signals` row atomically, and returns `{ pc: { id, label, keypad_number }, offline_otp_secret, slot_warning?: { active_count, max_active_pcs, message } }`.
- **`PATCH /api/owner/pcs/:pcId`**
  - Body: `{ label?, keypad_number? }`; bumps `config_ver` on `:pcId`.
- **`DELETE /api/owner/pcs/:pcId`**
  - Runs `settleExpiredSessions` inside a `FOR UPDATE` tx first, soft-unlinks PC (`unlinked_at = now()`), ends any active session, immediately invalidates `device_secret`, and bumps `pc_signals.command_ver` strictly as an immediate wakeup nudge so Go immediately hits `401 DEVICE_UNLINKED` and drops to `PAIRING`.

### Live PC Controls
- **`POST /api/owner/pcs/:pcId/time`**
  - Body: `{ minutes, amount_pesos, preset_id?, preset_version?, preset_label?, idempotency_key? }` *(optional `idempotency_key` prevents 4G double-tap double-grants)*.
  - Guard: Runs `settleExpiredSessions` inside a `FOR UPDATE` tx first; returns `409 INVALID_STATE` if the PC currently has an active/paused member session or `is_maintenance = true`.
  - Behavior: Snapshots `minutes` + `amount_pesos` + `preset_snapshot`; creates or extends guest session (if the guest session is currently `'paused'`, increments `remaining_seconds` while keeping `status = 'paused'`); inserts `sales_ledger` (with `pc_id` + `idempotency_key`) **only if `amount_pesos > 0`** (`0` = free/promo/compensation); bumps `session_ver`.
  - Returns `{ session: { id, status, remaining_seconds } }`.
- **`POST /api/owner/pcs/:pcId/pause`**
  - Body: `{ paused: boolean }`.
  - Guard: Runs `settleExpiredSessions` inside a `FOR UPDATE` tx first; returns `409 INVALID_STATE` if no active/paused session exists on `:pcId`.
  - Behavior: **Idempotent no-op** if already in the requested state (`paused = true` when `'paused'`, or `paused = false` when `'active'`). On pause, flushes a `time_logs` segment (`segment_started_at -> now()`), sets `segment_started_at = null`, freezes `remaining_seconds`, and clears `ends_at`; on resume, sets `segment_started_at = now()` and `ends_at = now() + remaining_seconds`; bumps `session_ver`.
- **`POST /api/owner/pcs/:pcId/transfer`**
  - Body: `{ to_pc_id }`.
  - Guard: Rejects `to_pc_id == :pcId` with `409 INVALID_STATE`; locks both `pcs` rows `FOR UPDATE` in ascending `id` order to prevent deadlocks.
  - Behavior: Atomically flushes a `time_logs` segment for `:pcId` if `segment_started_at IS NOT NULL` (`segment_started_at -> now()`), swaps `active_session_id` / `current_pc_id` to `to_pc_id` (setting `segment_started_at = now()` if `active`, or keeping `null` if `paused`), and bumps `session_ver` on both PCs; includes `{ source_was_offline: boolean }` warning if source PC heartbeat was stale.
- **`POST /api/owner/pcs/:pcId/kick`**
  - Guard: Runs `settleExpiredSessions` inside a `FOR UPDATE` tx first; returns `409 INVALID_STATE` if `pcs.is_maintenance = true` (use `/maintenance` to exit maintenance cleanly).
  - If an active/paused cloud session exists: ends session, logs `time_logs` (if `segment_started_at IS NOT NULL`), preserves member unused seconds if applicable, bumps `session_ver`.
  - **Always** queues a 1-shot `lock_now` command in `pc_commands` + bumps `command_ver` whenever `pcs.last_local_state IN ('offline_unlocked', 'maintenance')` (even if a cloud session was also ended), ensuring Go unambiguously locks the PC.
- **`POST /api/owner/pcs/:pcId/maintenance`**
  - Body: `{ enabled: boolean }`.
  - Stateful toggle on `pcs.is_maintenance` (persists across reboots); idempotent no-op if `pcs.is_maintenance` already equals `enabled`, **except** when `enabled = false` while `pcs.is_maintenance = false AND pcs.last_local_state = 'maintenance'` (local recovery-password maintenance), in which case it queues a 1-shot `lock_now` command + bumps `command_ver` so the owner can exit local maintenance remotely.
  - Runs `settleExpiredSessions` inside a `FOR UPDATE` tx first. If `enabled = true` and PC has an active/paused session: **automatically kicks/ends that session first** (preserving member balance), sets `is_maintenance = true`, `maintenance_started_at = now()`, and bumps `session_ver`.
  - If `enabled = false` (and `pcs.is_maintenance = true`): writes `time_logs` (`session_type = 'maintenance'`) from `maintenance_started_at` -> `now()`, sets `is_maintenance = false`, `maintenance_started_at = null`, and bumps `session_ver`.
- **`POST /api/owner/pcs/:pcId/command`**
  - Body: `{ action: 'restart' | 'shutdown' }` *(strictly 1-shot imperative power commands)*.
  - Queues pending command in `pc_commands` and bumps `command_ver`.

### Offline Sync, Sales & Usage
- **`POST /api/owner/offline-grants/sync`**
  - Body: `{ grants: [{ idempotency_key, pc_id, amount_pesos, minutes_granted, granted_at }] }`.
  - Behavior: Verifies every `pc_id` belongs to `shop_id` (allowing `unlinked_at IS NOT NULL` so offline cash collected before unlinking still syncs), validates `amount_pesos > 0` and `minutes_granted > 0`, and idempotently inserts into `sales_ledger` (`source = 'offline_code'`, `target_type = 'guest_session'`, `pc_id`, `created_at = granted_at`); skips duplicates cleanly.
- **`GET /api/owner/sales?from=&to=`**
  - Defaults day boundaries to **`Asia/Manila` (`UTC+8`)** when omitted; returns `{ total_pesos, count, entries: [...] }`.
- **`GET /api/owner/usage?from=&to=&pc_id=`**
  - Defaults day boundaries to **`Asia/Manila` (`UTC+8`)** when omitted; returns `{ total_seconds, entries: [...] }`.

### Customer Accounts
- **`GET /api/owner/accounts`**
  - Runs `settleExpiredSessions` first and returns list of accounts with `{ id, username, balance_seconds, status, ban_reason, active_pc_label? }`.
  - **Live Balance Rule:** When an account currently has an `active` or `paused` session, `balance_seconds` is computed dynamically from the joined session (`max(0, floor(ends_at - now()))` if `active`, `session.remaining_seconds` if `paused`), falling back to `customer_accounts.balance_seconds` when idle.
- **`POST /api/owner/accounts`**
  - Body: `{ username, pin, initial_minutes?, amount_pesos?, preset_snapshot? }`.
  - Validation: `username` 3–32 chars (`[a-zA-Z0-9._-]`, unique case-insensitively per shop -> `409 CONFLICT`); `pin` 4–8 numeric digits.
  - Creates account; if `initial_minutes > 0` and `amount_pesos > 0`, records `sales_ledger` (`target_type = 'account_topup'`).
- **`POST /api/owner/accounts/:accountId/topup`**
  - Body: `{ minutes, amount_pesos, preset_snapshot?, idempotency_key? }` *(optional `idempotency_key` prevents 4G double-tap double-topups)*.
  - Runs `settleExpiredSessions` inside a `FOR UPDATE` tx **first** (prevents an unsettled expired session from wiping a newly paid top-up!); adds `minutes * 60` to `balance_seconds`; records `sales_ledger` if `amount_pesos > 0`; if member still has an active/paused session, extends it and bumps `session_ver`.
- **`PATCH /api/owner/accounts/:accountId/status`**
  - Body: `{ status: 'active' | 'banned', ban_reason? }`.
  - Runs `settleExpiredSessions` inside a `FOR UPDATE` tx first; if `'banned'` and currently playing: immediately kicks session, saves remaining frozen seconds, bumps `session_ver`.
- *(Note — Deferred: Owner-side forgotten PIN reset `PATCH /api/owner/accounts/:accountId/pin`.)*

---

## 2. PC Agent Endpoints *(Header: `X-Device-Secret: <device_secret>`)*

### Pairing *(Unauthenticated, Claim-Secret & Rate-Limit Protected)*
- **`POST /api/pc/pair/init`** *(IP rate-limited via `auth_rate_limits`)* -> Lazily prunes expired `pc_pairing_tokens` and returns `{ pair_code, claim_secret, expires_at }`. (`claim_secret` is 32 random bytes held strictly in Go RAM, never displayed on screen; server stores only `claim_secret_hash`.)
- **`GET /api/pc/pair/status?pair_code=`** *(Header: `X-Claim-Secret: <claim_secret>`)* -> Validates `claim_secret_hash` and returns `{ status: 'pending' }` or `{ status: 'linked', pc_id, device_secret, offline_otp_secret }` *(prevents anyone photographing the QR `pair_code` from stealing secrets; retry-safe on dropped Wi-Fi packets until wiped on the PC's first authenticated `POST /api/pc/handshake` or 10-min `expires_at` expiry)*.

### Boot, Self-Test, Heartbeat & Category Pulls
- **`POST /api/pc/handshake`**
  - Body: `{ boot_id, local_state, pending_member_logout?: { session_id, remaining_seconds } }` *(random per-boot UUID generated in Go RAM, current Go `local_state`, plus optional offline member logout recorded while internet was down)*.
  - **Strict Order of Operations (Single Coordinated Flow):**
    1. Validate `device_secret` and read `prev_last_heartbeat_at` **before** updating `last_heartbeat_at`.
    2. **Offline Member Logout Settlement FIRST (Before `settleExpiredSessions` and Before `slotCap.enforceCap`):** If `pending_member_logout` is present, settle it atomically so even a slot-full PC releases the logged-out member instead of stranding them in `409 MEMBER_ACTIVE_ELSEWHERE`:
       - If `status = 'paused'`: clamp `remaining_seconds` to `[0, session.remaining_seconds]`.
       - If `status = 'active'`: clamp `remaining_seconds` to `[0, max(0, floor(ends_at - prev_last_heartbeat_at))]`, write `time_logs` (if `segment_started_at IS NOT NULL`) with `ended_at = clamp(ends_at - clamped_remaining_seconds, segment_started_at, now())`.
       - If `settleExpiredSessions` already expired this session while the PC was offline (`prev_last_heartbeat_at < ends_at`) and no newer session started for that account: guard strictly on `sessions.status = 'ended' AND sessions.remaining_seconds = 0 AND sessions.ended_at = sessions.ends_at` inside a `FOR UPDATE` tx, then set `sessions.remaining_seconds = clamped`, `sessions.ended_at = effective_end`, **increment** `customer_accounts.balance_seconds += clamped` (preserving any owner top-up added during the outage), and adjust that session's final `time_logs` row (`ended_at = effective_end`, `seconds_consumed = max(0, effective_end - started_at)`). Subsequent retries are guaranteed no-ops. Otherwise idempotent no-op.
    3. Run `settleExpiredSessions` + wipe any remaining `pc_pairing_tokens.plain_device_secret_enc` for this `pc_id` + persist `pcs.last_local_state = local_state`.
    4. Serialize `slotCap.enforceCap` inside `SELECT ... FROM shops WHERE id = $1 FOR UPDATE` + atomically set `pcs.last_heartbeat_at = now()`.
    5. **Reboot vs. Wi-Fi Reconnect Check:**
       - If `boot_id != pcs.last_boot_id` (genuine OS/service reboot = brownout): expire all prior pending `pc_commands`, clear any stale active/paused session on this PC using **`effective_end = now()`** (`new_balance = status === 'active' ? max(0, floor(ends_at - now())) : session.remaining_seconds` — preserves all remaining balance after `now()` while eliminating the Admin + Deep Freeze firewall-blocking infinite playtime exploit), and update `pcs.last_boot_id = boot_id`. *(Note: `pcs.is_maintenance = true` **persists across reboots** so Windows Updates, game installs, and Deep Freeze thawing survive restarts seamlessly.)*
       - If `boot_id == pcs.last_boot_id` (same boot reconnecting after a brief ISP/Wi-Fi drop): **preserves the active session** cleanly so the paying customer is never kicked mid-game.
  - Returns `{ realtime_url, realtime_anon_key, realtime_token, realtime_ttl_seconds, pc_id, signal_versions: { session_ver, config_ver, command_ver }, snapshot: { session, config, commands } }` *(when `REALTIME_ENABLED !== 'true'`, returns `200 OK` with `realtime_url: null, realtime_anon_key: null, realtime_token: null, realtime_ttl_seconds: 0`, and Go skips opening the Phoenix WS and relies on the 30s heartbeat catch-all)*.
- **`POST /api/pc/selftest`**
  - Increments `pc_signals.config_ver` for this `pc_id` so the `.exe` installer confirms Realtime WebSocket delivery + HTTPS pull before engaging its first lock.
- **`POST /api/pc/heartbeat`**
  - Body: `{ local_state, active_session_id?, refresh_token?: boolean }` *(Go sets `refresh_token: true` once >75% of `realtime_ttl_seconds` has elapsed so stateless Vercel knows when to mint a fresh RAM token)*.
  - Runs lazy expiry settlement; if this PC's `last_heartbeat_at` lease was already expired (`>90s` ago or null), acquires `FOR UPDATE` on `shops` and re-runs `slotCap.enforceCap` (`403 SLOT_CAP_REACHED` if full); otherwise fast-path refreshes `last_heartbeat_at = now()` and persists `pcs.last_local_state = local_state`.
  - Returns `{ ok: true, signal_versions: { session_ver, config_ver, command_ver }, realtime_token? }` *(omits `realtime_token` when `REALTIME_ENABLED !== 'true'`; 30s catch-all version check alongside optional RAM token renewal)*.
- **`POST /api/pc/maintenance/exit`**
  - Called by Go when the owner clicks **Lock PC Now** locally during remote maintenance (`started_by = 'remote'`).
  - Clears `pcs.is_maintenance = false`, logs `time_logs` (`session_type = 'maintenance'`) from `maintenance_started_at` -> `now()`, clears `maintenance_started_at`, and bumps `session_ver`.
- **`GET /api/pc/session`**
  - Settles expired sessions lazily first; returns `{ is_maintenance, session: null | { id, type, status, remaining_seconds, member_username? } }`.
  - **Rule:** `remaining_seconds` is always freshly calculated by the server (`max(0, ends_at - now)` when `active`).
- **`GET /api/pc/config`**
  - Returns `{ shop_name, pc_label, keypad_number, rate_presets, settings, recovery_password_hash }` *(`bcrypt` cost 10–12 hash cached inside DPAPI-encrypted `LocalSystem`-only `cached_config.dat` for offline unlock/uninstall verification)*.
- **`GET /api/pc/commands`**
  - Lazily marks any `pending` commands older than **2 minutes** as `'expired'`, then returns `{ commands: [{ id, action, created_at }] }` (remaining `pending` 1-shot commands: `lock_now | restart | shutdown`).
- **`POST /api/pc/commands/:commandId/ack`**
  - Marks command `'acked'`.

### Customer Account Relays *(Via Go Service)*
- **`POST /api/pc/member/login`** *(Rate-limited)*
  - Body: `{ username, pin }`.
  - Enforces persistent Postgres brute-force throttling (`auth_rate_limits` -> `429 RATE_LIMITED`), runs `settleExpiredSessions` inside a `FOR UPDATE` tx, guards `pcs.active_session_id IS NULL AND pcs.is_maintenance = false` (`409 INVALID_STATE`), then checks `verifyMember`, `isBanned` (`403 ACCOUNT_BANNED` with `reason` + `balance_seconds`), `balance_seconds > 0`, and `checkConcurrency` (`409 MEMBER_ACTIVE_ELSEWHERE` with `active_pc_label` + `source_offline`).
  - On success: creates active member `session`, attaches to this PC, returns `{ session: { id, type: 'member', status: 'active', remaining_seconds, member_username } }`.
- **`POST /api/pc/member/transfer-confirm`** *(Rate-limited)*
  - Body: `{ username, pin }`.
  - Enforces the same persistent `auth_rate_limits` throttling (`429 RATE_LIMITED`), runs `settleExpiredSessions` inside a `FOR UPDATE` tx, guards `pcs.active_session_id IS NULL AND pcs.is_maintenance = false` (`409 INVALID_STATE`), and checks `verifyMember`, `isBanned`, and `remaining_seconds > 0`.
  - Atomically kicks old PC's session (flushing `time_logs` segment if `segment_started_at IS NOT NULL` and reconciling elapsed seconds), bumps `session_ver` on old PC, and starts an `'active'` session on this PC (`ends_at = now() + remaining_seconds`, cleanly resuming if the previous session was `'paused'`). *(Blocks with `INVALID_STATE` if old PC is offline and unverified to prevent blind double-play.)*
- **`POST /api/pc/member/logout`** *(Never checks `slotCap`)*
  - Body: `{ session_id?, remaining_seconds? }` *(optional fields used when replaying a queued offline logout, matching `POST /api/pc/handshake`'s `pending_member_logout` shape)*.
  - Runs offline replay **before** `settleExpiredSessions` inside a `FOR UPDATE` tx (using the exact same clamping, top-up-safe `balance_seconds += clamped`, final `time_logs` adjustment, and idempotent `remaining_seconds = 0 AND ended_at = ends_at` guard as `handshake.pending_member_logout`), ends active/paused member session on this PC (idempotent no-op if already ended/kicked), saves exact remaining seconds back to `customer_accounts.balance_seconds`, logs `time_logs` if `segment_started_at IS NOT NULL`, returns `{ balance_seconds }`.
- **`POST /api/pc/member/change-pin`** *(Rate-limited)*
  - Body: `{ current_pin, new_pin }` (`new_pin`: 4–8 numeric digits; runs `settleExpiredSessions` first, scoped to currently active member on this PC; enforces persistent `auth_rate_limits` throttle on failed `current_pin` attempts).
