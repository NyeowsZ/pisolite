# 09 — API Routes & Data Schema (High-Level Plan)

---

## Part 1: Routes Only

### A. Owner Routes *(Auth: Owner JWT — MVP `.env` Login; Dev Web UI & Expo APK)*

#### Auth & Shop Settings
- `POST /api/owner/login` — Validate `.env` owner username & password (`OWNER_USERNAME` / `OWNER_PASSWORD`) and mint signed Owner JWT *(multi-tenant signup / `POST /api/owner/shop` deferred)*.
- `POST /api/owner/realtime/token` — Mint short-lived, shop-scoped Supabase Realtime Broadcast JWT (`shop:<shop_id>`) for live Owner Web/Expo dashboard sync (returns `503` when `REALTIME_ENABLED !== 'true'`).
- `GET /api/owner/shop` — Fetch shop profile, plan slot cap, rate presets, lockscreen/alert/grace settings.
- `PATCH /api/owner/shop` — Update shop name, rate presets, wallpaper, `recovery_password`, low-time alert settings, and 5-min grace cleanup settings.

#### PC Management & QR Linking
- `GET /api/owner/pcs` — List all linked PCs with live status (`locked`, `in_use`, `paused`, `maintenance`, `offline_unlocked`, `offline`), active session summary, and concurrent slot usage.
- `GET /api/owner/pcs/offline-secrets` — Fetch decrypted per-PC `offline_otp_secret` list on fresh phone sign-in or cache refresh.
- `POST /api/owner/pcs/link` — Complete QR pairing (`pair_code` + PC label); creates PC, returns `pc_id` + `offline_otp_secret` (for phone cache) and excess-slot warning if applicable.
- `PATCH /api/owner/pcs/:pcId` — Rename PC or update numeric keypad code.
- `DELETE /api/owner/pcs/:pcId` — Unlink PC and immediately revoke `device_secret` (keeps historical sales/usage logs).

#### Live PC & Session Controls
- `POST /api/owner/pcs/:pcId/time` — Grant/add guest time using a versioned preset or custom `minutes` + `amount_pesos` (supports `₱0` free/promo/compensation grants); snapshots the grant terms, logs cash sale only if `amount_pesos > 0`, and emits `session` signal.
- `POST /api/owner/pcs/:pcId/pause` — Pause or resume active session; emits `session` signal.
- `POST /api/owner/pcs/:pcId/transfer` — Atomically move guest's `session_id` to `to_pc_id`; emits `session` signal to both PCs.
- `POST /api/owner/pcs/:pcId/kick` — End active session and re-lock PC immediately (or queue `lock_now` if `offline_unlocked`); bumps `session_ver` or `command_ver`.
- `POST /api/owner/pcs/:pcId/maintenance` — Stateful toggle (`{ enabled: boolean }`) for Maintenance Mode (`pcs.is_maintenance`, persists across reboots); enabling auto-kicks any active session first (saving member balance), disabling logs maintenance `time_logs`, and bumps `session_ver`.
- `POST /api/owner/pcs/:pcId/command` — Queue one-shot imperative power command (`restart`, `shutdown`); bumps `command_ver`.

#### Offline Sync, Sales & Usage
- `POST /api/owner/offline-grants/sync` — Idempotently sync paid offline-code grants queued on the owner's phone once internet returns.
- `GET /api/owner/sales` — Daily sales tally & money-in ledger (`Asia/Manila` UTC+8 default day boundaries; excludes maintenance/free/transfers).
- `GET /api/owner/usage` — Time-consumption log per session (`Asia/Manila` UTC+8 default day boundaries; guest + customer accounts + maintenance).

#### Customer Accounts (Regulars)
- `GET /api/owner/accounts` — List shop customer accounts, remaining minutes, and status (`active` / `banned`).
- `POST /api/owner/accounts` — Create customer account (Username + initial PIN + optional starting time bundle).
- `POST /api/owner/accounts/:accountId/topup` — Add minutes bundle to account and log cash sale.
- `PATCH /api/owner/accounts/:accountId/status` — Suspend/ban (kicks active PC & freezes balance) or unban account.

