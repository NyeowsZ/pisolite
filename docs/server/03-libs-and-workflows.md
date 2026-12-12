# Server 03 — Shared Libs, Edge Cases & Phase 1 Test Gate

## 1. Shared Lib Behavioral Rules
Refer to [10 — Shared Libs, Guards & Route Mapping](../10-shared-libs-and-guards.md) for the index. Key implementation invariants for the backend:

- **Atomic Transfers (`sessionEngine.transferSession`):** Must execute inside a single PostgreSQL transaction—reject `to_pc_id == from_pc_id` (`409 INVALID_STATE`), lock both `pcs` rows `FOR UPDATE` in ascending `id` order (prevents deadlocks), settle expired sessions, verify source PC has an active/paused guest session, verify target PC is linked and idle (no active session, not in maintenance), flush a `time_logs` segment for `from_pc_id` if `segment_started_at IS NOT NULL` (`segment_started_at -> now()`), move `current_pc_id` + `pcs.active_session_id` (setting `segment_started_at = now()` if `active`, or keeping `null` if `paused`), then bump `session_ver` via `realtime.emitMany([fromPcId, toPcId], 'session')` after commit.
- **Active Slot Cap (`slotCap.enforceCap` — Concurrency-Safe):**
  - Active PC = `unlinked_at IS NULL AND last_heartbeat_at > now() - interval '90 seconds'`.
  - On `POST /api/pc/handshake` (after reading `prev_last_heartbeat_at` and settling any `pending_member_logout` first!) and on `POST /api/pc/heartbeat` whenever this PC's previous `last_heartbeat_at` lease has already expired (`>90s` ago or `null`), serialize admission inside a short transaction using `SELECT id FROM shops WHERE id = $1 FOR UPDATE`, verify `active_count < shops.max_active_pcs`, and atomically write `pcs.last_heartbeat_at = now()` before committing.
  - On normal in-lease heartbeats (`last_heartbeat_at > now() - interval '90 seconds'`), take the lock-free fast path updating `last_heartbeat_at = now()`.
- **Lazy Expiry Settlement (`sessionEngine.settleExpiredSessions`):**
  - Eliminates the need for a background cron job. Run inside a `FOR UPDATE` transaction at the top of **all** session/PC/account mutations (`/time`, `/pause`, `/transfer`, `/kick`, `/maintenance`, `DELETE /pcs/:id`, `/accounts/:id/topup`, `/accounts/:id/status`, `/member/login`, `/member/transfer-confirm`, `/member/logout`, `/member/change-pin`, `/handshake`, `/heartbeat`) as well as reads (`GET /owner/pcs`, `GET /owner/accounts`, `GET /owner/usage`, `GET /pc/session`).
  - Atomically finalizes any matching `status = 'active' AND ends_at <= now()` sessions: sets `status = 'ended'`, `ended_at = ends_at`, `remaining_seconds = 0`, clears `pcs.active_session_id`, zeros `customer_accounts.balance_seconds` (if member), and writes `time_logs` from `segment_started_at -> ends_at` (if `segment_started_at IS NOT NULL`).
  - Prevents stale offline-PC `409 MEMBER_ACTIVE_ELSEWHERE` deadlocks, prevents an unsettled expired session from wiping a freshly paid `/topup`, and guarantees guest `time_logs` are always written.
