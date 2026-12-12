# 03 — Lockscreen UX & Anti-Tamper Boundaries

## Design Goal
Give customers a clean, unmistakable lockscreen when unpaid, stay nearly invisible while they play, protect shop electricity during post-session grace windows, and fit cleanly inside real-world Philippine **Admin + Deep Freeze** PC setups.

---

## 1. Locked Screen Layout (Customer-Facing)
When a PC has no active session (or is paused/expired), a full-screen topmost lockscreen covers the desktop and displays:
- **Shop Branding & Identity:** Shop Name, clear PC label (e.g., `PC-01`), and optional custom shop wallpaper.
- **Rate Card:** Shop's configured rates (e.g., `₱5 / 15m`, `₱10 / 30m`, `₱20 / 1hr`, `₱50 / 3hr`).
- **Discreet Offline / Owner Unlock Trigger:** Compact trigger to enter a mobile-generated offline code (TOTP or Challenge-Response backup) or the long recovery password for local maintenance.
- **Future Slot — Member Login Panel:** Reserved space for Username + PIN login when Customer Accounts (`04`) are enabled.

---

## 2. Active Session Overlay & Low-Time Alerts
Once unlocked, the lockscreen disappears and a lightweight countdown experience takes over:

- **Desktop / Home Right-Side Action Bar (MVP Timer + Controls):**
  - Docked cleanly on the **right edge of the desktop / home screen** (`alwaysOnTop: false` so fullscreen games naturally cover it with zero overlay or focus interference).
  - Displays **Remaining Time**, **Account info** (`Guest` or logged-in member), and context actions (`Log Out` & `Change PIN` for `ACTIVE_MEMBER`; `Lock PC Now` exclusively in `OFFLINE_UNLOCKED` / `MAINTENANCE`).
- **Low-Time Alerts (Configurable):**
  - **Default Trigger:** Alerts at the **1-minute remaining** threshold (additional thresholds like 5-min / 10-min configurable in shop settings).
  - **Visual & Audio Cue:** Subtle **red flash / pulse** on the Action Bar timer plus a configurable short **offline audio ping** so players hear the 1-minute warning clearly even inside fullscreen games.
- **Discreet Floating Always-On-Top Time Pill *(Deferred Post-MVP)*:**
  - A separate semi-transparent, hideable in-game floating timer pill (time-only, no action buttons) is planned as a post-MVP enhancement once the core lockscreen and Action Bar are proven in real shops.

---

## 3. End-of-Session (`00:00`), Grace Window & Power Saving
When the timer hits `00:00`:

1. **Immediate Lock:** The lockscreen engages immediately over the desktop.
2. **Configurable Grace Window (Default: `5 minutes`):**
   - Running games and browsers stay alive behind the lockscreen for **5 minutes** (configurable) so a customer who walks to the counter and pays for an extension can jump right back into their match without losing progress.
3. **Optional Power-Saver Throttling During Grace Window *(Deferred Post-MVP)*:**
   - Electricity is a major cost for PH shops. As a post-MVP enhancement, PisoLite can optionally throttle heavy running apps/games during the locked grace window (minimizing/occluding windows + gentle Windows EcoQoS/CPU priority throttling, gracefully skipping kernel anti-cheat processes like Vanguard).
   - *MVP Scope:* Stick to the clean 5-minute grace window and automatic post-grace app cleanup first.
4. **Post-Grace Cleanup:**
   - If the customer does not extend within the 5-minute grace window, PisoLite **automatically closes** open user apps/games to free RAM/GPU and leave the PC clean and idle for the next customer.

---

## 4. Anti-Tamper Boundaries (Admin + Deep Freeze Baseline)
As established in [01 — Front Setup](./01-front-setup.md), PisoLite targets real PH setups running a **single Windows Administrator account + Deep Freeze** (with Standard User as an optional extra-strict mode):

- **Baseline Lockdown (While Locked):**
  - Full-screen topmost lockscreen (or isolated Windows desktop), blocking common escape shortcuts (`Alt+Tab`, `Win`, `Alt+F4`, `Ctrl+Shift+Esc`) and disabling Task Manager.
- **Baseline Service Resilience (While Unlocked):**
  - `LocalSystem` Go Windows Service runner with hardened Service ACLs (blocking casual Task Manager / `services.msc` kills).
  - Sub-second watchdog that revives the Tauri UI if closed unexpectedly.
  - Monotonic clock (`GetTickCount64`) so changing Windows date/time cannot cheat timers.
  - Deep Freeze wipes any local tampering upon reboot.
- **Tamper Detection & Response Policy `[TBD]`:**
  - Exact tamper-detection heuristics and escalation actions (e.g., silent owner-only FCM alert vs. auto-lock vs. evidence logging) are intentionally left **TBD** to be designed cleanly in a later security/architecture pass.
