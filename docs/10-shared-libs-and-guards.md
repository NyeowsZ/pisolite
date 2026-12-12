# 10 — Shared Libs, Guards & Route Mapping (High-Level Spec)

> **Why keep this concise spec:** Defining the shared guards and helper libs upfront keeps every backend route thin, prevents duplicated auth/validation logic, and makes agentic implementation much cleaner and less error-prone.

---

## Part 1: Reusable Libs & Guards

### 1. `auth` *(Owner Request Guard — Web & Expo App)*
- **a. `isAuth` (`verifyOwner`)** — Validates Owner JWT (minted by `POST /api/owner/login` using server `.env` credentials during MVP; drop-in swap to multi-tenant Supabase Auth later) and resolves `shop_id`.
- **b. `role`** — Currently `owner` *(extensible for post-MVP `attendant` / bantay permissions)*.
- **c. `assertOwnership`** — Verifies target `pc_id` or `account_id` belongs to the authenticated `shop_id`.
- **d. `ttl`** — Signed Owner JWT TTL (configurable via env).

### 2. `pcAuth` *(PC Device Guard — Zero Owner Privileges)*
- **a. `verifyDevice`** — Validates `device_secret` against `pcs.device_secret_hash`.
- **b. `isLinked`** — Immediately rejects revoked/unlinked PCs (`pcs.unlinked_at IS NOT NULL`).
- **c. `scope`** — Returns strictly `{ pc_id, shop_id }` (never grants owner-level access).

### 3. `jwt` *(In-Memory Read-Only Realtime Token Minter)*
- **a. `mintPcSignalToken(pcId)`** — Signs a Supabase-compatible JWT carrying `{ role: 'authenticated', aud: 'authenticated', sub: pcId, iat, exp, pc_id: pcId, scope: 'signal_readonly' }` for `pc_signals` RLS (with `pc_signals` added to `supabase_realtime` publication).
- **b. `mintOwnerRealtimeToken(shopId)`** — Signs a shop-scoped Supabase Realtime Broadcast JWT carrying `{ role: 'authenticated', aud: 'authenticated', sub: shopId, iat, exp, user_role: 'OWNER', shop_id: shopId }` for private channel `shop:<shop_id>` (6h TTL; gated by `REALTIME_ENABLED=true`).
- **c. `ttl`** — Short-lived for PCs (e.g., `15–60 min`), held strictly in RAM on the Go service and renewed automatically (never written to disk -> Deep Freeze safe).

### 4. `slotCap` *(Concurrent Active-Slot Enforcement)*
- **a. `zombieTimeoutSec`** — `60–90s` missed-heartbeat threshold before an unplugged/crashed PC releases its slot.
- **b. `countActivePcs(shopId)`** — Counts linked PCs with fresh heartbeats.
- **c. `enforceCap(shopId, pcId)`** — Validates against `shops.max_active_pcs` (`1` Free, `3–5` Small Shop) inside a `SELECT ... FROM shops FOR UPDATE` transaction + atomic `last_heartbeat_at = now()` on handshake and expired-lease heartbeats; returns warning flags during QR linking.

### 5. `realtime` *(Read-Only Signal Emitter)*
- **a. `emitSignal(pcId, category)`** — Atomically increments `pc_signals.session_ver`, `config_ver`, or `command_ver` (plus `updated_at`) so Supabase Realtime pushes a tiny read-only ping with zero lost-update races.
- **b. `emitMany(pcIds, category)`** — Emits to multiple PCs at once (e.g., source + target PC during a transfer).
- **c. `publishOwnerSignal(shopId, payload)`** — Dispatches a thin (~120B, zero-PII) refetch signal to private Broadcast topic `shop:<shop_id>` via Supabase HTTP Broadcast inside Next.js `after()` (non-fatal, standalone script fallback, supports both `sb_secret_` and legacy `eyJ` keys).

