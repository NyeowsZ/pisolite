# 00 — Product Overview & Direction

## What It Is
A cloud-managed computer rental timer built for small neighborhood shops in the Philippines (sari-sari stores, boarding houses, home setups, and growing mini computer shops).

Instead of buying wooden coin boxes, wiring coin slots to every PC, or running a dedicated server computer, a shop owner installs a lightweight lockscreen program on their PCs and controls them straight from their phone—with a seamless upgrade path to a shared wireless coin box or automated GCash/QRPh payments as the shop grows.

## How It Works Day-to-Day (3 Core Pieces)

1. **Owner's Phone App (Remote Control)**
   - Lightweight web controller during development, transitioning to a full **Expo Android APK** for production—no complicated setup.
   - Live overview of all PCs (`PC-01`, `PC-02`, `PC-03`) and their status (`Locked`, `In Use`, `Paused`, `Offline Unlocked`, `Maintenance`, `Offline`).
   - Quick time grants (e.g., tap `PC-01` -> `+1 Hour` for ₱20).
   - Automatic daily sales tally so owners don't need a paper notebook.

2. **Computer Lockscreen Program (Customer-Facing PC Agent)**
   - Full-screen lockscreen covers the desktop when the PC is not in use.
   - Unlocks immediately when time is added and displays a desktop right-side Action Bar countdown timer *(floating in-game pill deferred post-MVP)*.
   - Re-locks automatically at `00:00`.
   - Continues counting down accurately offline if the shop's internet briefly drops mid-session.

3. **Customer Accounts (Optional Upgrade for Regulars)**
   - Regulars can pre-pay a bulk balance at the counter (e.g., ₱100 for 5 hours) tied to a username + PIN.
   - Customers log in directly on any locked PC, log out to save remaining minutes, and resume later on any PC in the shop.

## The Upgrade Path (No Throwaway Hardware)

- **Stage 1 — Starter Mode (₱0 Hardware Cost):** Computers + lockscreen program + owner's phone. Best for sari-sari stores, boarding houses, and home setups where someone collects cash at the counter.
- **Stage 2 — Shared Wireless Coin Box (Optional Add-On):** One Wi-Fi-connected coin box serves the whole shop. Customers select their PC number (or enter their member PIN) on a keypad and drop ₱1 / ₱5 / ₱10 / ₱20 coins to unlock automatically.
- **Stage 3 — Automated GCash / QRPh Payments (Optional Add-On):** For registered businesses wanting cashless self-service. The lockscreen shows a payment QR code; funds settle directly into the shop owner's own payment account, and the PC unlocks automatically once paid.

## What PisoLite Deliberately Does Not Do
- **No Dedicated Server PC:** All timers, shop config, and sales logs live in the cloud.
- **No Bundled System-Reset / Disk-Freeze Software:** Setup guidance simply recommends installing the owner's preferred reset tool (e.g., Deep Freeze, Shadow Defender, Reboot Restore Rx) before finalizing PC lockdown.

## Business Model
- **Free Starter Tier:** Free for **1 concurrent active PC** (zero-risk trial at home).
- **Small Shop Tier:** **3–5 concurrent active PCs** for neighborhood shops *(all features unlocked across tiers during MVP/testing; larger tiers & final pricing TBD)*.
- **Hardware Add-On:** Ready-to-use, pre-configured wireless coin boxes (~**₱900–₱1,200**).

## Working Technical Direction *(Subject to Iteration)*
- **Target PC OS:** Windows 10 & Windows 11 (64-bit).
- **PC Agent Direction:** **Go** (lightweight `LocalSystem` Windows Service runner/watchdog) + **Tauri 2** (thin TypeScript/WebView2 display UI).
- **Owner Phone App Direction:**
  - *Development / Early Phase:* Web app (lightweight GUI control panel for fast iteration).
  - *End Product:* Full Android APK built with **Expo + NativeWind v5** *(FCM push notifications deferred post-MVP)*.
- **Backend & Database Direction:** TypeScript / Next.js on Vercel + Supabase PostgreSQL (Realtime + RLS).
