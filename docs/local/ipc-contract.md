# Local PC — Shared Go <-> Tauri IPC Contract

Both the **Go Agent (`pisolite-agent.exe`)** and the **Tauri 2 Display UI (`pisolite-ui.exe`)** implement this exact contract. Neither side invents ad-hoc states or bypasses this channel.

---

## 1. Transport, Port & Auth Handshake
- **Transport:** Loopback HTTP + WebSocket bound strictly to `127.0.0.1:0` (OS-assigned ephemeral port on Go Service boot so it never collides with games or other local apps).
- **Safe Credential Handoff (No CLI Flags):**
  - On startup, the Go Service generates two random 32-byte hex tokens in RAM:
    - `PISOLITE_IPC_TOKEN` — passed exclusively to `pisolite-ui.exe` via its process **environment block** (`CreateEnvironmentBlock` + env override), along with `PISOLITE_IPC_PORT`.
    - `PISOLITE_HELPER_TOKEN` — passed exclusively to `pisolite-agent.exe --helper` via its process environment block.
  - Tokens are **never** passed on the command line (where any local process can inspect `Win32_Process.CommandLine`).
  - Tauri's minimal Rust shim exposes one read-only invoke command `get_ipc_config() -> { port, token }` to the TypeScript frontend.
- **Request Authentication:**
  - HTTP routes: `Authorization: Bearer <PISOLITE_IPC_TOKEN>` (validated with constant-time compare).
  - WebSocket & local asset URLs: `ws://127.0.0.1:<port>/ipc/ws?token=<PISOLITE_IPC_TOKEN>` and `http://127.0.0.1:<port>/ipc/assets/wallpaper?token=<PISOLITE_IPC_TOKEN>`.
- **Authority Rule:** Go is the **single source of truth**. Tauri never calls the cloud backend, never holds `device_secret` or `offline_otp_secret`, and never runs authoritative timers.
- **Service Restart Cleanup:** Whenever the Go Service boots, it terminates any orphaned `pisolite-ui.exe` or `pisolite-agent.exe --helper` from a previous run and spawns fresh instances with the new per-boot tokens.

---

## 2. State Machine & Wire Envelopes (Go -> Tauri)
On WebSocket connect (and via `GET /ipc/state` for hydration), Go immediately emits a `STATE_UPDATE` snapshot. Every WS frame uses a simple ordered envelope:

```json
{ "type": "STATE_UPDATE", "seq": 14, "mode": "LOCKED", "data": { ... } }
```

| `mode` | Tauri Window Shown (MVP) | `data` Payload Fields |
|---|---|---|
| `PAIRING` | `lockscreen` (QR pairing view) | `{ pair_code, qr_payload, expires_at }` *(where `qr_payload = "pisolite://pair?code=<pair_code>"`)* |
| `SELFTEST` | `lockscreen` (pre-lock self-test checklist) | `{ steps: [{ name, status: 'pending'\|'pass'\|'fail', detail? }] }` |
| `LOCKED` | `lockscreen` (main customer lockscreen) | `{ shop_name, pc_label, rate_presets, has_wallpaper, wallpaper_rev, is_online, grace_cleanup_active, grace_minutes }` |
| `ACTIVE_GUEST` | `actionbar` (right-side desktop bar — carries timer) | `{ pc_label, remaining_seconds, low_time_alert, low_time_ping, is_online }` |
| `ACTIVE_MEMBER` | `actionbar` (right-side desktop bar — timer + account actions) | `{ pc_label, remaining_seconds, member_username, low_time_alert, low_time_ping, is_online }` |
| `PAUSED` | `lockscreen` (paused overlay) | `{ pc_label, remaining_seconds, member_username? }` |
| `MAINTENANCE` | `actionbar` (maintenance badge + Lock Now) | `{ pc_label, started_by: 'remote'\|'recovery' }` |
| `OFFLINE_UNLOCKED` | `actionbar` (offline unlock badge + Lock Now) | `{ pc_label, unlocked_via: 'totp'\|'challenge' }` |
| `SLOT_BLOCKED` | `lockscreen` (active PC cap notice) | `{ active_count, max_active_pcs, pc_label }` |
| `ERROR_UNLOCKED` | `actionbar` (diagnostic banner — PC stays unlocked) | `{ failed_step, message }` |