---

### B. PC Agent Routes *(Auth: `device_secret` — Go `LocalSystem` Service Only)*

#### Pre-Link Pairing *(Unauthenticated, Claim-Secret Protected)*
- `POST /api/pc/pair/init` — Generate temporary `pair_code` + RAM-only `claim_secret` for the `.exe` QR pairing screen.
- `GET /api/pc/pair/status` — Poll with `X-Claim-Secret` header until scanned & named by owner; claims `pc_id`, `device_secret`, and `offline_otp_secret`.

#### Boot Handshake, Heartbeat & Category Pulls
- `POST /api/pc/handshake` — Validate `device_secret`, read `prev_last_heartbeat_at`, settle any `pending_member_logout` **before** `settleExpiredSessions` and `slotCap.enforceCap` (`FOR UPDATE` on `shops`); uses RAM `boot_id` to clear stale brownout sessions (`effective_end = now()`) and old pending commands on genuine reboots while preserving active sessions on mid-game Wi-Fi reconnects (and persisting `is_maintenance` across reboots); accepts `local_state` and returns in-memory read-only Realtime/RLS token + `signal_versions` + initial `session`/`config`/`commands` snapshot.
- `POST /api/pc/selftest` — Increment `config_ver` during the `.exe` pre-lock self-test so the PC verifies live WebSocket + HTTPS pull end-to-end before engaging its first lockscreen.
- `POST /api/pc/heartbeat` — Renew active slot lease (`60–90s` zombie timeout; re-checks `slotCap` if lease expired), run lazy expiry settlement, report `local_state`, optionally request `refresh_token: true`, and return catch-all `signal_versions`.
- `POST /api/pc/maintenance/exit` — Exit remote maintenance when owner clicks **Lock PC Now** physically at the PC (clears `pcs.is_maintenance`, logs maintenance `time_logs`, bumps `session_ver`).
- `GET /api/pc/session` — Pull authoritative active session + `is_maintenance` state with server-computed **`remaining_seconds`** (wall-clock-proof; Go anchors to `GetTickCount64`).
- `GET /api/pc/config` — Pull shop branding, rates, wallpaper, `recovery_password_hash`, alert & 5-min grace settings (triggered by `config_ver` increase).
- `GET /api/pc/commands` — Pull pending one-shot commands (`lock_now | restart | shutdown`, triggered by `command_ver` increase).
- `POST /api/pc/commands/:commandId/ack` — Acknowledge command completion.

#### Customer Account Actions *(Relayed Through Go Service)*
- `POST /api/pc/member/login` — Verify Username + PIN on this PC (returns `banned` + frozen time if suspended, or `transfer_required` + active PC label if logged in elsewhere).
- `POST /api/pc/member/transfer-confirm` — Confirm kicking the previous PC and moving the member's session to this PC.
- `POST /api/pc/member/logout` — Stop consumption, save remaining seconds to account, and lock PC.
- `POST /api/pc/member/change-pin` — Allow active member to update their own PIN.

---

### C. Realtime Signals *(Read-Only WebSocket + RLS)*
- **PC Channel / Table (`postgres_changes`):** `pc_signals` *(Added to `supabase_realtime` publication; RLS: `SELECT` only where `role = 'authenticated'`, `scope = 'signal_readonly'`, and `pc_id = jwt.pc_id`)*
  - **Payload:** 3 monotonic counters (`session_ver`, `config_ver`, `command_ver`, `updated_at`) -> Go pulls `GET /api/pc/<category>` for every counter that increased (eliminates lost-update races).
- **Owner Channel (`Realtime Broadcast` — Private Channel):** `shop:<shop_id>` *(RLS on `realtime.messages`: `SELECT` only where `role = 'authenticated'`, `user_role = 'OWNER'`, and `topic = 'shop:' || shop_id`)*
  - **Payload:** Thin (~120B) refetch signal (`{ event, pc_id?, account_id?, updated_at }`) published non-fatally via Next.js `after()` -> Owner Web/Expo invalidates TanStack Query caches (falls back to adaptive polling on disconnect or `503`).

