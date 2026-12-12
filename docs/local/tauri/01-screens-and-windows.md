# Tauri 01 — Windows, Screens, Hardening & Component Flows

## 1. Dedicated Named Windows (MVP Architecture)
Instead of morphing one window between fullscreen opaque and a docked sidebar (which causes white flashes and Z-order bugs on Windows 10/11), Tauri uses **two primary windows plus a hidden-until-needed centered `dialog` window**, all driven strictly by `STATE_UPDATE` / `UNINSTALL_PROMPT` from Go:

### Window 1 — `lockscreen` (`PAIRING`, `SELFTEST`, `LOCKED`, `PAUSED`, `SLOT_BLOCKED`)
Borderless, fullscreen, `alwaysOnTop: true`, `skipTaskbar: true`, non-closable window covering the primary monitor (plus simple blank dark curtain windows on any secondary monitors). **Dynamic Resolution Guard:** Every time Tauri enters a locked mode, re-query current monitor bounds and re-apply fullscreen position/size so 4:3 stretched-resolution games (Valorant, CS2) never leave uncovered desktop strips behind:
1. **`PAIRING` Screen:**
   - Large high-contrast QR code encoding `qr_payload` (`pisolite://pair?code=<pair_code>`), short readable text fallback `pair_code` underneath, and *"Scan with your PisoLite phone app"* prompt.
2. **`SELFTEST` Screen:**
   - Live 5-step checklist (`Credentials`, `Handshake`, `Realtime Signal`, `Config Pull`, `UI + Helper Ready`) with pass/fail indicators before engaging the first lock.
3. **`LOCKED` Screen (Main Customer View):**
   - **Shop Branding:** Shop Name, bold PC Label (`PC-01`), optional custom shop wallpaper loaded from Go's local offline-safe cache (`http://127.0.0.1:<port>/ipc/assets/wallpaper?token=<token>`, with clean dark fallback gradient).
   - **Rate Card:** Clean list of active `rate_presets` (e.g., `₱5 / 15m`, `₱10 / 30m`, `₱20 / 1hr`, `₱50 / 3hr`).
   - **Member Login Panel:** Username + PIN inputs + **Log In** button *(disabled with subtle "Offline" badge when `is_online = false`)*.
   - **Discreet Offline / Owner Unlock Trigger:** Small corner icon/link opening the Offline Unlock Modal.
   - **Grace Indicator:** Subtle banner when `grace_cleanup_active = true`: *"Session ended — pay at counter within `{grace_minutes}` mins to keep your apps open."*
4. **`PAUSED` Screen:**
   - Clean paused overlay showing frozen `remaining_seconds` and *"Session Paused by Owner"* (includes discreet Offline Unlock trigger so the owner can recover the PC if internet drops while paused).
5. **`SLOT_BLOCKED` Screen:**
   - Clear notice: *"Active PC limit reached (`active_count` / `max_active_pcs`). Turn off another PC or upgrade your plan on the owner app."* (Includes discreet Offline Unlock trigger for owner servicing.)

### Window 2 — `actionbar` (`ACTIVE_GUEST`, `ACTIVE_MEMBER`, `MAINTENANCE`, `OFFLINE_UNLOCKED`, `ERROR_UNLOCKED`)
A slim, borderless **right-side desktop dock** (`alwaysOnTop: false`, `skipTaskbar: true`) positioned cleanly along the right edge of the primary monitor work area:
- **Zero Fullscreen-Game Interference:** Because `alwaysOnTop` is `false`, Valorant, Dota 2, Roblox, and browsers naturally cover it without stealing focus or clashing with DirectX overlays. It is always right there on the desktop/home screen whenever the customer minimizes or checks time.
- **MVP Active Countdown Timer:** Displays the live `TIMER_TICK` countdown (`00:45:12`) prominently alongside `PC-01` and `Guest` / `member_username`.
- **Low-Time Alert (`low_time_alert = true`, default `<= 1 min`):**
  - Triggers a crisp **red pulse** animation on the Action Bar timer.
  - When `trigger_ping = true`, plays a short, non-intrusive **local offline Web Audio API ping** (zero external audio files or internet required) so players still hear the 1-minute warning clearly even inside fullscreen games.