*(Note: A separate floating always-on-top in-game time pill is deferred post-MVP; `actionbar` handles the active countdown display + audio alert for MVP.)*

### High-Frequency Tick Event (`TIMER_TICK`)
Broadcast once per second during `ACTIVE_GUEST` and `ACTIVE_MEMBER`:
```json
{
  "type": "TIMER_TICK",
  "seq": 15,
  "data": {
    "remaining_seconds": 59,
    "low_time_alert": true,
    "trigger_ping": true
  }
}
```
- `low_time_alert` becomes `true` when `remaining_seconds <= low_time_alert_minutes * 60` (default `60s`), triggering a red pulse on the Action Bar timer.
- `trigger_ping` is `true` **once** on the tick that crosses the threshold (when `low_time_ping_enabled = true`) so Tauri plays its local offline audio ping even if the customer is inside a fullscreen game.

---

## 3. Local Actions (Tauri -> Go HTTP Routes)
All responses use a consistent JSON envelope: `{ "ok": true, ... }` or `{ "ok": false, "code": "...", "message": "..." }`.

- **`GET /ipc/state`** — Returns current `{ mode, seq, data }` snapshot.
- **`GET /ipc/assets/wallpaper?token=<token>`** — Streams the locally cached shop wallpaper (`image/jpeg` | `image/png` | `image/webp`) from `C:\ProgramData\PisoLite\` so offline boots still render shop branding (`404` if none configured).
- **`POST /ipc/member/login`** — `{ username, pin }`
  - Go relays to `POST /api/pc/member/login`.
  - Responses:
    - `{ ok: true }` *(Go emits `STATE_UPDATE: ACTIVE_MEMBER`)*
    - `{ ok: false, code: 'INVALID_CREDENTIALS' | 'ZERO_BALANCE' | 'RATE_LIMITED' | 'INVALID_STATE' | 'OFFLINE' }`
    - `{ ok: false, code: 'ACCOUNT_BANNED', reason, balance_seconds }` *(Tauri shows Ban UI with frozen time)*
    - `{ ok: false, code: 'MEMBER_ACTIVE_ELSEWHERE', active_pc_label, source_offline }` *(Tauri shows Transfer Confirmation modal)*
- **`POST /ipc/member/transfer-confirm`** — `{ username, pin }` -> Go relays to `POST /api/pc/member/transfer-confirm` (returns `INVALID_CREDENTIALS | RATE_LIMITED | INVALID_STATE | ACCOUNT_BANNED | OFFLINE` on failure).
- **`POST /ipc/member/logout`** — `{}` -> If online, Go calls `POST /api/pc/member/logout`, triggers immediate safe user-window cleanup, and transitions to `LOCKED`. If offline, Go stops the monotonic timer immediately, stores RAM-only `pending_member_logout: { session_id, remaining_seconds }`, triggers immediate cleanup, transitions to `LOCKED`, and flushes it on reconnect *before* applying any `/api/pc/session` pull.
- **`POST /ipc/member/change-pin`** — `{ current_pin, new_pin }` -> Go relays to `POST /api/pc/member/change-pin` (returns `INVALID_CREDENTIALS | RATE_LIMITED | INVALID_STATE | OFFLINE` on failure).
- **`POST /ipc/offline/challenge`** — `{}` -> `{ ok: true, challenge_code, expires_in_sec }` *(replaces the single active RAM challenge slot)*.
- **`POST /ipc/offline/unlock`** — `{ method: 'totp' | 'challenge' | 'recovery', code, challenge_code? }`
  - Verified purely offline in Go (with simple local brute-force throttling -> `RATE_LIMITED` after repeated failed attempts); transitions to `OFFLINE_UNLOCKED` (or `MAINTENANCE` for `recovery`).
- **`POST /ipc/local/lock-now`** — `{}` -> Guarded strictly to `mode IN (OFFLINE_UNLOCKED, MAINTENANCE)` (`INVALID_STATE` otherwise). Re-locks the PC cleanly; if exiting remote maintenance (`started_by = 'remote'`) while online, Go calls `POST /api/pc/maintenance/exit` so the server clears `pcs.is_maintenance` and logs maintenance `time_logs` cleanly.
- **`POST /ipc/selftest/retry`** — `{}` -> Guarded strictly to `mode == ERROR_UNLOCKED` (`INVALID_STATE` otherwise); re-runs the automated pre-lock self-test.
- **`GET /ipc/uninstall/preflight`** — `{}` -> Returns `{ ok: true, is_paired: boolean, deep_freeze_detected: boolean, freeze_tool_name?: string }` so the Uninstall UI knows whether to show the Deep Freeze warning and whether Owner Auth is required (skipped when `is_paired = false`).
- **`POST /ipc/uninstall/execute`** — `{ method?: 'recovery' | 'totp' | 'challenge', code?, challenge_code?, confirm_thawed: boolean }`
  - Verified strictly inside the Session 0 `LocalSystem` Go Service against `cached_config.dat` / `credentials.dat` (auth fields optional only when `is_paired = false`, with local brute-force throttling -> `RATE_LIMITED`).
  - Returns `{ ok: false, code: 'INVALID_CREDENTIALS' | 'THAW_CONFIRM_REQUIRED' | 'RATE_LIMITED' }` on failure (zero side effects).
  - On success: runs policy restore, hook release, service delete, and `ProgramData` purge, then returns `{ ok: true, checklist: [...] }`. Service waits for Tauri to exit (via **"Finish & Close"** calling `POST /ipc/uninstall/finish` / Rust `exit_app()`, or 10s fallback) before deleting `C:\Program Files\PisoLite\` and stopping itself cleanly.
- **`POST /ipc/uninstall/finish`** — `{}` -> Optional ack triggered alongside Rust `exit_app()` when the owner clicks **"Finish & Close"** so the Service immediately proceeds with final binary cleanup without waiting for the 10s fallback.

### UI Trigger Event (`UNINSTALL_PROMPT`)
- Emitted by Go over WebSocket (`{ "type": "UNINSTALL_PROMPT", "seq": ... }`) when elevated `pisolite-agent.exe --uninstall` sends `OPEN_UI` over the Admin-only Named Pipe (`\\.\pipe\PisoLiteAdminControl`), instructing Tauri to open the shared Uninstall Verification Modal inside its centered `dialog` window.

---

## 4. Internal Helper Channel (Go Service <-> Go `--helper`)
`pisolite-agent.exe --helper` connects to the same loopback server on `ws://127.0.0.1:<port>/ipc/helper/ws?token=<PISOLITE_HELPER_TOKEN>` to receive minimal OS-enforcement directives from the Session 0 Service. **On every helper connect/reconnect**, the Service immediately emits the current mode's directive (`LOCK_ENGAGE` if locked, `LOCK_RELEASE` if unlocked) so boot-time logon races or helper restarts never leave an unlocked keyboard hook gap:
- `LOCK_ENGAGE` (`{ ui_pid }`) — Install `WH_KEYBOARD_LL` hook and assert foreground focus on Tauri's visible windows owned by `ui_pid` (allowing both `lockscreen` and `dialog` to hold focus and never minimizing `ui_pid` windows).
- `LOCK_RELEASE` — Uninstall `WH_KEYBOARD_LL` hook cleanly (zero overhead while gaming).
- `RUN_SAFE_CLEANUP` — Run the conservative visible-window user app cleanup (immediately on explicit logout/kick/transfer, or after `grace_minutes` on `00:00` expiry).
