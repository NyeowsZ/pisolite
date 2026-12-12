# Admin 01 — Screens, Controls & User Flows

## 1. Auth & Shop Setup (MVP Simplified)
- **Login Screen:** Simple username + password validated by `POST /api/owner/login` against server `.env` credentials (`OWNER_USERNAME` / `OWNER_PASSWORD`) against the seeded shop.
- *(Notes — Deferred: Multi-tenant Sign Up / `POST /api/owner/shop` Day-1 Onboarding wizard, and Owner "Reset Customer PIN" action on Account Detail Sheet.)*

---

## 2. Live PC Dashboard (Home Screen)
- **Header:** Shop Name, **Today's Cash Sales** summary pill (`₱XXX.XX`), and **Active Slots Badge** (e.g., `1 / 1 Active` on Free, `3 / 5 Active` on Small Shop) + `+ Add PC` button.
- **PC Cards List (`PC-01`, `PC-02`, ...):**
  - Clear status color badge: `Locked`, `In Use` (live remaining time + `Guest` or `member_username`), `Paused`, `Offline Unlocked`, `Maintenance`, or `Offline`.
  - Tapping any PC opens the **PC Control Sheet**.

---

## 3. PC Control Sheet (Per-PC Actions)
- **Add Time (Guest):**
  - 1-tap buttons for the shop's versioned `rate_presets` (`₱5 / 15m`, `₱20 / 1h`, promo presets, etc.).
  - **Custom / Free (`₱0`) Option:** Enter custom `minutes` and `amount_pesos` (including `₱0` for free promos or compensation time—clearly labeled *"₱0 — will not add to cash sales"*).
- **Active / Offline-Unlocked Actions:**
  - **Pause / Resume** toggle (when `In Use` / `Paused`).
  - **Transfer Time (Guest):** Picker showing available idle PCs (`PC-02`, `PC-03`) -> calls `POST /api/owner/pcs/:pcId/transfer` (shows warning toast if source PC was offline).
  - **Kick / Lock Now** (with quick confirm — also shown on `Offline Unlocked` PCs to queue a 1-shot `lock_now` command).
  - **Ban Logged-In Account** (shown when a member is active -> opens Ban dialog with optional `ban_reason`).
- **Maintenance & Power:**
  - **Maintenance Mode Toggle (`POST /api/owner/pcs/:pcId/maintenance`):** Persists across PC reboots; if PC currently has an active session, warns *"This will kick the active user first (member time will be saved)"* before enabling.
  - **Restart PC / Shut Down PC** (with confirm).
- **Offline Unlock Code Button:**
  - Opens the **Offline Code Generator** for this PC (works with zero internet using the locally cached `offline_otp_secret`).
- **PC Settings:** Rename PC, edit numeric keypad number (Stage 2 guardrail), or **Unlink PC** (with strong confirm explaining it revokes device access immediately).

---

## 4. Add PC Flow (QR Pairing)
1. Tap **`+ Add PC`** -> opens QR Scanner (Expo native camera; Dev Web UI includes manual `pair_code` text input fallback).
2. Scan QR displayed on the PC's `.exe` pairing screen.
3. Prompt to **Name the PC** (e.g., `PC-01`) + auto-assigned `keypad_number`.
4. Submit `POST /api/owner/pcs/link`:
   - Immediately save returned `offline_otp_secret` into the phone's secure local cache.
   - If `slot_warning` is returned (linked PCs exceed plan's concurrent active cap), display a clear non-blocking warning explaining that running more than *N* PCs simultaneously requires upgrading, and **skip** the *"Waiting for PC self-test..."* spinner (since the PC will intentionally remain unlocked in `ERROR_UNLOCKED` until a slot is free).
   - Otherwise, show brief *"Waiting for PC self-test..."* status until the PC transitions to `Locked` / Online.

---

## 5. Customer Accounts Screen (Regulars)
- **Accounts List:** Searchable list showing `username`, remaining balance formatted in `Xh Ym`, active PC badge (if currently playing), and `Banned` badge (if suspended).
- **Create Account Modal:** Username + initial PIN + optional starting time bundle (preset or custom `minutes` + `amount_pesos`).
- **Account Detail Sheet:**
  - **Top Up Time:** 1-tap presets or custom minutes + pesos (records cash sale if `amount_pesos > 0`).
  - **Suspend / Ban Toggle:** Optional `ban_reason` input; immediately kicks active PC and freezes balance (visible on the PC Ban UI for counter refunds).
  - **Unban Account:** Restores login access with the preserved frozen balance.

---

## 6. Sales & Usage Screen
Two cleanly separated tabs preventing any revenue vs. usage confusion:
- **Sales Tab (`sales_ledger` — Money In):**
  - Daily cash total + date filter.
  - Entries showing timestamp, `amount_pesos`, snapshotted `minutes_granted` & `preset_snapshot`, target (`Guest` vs. `Account Top-Up`), and `source` (`Cash` / `Offline Sync`).
  - Shows a subtle banner if local offline grants are pending sync.
- **Time Usage Tab (`time_logs` — Consumption):**
  - Total hours/minutes consumed per PC and per session (`Guest`, `Member`, `Maintenance`), strictly independent from cash totals.

---

## 7. Shop Settings Screen
- Edit **Shop Name** and **Rate / Promo Presets** (updating a preset bumps its `version` without touching historical sales).
- **Lockscreen & Alert Settings:** HTTPS Wallpaper URL (MVP URL-only), low-time alert threshold (default `1 min`), audio ping toggle (default `off`), post-session grace cleanup window (default `5 mins`).
- **Recovery Password:** Set/update the long offline recovery password.
- **Plan & Active Slots Overview:** Shows current tier (`Free = 1 PC`, `Small Shop = 3–5 PCs`).