### 6. `accountGuard` *(`isBanned` & Member Auth)*
- **a. `verifyMember(shopId, username, pin)`** — Validates customer username + `pin_hash` scoped to the shop.
- **b. `isBanned`** — Checks `customer_accounts.status === 'banned'`.
- **c. `reason` & Frozen Balance** — Returns `{ banned: true, reason?, balance_seconds }` so the lockscreen renders the Ban UI with frozen time for counter refund/settlement.
- **d. `checkConcurrency(accountId, targetPcId)`** — Detects if the member is already logged into another PC and returns `{ transfer_required: true, active_pc_label, source_offline }`.

### 7. `sessionEngine` *(Server-Owned Timer & State Transitions)*
- **a. `grantGuestTime`** — Settles expired sessions, guards against member/maintenance PCs (`409 INVALID_STATE`), creates/extends `sessions`, calls `ledger.recordSale`, bumps `session_ver`.
- **b. `transferSession`** — Flushes `time_logs` segment for `from_pc_id`, atomically swaps `active_session_id` / `current_pc_id` + resets `segment_started_at = now()`, calls `realtime.emitMany`.
- **c. `endSession`** — Closes/kicks session, writes `ledger.recordUsage`, refunds unused seconds back to `customer_accounts` if `member`, bumps `session_ver`.
- **d. `settleExpiredSessions`** — Lazily finalizes any `status = 'active' AND ends_at <= now()` sessions inside a `FOR UPDATE` tx at the top of all session/PC/account mutations and reads (writes `time_logs` if `segment_started_at IS NOT NULL`, zeros member balance, clears `active_session_id`) without needing a cron job.
- **e. `clearBrownoutSession`** — On boot handshake (`boot_id != last_boot_id`), expires prior pending commands and cleanly ends any stale interrupted session using `effective_end = now()` (no auto-resume; preserves remaining member balance after `now()` while preventing firewall-blocking refund exploits; leaves `pcs.is_maintenance` intact).
- **f. `setMaintenance`** — Idempotently toggles `pcs.is_maintenance` + `maintenance_started_at` (auto-kicking any active session when enabling, logging maintenance `time_logs` when disabling) and bumps `session_ver`.

### 8. `offlineOtp` *(Pure-Offline Crypto Spec — Shared Between Phone App & Go Service)*
- **a. `generateSecret`** — Generates per-PC `offline_otp_secret` on QR link.
- **b. `totp` (Primary)** — 1-way time-based 6-digit numeric HMAC code with forgiving `±4 min` window purely to unlock an offline PC *(action-encoded counter codes deferred post-MVP)*.
- **c. `challengeResponse` (Backup)** — 4-char PC challenge -> 6-digit numeric phone response (100% clock-proof for dead CMOS batteries).
- **d. `replayGuard`** — Tracks recently redeemed codes/challenges in memory to prevent reuse.

### 9. `ledger` *(Idempotent Sales vs. Usage Accounting)*
- **a. `recordSale`** — Writes `sales_ledger` strictly for paid money-in (`manual_cash`, `offline_code`, future `coin_box`/`qrph`) with `idempotency_key`; never called for maintenance, free grants, or transfers.
- **b. `recordUsage`** — Writes `time_logs` strictly for time consumption per session (guest, member, maintenance).

---

## Part 2: Route -> Libs / Guards Map

