# PisoLite Server Spec (`docs/server/`)

Build-ready specification for the **PisoLite Cloud Backend** (Next.js App Router on Vercel + Supabase PostgreSQL + Supabase Realtime/RLS).

## Core Principles
- **Single Source of Truth:** All auth checks, active-slot enforcement, timer mutations, and sales/usage accounting happen strictly inside backend HTTPS routes.
- **Zero-Trust PCs:** Linked PCs never hold owner credentials and never read/write shop tables directly; Realtime + RLS is strictly a read-only signal ping (`pc_signals`).
- **Deep Freeze–Safe Auth:** Static revocable `device_secret` on PCs exchanged on boot for short-lived, in-memory Realtime JWTs.
- **Wall-Clock-Proof Timers:** Every PC session response computes and returns relative `remaining_seconds` on the server so wrong Windows PC clocks never corrupt countdowns.

## Spec Index
- [01 — Schema, Constraints & RLS Policies](./01-schema-and-rls.md)
- [02 — API Contracts & Error Codes](./02-api-contracts.md)
- [03 — Shared Libs, Edge Cases & Mock-PC Test Gate](./03-libs-and-workflows.md)
