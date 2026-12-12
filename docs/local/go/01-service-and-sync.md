# Go 01 — Service Lifecycle, Cloud Sync, Monotonic Timer & Offline Crypto

## 1. Directory & Deep Freeze–Safe Storage Layout
Keep executables and data cleanly separated so ACLs stay simple and Deep Freeze behaves predictably:

- **Binaries (`C:\Program Files\PisoLite\`):** Read-only for standard users; holds `pisolite-agent.exe` and `pisolite-ui.exe`.
- **Protected Data (`C:\ProgramData\PisoLite\`):** Restricted with `LocalSystem`-only Windows ACLs (written once during QR pairing **before** Deep Freeze is enabled):
  - `credentials.dat` — DPAPI-encrypted (`CryptProtectData` with `CRYPTPROTECT_LOCAL_MACHINE`, Deep Freeze–safe since frozen alongside Windows machine keys) storing `{ pc_id, device_secret, offline_otp_secret, api_base_url }`. *(Realtime WSS URL & anon key are delivered dynamically by `POST /api/pc/handshake` so Supabase projects/keys can rotate without rebuilding `.exe` binaries.)*
  - `cached_config.dat` — DPAPI-encrypted last known `{ shop_name, pc_label, rate_presets, recovery_password_hash, grace_minutes, low_time_alert_minutes, low_time_ping_enabled, wallpaper_url, wallpaper_rev }` so offline boots still render the shop lockscreen cleanly without exposing hashes/config to edits. *(Deep Freeze note: if the owner changes `recovery_password` after freezing the disk, a rebooted frozen PC retains the previously frozen hash while offline until thawed once; phone-generated TOTP and Challenge-Response remain unaffected since `offline_otp_secret` never rotates.)*
  - `wallpaper.bin` — locally cached shop wallpaper (refreshed whenever `wallpaper_url` changes; Go enforces **HTTPS-only** URLs, allowed `image/*` content types, and a **5 MB max size cap** before writing; served to Tauri over `/ipc/assets/wallpaper`).
  - `logs\agent.log` — small size-capped rotating log (e.g., max 2 MB, 1 backup) for real-PC troubleshooting; strictly redacts secrets, tokens, and customer PINs.
- **WebView2 Cache (`%LOCALAPPDATA%\PisoLite\webview2`):** Stored in the active Windows user's native local AppData directory (outside `LocalSystem`-only `C:\ProgramData\PisoLite\`) so WebView2 never hits parent-folder ACL traversal errors, wipes cleanly with Deep Freeze, and is purged on uninstall.
- **RAM-Only Secrets & Active End Time (Never Written to Disk):**
  - Short-lived Realtime/RLS JWTs from `POST /api/pc/handshake` live **strictly in RAM**.
  - The active session's countdown anchor (`anchor_mono_ms`, `anchor_remaining_sec`) also lives **strictly inside Session 0 `LocalSystem` RAM**—never in a local file that a customer could copy, edit, or replay later, and guaranteed to vanish cleanly on brownout/reboot.

---

## 2. Internal Concurrency: Single-Owner `Coordinator` State Machine
To keep the Go service simple, modular, and free of mutex deadlocks or race conditions:
- **One `Coordinator` goroutine** owns all mutable state (`mode`, `session`, `config`, `graceTimer`).
- Three lightweight independent worker loops (**Handshake/Heartbeat**, **Realtime Signal**, **1-Second Monotonic Tick**) plus the **IPC HTTP/WS server** and **Windows Session watcher** simply send typed events into the Coordinator's channel.
- Every state transition inside the Coordinator atomically executes 3 deterministic actions:
  1. Toggle `Ctrl+Alt+Del` / Task Manager policies if crossing between locked and unlocked/maintenance.
  2. Emit `LOCK_ENGAGE` or `LOCK_RELEASE` to `pisolite-agent.exe --helper`.
  3. Broadcast `STATE_UPDATE` over local WS to `pisolite-ui.exe`.

---

## 3. Startup & Sync Loop
1. **Service Boot (`LocalSystem` in Session 0 — SCM 30s Rule):**
   - Generate a random in-memory **`boot_id` (UUID)** (never written to disk) + per-boot `PISOLITE_IPC_TOKEN` and `PISOLITE_HELPER_TOKEN`.
   - Start local loopback IPC server (`127.0.0.1:0`) and Admin Named Pipe (`\\.\pipe\PisoLiteAdminControl`), then **report `SERVICE_RUNNING` to Windows SCM immediately (<200ms)** *before* launching any network calls (prevents Windows Error 1053 on slow Wi-Fi).
   - Load & decrypt `C:\ProgramData\PisoLite\credentials.dat`.
   - If unpaired -> set state to `PAIRING`, call `POST /api/pc/pair/init` (keeping the returned 32-byte `claim_secret` strictly in RAM), and poll `GET /api/pc/pair/status?pair_code=...` with `X-Claim-Secret` header every 3s until claimed. When `expires_at` (10 min) passes, seamlessly auto-reinit a fresh `pair_code` + `claim_secret` and update the QR screen.
   - If paired -> immediately engage fail-safe `LOCKED` (using `cached_config.dat`) *before* waiting for Wi-Fi/internet, while starting the boot handshake in parallel.
2. **Boot Handshake (`POST /api/pc/handshake` with `{ boot_id, local_state, pending_member_logout? }`):**
   - **Reboot vs. Reconnect:** Because `boot_id` stays constant for the lifetime of this service boot and changes on every Windows restart, the backend clears stale brownout sessions (`effective_end = now()`) and old pending commands on genuine reboots while **preserving active sessions** if Go re-handshakes after a mid-session Wi-Fi drop. *(Server-side `pcs.is_maintenance = true` persists across reboots so Windows Updates, game installs, and Deep Freeze thawing survive restarts seamlessly.)*
   - **Offline Member Logout Flush Order & Heartbeat Gate:** If a member manually logged out while internet was down, Go holds RAM-only `pending_member_logout: { session_id, remaining_seconds }` and **gates/pauses the 30s heartbeat worker** until `pending_member_logout` is flushed (via `POST /api/pc/handshake` or `POST /api/pc/member/logout` *before* applying any `GET /api/pc/session` pull) so heartbeats never overwrite `prev_last_heartbeat_at` before offline logout settles and stale cloud state never momentarily re-unlocks the PC.
   - **200 OK:** Store `realtime_url`, `realtime_anon_key`, `realtime_token`, `realtime_ttl_seconds`, and `signal_versions: { session_ver, config_ver, command_ver }` in RAM, cache wallpaper if changed, connect `internal/realtime`, and apply initial `config` / `commands`.
   - **`OFFLINE_UNLOCKED` / Local-Maintenance Reconnect Guard:** If the PC is currently in `OFFLINE_UNLOCKED` (or local offline `MAINTENANCE`) when internet returns, **never** let `snapshot.session = null` re-lock the PC on the paying customer! Restore Realtime + heartbeats (reporting `local_state: 'offline_unlocked'` so the owner sees it on their phone) and only exit `OFFLINE_UNLOCKED` upon local **Lock PC Now**, an explicit `lock_now` command from `GET /api/pc/commands`, remote maintenance (`is_maintenance = true`), or a new active cloud session (**Add Time**).
   - **403 `SLOT_CAP_REACHED` (Handshake & Expired-Lease Heartbeat):**
     - During `SELFTEST`: stay unlocked in `ERROR_UNLOCKED` showing clear slot-full guidance + **Retry Self-Test** (never drop into `SLOT_BLOCKED` with empty cache).
     - During normal operation: transition to `SLOT_BLOCKED` and retry handshake every 30s until a slot opens or owner upgrades. *(Passive guard: never slam `SLOT_BLOCKED` over an active `ACTIVE_GUEST`, `ACTIVE_MEMBER`, `MAINTENANCE`, or `OFFLINE_UNLOCKED` session — stay passive in the background so a 95s Wi-Fi blip never kicks a paying player mid-game, and transition to `SLOT_BLOCKED` only once that session finishes and locks.)*
   - **Global 401 `DEVICE_UNLINKED` Handler:** Checked globally across **all** `/api/pc/*` responses (handshake, heartbeat, session, config, commands) — immediately stops the heartbeat loop, closes the Realtime WebSocket, ends any active session, deletes `credentials.dat` (if unfrozen), and drops cleanly to `PAIRING`.
   - **Network Offline / Timeout:** Stay in `LOCKED` using `cached_config.dat` (allowing offline TOTP/Challenge/Recovery unlocks) and retry handshake with capped exponential backoff (`5s -> 10s -> 20s -> 30s`).
3. **Read-Only Realtime Signal -> Counter-Driven Category HTTPS Pulls:**
   - Receiving a `pc_signals` update (`{ session_ver, config_ver, command_ver }`) compares each counter against Go's RAM `signal_versions` and immediately triggers `GET /api/pc/<category>` for **every** counter that increased (eliminating lost updates when two categories change back-to-back).
   - **Post-Join & Disconnect Self-Heal:** Right after initial `phx_join` `ok` (closing the handshake-to-join gap) and whenever the WebSocket disconnects and reconnects, Go flushes any `pending_member_logout` first, then fetches a fresh 1-shot full pull (`GET /api/pc/session`, `GET /api/pc/config`, `GET /api/pc/commands`) so no time grant, kick, or setting change missed during the drop is ever lost.
4. **Heartbeat Loop (`POST /api/pc/heartbeat`):**
   - Runs every **30 seconds** (safely inside the backend's 60–90s zombie slot timeout; gated while `pending_member_logout` is pending flush).
   - Compares returned `signal_versions: { session_ver, config_ver, command_ver }` against RAM counters as a 30s catch-all sync in case a Realtime frame was ever dropped.
   - Sends `refresh_token: true` once >75% of `realtime_ttl_seconds` has elapsed; pushes the newly returned `realtime_token` live over the existing WebSocket without dropping the connection.
   - Handles `403 SLOT_CAP_REACHED` (on expired lease) with the exact same passive active-session guard as handshake, and handles `401 DEVICE_UNLINKED` globally.

---

## 4. Minimal Supabase Realtime Client (`internal/realtime`)
Keep this intentionally tiny (~100–150 lines using a standard Go WebSocket library like `coder/websocket` or `gorilla/websocket`):
- **Endpoint:** `wss://<project>.supabase.co/realtime/v1/websocket?apikey=<supabase_anon_key>&vsn=1.0.0`
- **Join Frame (`phx_join`):** Subscribes to topic `realtime:public:pc_signals` with:
  - `config.postgres_changes`: `[{ event: "UPDATE", schema: "public", table: "pc_signals", filter: "pc_id=eq.<pc_id>" }]`
  - `access_token`: in-memory `realtime_token` (enforced by Supabase RLS to read only this PC's row).
- **Keepalive (`phx_heartbeat`):** Sent every **30 seconds** on topic `phoenix`; if no reply within 10s, close and reconnect cleanly.
- **Live Token Refresh:** On heartbeat token renewal, send a single `access_token` push frame on the active topic so the socket stays open seamlessly.
- **Low-Complexity Fallback:** If the socket drops for any reason, back off (`2s -> 5s -> 15s -> 30s`), reconnect, and run a 1-shot full pull (`session`, `config`, `commands`).

---

## 5. Wall-Clock-Proof Monotonic Countdown (`internal/timer`)
- **Never Trust Windows System Clock:** When `GET /api/pc/session` returns `remaining_seconds`:
  - `anchor_mono_ms = GetTickCount64()`
  - `anchor_remaining_sec = remaining_seconds`
- **Tamper-Resistant Storage:** Both anchor values stay strictly inside Session 0 `LocalSystem` RAM (no disk file to edit or replay).
- Every 1s tick: `current_remaining = max(0, anchor_remaining_sec - (GetTickCount64() - anchor_mono_ms) / 1000)`.
- **Mid-Session Offline Continuity:** If internet drops mid-game, the monotonic countdown continues accurately and locks immediately at `0` with zero network connectivity.
- **Brownout Behavior:** Session state is never written to disk; on power return, the PC boots cleanly into `LOCKED` and handshake reconciles/clears any stale session server-side.

---

## 6. Pure-Offline Verification (`internal/offline`, MVP Unlock Scope)
Uses the exact byte-for-byte interop spec shared with Expo ([docs/server/03-libs-and-workflows.md](../../server/03-libs-and-workflows.md)):
- **Primary — TOTP (`±4 min` Forgiving Window):**
  - Decode hex `offline_otp_secret` into **32 raw bytes** (`secret_bytes = hex.DecodeString(...)`) and compute `HMAC-SHA256(secret_bytes, "totp:" + floor(unix_sec / 60))` -> first 4 bytes big-endian (`& 0x7fffffff`) `% 1_000_000` -> zero-padded **6-digit numeric code** across `bucket - 4 .. bucket + 4`.
  - Tracks recently used codes in RAM (`replayGuard`) to prevent replay.
- **Backup — Challenge-Response (Clock-Proof):**
  - On `/ipc/offline/challenge`, generates a random 4-char code from unambiguous alphabet `23456789ABCDEFGHJKLMNPQRSTUVWXYZ` (valid 3 mins) stored in a **single active RAM challenge slot** (cleared immediately on the first verify attempt, pass or fail, so it cannot be brute-forced).
  - Verifies the **6-digit numeric response** computed via `HMAC-SHA256(secret_bytes, "chal:" + UPPER(challenge))` (same 4-byte truncation) — works even if the PC CMOS battery is dead.
- **Recovery Password Fallback:**
  - Verifies against `cached_config.dat`'s `recovery_password_hash` via `golang.org/x/crypto/bcrypt` for offline local maintenance when the owner's phone is unavailable.
- **Local Brute-Force Throttling:** After 5 consecutive failed offline unlock or uninstall auth attempts, enforce a 30-second RAM cooldown (`RATE_LIMITED`) so nobody can brute-force 6-digit codes or the recovery password locally.
- **MVP Scope:** Valid TOTP or Challenge-Response transitions to `OFFLINE_UNLOCKED` (pure unlock; action-encoded duration codes deferred post-MVP).
