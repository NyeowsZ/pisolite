# 07 — Linked PC Auth, Boot Handshake & Event Sync

## Design Goal
Guarantee that a customer-facing PC can **never** access or modify owner account data, survives **Deep Freeze** reboots cleanly without breaking authentication, and keeps all business validation centralized inside backend HTTPS endpoints.

---

## 1. Zero-Owner-Privilege Device Identity (Deep Freeze–Safe)
- **Completely Separate from Owner Login:** Only the owner's phone logs into the owner account. A linked PC never holds owner credentials or direct read/write permissions to shop/sales tables.
- **Provisioned Once During QR Linking (Before Deep Freeze):**
  - When the owner scans the PC's pairing QR code and confirms its name, the backend creates a dedicated PC device record and provisions the PC with:
    1. `pc_id` — unique device identifier.
    2. `device_secret` — a **static, per-PC revocable secret** (stored locally with restricted ACLs before Deep Freeze freezes the disk).
    3. `offline_otp_secret` — per-PC shared secret used for offline TOTP / Challenge-Response codes (also cached on the owner's phone).
- **Why Static Secret (Not Rotating Refresh Tokens):**
  - Standard rotating auth refresh tokens break under Deep Freeze because every reboot rolls the disk back to the stale token.
  - Using a static `device_secret` that is exchanged on boot for an **in-memory** session token survives infinite Deep Freeze reboots with zero drift.
  - If a PC is replaced, stolen, or retired, tapping **Unlink PC** on the owner's phone immediately revokes `device_secret` on the backend.
- **Blast Radius Containment:** Even if someone extracts `device_secret` from a customer PC, it can **only** identify that single PC to the backend—it cannot read sales, grant time, view other PCs, or touch owner settings.

---

## 2. Boot Handshake -> Read-Only RLS Signal -> Category HTTPS Pull
Every action is **backend-validated** before anything is allowed or returned:

### Step A — Boot Handshake (`HTTPS`)
1. On Windows startup (and upon network reconnect), the Go service calls the backend handshake endpoint (`POST /api/pc/handshake`) presenting its `device_secret`.
2. The backend validates:
   - The `device_secret` is valid and the PC has not been unlinked/revoked.
   - The shop's **concurrent active slot cap** (`1` on Free, `3–5` on Small Shop; stale unplugged PCs auto-release after `60–90s` missed heartbeats).
3. If valid, the backend returns:
   - A **short-lived, in-memory read-only Realtime/RLS token** strictly scoped to this single `pc_id` (kept purely in RAM—never written to disk).
   - Initial PC state snapshot (`session`, `config`, pending `command`).
4. If the active slot cap is exceeded, the backend denies online activation cleanly and notifies the owner's phone.

### Step B — Read-Only Realtime Signal (`WebSocket + RLS`)
- The Go service subscribes to its own RLS-scoped Realtime signal stream using the in-memory token.
- **Strictly Read-Only & Minimal:** Realtime does **not** carry business mutations or full state logic—it only updates **3 monotonic counters** on `pc_signals` (`session_ver`, `config_ver`, `command_ver`) so back-to-back changes across categories never overwrite each other:
  - **`session_ver`** — active timer, add time, pause/resume, guest transfer, kick, remote maintenance state, or member session state (`GET /api/pc/session`).
  - **`config_ver`** — shop name, PC label, rate card, wallpaper, low-time alert preferences, and 5-minute grace cleanup settings (`GET /api/pc/config`).
  - **`command_ver`** — one-shot imperative actions (`lock_now`, `restart`, `shutdown`) or an immediate unlink wakeup nudge (`GET /api/pc/commands`; unlink revocation itself is handled globally via `401 DEVICE_UNLINKED`).
- RLS guarantees `PC-01` can **only** receive pings addressed to `PC-01` (`role = 'authenticated'`, `scope = 'signal_readonly'`, `pc_id = jwt.pc_id`)—never publish or observe other PCs or shops.

### Step C — Category HTTPS Pull & Backend Validation (`HTTPS`)
- Whenever a category ping arrives (or after recovering from an internet outage), the Go service calls that category's dedicated HTTPS route (e.g., `GET /api/pc/session`, `GET /api/pc/config`, `GET /api/pc/commands`).
- **Wall-Clock-Proof Countdown Rule:** `GET /api/pc/session` always returns a server-computed **`remaining_seconds`** integer (never relying on the PC's Windows wall clock, which is often wrong on dead CMOS batteries). Go immediately anchors `remaining_seconds` to its local monotonic clock (`GetTickCount64`).
- The backend validates the PC's credentials and authorization on every request and returns only the sanitized payload intended for that PC.
- **Why This Pattern Works So Well:**
  - **Single Source of Truth:** All validation, permissions, and business rules live in one place (HTTPS API routes)—no duplicated logic across Realtime and REST.
  - **Self-Healing:** If the PC misses WebSocket events during a brief ISP drop, a single reconnect pull immediately restores exact state.

### Step D — Heartbeat & RAM Token Renewal
- A lightweight periodic heartbeat keeps the PC's active slot alive (and expires cleanly after `60–90s` if unplugged/brownout).
- Short-lived in-memory Realtime tokens refresh automatically in RAM without touching the frozen disk.

---

## 3. Go Service <-> Tauri UI Local Boundary
Clear separation of responsibilities inside the Windows PC keeps security tight and the UI dead-simple:

- **Go Windows Agent (Single Binary: `LocalSystem` Service + Session 1 `--helper`) — The Brain & Gatekeeper:**
  - Holds `device_secret` and `offline_otp_secret` (never exposed to the UI layer).
  - Owns all cloud communication (HTTPS handshake, minimal Phoenix WS Realtime listener, category pulls, heartbeats, member login/logout relays).
  - Runs the monotonic countdown clock (`GetTickCount64`), offline TOTP / Challenge-Response verification, Session 1 `--helper` shortcut blocking (active only while locked), conservative 5-minute grace cleanup, and UI + helper watchdog revival.
- **Tauri 2 (WebView2) — Thin, Dumb Display Layer:**
  - Renders the 2 primary MVP windows (`lockscreen` and `actionbar`) plus a hidden-until-needed centered `dialog` modal host (for Change PIN & Uninstall Verification; floating always-on-top pill deferred post-MVP).
  - Never holds cloud tokens or calls the backend directly.
  - Communicates strictly with the local Go service over an authenticated loopback `127.0.0.1` HTTP + WebSocket IPC channel guarded by per-boot ephemeral environment tokens.