| Route Group (`09-routes-and-schema.md`) | Primary Guards | Shared Libs Used |
|---|---|---|
| `POST /api/owner/realtime/token` | `auth` (`isAuth`, `role`) | `jwt.mintOwnerRealtimeToken` *(503 if Realtime disabled)* |
| `GET / PATCH /api/owner/shop` | `auth` (`isAuth`, `role`) | `realtime.emitMany` *(on config change)*, `realtime.publishOwnerSignal` |
| `POST /api/owner/pcs/link` | `auth` (`isAuth`, `role`) | `slotCap` *(warn)*, `offlineOtp.generateSecret`, `realtime.publishOwnerSignal` |
| `GET / PATCH / DELETE /api/owner/pcs/*` | `auth` (`isAuth`, `assertOwnership`) | `realtime.emitSignal` *(unlink)*, `offlineOtp` *(decrypt on `/offline-secrets`)*, `realtime.publishOwnerSignal` *(on PATCH/DELETE)* |
| `POST /api/owner/pcs/:pcId/time` | `auth` (`isAuth`, `assertOwnership`) | `sessionEngine.grantGuestTime`, `ledger.recordSale`, `realtime.emitSignal`, `realtime.publishOwnerSignal` |
| `POST /api/owner/pcs/:pcId/pause \| kick` | `auth` (`isAuth`, `assertOwnership`) | `sessionEngine`, `ledger.recordUsage`, `realtime.emitSignal`, `realtime.publishOwnerSignal` |
| `POST /api/owner/pcs/:pcId/transfer` | `auth` (`isAuth`, `assertOwnership`) | `sessionEngine.transferSession`, `realtime.emitMany`, `realtime.publishOwnerSignal` |
| `POST /api/owner/pcs/:pcId/maintenance` | `auth` (`isAuth`, `assertOwnership`) | `sessionEngine.setMaintenance`, `ledger.recordUsage`, `realtime.emitSignal` (`session`), `realtime.publishOwnerSignal` |
| `POST /api/owner/pcs/:pcId/command` | `auth` (`isAuth`, `assertOwnership`) | `realtime.emitSignal` (`command`) |
| `POST /api/owner/offline-grants/sync` | `auth` (`isAuth`, `assertOwnership`) | `ledger.recordSale` *(idempotent, `created_at = granted_at`)*, `realtime.publishOwnerSignal` |
| `GET /api/owner/sales \| usage` | `auth` (`isAuth`, `role`) | `sessionEngine.settleExpiredSessions`, `ledger` *(read queries)* |
| `GET / POST / PATCH /api/owner/accounts*` | `auth` (`isAuth`, `assertOwnership`) | `sessionEngine.settleExpiredSessions`, `ledger.recordSale` *(top-up)*, `sessionEngine.endSession` *(on ban)*, `realtime.emitSignal`, `realtime.publishOwnerSignal` *(on POST/PATCH)* |
| `POST /api/pc/pair/*` | *(Unauthenticated; `X-Claim-Secret` on status)* | `offlineOtp.generateSecret` *(on link)* |
| `POST /api/pc/handshake` | `pcAuth` (`verifyDevice`, `isLinked`) | `sessionEngine.settleExpiredSessions`, `slotCap.enforceCap` (`FOR UPDATE`), `sessionEngine.clearBrownoutSession`, `jwt.mintPcSignalToken`, `realtime.publishOwnerSignal` |
| `POST /api/pc/selftest` | `pcAuth` (`verifyDevice`, `isLinked`) | `realtime.emitSignal` (`config` self-test ping) |
| `POST /api/pc/heartbeat` | `pcAuth` (`verifyDevice`, `isLinked`) | `sessionEngine.settleExpiredSessions`, `slotCap.enforceCap` *(on expired lease)*, `realtime.publishOwnerSignal` *(on `local_state` or expiry change)* |
| `POST /api/pc/maintenance/exit` | `pcAuth` (`verifyDevice`, `isLinked`) | `sessionEngine.setMaintenance(false)`, `ledger.recordUsage`, `realtime.emitSignal`, `realtime.publishOwnerSignal` |
| `GET /api/pc/session \| config \| commands` | `pcAuth` (`verifyDevice`, `isLinked`) | `sessionEngine.settleExpiredSessions` *(on `/session`)* |
| `POST /api/pc/commands/:id/ack` | `pcAuth` (`verifyDevice`, `isLinked`) | *(Marks command acked)* |
| `POST /api/pc/member/login \| transfer-confirm` | `pcAuth` (`verifyDevice`, `isLinked`) | `accountGuard` (`verifyMember`, `isBanned`, `checkConcurrency`), `sessionEngine`, `realtime.emitMany`, `realtime.publishOwnerSignal` |
| `POST /api/pc/member/logout \| change-pin` | `pcAuth` (`verifyDevice`, `isLinked`) | `accountGuard`, `sessionEngine.endSession`, `ledger.recordUsage`, `realtime.publishOwnerSignal` *(on logout)* |