- **Context Actions:**
  - `ACTIVE_MEMBER`: **Log Out** (saves remaining minutes & locks PC) and **Change PIN** (opens centered `dialog` window).
  - `OFFLINE_UNLOCKED` / `MAINTENANCE`: Status badge (`Offline Unlock` / `Maintenance Mode`) + **Lock PC Now** button (`POST /ipc/local/lock-now`) + **Uninstall PisoLite** trigger in `MAINTENANCE` mode (opens centered `dialog` window).
  - `ERROR_UNLOCKED`: Diagnostic banner showing the exact failed self-test step + **Retry Self-Test** button (`POST /ipc/selftest/retry`).
  - *(Future slot: Open Time indicator `[TBD]`.)*

### Window 3 — `dialog` *(Hidden Until Needed — Centered Modal Host)*
A compact, centered modal window (~460x520px, hidden by default; `CloseRequested` hides it cleanly rather than destroying it) used exclusively when opening **Change PIN** (from `ACTIVE_MEMBER`) or **Uninstall Verification** (from `MAINTENANCE` or `UNINSTALL_PROMPT`). When opened via `UNINSTALL_PROMPT`, it sets `alwaysOnTop: true` so it renders reliably above `lockscreen` if triggered while the PC is locked—keeping rich modals clean and unclipped instead of cramming them into the slim right-side `actionbar`.

> **Post-MVP Deferred Window (`pill`):** A separate semi-transparent always-on-top hideable floating in-game timer pill (`alwaysOnTop: true`, `transparent: true`, `focusable: false`) is intentionally deferred until after the core MVP ships.

---

## 2. WebView2 Production Hardening
To prevent customers from inspecting or breaking the UI on Windows 10/11:
- Disable default browser context menu (`contextmenu` prevented) and text selection on non-input elements.
- Disable WebView2 DevTools in release builds (`F12`, `Ctrl+Shift+I`, `Ctrl+Shift+J`).
- Block browser navigation/reload/zoom shortcuts inside the webview (`F5`, `Ctrl+R`, `Ctrl+P`, `Ctrl+W`, `Ctrl+Plus/Minus/0`, `Alt+Left/Right`).
- Auto-reconnect local WebSocket (`ws://127.0.0.1:<port>/ipc/ws`) with fast 500ms retry and `GET /ipc/state` hydration if the connection ever blips.

---

## 3. Modals & Feedback Views
- **Ban UI Modal (Triggered on `ACCOUNT_BANNED`):**
  - Clear *"Account Suspended / Banned"* view displaying optional `ban_reason` and **Frozen Remaining Time** (e.g., `2 hrs 15 mins frozen`) with guidance to settle/refund at the counter.
- **Member Transfer Confirmation Modal (Triggered on `MEMBER_ACTIVE_ELSEWHERE`):**
  - Prompt: *"Already logged in on `PC-01`. Transfer your session to this PC? This will log out and lock `PC-01`."*
  - **Confirm Transfer** -> `POST /ipc/member/transfer-confirm`; **Cancel** -> returns to lockscreen.
  - If `source_offline = true`: notes `PC-01` is currently offline and instructs customer to notify the counter.
- **Offline Unlock Modal:**
  - **Default Tab (TOTP):** Single **6-digit numeric** code input -> `POST /ipc/offline/unlock` (`method: 'totp'`).
  - **Clock-Proof Backup (*"Code didn't work? Use Challenge Code"*):** Calls `POST /ipc/offline/challenge`, displays the 4-char challenge prominently, and takes the **6-digit numeric** response (`method: 'challenge'`).
  - **Recovery Password Link:** Long password input (`method: 'recovery'`) for local owner maintenance when the phone is unavailable.
- **Uninstall Verification Modal (Rendered in `dialog` Window; Triggered via *Apps & Features* `UNINSTALL_PROMPT` or `MAINTENANCE` Action Bar):**
  - Calls `GET /ipc/uninstall/preflight` on open; if `deep_freeze_detected = true`, displays a prominent warning banner (*"Make sure this PC is THAWED before uninstalling"*) + required confirmation checkbox.
  - If `is_paired = true`, offers the Owner Auth tabs (**Recovery Password**, **Offline TOTP**, or **Challenge-Response**) -> calls `POST /ipc/uninstall/execute`. (If `is_paired = false`, skips password/TOTP.)
  - Refuses to proceed on invalid credentials (Cancel closes cleanly with zero impact). On success, displays the completion checklist (*Policies restored, Service removed, Local data cleaned, Reminder to Unlink PC on phone & re-freeze Deep Freeze*) with a **"Finish & Close"** button (calls `POST /ipc/uninstall/finish` + Rust `exit_app()`, with a 10-second auto-close fallback) — exiting Tauri immediately so Go finishes purging `C:\Program Files\PisoLite\` and stops itself cleanly.
