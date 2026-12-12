# 01 — Front Setup & PC Onboarding

## Design Goal
Keep first-time setup ultra-lightweight so a neighborhood shop owner (not an IT technician) can go from zero to a locked, phone-controlled PC in a few minutes.

---

## 1. Owner App Setup (Phone Only)
- **Single Place to Log In:** Only the owner's phone logs into the shop owner account. The owner never types their account credentials on customer PCs.
- **App Evolution:**
  - *In Development:* Web interface first (fast GUI control panel for testing and early iteration).
  - *End Product:* Full Android APK (**Expo + NativeWind v5**; FCM push notifications deferred post-MVP), enabling smooth native QR scanning and mobile controls.
- **Minimal Day-1 Shop Configuration:**
  - Shop Name.
  - Default Time/Rate Presets (e.g., `₱5 = 15m`, `₱10 = 30m`, `₱20 = 1h`, `₱50 = 3h`) pre-filled and editable anytime.

---

## 2. PC Setup Flow (Single `.exe` Wizard + QR Linking)
1. **Run One Lightweight `.exe`:** Owner downloads and runs a single `.exe` installer with a simple guided wizard on each Windows 10/11 (64-bit) PC.
2. **PC Displays Pairing QR Code:** Once installed, the PC opens its pairing screen showing a QR code (optional short text code fallback if a phone camera has trouble).
3. **Scan from Owner's Phone:** Owner opens the phone app, taps **Add PC**, and scans the QR code on the PC monitor.
4. **Name the PC:** Immediately after scanning, the phone asks the owner to enter a label/name for that PC (e.g., `PC-01`, `PC-02`, `VIP-1`) and confirm.
5. **Automated Pre-Lock Self-Test (Safety Gate):** Immediately after linking, the `.exe` runs an automated end-to-end self-test **before** engaging the lockscreen—verifying the boot handshake, read-only Realtime signal delivery, category HTTPS pull, and local service/UI readiness.
   - **If all checks pass:** The PC activates normal operation, engages the lockscreen, and appears live on the owner's phone.
   - **If anything fails:** The PC stays **unlocked** and surfaces a clear error/notification (on PC and phone) so the owner never gets locked out of a misconfigured machine.

> **Linked PC Session & Event-Driven Sync Pattern (High-Level)**
> - **Boot Handshake:** On startup, the PC calls an HTTPS handshake API with its linked device credential. The backend verifies the PC (and active slot rules) and returns a **read-only scoped RLS/Realtime session**.
> - **Read-Only Signal -> HTTPS Pull:** Supabase Realtime + RLS is used strictly as a **read-only change signal** (e.g., *"something changed in `[category]`"*). When signaled, the client fetches the authoritative data from that category's **HTTPS API route**.
> - **Why:** Keeps all business logic, permissions, and validation in one place (HTTPS API routes), avoids redundant logic across Realtime and REST, guarantees the PC cannot read/write owner account data directly, and self-heals cleanly after internet dropouts.

---

## 3. Recommended Windows Prep & Maintenance Flow (PH Shop Reality)
Most Philippine shops run PCs on a **single Windows Administrator account + Deep Freeze** (so games and launchers don't break with UAC prompts). PisoLite is designed to work smoothly with this exact setup out of the box:
1. **Install Games & Apps First** on the PC.
2. **Install & QR-Link PisoLite Second** (let the automated pre-lock self-test pass and confirm it shows on the owner's phone).
3. **Enable Deep Freeze / Shadow Defender Last** so the PC's linked device identity persists across every reboot.
   - *(Optional Extra-Strict Mode)*: Shops that don't have UAC-sensitive games can optionally run customers on a Standard (non-Admin) Windows user with auto-login for maximum OS-level lockdown.

### Practical Protection on Admin + Deep Freeze PCs
- **While Locked:** Topmost lockscreen (or isolated Windows desktop) + blocked shortcuts (`Alt+Tab`, `Win`, `Alt+F4`, `Ctrl+Shift+Esc`) + disabled Task Manager.
- **While Unlocked:** Hardened Windows Service ACLs (blocks casual Task Manager / `services.msc` kills), sub-second UI watchdog, and monotonic clock (immune to changing Windows time). Deep Freeze also guarantees any local tampering is wiped on reboot. *(Tamper heuristics & FCM push alerts deferred post-MVP.)*

### Owner Maintenance Mode
- Owners still need an easy way to patch games or update Windows without triggering a customer sale:
  - Trigger **Maintenance Mode** from the phone (`PC-01 -> Maintenance Mode`), unlocking the PC with no timer and zero sales impact.
  - Include a local offline `recovery_password` fallback on the PC (plus phone-generated offline TOTP / Challenge-Response codes) in case maintenance or unlock is needed while internet is down.

---

## 4. Setup Edge Cases & Slot Rules
- **Concurrent Active Slots (Backend-Enforced):** Only **actively connected/online PCs** (live realtime sessions) consume the shop's plan slots (e.g., 1 concurrent PC on the Free tier, 3–5 on Small Shop), with a ~60–90s missed-heartbeat timeout releasing unplugged/crashed slots.
- **Linking an Excess PC (Warning + Upgrade Prompt):** If an owner links more PCs than their plan's active slot cap (e.g., a backup/spare unit), the phone warns clearly that running more than *N* PCs at the same time requires upgrading—and the **backend enforces the active slot limit during the boot handshake** so excess simultaneous PCs are blocked without relying on client checks. *(Note: we can decide later whether excess linking is warn-only or hard-blocked at scan time.)*
- **Re-linking / Replacing a PC:** Owner can unlink/remove an old or broken PC from the phone (or replace a reformatted PC under the same name like `PC-02`) without losing historical sales logs.
