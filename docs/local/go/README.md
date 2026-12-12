# Go Windows Agent Spec (`docs/local/go/`)

Dedicated specification for the **Single-Binary Go Windows Agent (`pisolite-agent.exe`)**, keeping all Windows OS internals, cloud sync, timers, and offline crypto modular and decoupled from Tauri.

## Packaging & Modes (Option A — Clean, Low Overhead & UAC-Safe)
Windows isolates background services (`LocalSystem`) in **Session 0**, while the customer's desktop, keyboard, and monitor live in **Session 1+**. To keep all Win32 logic cleanly in Go without UAC manifest conflicts:

- **One-Click Installer (`PisoLite-Setup.exe` — `requireAdministrator` manifest):**
  - Single downloadable Go `.exe` using `//go:embed` to bundle `pisolite-agent.exe`, `pisolite-ui.exe`, and the tiny WebView2 Evergreen Bootstrapper. Checks Deep Freeze + existing install + WebView2, extracts binaries cleanly to `C:\Program Files\PisoLite\`, registers the Service & *Apps & Features* entry, and hands off to QR pairing.
- **Installed Runtime Binary (`pisolite-agent.exe` — `asInvoker` manifest, 3 modes):**
  1. **Service Mode (`pisolite-agent.exe` — default via Windows SCM, Session 0):**
     - Always-on `LocalSystem` parent: owns `C:\ProgramData\PisoLite\` secrets, cloud Handshake / Realtime / HTTPS pulls, monotonic timer, local IPC server, Admin-only Named Pipe (`\\.\pipe\PisoLiteAdminControl`), Windows session monitoring, per-user `Ctrl+Alt+Del` policy toggling, and UI + helper watchdog.
  2. **Interactive Helper Mode (`pisolite-agent.exe --helper`, Session 1+):**
     - Spawned automatically by the Service inside the active interactive desktop session.
     - Owns interactive-only Win32 tasks: `WH_KEYBOARD_LL` shortcut blocking (active *only* while locked, completely unhooked while unlocked), lockscreen focus assertion, and conservative post-grace user app cleanup.
     - **Overhead:** ~3–5 MB RAM, ~0% CPU idle.
  3. **Uninstall Mode (`pisolite-agent.exe --uninstall`):**
     - Registered in Windows *Apps & Features*; checks `IsUserAnAdmin()` and self-elevates via `ShellExecuteW("runas")` if needed. Talks to the running Service over `\\.\pipe\PisoLiteAdminControl` (opening the Tauri Uninstall Modal or falling back to console CLI if WebView2 is broken), plus `--force-safemode` strictly in true Windows Safe Mode.

## Modular Package Layout (Simple & Maintainable)
Favor small, readable Go packages over premature optimization:
```text
cmd/setup/          -> Single-file PisoLite-Setup.exe (requireAdministrator, embeds agent + UI + WebView2)
cmd/agent/          -> Installed pisolite-agent.exe (asInvoker; service | --helper | --uninstall)
internal/config/    -> Deep Freeze-safe storage, credentials, cached_config & wallpaper cache
internal/cloud/     -> Typed HTTPS client for /api/pc/* endpoints (handshake, pulls, heartbeat, member)
internal/realtime/  -> Minimal Phoenix v1 WebSocket listener for pc_signals (~100-150 lines)
internal/timer/     -> Wall-clock-proof GetTickCount64 monotonic countdown + grace timer
internal/offline/   -> TOTP (±4 min + replayGuard), 4-char Challenge-Response, recovery password check
internal/ipc/       -> Loopback 127.0.0.1 HTTP + WS server for Tauri UI & --helper
internal/session/   -> Windows SCM handler, WTS session events, CreateProcessAsUser spawning, watchdog
internal/lockdown/  -> WH_KEYBOARD_LL blocker, lockscreen focus guard, HKEY_USERS\<SID> DisableTaskMgr
internal/cleanup/   -> Conservative, safe post-grace user-window cleanup (WM_CLOSE -> denylist -> Terminate)
internal/installer/ -> Single-.exe setup steps, WebView2 check, Service ACLs & recovery flags
```

## Spec Index
- [01 — Service Lifecycle, Cloud Sync, Monotonic Timer & Offline Crypto](./01-service-and-sync.md)
- [02 — Session 0/1 Lockdown, Safe Grace Cleanup & Installer](./02-windows-lockdown-and-installer.md)
