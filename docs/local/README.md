# PisoLite Local PC Spec (`docs/local/`)

Build-ready specification for the **Windows 10 / Windows 11 (64-bit) Customer PC Agent**, cleanly split into two decoupled components that communicate strictly through a shared local IPC contract:

1. **Go Windows Agent (`docs/local/go/`)** — Single binary running in Session 0 (`LocalSystem` Service: secrets, cloud Handshake/Realtime/HTTPS pulls, monotonic countdown, offline TOTP/Challenge-Response, watchdog) + Session 1 (`--helper` mode: shortcut blocking while locked, focus guard, safe 5-min grace cleanup).
2. **Tauri 2 Display UI (`docs/local/tauri/`)** — Thin, dumb WebView2 display layer: renders `lockscreen` (QR pairing, self-test, lockscreen, pause, modals), `actionbar` (desktop right-side active timer + controls), and a hidden-until-needed centered `dialog` window (Change PIN / Uninstall Verification). Holds zero cloud secrets and performs zero OS lockdown logic.

## Spec Index
- [Shared Go <-> Tauri IPC Contract](./ipc-contract.md)
- [Go Windows Service Spec (`docs/local/go/`)](./go/README.md)
- [Tauri 2 UI Spec (`docs/local/tauri/`)](./tauri/README.md)
