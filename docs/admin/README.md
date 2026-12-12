# PisoLite Admin / Owner App Spec (`docs/admin/`)

Build-ready specification for the **Owner Remote Control App**, designed to evolve cleanly across two phases against the exact same [Server API](../server/02-api-contracts.md):

1. **Phase 1–3 — Dev Web Controller:** Lightweight responsive web interface (GUI control panel) for rapid end-to-end development and testing.
2. **Phase 4 — Production Android APK:** Full native Android app built with **Expo + NativeWind v5** featuring camera QR pairing, encrypted local offline secret storage, and offline grant queueing *(FCM push alerts deferred post-MVP)*.

## Core Principles
- **Phone-Only Owner Login:** The owner only ever authenticates here—never on customer PCs.
- **Fast 2-Tap Daily Actions:** Common counter workflows (e.g., `PC-01 -> +1 Hour ₱20`) must take minimal taps on a small phone screen.
- **Offline-Ready Companion:** Caches per-PC `offline_otp_secret` keys locally so the owner can still unlock PCs and log cash grants even when the shop ISP is completely down.

## Spec Index
- [01 — Screens, Controls & User Flows](./01-screens-and-flows.md)
- [02 — Offline Secret Cache, Grant Sync Queue & Expo APK Notes](./02-offline-cache-and-expo.md)
