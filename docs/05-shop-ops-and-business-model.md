# 05 — Shop Operations, Roles & Business Model

## Design Goal
Keep pricing tiers and gating dead-simple during MVP development and real-world shop testing—focusing strictly on concurrent active PC caps while avoiding premature feature-flag overhead.

---

## 1. Plan Tiers & Gating (MVP Simplified)
- **Feature Access During MVP & Testing:** **All features are available to every tier** for now—only the **concurrent active PC cap** is enforced. *(Keeps early testing and rollout simple; finer feature gating can be added later once validated.)*
- **Current Tier Structure:**
  - **Free Tier:** **1** concurrent active PC (zero-risk trial at home or single-unit setup).
  - **Small Shop Tier:** **3–5** concurrent active PCs (starter neighborhood shops).
  - **Larger Shop Tiers & Final Pricing:** `[TBD]` *(to be finalized after MVP validation; target stays affordable for small PH shops)*.
- **Hardware Add-On (Later Stage):** Ready-to-use, pre-configured wireless coin boxes (~₱900–₱1,200).

---

## 2. Concurrent Active-Slot Rules & Zombie Timeout
- **Backend-Enforced During Boot Handshake:** Only actively connected/online PCs consume the shop's active slot cap.
- **Zombie Slot Timeout (`60–90 seconds`):**
  - If a PC loses power (brownout), crashes, or is unplugged without cleanly disconnecting, its active slot is automatically released after **60–90 seconds** of missed heartbeats.
  - This ensures a dead or unplugged unit never blocks a spare PC from booting up and connecting.

---

## 3. Deferred Post-MVP Operational Features
Intentionally deferred until the core MVP is built and proven stable:
- **Attendant / *Bantay* Role `[TBD — Post-MVP]`:** Limited staff permissions (can add time / top-ups, cannot edit or delete sales logs; maintenance/free unlocks audited and flagged to the owner to deter *kupit*).
- **Push Notifications via FCM `[TBD — Post-MVP]`:** Owner phone alerts (e.g., unexpected mid-session disconnect, blocked excess slot, optional end-of-day sales summary, and future tamper alerts).
- **Advanced Reports & Exports `[TBD — Post-MVP]`:** Deep historical analytics and CSV/PDF reporting beyond the core daily sales & time-consumption views.

---

## 4. Windows 10 & Windows 11 Version Compatibility Notes
PisoLite's working PC stack (**Go Windows Service + Tauri 2 / WebView2**) is broadly compatible across **Windows 10 (64-bit)** and **Windows 11 (64-bit)** editions (Home, Pro, Enterprise, LTSC, and stripped/debloated builds like Ghost Spectre or AtlasOS common in PH shops), with three practical design rules:

1. **WebView2 on Stripped / Older Windows 10 Builds:**
   - WebView2 is pre-installed on all Windows 11 versions and updated Windows 10 builds, but is often stripped out of PH shop custom ISOs (LTSC / Ghost Spectre).
   - *Plan:* The single `.exe` installer checks for WebView2 automatically during setup and installs it via the tiny WebView2 bootstrapper (or an optional bundled fixed runtime if needed later).
2. **Graceful API Fallback Across OS Builds:**
   - The Go runner has zero external runtime dependencies and works uniformly across all 64-bit Win10/Win11 builds.
   - Newer Windows power APIs (like Win11 EcoQoS / Efficiency Mode for grace-window throttling) will be feature-detected at runtime, falling back cleanly to standard Win32 process priority / CPU caps on older Windows 10 builds.
3. **Win10 + Win11 Shortcut & Lockscreen Parity:**
   - Lockscreen shortcut blocking will cover both classic Windows shortcuts (`Alt+Tab`, `Win`, `Alt+F4`, `Ctrl+Shift+Esc`) and Windows 11 virtual-desktop / overlay shortcuts (`Win+Tab`, `Ctrl+Win+Arrows`).
