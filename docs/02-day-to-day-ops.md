# 02 — Day-to-Day Operations & Offline Resilience

## Design Goal
Make daily shop management effortless from the owner's phone—covering normal walk-in sessions, PC transfers, maintenance, and graceful handling of Philippine shop realities like internet dropouts and sudden brownouts.

---

## 1. Owner Phone Controls (Per PC)
From the live PC list (`Locked`, `In Use`, `Paused`, `Offline Unlocked`, `Maintenance`, `Offline`), tapping a PC gives the owner direct remote controls:

- **Time Controls:**
  - **Add Time:** 1-tap rate presets (e.g., `₱5 / 15m`, `₱10 / 30m`, `₱20 / 1h`, `₱50 / 3h`) or custom minutes.
  - **Pause / Resume:** Temporarily freezes the countdown (e.g., customer steps out or PC needs a quick check) and locks or holds the screen until resumed.
  - **Transfer Time (Guest):** Moves a guest's active remaining time from one PC to another (see Section 3).
- **Session & Access Controls:**
  - **Kick / End Session & Lock Now:** Immediately terminates the active session and re-locks the PC.
  - **Ban Logged-In Account:** Option to ban/suspend a misbehaving customer account directly from an active session (kicks the PC immediately and freezes remaining time for counter settlement/refund, detailed in `04 — Customer Accounts`).
- **Maintenance & Power Actions:**
  - **Maintenance Mode:** Unlocks the PC with **no timer** and **zero sales impact** so the owner can patch games, update Windows, or troubleshoot. If a customer is currently logged in, triggering Maintenance Mode **automatically kicks/ends that active session first** (preserving unused member balance if it's a customer account).
  - **Remote Power Actions:** Restart or Shut Down the PC cleanly from the phone.

---

## 2. Daily Sales & Time-Consumption Logging (MVP Scope)
- **Clear Separation of Money vs. Time Consumption:**
  - **Sales Ledger (Money In):** Records actual paid transactions (Stage 1: cash grants for guests, and later account top-ups when customer accounts are added).
  - **Time-Consumption Log (Usage):** Explicitly tracks **time consumed per session** (both Guest sessions and future Customer Account sessions) independently from payment events.
    - *Why:* Prevents double-counting revenue once Customer Accounts are introduced—buying a ₱100 bulk balance is logged as a sale at top-up time, while sitting at `PC-02` for 45 minutes is logged strictly as **time consumption** against that account.
- **Zero-Sale Actions Excluded from Revenue:** Maintenance Mode, free/promo grants, and time transfers do **not** inflate the daily cash tally (still logged as audit events).
- **Deferred Until Post-MVP:** Deep-dive specs for GCash / Automated Online Payments (AOP) and Coin Box settlement accounting are intentionally deferred until the core MVP is solid.

---

## 3. Guest Time Transfer (Session-Based Model)
When a walk-in guest's PC lags, crashes, or has a bad mouse, the owner can move their remaining time to another available PC:

- **Decoupled Session Architecture (Server-Owned Session ID):**
  - A guest's paid time lives as its own **Session record** (`session_id` + remaining time/expiry) rather than being hardcoded permanently to a single PC.
  - Each PC simply points to its currently bound `active_session_id`.
  - **Transferring `PC-01` -> `PC-03`** is a single atomic backend swap: unbind `session_id` from `PC-01` and bind it to `PC-03`.
  - Both PCs receive a read-only Realtime signal (`session` category changed) and pull from HTTPS—`PC-01` locks and `PC-03` unlocks with the exact remaining time and zero duplicate sales entries.
- **Why Server-Owned Session Binding (Not a Pure Stateless Hash/Key):**
  - A purely client-held stateless hash/token carries double-spend/replay risks (e.g., cloning a token across two PCs or keeping `PC-01` unlocked if it drops offline) and makes mid-session pause/add-time/revocation harder.
  - Keeping the timer as a server-owned Session ID gives the exact same "trivial swap" simplicity while staying authoritative and safe.
- **Offline Source PC Edge Case:** If `PC-01` happens to be offline when transferred, the backend immediately revokes its binding (so it re-locks the instant it reconnects) and warns the owner on the phone to verify `PC-01` physically.

---

## 4. Internet Outages & Offline Control
Philippine shop internet connections drop frequently. PisoLite handles two distinct offline scenarios:

### A. Mid-Session Internet Drop (Active Customer)
- The PC agent continues counting down accurately using its local monotonic clock (`GetTickCount64`), immune to Windows clock tampering.
- When the timer reaches `00:00`, the PC locks automatically even without internet.
- Once internet returns, the PC performs its normal sync/pull to reconcile state.

### B. Offline Control & App Modification (When Internet Is Down)
When the shop is completely offline, the owner still needs a way to unlock PCs for paying customers or enter Maintenance Mode / modify local app settings without waiting for the ISP:

1. **Mobile-Generated Offline Codes (Authenticator / Steam Guard Style):**
   - During the initial online QR linking, the PC and the Owner's Phone share a unique **per-PC (or per-shop derived) cryptographic secret**, persisted on the PC (before Deep Freeze freezes the disk) and cached securely inside the owner's phone app.
   - While offline, the owner opens the phone app -> selects the PC -> generates a short **6-digit numeric offline code** using a purely offline HMAC algorithm (no internet needed on either device).
   - The owner enters the code on the locked PC to unlock it locally.
   - **Hybrid Verification (Low Friction + Clock-Proof Backup):**
     - *Primary (Time-Based / TOTP):* 1-way code with a forgiving clock window (`±4 minutes`) for zero-friction daily use—just read the code from the phone and enter it on the PC.
     - *Backup (Challenge-Response):* If a PC's clock is badly drifted (e.g., dead CMOS battery), the PC displays a short 4-char challenge code -> owner enters it into the phone -> phone generates a clock-independent response code.
   - **MVP Scope (Pure PC Unlock First):**
     - For the core MVP, the offline code simply **unlocks the PC** cleanly when internet is down. Action-encoded duration codes (e.g., baking `+1h` to read out from the counter) and extra offline functions are **deferred until after core MVP** is stable.
   - **Offline Sales Sync-Back:** Because Deep Freeze wipes local PC logs on reboot, the **owner's phone app** queues any offline-generated paid grants locally and syncs them to the cloud sales ledger once internet returns.

2. **Long Recovery / Master Password (Local App Modification Fallback):**
   - For deeper local changes while offline (e.g., entering local admin settings, unlinking, or disabling lockdown for servicing when the phone is unavailable), an account-derived long password/recovery key serves as a high-security fallback.

---

## 5. Power Outages & Brownouts (Reboot Behavior)
- **No Auto-Resume on Boot:** If a PC loses power (brownout or hard reset), PisoLite does **not** automatically resume the interrupted session when the PC turns back on.
- **Clean Kick & Lock:** Because Deep Freeze already resets the PC to a clean state on reboot, PisoLite simply kicks/ends the stale session on boot handshake and presents a fresh **Locked** screen.
- **Owner & Member Handling:**
  - *Guests:* The PC boots locked; the owner remains in full control to manually grant compensation minutes if appropriate (preventing unattended unlocked PCs after power comes back).
  - *Customer Accounts (Future):* The member is cleanly logged out on disconnect/reboot so their remaining unused balance is preserved safely for their next login.