- **Supabase Realtime JWT & Publication (`jwt.mintPcSignalToken` / `realtime`):**
  - Mint tokens with standard Supabase claims (`role: 'authenticated'`, `aud: 'authenticated'`, `sub: pc_id`, `iat`, `exp`) plus custom `{ scope: 'signal_readonly', pc_id }` claims, and ensure `ALTER PUBLICATION supabase_realtime ADD TABLE public.pc_signals;` is part of the initial SQL migration. *(Note: Sign with HS256 `SUPABASE_JWT_SECRET`, or match your Supabase project's asymmetric signing key if asymmetric JWTs are enabled.)*
  - `realtime.emitSignal(pcId, category)` atomically increments only the matching counter (`session_ver`, `config_ver`, or `command_ver`) so back-to-back updates across categories never overwrite each other.
- **Member Pause, Top-Up, Offline Logout, Brownout & Expiry Reconciliation (Strict `ends_at` Math):**
  - Never compute remaining member balance via `now() - started_at` (which breaks on pauses and mid-session top-ups). Always derive strictly from `ends_at` (while `active`) or frozen `session.remaining_seconds` (while `paused`):
    - On `active` session start: `ends_at = now() + balance_seconds`, `segment_started_at = now()`.
    - On `pause` (idempotent if already paused): flush `time_logs` segment (`segment_started_at -> now()`), set `segment_started_at = null` (so paused time never inflates `time_logs`), `session.remaining_seconds = max(0, floor(ends_at - now()))`, `ends_at = null`.
    - On `resume` (idempotent if already active): `ends_at = now() + session.remaining_seconds`, `segment_started_at = now()`.
    - On mid-session `topup` (after `settleExpiredSessions` inside `FOR UPDATE` tx): `ends_at += added_seconds` (if `active`) or `session.remaining_seconds += added_seconds` (if `paused`).
    - On live balance read (`GET /api/owner/accounts`): when an account has an `active` or `paused` session, compute effective live `balance_seconds` from the joined session (`max(0, floor(ends_at - now()))` or `session.remaining_seconds`) rather than reading stale `customer_accounts.balance_seconds`.
    - On explicit online `logout` or `kick`: flush `time_logs` only if `segment_started_at IS NOT NULL`; `new_balance = status === 'active' ? max(0, floor(ends_at - now())) : session.remaining_seconds`, saved back to `customer_accounts.balance_seconds`.
    - On offline manual `logout` replay (`pending_member_logout` in `handshake` or `POST /api/pc/member/logout` with `{ session_id, remaining_seconds }` — always run **before** `settleExpiredSessions` and `slotCap.enforceCap` using `prev_last_heartbeat_at` inside a `FOR UPDATE` tx):
      - If `status = 'paused'`: clamp to `[0, session.remaining_seconds]`.
      - If `status = 'active'`: clamp to `[0, max(0, floor(ends_at - prev_last_heartbeat_at))]`, flush `time_logs` (if `segment_started_at IS NOT NULL`) with `ended_at = effective_end = clamp(ends_at - clamped, segment_started_at, now())`.
      - If `settleExpiredSessions` already expired the session while the PC was offline (`prev_last_heartbeat_at < ends_at`) and no newer session started for that account: guard strictly on `sessions.status = 'ended' AND sessions.remaining_seconds = 0 AND sessions.ended_at = sessions.ends_at`, then set `sessions.remaining_seconds = clamped`, `sessions.ended_at = effective_end`, **increment** `customer_accounts.balance_seconds += clamped` (preserving any owner top-up credited during the outage), and adjust that session's final `time_logs` row (`ended_at = effective_end`, `seconds_consumed = max(0, effective_end - started_at)`). Subsequent retries are guaranteed no-ops. Otherwise idempotent no-op.
    - On brownout reboot (`handshake` with `boot_id != pcs.last_boot_id`): use **`effective_end = now()`** -> flush `time_logs` up to `now()` if `segment_started_at IS NOT NULL`; `new_balance = status === 'active' ? max(0, floor(ends_at - now())) : session.remaining_seconds`. *(Preserves all remaining balance after `now()` automatically while eliminating the Admin + Deep Freeze firewall-blocking infinite playtime exploit; for long shop blackouts, owners can grant a `₱0` comp top-up just like guests.)*
    - On natural expiry (`now() >= ends_at`): finalized by `settleExpiredSessions` -> `remaining_seconds = 0`, `balance_seconds = 0`, session marked `'ended'`, `time_logs` recorded if `segment_started_at IS NOT NULL`.
- **Serverless-Safe Brute-Force Throttling (`auth_rate_limits`):** Back rate limiting by the Postgres `auth_rate_limits` table (so limits persist across Vercel serverless instances!) on `POST /api/owner/login`, `POST /api/pc/pair/init` (by IP), `POST /api/pc/member/login`, `POST /api/pc/member/transfer-confirm`, and `POST /api/pc/member/change-pin` (`429 RATE_LIMITED`, e.g., max 5 failed attempts / minute).
- **Idempotent Sales (`ledger.recordSale`):**
  - Never insert rows with `amount_pesos <= 0`.
  - Always snapshot `minutes_granted` and `preset_snapshot` at write time so later preset edits never alter past sales reports.
  - On `idempotency_key` conflict (e.g., phone retries offline sync), return success without inserting a duplicate.
- **Secret Storage & Offline Crypto Interop (`offlineOtp`):**
  - `device_secret` stored hashed (`device_secret_hash`); plaintext handoff buffer in `pc_pairing_tokens` is wiped on the PC's **first authenticated `POST /api/pc/handshake`** (or 10-min `expires_at` expiry) so a single dropped Wi-Fi packet during QR pairing never creates a dead ghost PC.
  - `offline_otp_secret` is **32 random bytes (hex-encoded)**, encrypted at rest on the server so it can be re-synced to a newly installed phone via `GET /api/owner/pcs/offline-secrets`. Both Go and Expo MUST decode the hex string into **32 raw bytes** (`secret_bytes = hex.DecodeString(offline_otp_secret)`) as the HMAC key — never pass UTF-8 hex ASCII bytes!
  - `recovery_password_hash` is pinned to **`bcrypt` (cost 10–12)** (`bcryptjs` on Vercel + `golang.org/x/crypto/bcrypt` in Go).
  - **Exact Byte-for-Byte Interop Spec (Shared Across Server, Go & Expo):**
    - **TOTP (Primary):** `HMAC-SHA256(secret_bytes, "totp:" + floor(unix_sec / 60))` -> take first 4 bytes as unsigned big-endian int (`& 0x7fffffff`) `% 1_000_000` -> zero-padded **6-digit numeric code** (`000000`–`999999`). Accepted across `bucket - 4 .. bucket + 4` (`±4 min` window), single-use in Go RAM `replayGuard`.
    - **Challenge-Response (Backup):** 4-char random challenge from unambiguous alphabet `23456789ABCDEFGHJKLMNPQRSTUVWXYZ` (omits `0/O/1/I`, 3-min TTL, single-use) -> `HMAC-SHA256(secret_bytes, "chal:" + UPPER(challenge))` -> same 4-byte truncation -> zero-padded **6-digit numeric response**.

---

## 2. MVP Server `.env` Variables & Default Seeded Shop
All server configuration lives in `.env` with zero hardcoded secrets:
- `SUPABASE_URL` — Supabase project URL (also derives `realtime_url` returned on PC handshake).
- `SUPABASE_ANON_KEY` — Public anon key (returned on PC handshake for Realtime WS join, strictly constrained by `pc_signals` RLS).
- `SUPABASE_SERVICE_ROLE_KEY` — Server-only DB key used exclusively inside Next.js API routes after `auth` / `pcAuth` checks.
- `SUPABASE_JWT_SECRET` — Signs short-lived RAM-only `signal_readonly` PC Realtime JWTs (`jwt.mintPcSignalToken`).
- `OWNER_USERNAME` & `OWNER_PASSWORD` — Single-owner MVP credentials checked by `POST /api/owner/login`.
- `OWNER_JWT_SECRET` — Signs Owner Bearer JWTs (`auth.verifyOwner`).
- `SERVER_ENCRYPTION_KEY` — 32-byte key (AES-256-GCM) used to encrypt `pcs.offline_otp_secret_enc` and temporary `pc_pairing_tokens.plain_device_secret_enc` at rest.
- **Seeded Shop:** Initial SQL migration/seed idempotently creates 1 default `shops` row (`plan_tier = 'free'`, `max_active_pcs = 1`, starter rate presets) bound to MVP `.env` login.

---

## 3. Phase 1 Verification Gate (Mock-PC Checklist)
Before starting Windows Go/Tauri work, verify all 8 flows against the live backend using the Dev Web Controller + a tiny Mock PC script:
1. **QR Pair (`X-Claim-Secret`) & Self-Test:** `pair/init` returns `pair_code` + `claim_secret` -> verify `pair/status` rejects missing/wrong `X-Claim-Secret` -> Owner `pcs/link` -> `pair/status` with valid `X-Claim-Secret` claims secrets -> `handshake` succeeds -> `selftest` increments `config_ver` -> Realtime `pc_signals` ping arrives -> PC pulls `GET /api/pc/config`.
2. **RLS Isolation Check:** Attempt querying `shops`, `sales_ledger`, and another PC's `pc_signals` row using PC-01's `realtime_token` (`role = 'authenticated'`) -> **all must be denied**.
3. **Active Slot Cap, Concurrency & Zombie Release:** On Free tier (`max_active_pcs = 1`), link PC-01 and PC-02 -> concurrent handshakes admit only 1 (`FOR UPDATE`) -> second gets `403 SLOT_CAP_REACHED` -> stop PC-01 heartbeats -> after 90s, PC-02 handshakes (allowed), and a stale heartbeat from PC-01 returns `403 SLOT_CAP_REACHED`.
4. **Guest Grant, Free Comp & Snapshot Immunity:** Grant `₱20 / 60m` -> verify `sales_ledger = ₱20`; edit preset to `₱25 / 60m` -> old ledger row still reads `₱20 / 60m`; grant `₱0 / 15m` free comp -> unlocks PC, `sales_ledger` unchanged; verify granting guest time on a member/maintenance PC returns `409 INVALID_STATE`.
5. **Guest Transfer & Per-PC Usage:** Move active session `PC-01 -> PC-02` -> both receive `session_ver` bump, `PC-01` gets its `time_logs` segment flushed and pulls `session: null`, `PC-02` pulls exact `remaining_seconds`, zero duplicate sales.
6. **Maintenance Auto-Kick, Reboot Persistence & Local Exit:** Enable `POST /api/owner/pcs/:pcId/maintenance` (`{ enabled: true }`) while session is active -> active session ends cleanly, member unused balance preserved, `pcs.is_maintenance = true` persists across a reboot `handshake`, and `POST /api/pc/maintenance/exit` clears it and logs maintenance `time_logs`.
7. **Member Lifecycle & Lazy Expiry:** Create account -> login on PC-01 -> attempt login on PC-02 (`409 MEMBER_ACTIVE_ELSEWHERE`) -> confirm transfer -> PC-01 receives kick signal -> test natural expiry on an offline PC then login on PC-02 (lazy settlement prevents `409` deadlock) -> ban account -> login returns `403 ACCOUNT_BANNED` with `ban_reason` + frozen `balance_seconds`.
8. **Brownout Reboot vs. Wi-Fi Reconnect & Offline Logout (`boot_id`):** Simulate active session -> call `handshake` with the **same `boot_id`** (Wi-Fi blip) -> session stays active; simulate offline member logout (`pending_member_logout` in `handshake`, even on a slot-full PC!) -> settles before `slotCap` and returns `session: null`; call `handshake` with a **new `boot_id`** (brownout reboot) -> expires old pending commands, ends session using `effective_end = now()`, returns `session: null` (locked), preserving remaining member balance after `now()`.
