# PisoLite

A lightweight PC time-management, lockscreen, and shop control system for small internet cafes and pisonets.

**Why PisoLite?** One of the biggest upfront hurdles to starting a pisonet is the cost and complexity of buying coin slots, timer boards, and custom wiring for every PC. PisoLite replaces that hardware barrier with a lightweight software agent and a mobile owner app, so a small shop can start operating with just regular PCs and a phone.

## Architecture

```mermaid
flowchart LR
  Owner["Owner App (Expo Mobile / Dev Web)"] -->|HTTPS REST| API["Next.js App Router API"]
  API -->|Drizzle ORM| DB[("PostgreSQL (PGlite local / Supabase prod)")]
  API -->|Broadcast Signals| RT["Supabase Realtime"]
  RT -->|WebSocket| Agent["Go Windows Service (pisolite-agent)"]
  Agent -->|HTTPS Sync & Heartbeat| API
  Agent <-->|Localhost IPC / WS| UI["Tauri 2 Display UI (Lockscreen & ActionBar)"]
```

## Workspace Layout

| Path | Description |
| :--- | :--- |
| `apps/web` | Next.js App Router backend API, Drizzle ORM schema/migrations, and browser dev controller. |
| `apps/mobile` | Expo / React Native (NativeWind v5) owner app for managing PCs, member accounts, sales, and offline unlocks. |
| `apps/pc-ui` | Tauri 2 + React desktop UI for the fullscreen lockscreen, session action bar, and modals. |
| `agent` | Go Windows service (`pisolite-agent.exe`), session coordinator, monotonic timer, lockdown hooks, and Win32 setup wizard (`PisoLite-Setup.exe`). |
| `packages/shared` | Shared TypeScript types, Zod schemas, error codes, and offline OTP helpers. |
| `docs` | System specs, schema reference, and build/scaffolding guides. |

## Core Capabilities

- **Guest & Member Sessions:** Start/extend/pause/kick guest sessions from the owner app, or let members log in directly on the lockscreen with username + PIN (including cross-PC session transfer).
- **Monotonic Countdown:** Session timers run on a monotonic clock inside the Go service so changing the Windows system clock cannot bypass remaining time.
- **Offline Unlock:** Supports 6-digit TOTP, challenge-response, and recovery password unlock when the shop loses internet access.
- **Realtime + Fallback Sync:** Uses private Supabase Realtime Broadcast channels for instant state updates, with automatic polling/heartbeat fallback.
- **Zero-Docker Local Dev:** Uses embedded `@electric-sql/pglite` locally and in CI, and Supabase PostgreSQL (`postgres.js`) in production.

## Tech Stack

- **Backend & Web:** Next.js, TypeScript, Drizzle ORM, PostgreSQL (PGlite / Supabase), Tailwind CSS v4
- **Mobile:** Expo, React Native, NativeWind v5, TanStack Query v5
- **PC Agent & UI:** Go 1.22 (Windows Service), Tauri 2 (Rust + React + Vite)
- **Tooling:** pnpm workspaces, GitHub Actions (APK & Windows installer builds)

## Local Development

### Prerequisites
- Node.js `>= 20` and `pnpm` `10.x`
- Go `>= 1.22` (for `agent/`)
- Rust + Edge WebView2 (for `apps/pc-ui/` Tauri builds)

### Setup & Run

```bash
# Install workspace dependencies
pnpm install

# Migrate & seed local embedded PGlite database
pnpm db:migrate
pnpm db:seed

# Start Next.js API + dev controller
pnpm dev:web

# Start Expo mobile app
pnpm dev:mobile

# Start Tauri PC UI (dev)
pnpm dev:pc-ui
```

### Tests & Verification

```bash
# Typecheck all JS/TS packages
pnpm typecheck

# Shared & API integration tests (in-process against PGlite)
pnpm test:shared
pnpm test:api

# Mobile unit tests
pnpm --filter mobile test

# PC UI unit tests
pnpm --filter pc-ui test

# Go agent unit tests
cd agent && go test ./...
```

## Status

In active development (MVP). See [`docs/`](docs/README.md) for detailed architecture notes and checklists.
