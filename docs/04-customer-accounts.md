# 04 — Customer Accounts (Regulars)

## Design Goal
Let regular customers buy bulk time at the counter, log in on any locked PC with a simple username + PIN, pause/save unused minutes by logging out, and resume on another day or another PC—without complicating cash accounting or shop setup.

---

## 1. Account Creation & Top-Up (Owner-Managed)
- **Owner-Only Creation (MVP):** Only the shop owner creates customer accounts from their phone (no unverified self-signup on PCs to avoid spam/clutter).
  - *Counter Flow:* Regular pays at the counter (e.g., ₱100 for a 5-hour bundle) -> owner creates account on phone (Username + initial PIN) and adds the time bundle -> customer can optionally change their own PIN later from the PC's desktop Action Bar.
- **Sales vs. Usage Separation (from `02`):**
  - Buying/topping up a bundle logs a **Sales Ledger** entry (cash in).
  - Playing at a PC logs **Time Consumption** against the customer's account (no duplicate revenue counted).

---

## 2. Balance Model: Minutes / Seconds (Time Bank)
- **Stored in Time (Minutes/Seconds), Not Pesos:**
  - Paying ₱100 for a 5-hour promo (or `5h + 1h free`) directly credits `300 mins` (or `360 mins`) to the account.
  - **Why:** Matches how PH players think (*"ilan pang oras ko?"*), makes bundle promos trivial, and stays immune to future shop rate adjustments.
- **Open Time Account Option `[TBD]`:**
  - Optional future mode for trusted regulars (post-paid / count-up sessions billed upon logout). Exact limits, billing flow, and owner controls to be defined later.

---

## 3. PC Login, Active Controls & Logout
- **Login on Any Locked PC:** Regular enters their **Username + PIN** directly on the lockscreen.
- **In-Game vs. Desktop UI (from `03`):**
  - *While Playing:* Fullscreen games stay unobstructed while the **desktop right-side Action Bar** holds the live countdown timer, account status, **Log Out**, and **Change PIN** *(floating always-on-top in-game pill deferred post-MVP)*.
  - *On Desktop / Home Screen:* The **right-side Action Bar** displays Account info, Remaining Time, and Actions (**Log Out**, **Change PIN**, etc.).
- **Clean Logout:** Clicking **Log Out** from the desktop Action Bar immediately stops consumption, saves the remaining minutes/seconds back to the account, and re-locks the PC.

---

## 4. Concurrency & Self-Service PC Switching (1 PC at a Time)
An account can only be active on **one PC at a time**:
- **Switch / Transfer Prompt:** If a customer logs into `PC-02` while their account is already active on `PC-01` (e.g., they moved seats or forgot to log out), `PC-02` shows a clear confirmation prompt:
  > *"Already logged in on `PC-01`. Transfer your session to this PC? This will log out and lock `PC-01`."*
- **On Confirm:** Backend atomically revokes/locks `PC-01` (via read-only Realtime signal -> HTTPS pull) and starts the session on `PC-02` with their exact remaining balance.
- **Offline Source PC Safeguard:** If `PC-01` is currently offline when a transfer is attempted, `PC-02` warns the customer / prevents blind double-play until `PC-01` reconnects or the owner overrides from the phone.

---

## 5. Offline Behavior for Member Accounts
- **New Member Logins Require Internet:** Since balances live in the cloud, customers cannot start a fresh member login while the shop internet is down (only owner offline codes work during outages).
- **Mid-Session Internet Drop:** If internet disconnects while a member is already playing, the PC continues counting down accurately from the member's remaining balance using the monotonic clock (`GetTickCount64`) and re-locks at `00:00` (or upon manual logout). If the member logs out manually while offline, Go holds a RAM-only `pending_member_logout` and flushes it on reconnect *before* applying any cloud session pull (clamped server-side and idempotent if already ended/kicked).
- **Brownout / Sudden Reboot & Natural Expiry (from `02`):** No auto-resume on reboot. On brownout reboot, the server ends the stale session using `effective_end = now()`, automatically preserving all remaining balance after `now()` (preventing firewall-blocking infinite-playtime exploits; for extended blackouts, the owner can optionally grant a `₱0` comp top-up just like guests). Natural expiry (`now() >= ends_at`) is finalized lazily without needing a cron job.

---

## 6. Account Suspension / Ban Flow
- **Owner Action:** Owner can suspend/ban a customer account directly from the phone (either from an active PC session or from the Accounts list).
  - Immediately kicks the customer off any active PC and locks the screen.
  - Freezes their remaining balance (does not silently erase paid minutes).
- **Transparent Ban UI on Login:** If a banned/suspended account attempts to log in on a PC, the lockscreen displays a clear **Account Suspended / Banned** screen showing their **frozen remaining time** so they can transparently settle or request a refund at the counter if applicable.
