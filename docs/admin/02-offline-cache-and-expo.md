# Admin 02 — Offline Secret Cache, Grant Sync Queue & Expo APK Notes

## 1. Local Encrypted Secret Cache (Phone-Side)
Because the owner must be able to unlock PCs even when the shop ISP is completely down:
- Whenever a PC is linked (`POST /api/owner/pcs/link`) or when the owner signs into a fresh phone (via `GET /api/owner/pcs/offline-secrets`), the app caches each linked PC's `{ pc_id, label, offline_otp_secret }` in encrypted local storage (`expo-secure-store` on Android; local encrypted/scoped storage on Dev Web).
- **Offline Cold-Launch Resilience:** When launching the Expo app with no internet (even if the cached Owner JWT has expired), **never** trap the owner on a blocking login screen—provide a direct **"Offline Codes"** entry straight into the locally cached PC list and Offline Code Generator (deferring token re-auth until internet returns).
- Removing/unlinking a PC removes its cached secret from the device.

---

## 2. Pure-Offline Code Generator UX (MVP Unlock Scope)
Accessible directly from any PC card (even in Airplane Mode / ISP outage):
1. **Default View — 1-Way 6-Digit TOTP Code:**
   - Decodes hex `offline_otp_secret` into **32 raw bytes** (`secret_bytes`) and displays a large **6-digit numeric code** (`000000`–`999999`) with a 60s countdown ring computed locally via `HMAC-SHA256(secret_bytes, "totp:" + floor(unix_sec / 60))` (first 4 bytes big-endian `& 0x7fffffff % 1_000_000`) — fast to type on a PC numpad.
2. **Backup View — Challenge-Response (*"PC clock off? Use Challenge Code"*):**
   - Input box for the 4-char unambiguous challenge (`23456789ABCDEFGHJKLMNPQRSTUVWXYZ`) shown on the locked PC -> immediately computes and displays the **6-digit numeric response** via `HMAC-SHA256(secret_bytes, "chal:" + UPPER(challenge))` purely offline.
3. **Optional "Log Offline Cash Grant" Prompt:**
   - Because Deep Freeze wipes local PC logs on reboot, the **owner's phone** is the reliable offline cash notebook.
   - Right after generating an offline unlock code for a paying customer, the phone offers a quick 1-tap option to record the cash amount collected (e.g., `₱20 / 1h`) into the local **Offline Grant Queue**.

---

## 3. Offline Grant Sync Queue
- Stored persistently on the phone as `{ idempotency_key (UUID), pc_id, amount_pesos, minutes_granted, granted_at, synced: false }`.
- Whenever connectivity is restored (or when the user taps **Sync Now** on the Sales screen), the app posts unsynced entries to `POST /api/owner/offline-grants/sync`.
- Backend `idempotency_key` enforcement guarantees retries never double-count cash sales.

---

## 4. Live Dashboard Sync & Dev Web -> Expo + NativeWind v5 Transition Notes
- **Live Sync (`TanStack Query v5` + Private Realtime Broadcast):**
  - Both Dev Web (`apps/web`) and Expo (`apps/mobile`) exchange their Owner Bearer JWT at `POST /api/owner/realtime/token` and subscribe to private channel `shop:<shop_id>` (`persistSession: false`, `realtime.setAuth(token)`, `sessionEpoch` guard, 300ms burst coalescing).
  - While subscribed, idle polling is disabled; on disconnect or `503 SERVICE_UNAVAILABLE` (e.g., local PGlite dev with `REALTIME_ENABLED=false`), TanStack Query automatically falls back to adaptive polling with error backoff.
- **MVP Auth Resilience Scope (`apps/mobile`):**
  - MVP uses `POST /api/owner/login` -> Owner Bearer JWT with pure-JS `isJwtExpired`, single-flight 401 handling, Promise-chain serialized `SecureStore` writes (for `offline_otp_secret` cache & Offline Grant Queue), zero-config LAN IP/emulator API detection, and the Offline Cold-Launch Bypass above. Optional local 4-state MPIN lock is deferred to Phase 4+.
- **Phase 1–3 (Dev Web Controller):**
  - Focus strictly on functional parity with every route in [docs/server/02-api-contracts.md](../server/02-api-contracts.md) (manual `pair_code` entry instead of camera scan is fine during dev).
- **Phase 4 (Expo + NativeWind v5 Android APK):**
  - Native camera + gallery fallback QR scanning (`expo-camera` + `expo-qr-scanner-and-pass-export` skill) for effortless PC linking.
  - Secure local storage (`expo-secure-store`) for `offline_otp_secret` keys and persistent serialized storage for the offline grant sync queue.
  - Clean mobile-first bottom sheets & Android 15+ edge-to-edge keyboard/modal surfaces (`rn-keyboard-and-gesture-surfaces` skill) built with **NativeWind v5**.
  - **Deferred Post-MVP:** FCM push notification registration and alert triggers (`[TBD]` in `05`).