---

## Part 2: Conceptual Database Schema

### 1. `shops`
| Column | Purpose |
|---|---|
| `id` | Primary key |
| `owner_user_id` | Nullable during MVP `.env` auth; links to owner's Supabase Auth user when multi-tenant auth is enabled later |
| `name` | Shop display name |
| `plan_tier` | `free` \| `small_shop` *(other tiers TBD)* |
| `max_active_pcs` | Concurrent active PC cap (`1` Free, `3–5` Small Shop) |
| `rate_presets` | JSON list of presets (e.g., `₱5/15m`, `₱20/1h`, `₱50/3h`) |
| `settings` | JSON: wallpaper URL, low-time alert threshold & ping toggle, grace cleanup window (`5` mins default) |
| `recovery_password_hash` | Account-level long recovery password hash (`bcrypt` cost 10–12; offline admin fallback) |
| `created_at`, `updated_at` | Timestamps |

### 2. `pcs`
| Column | Purpose |
|---|---|
| `id` | Primary key (`pc_id`) |
| `shop_id` | FK -> `shops.id` |
| `label` | Owner-chosen display label (`PC-01`, `VIP-1`) |
| `keypad_number` | Shop-local integer (`1`, `2`, `3`...) — Stage 2 coin-box keypad guardrail |
| `device_secret_hash` | Hashed static per-PC secret (Deep Freeze–safe, revocable on unlink) |
| `offline_otp_secret_enc` | Encrypted shared HMAC secret for offline TOTP / Challenge-Response |
| `active_session_id` | Nullable FK -> `sessions.id` (swapped atomically on guest transfer) |
| `is_maintenance` | Boolean flag for Maintenance Mode (persists across reboots) |
| `maintenance_started_at` | Nullable timestamp for accurate maintenance `time_logs` |
| `last_boot_id` | Per-boot RAM UUID sent on handshake (distinguishes true reboots from Wi-Fi reconnects) |
| `last_local_state` | Last Go mode reported via heartbeat (e.g., `offline_unlocked`) so owner dashboard stays accurate after ISP recovery |
| `last_heartbeat_at` | Timestamp used to release zombie slots after `60–90s` |
| `unlinked_at` | Nullable soft-unlink timestamp (revokes auth while keeping history) |
| `created_at` | Timestamp |

### 3. `pc_pairing_tokens`
| Column | Purpose |
|---|---|
| `id` | Primary key |
| `pair_code` | Short-lived unique QR pairing code |
| `claim_secret_hash` | SHA-256 hash of RAM-only `claim_secret` required via `X-Claim-Secret` |
| `shop_id` | Nullable FK -> `shops.id` (populated once owner scans) |
| `pc_id` | Nullable FK -> `pcs.id` (populated once owner names & confirms) |
| `plain_device_secret_enc` | Short-lived encrypted handoff buffer (wiped on first authenticated handshake or expiry) |
| `claimed_at` | Timestamp when `.exe` fetched its credentials |
| `expires_at` | Short expiration timestamp (10 min TTL) |

### 4. `pc_signals` *(Strict Read-Only RLS Table for Realtime)*
| Column | Purpose |
|---|---|
| `pc_id` | Primary key / FK -> `pcs.id` (RLS enforces `pc_id = jwt.pc_id`) |
| `session_ver` | Monotonic counter incremented on session or maintenance changes |
| `config_ver` | Monotonic counter incremented on shop/PC config changes |
| `command_ver` | Monotonic counter incremented on 1-shot commands or unlink wakeup |
| `updated_at` | Timestamp bumped alongside counter updates |

