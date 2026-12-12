# 08 — MVP Build Roadmap (Phased Vertical Slices)

## Strategy
Build in **testable vertical slices** so every layer is verified independently before adding Windows OS lockscreen complexity or mobile packaging. Keep all features unlocked during MVP testing (enforcing only the active PC slot cap) to avoid premature feature-flag overhead.

---

## Phase 1 — Cloud Core & Dev Web Controller
**Goal:** Prove the entire backend, auth isolation, active-slot enforcement, and event-driven sync loop *before* touching Windows lockscreens.

- **Scope:**
  - Core Supabase PostgreSQL schema (`shops`, `pcs`, `sessions`, `sales_ledger`, `time_logs`, `pc_commands`, read-only `pc_signals`) + strict RLS scoping each PC strictly to its own read-only signal row.
  - Backend HTTPS routes (Next.js):
    - Owner actions: edit shop, QR link PC, unlink PC, add time, pause/resume, guest transfer (atomic `session_id` swap), kick/lock, maintenance mode, restart/shutdown, daily sales & time-consumption views.
    - PC endpoints: `POST /api/pc/handshake` (with concurrent active-slot cap + 60–90s zombie slot release), `GET /api/pc/session`, `GET /api/pc/config`, `GET /api/pc/commands`, `POST /api/pc/heartbeat`.
  - **Dev Web Controller:** Lightweight owner web UI to drive every remote control cleanly during development.
- **Verification Gate:**
  - Simulate 2–3 PCs with a tiny mock/CLI client to verify QR linking, active-slot blocking, 60–90s zombie timeout, guest transfer, and Boot Handshake -> Read-Only RLS Signal -> Category HTTPS Pull end-to-end.

---

## Phase 2 — Go Windows Service + Tauri 2 Lockscreen (First Real PC)
**Goal:** Ship a real, Deep Freeze–safe Windows 10/11 PC agent that an owner can install via a single `.exe` and control live from the Dev Web Controller.

- **Scope:**
  - **Go Windows Agent (Single Binary: `LocalSystem` Service + Session 1 `--helper`):**
    - Stores `device_secret` + `offline_otp_secret` (ACL-protected), runs Boot Handshake, minimal Phoenix WS Realtime listener, category HTTPS pulls, heartbeats, and monotonic countdown (`GetTickCount64`).
    - Authenticated loopback IPC (`127.0.0.1`) to Tauri + sub-second UI & helper watchdog.
    - Baseline Windows 10/11 lockdown (`--helper` shortcut blocking only while locked, `HKEY_USERS\<SID>` `DisableTaskMgr` toggle + clean restore, hardened Service ACLs, remote restart/shutdown, conservative safe 5-minute grace cleanup).
  - **Tauri 2 Display UI (2 Primary Windows + `dialog` Modal Host):**
    - `lockscreen` (Pairing QR -> Pre-Lock Self-Test -> Locked screen with shop branding, PC label, rates) + `actionbar` (desktop right-side bar carrying active timer, controls, and 1-min red pulse + offline audio ping) + hidden-until-needed centered `dialog` window (Change PIN / Uninstall Verification).
  - **Single `.exe` Installer Wizard:**
    - Auto-checks/installs WebView2 (handling stripped PH Win10 builds), pairs via QR, and runs the **automated pre-lock self-test safety gate** before locking for the first time.
- **Verification Gate:**
  - End-to-end test on a real **Windows 10/11 Admin + Deep Freeze** PC: QR link -> freeze disk -> reboot survival -> live remote unlock/pause/transfer/maintenance -> 5-min grace cleanup -> hard power cut (confirms clean locked boot with no auto-resume).

---

## Phase 3 — Offline Resilience & Customer Accounts (Stage 1 Feature Complete)
**Goal:** Make Stage 1 bulletproof against PH internet drops and ready for regular neighborhood customers.

- **Scope:**
  - **Hybrid Offline Control (MVP Unlock Scope):**
    - Primary 1-way TOTP offline code + Challenge-Response backup (clock-proof) purely to unlock an offline PC.
    - Long recovery password fallback for offline local app modification.
    - Phone/controller-side local queue for offline grants so sales sync cleanly to the cloud even after PC Deep Freeze reboots.
  - **Customer Accounts (Regulars):**
    - Owner-created Username + PIN accounts on phone/web.
    - Minutes/Seconds time bank + explicit Sales Ledger vs. Time-Consumption separation.
    - Lockscreen Member Login + Desktop Action Bar logout/PIN change.
    - Self-service 1-PC transfer confirmation prompt (`PC-01` -> `PC-02`).
    - Ban/Suspend toggle + transparent Ban UI displaying frozen remaining time.
- **Verification Gate:**
  - Disconnect router before and during sessions to verify offline countdown, TOTP + Challenge-Response unlock, and post-reconnect sales sync.
  - Test regular login, seat transfer prompt, logout balance preservation, and ban/frozen-time screen across 2 PCs.

---

## Phase 4 — Production Owner Phone App (Android APK) & Real-Shop Pilot
**Goal:** Transition from the Dev Web Controller to the real owner mobile experience and validate in actual neighborhood shops.

- **Scope:**
  - Build the Android APK (**Expo + NativeWind v5**) featuring native camera QR linking, fast remote controls, encrypted local caching of per-PC `offline_otp_secret` keys, and offline grant queueing.
  - Pilot test across both a standard **Windows 11** unit and a stripped/debloated **Windows 10** shop PC running Deep Freeze + popular PH games (Valorant, Dota 2, Roblox).
- **Verification Gate:**
  - Non-technical shop owner completes first-time install + QR linking + daily operations (including a simulated ISP outage and brownout) with zero developer intervention.

---

## Phase 5 — Post-MVP Expansion *(Deferred Backlog)*
Tracked for after Stage 1 is stable in real shops:
- Active CPU/GPU grace-window power-saver throttling (`03`), floating always-on-top in-game time pill (`03`), & action-encoded offline counter codes (`02`).
- Tamper detection heuristics & escalation policy (`03`) + **FCM push notifications** (`05`).
- **Attendant / *Bantay* role** (anti-*kupit* permissions & audit flags) (`05`).
- **Open Time** customer account mode (`04`).
- Larger shop tiers, final pricing, and advanced sales reports/exports (`05`).
- **Stage 2:** Shared Wireless Coin Box (ESP32 + keypad + coin-slot inhibit) (`06`).
- **Stage 3:** Automated GCash / QRPh payments (BYO gateway, zero custody) (`06`).
