# 06 — Upgrade Paths (Stage 2 Coin Box & Stage 3 QRPh/GCash)

> **Status: Post-MVP / Guardrails Only.**  
> Deep technical specs for hardware coin boxes and automated online payments (AOP / GCash / QRPh) are intentionally **deferred until the Stage 1 MVP is built and proven**. This doc only captures the small Stage 1 guardrails needed so future upgrades plug in cleanly with zero rework.

---

## 1. Stage 2 — Shared Wireless Coin Box (Future Add-On)
**Vision:** A single Wi-Fi-connected coin box (~₱900–₱1,200) serves the entire shop. Customers enter their PC number (or member PIN) on a simple keypad and drop ₱1 / ₱5 / ₱10 / ₱20 coins to unlock their PC automatically.

### Stage 1 Guardrails (Keep Future Integration Trivial)
- **Keypad-Friendly PC Code:** Alongside each PC's custom display name (e.g., `VIP-1`, `PC-01`), keep a simple numeric shop-local PC number (`1`, `2`, `3`...) so a basic numeric keypad can target any PC effortlessly.
- **Shared Time-Grant Pipeline:** Keep session/time-grant creation centralized on the backend so a future authenticated coin-box device calls the exact same grant logic (and triggers the exact same read-only Realtime signal -> HTTPS pull flow) as the owner's phone.
- **Extensible Sales Source:** Tag every Sales Ledger entry with a payment `source` (Stage 1: `manual_cash`, `offline_code`; Future: `coin_box`, `qrph`).
- **Hardware Safety Note *(For Later)*:** Coin acceptor should use a hardware inhibit/disable pin whenever Wi-Fi/internet is down so the box physically rejects coins instead of eating customer money offline.

---

## 2. Stage 3 — Automated GCash / QRPh Payments (Future Add-On)
**Vision:** For registered shops wanting cashless self-service, the lockscreen displays a payment QR code. Customers scan and pay via GCash/QRPh, money goes **directly into the shop owner's own payment account**, and the PC unlocks automatically once payment clears.

### Stage 1 Guardrails (Keep Future Integration Trivial)
- **Zero-Custody Principle:** PisoLite never touches, holds, or routes customer money—owners connect their own payment provider account (BYO gateway/webhook) and handle their own fees and taxes directly.
- **Idempotent Ledger Entries:** Design Sales Ledger records so future external payment webhooks can attach an idempotency/reference key—guaranteeing a retried webhook can never double-credit time.
- **Lockscreen Layout Room:** Keep the lockscreen UI modular enough to drop in a payment QR card later without rewriting the screen.