### 5. `sessions` *(Server-Owned Timer Entity)*
| Column | Purpose |
|---|---|
| `id` | Primary key (`session_id`) |
| `shop_id` | FK -> `shops.id` |
| `type` | `guest` \| `member` |
| `customer_account_id` | Nullable FK -> `customer_accounts.id` (set when `type = member`) |
| `current_pc_id` | Nullable FK -> `pcs.id` (atomically updated on guest/member transfer) |
| `status` | `active` \| `paused` \| `ended` \| `kicked` |
| `remaining_seconds` | Authoritative seconds remaining (preserved cleanly when paused/transferred) |
| `ends_at` | Projected expiry timestamp while `active` |
| `started_at` | Session start timestamp |
| `segment_started_at` | Nullable start of current active PC segment (flushed & nulled on pause; reset on resume/transfer so paused time never inflates `time_logs`) |
| `ended_at` | Nullable timestamp |
*(Partial unique indexes enforce max 1 live session per `customer_account_id` AND max 1 live session per `current_pc_id` where `status IN ('active', 'paused')`.)*

### 6. `customer_accounts`
| Column | Purpose |
|---|---|
| `id` | Primary key |
| `shop_id` | FK -> `shops.id` |
| `username` | Case-insensitive unique per shop (`UNIQUE (shop_id, lower(username))`) |
| `pin_hash` | Hashed customer PIN |
| `balance_seconds` | Time bank stored in seconds/minutes (Option A) |
| `status` | `active` \| `banned` (frozen balance displayed on Ban UI) |
| `ban_reason` | Optional owner-provided reason shown on the Ban UI |
| `created_at`, `updated_at` | Timestamps |

### 7. `sales_ledger` *(Money In Only — Excludes Maintenance / Free / Transfers)*
| Column | Purpose |
|---|---|
| `id` | Primary key |
| `shop_id` | FK -> `shops.id` |
| `amount_pesos` | Paid amount in PHP (`> 0`; `₱0` free/promo grants skip `sales_ledger`) |
| `minutes_granted` | Immutable snapshot of minutes granted at sale time (preserves old promo terms like `₱10 / 2h` even if presets change later) |
| `preset_snapshot` | Optional label/version snapshot of the promo or rate preset used |
| `source` | `manual_cash` \| `offline_code` *(future: `coin_box`, `qrph`)* |
| `target_type` | `guest_session` \| `account_topup` |
| `session_id` | Nullable FK -> `sessions.id` |
| `pc_id` | Nullable FK -> `pcs.id` (guest & offline-code grants) |
| `customer_account_id` | Nullable FK -> `customer_accounts.id` |
| `idempotency_key` | Unique per `shop_id` (nullable); prevents duplicate offline syncs or future payment webhooks |
| `created_at` | Sale timestamp (uses `granted_at` on offline syncs) |

### 8. `time_logs` *(Time Consumption Only — Separate From Revenue)*
| Column | Purpose |
|---|---|
| `id` | Primary key |
| `shop_id` | FK -> `shops.id` |
| `pc_id` | FK -> `pcs.id` |
| `session_id` | Nullable FK -> `sessions.id` |
| `customer_account_id` | Nullable FK -> `customer_accounts.id` |
| `session_type` | `guest` \| `member` \| `maintenance` |
| `seconds_consumed` | Actual time consumed on that PC |
| `started_at` | Timestamp |
| `ended_at` | Timestamp |

### 9. `pc_commands`
| Column | Purpose |
|---|---|
| `id` | Primary key |
| `pc_id` | FK -> `pcs.id` |
| `action` | `lock_now` \| `restart` \| `shutdown` *(1-shot imperative commands only)* |
| `status` | `pending` \| `acked` \| `expired` |
| `created_at` | Timestamp |
| `acked_at` | Nullable timestamp |

### 10. `auth_rate_limits` *(Serverless-Safe Brute-Force Throttling)*
| Column | Purpose |
|---|---|
| `key` | Primary key (`owner_login:<ip>`, `member_auth:<pc_id>:<lower_username>`, `pair_init:<ip>`) |
| `failed_count` | Failed attempts in current window |
| `window_started_at` | Window start timestamp |
| `blocked_until` | Nullable cooldown expiry timestamp |
