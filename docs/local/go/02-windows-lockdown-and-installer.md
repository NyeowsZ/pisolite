# Go 02 — Session 0/1 Lockdown, Safe Grace Cleanup & Installer

## 1. Session 0 Service <-> Session 1 Desktop Lifecycle (`internal/session`)
Because the Go Service runs as `LocalSystem` in **Session 0** while the user's desktop lives in **Session 1+**, the Service explicitly tracks interactive sessions:

1. **Session Event Handling (Zero Boot-Gap Lockdown):**
   - Service handler listens for `SERVICE_CONTROL_SESSIONCHANGE` (`WTS_SESSION_LOGON`, `WTS_CONSOLE_CONNECT`, `WTS_SESSION_UNLOCK`, `WTS_SESSION_LOGOFF`) and queries `WTSGetActiveConsoleSessionId()`.
   - Wait gracefully if the PC is still on the Windows login screen (`sessionId == 0xFFFFFFFF`); the instant an interactive user desktop becomes active (`WTS_SESSION_LOGON` / `WTS_CONSOLE_CONNECT` / `WTS_SESSION_UNLOCK`), **immediately re-apply the current mode's `HKEY_USERS\<ActiveUserSID>` policies** and spawn UI + helper (and on every `--helper` connect/reconnect to `/ipc/helper/ws`, immediately send `LOCK_ENGAGE` or `LOCK_RELEASE` for the current mode).
2. **Spawning Into Session 1 (`CreateProcessAsUser`):**
   - Obtain the active user token via `WTSQueryUserToken(activeSessionId)`.
   - Build a clean user environment block (`CreateEnvironmentBlock`), injecting:
     - For `pisolite-ui.exe`: `PISOLITE_IPC_PORT`, `PISOLITE_IPC_TOKEN`, `WEBVIEW2_USER_DATA_FOLDER=<expandedLocalAppData>\PisoLite\webview2` (explicitly resolved via `SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, userToken)` or read from `CreateEnvironmentBlock`'s `LOCALAPPDATA`, because Windows does **not** expand `%LOCALAPPDATA%` inside raw env blocks!), and **`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--autoplay-policy=no-user-gesture-required`** (so guest low-time Web Audio pings are never silenced by Chromium autoplay policy when the guest never clicked inside the webview).
     - For `pisolite-agent.exe --helper`: `PISOLITE_IPC_PORT`, `PISOLITE_HELPER_TOKEN`.
   - **Windows Job Object for UI Cleanliness:** Assign `pisolite-ui.exe` to a Windows Job Object configured with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` so stopping/restarting or uninstalling Tauri terminates all child `msedgewebview2.exe` processes cleanly with zero leaked file locks.
   - **UIPI Note for PH Admin PCs:** On Windows Admin accounts with UAC split-tokens, first query `GetTokenInformation(TokenElevationType)` and **only** fetch `TokenLinkedToken` when `TokenElevationType == TokenElevationTypeLimited` (otherwise use the active user token directly so non-UAC or standard user PCs never fail). Launching `pisolite-agent.exe --helper` with the elevated linked token ensures the keyboard hook and foreground enforcement work even over elevated games/launchers, while keeping `pisolite-ui.exe` (WebView2) on the standard active user token so Edge/WebView2 initializes reliably.
3. **Sub-Second Watchdog (With Crash-Loop Guard):**
   - Monitor both child process handles (`pisolite-agent.exe --helper` and `pisolite-ui.exe`).
   - If either exits unexpectedly while a user session is active, relaunch within **<500ms**.
   - Safety backoff: if a child crashes >5 times in 10 seconds, pause 5 seconds before retrying so a broken graphics driver or missing runtime never pins CPU at 100%.

---

## 2. Windows 10 / 11 4-Layer Lockdown (`internal/lockdown`)
Designed for the standard PH setup (**single Windows Administrator account + Deep Freeze**), avoiding risky kernel drivers or `winlogon` hacks while delivering clean layered protection:

- **Layer 1 — Visual Curtain (`pisolite-ui.exe`):** Fullscreen topmost `lockscreen` on primary monitor + dark curtains on secondary monitors, with WebView2 DevTools/context-menu/close disabled.
- **Layer 2 — Keyboard Blocker (`--helper` in Session 1, *Locked Only*):**
  - While Locked (`LOCKED`, `PAUSED`, `SLOT_BLOCKED`), `--helper` installs `WH_KEYBOARD_LL` on a dedicated OS thread (`runtime.LockOSThread()`) with a Win32 `GetMessage` loop blocking: `Alt+Tab`, `Win` (Left/Right), `Alt+F4`, `Ctrl+Shift+Esc`, `Ctrl+Esc`, `Win+Tab`, `Ctrl+Win+Left/Right`, `Alt+Esc`.
  - **While Unlocked (`ACTIVE_GUEST`, `ACTIVE_MEMBER`, `MAINTENANCE`, `OFFLINE_UNLOCKED`):** Completely unhooks `WH_KEYBOARD_LL` (`UnhookWindowsHookEx`) — zero gaming input overhead or anti-cheat hook conflict.
- **Layer 3 — Fullscreen-Game Breakout & Focus Guard (`--helper`):**
  - `LOCK_ENGAGE` includes `{ ui_pid }` (the active `pisolite-ui.exe` PID). `--helper` treats **any visible window owned by `ui_pid`** (`lockscreen` or `dialog`) as an allowed foreground window and never minimizes `ui_pid` windows (preventing the focus guard from fighting the Uninstall Verification `dialog`).
  - On `LOCK_ENGAGE`, explicitly bypass Windows' foreground-lock timeout so DirectX/borderless games cannot trap focus behind the lockscreen: minimize/de-focus the current foreground window (if not owned by `ui_pid`), briefly attach input via `AttachThreadInput` to the foreground thread (or use `SwitchToThisWindow`), assert `SetWindowPos(HWND_TOPMOST)` + `SetForegroundWindow` + `BringWindowToTop` on Tauri's `lockscreen` HWND, then detach `AttachThreadInput`.
  - Runs a lightweight **500ms focus check** while locked (`GetForegroundWindow()` PID != `ui_pid`) using the same safe foreground recovery if a popup or game tries to steal focus.
- **Layer 4 — `Ctrl+Alt+Del` Hiding & Service Hardening (Session 0 Service):**
  - Because Windows reserves `Ctrl+Alt+Del` in the kernel, the Session 0 Service neutralizes its escape options while locked using standard Windows registry policies:
    - Per-user hive (`HKEY_USERS\<ActiveUserSID>\...`, **never** `HKCU` from Session 0!; re-applied on `WTS_SESSION_LOGON` / `WTS_CONSOLE_CONNECT` / `WTS_SESSION_UNLOCK`):
      - `...\Policies\System\DisableTaskMgr = 1` *(hides Task Manager)*
      - `...\Policies\System\DisableLockWorkstation = 1` *(hides Lock)*
      - `...\Policies\System\DisableChangePassword = 1` *(hides Change Password)*
      - `...\Policies\Explorer\NoLogoff = 1` *(hides Sign Out)*
    - Machine hive (`HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System`):
      - `HideFastUserSwitching = 1` *(hides Switch User)*
  - **Clean Restore Guarantee (Active Only While Locked):** All five policy values are enforced **strictly while locked** (`LOCKED`, `PAUSED`, `SLOT_BLOCKED`) and **always reset to `0`** whenever the PC is unlocked (`ACTIVE_GUEST`, `ACTIVE_MEMBER`, `MAINTENANCE`, `OFFLINE_UNLOCKED`, `ERROR_UNLOCKED`, `PAIRING`, `SELFTEST`). Paying gamers can freely use Task Manager to close a frozen game, while the hardened Service DACL + `<500ms` watchdog prevent killing PisoLite.
  - **Hardened Service ACLs:** Configure the `PisoLite` Windows Service DACL + `sc failure` auto-restart recovery flags so casual Task Manager / `services.msc` / `sc stop` clicks return Access Denied.
  - **Safe Mode Escape Hatch:** Standard `Auto-Start` service (not a boot-start driver), so booting Windows into Safe Mode always provides an emergency physical recovery path for the owner.
- **Tamper Detection Heuristics & Escalation:** Deferred (`[TBD]` post-MVP).

---

## 3. Very Safe End-of-Session Cleanup: Immediate vs. 5-Minute Grace (`internal/cleanup`)
- **Explicit Session End (Logout / Kick / Transfer -> Immediate Cleanup):** Whenever a session transitions `ACTIVE_* -> LOCKED` due to explicit **Member Log Out**, owner **Kick**, or **PC Transfer**, send `RUN_SAFE_CLEANUP` **immediately** (zero grace wait!) so the next customer never inherits the previous customer's open Facebook, Gmail, or Steam windows.
- **Natural Expiry (`00:00` -> 5-Minute Grace Window):**
  1. **Immediate Lock:** Service transitions to `LOCKED`, sends `LOCK_ENGAGE` to `--helper`, and sets `grace_cleanup_active = true`.
  2. **Grace Window (`settings.grace_minutes`, default `5 minutes`):**
     - Running games and browsers stay untouched behind the lockscreen so customers paying for an extension keep their match.
     - If the PC transitions out of `LOCKED` for **any** reason (`ACTIVE_GUEST`, `ACTIVE_MEMBER`, `MAINTENANCE`, `OFFLINE_UNLOCKED`, or `PAIRING`) during the grace window -> cancel the grace timer immediately so open apps are never killed mid-session or mid-maintenance.
  3. **Conservative Cleanup Execution (Session 1 `--helper`):**
   Designed to **never** cause a BSOD, crash Windows Explorer, or touch drivers/Deep Freeze/anti-cheat services:
   - **Step 1 — Visible User Windows Only:** Call `EnumWindows` and collect only processes that own a **visible top-level application window** (`IsWindowVisible`, non-empty title or standard app window style) AND belong to `SessionId == activeSessionId`. *(Never blindly iterate all system/background processes!)*
   - **Step 2 — Strict Protected Denylist (Always Skip):**
     - Any executable path under `C:\Windows\` (or `C:\Windows\System32\`, `SysWOW64\`).
     - Shell & desktop essentials: `explorer.exe`, `dwm.exe`, `sihost.exe`, `ctfmon.exe`, `SearchHost.exe`, `StartMenuExperienceHost.exe`, `ShellExperienceHost.exe`, `ApplicationFrameHost.exe`, `TextInputHost.exe`, `RuntimeBroker.exe`.
     - Disk-freeze tools: `DFServ.exe`, `FrzState2k.exe`, `DF5Serv.exe`, `ShadowDefender*`, `Raxco*`.
     - PisoLite itself: `pisolite-agent.exe`, `pisolite-ui.exe`, and any child `msedgewebview2.exe` spawned by `pisolite-ui.exe`.
     - Any process owned by `SYSTEM`, `LOCAL SERVICE`, or `NETWORK SERVICE`.
   - **Step 3 — Graceful Close First:** Send `WM_CLOSE` to each eligible window and wait up to **4 seconds** so games/browsers shut down cleanly without corrupting profiles or shader caches.
   - **Step 4 — Targeted Force Exit:** Only for PIDs collected in Step 1 that are still running after the 4-second grace, call `TerminateProcess`.
   - *(Active CPU/GPU process throttling during the grace window is deferred post-MVP.)*
4. **Remote Power Commands:**
   - Acknowledge `POST /api/pc/commands/:id/ack` first, then run `InitiateSystemShutdownEx` cleanly for `restart` or `shutdown`.

---

## 4. Single `.exe` Setup Wizard (`PisoLite-Setup.exe`) & Automated Pre-Lock Self-Test (`internal/installer`)
1. **Elevated One-Time Setup — Atomic Order (`PisoLite-Setup.exe` with `requireAdministrator` manifest):**
   - **Step 1 — Pre-Flight Checks FIRST (Zero Half-Installed Trace):**
     - **Already-Installed Guard (Fail-Closed via Pipe):** Check if the `PisoLite` Service already exists. Because `PisoLite-Setup.exe` runs as Admin (not `LocalSystem`, so it cannot inspect `LocalSystem`-only `C:\ProgramData\PisoLite\`), query the running Service over `\\.\pipe\PisoLiteAdminControl` (`PREFLIGHT` -> `{ is_paired }`):
       - If **`is_paired = true`** OR if the service/pipe is unreachable (**fail closed**): refuse to overwrite blindly and instruct the owner to uninstall first via *Settings -> Apps & Features* (prevents anyone from resetting a paired PC by re-running the installer).
       - If **`is_paired = false`** (confirmed interrupted unpaired setup): send `UNINSTALL(confirm_thawed: true)` over that same `\\.\pipe\PisoLiteAdminControl` pipe (triggering `LocalSystem`'s Unpaired Fast-Path so the hardened Service DACL and `LocalSystem`-only `C:\ProgramData\PisoLite\` never block removal), wait for the service to stop & exit, then continue with the fresh install.
     - **Deep Freeze Reminder:** Detect running freeze tools (`DFServ.exe`, `FrzState2k`, Shadow Defender) and display a required confirmation warning: *"Deep Freeze detected — make sure this PC is **THAWED** before installing, and only re-freeze after QR pairing & Self-Test pass."*
     - **WebView2 Check:** Check registry for Microsoft Edge WebView2 Evergreen Runtime; if missing (common on Win10 LTSC / Ghost Spectre ISOs), run the embedded WebView2 Evergreen Bootstrapper silently. If offline and WebView2 is missing, abort cleanly before creating any folders or services with a clear message (*"Connect to internet once to install WebView2, then re-run"*).
   - **Step 2 — Binaries & Folders:** Extract `pisolite-agent.exe` (`asInvoker` manifest) and `pisolite-ui.exe` into `C:\Program Files\PisoLite\`; create `C:\ProgramData\PisoLite\` with protected `LocalSystem`-only ACLs (`PROTECTED_DACL_SECURITY_INFORMATION`).
   - **Step 3 — Register Uninstall Entry Early (64-Bit Registry View):** Write `HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\PisoLite` immediately with:
     - `DisplayName = "PisoLite PC Agent"`, `Publisher = "PisoLite"`, `DisplayVersion`, `EstimatedSize`
     - `UninstallString = "\"C:\Program Files\PisoLite\pisolite-agent.exe\" --uninstall"` *(escaped quotes required for the space in `Program Files`)*
     - `NoModify = 1`, `NoRepair = 1`
   - **Step 4 — Register & Start Service:** Register `PisoLite` Windows Service (`Auto-Start`, `LocalSystem`, `sc failure` auto-restart on crash, hardened Service DACL) and start it.
2. **QR Pairing Screen (Unlocked & Cancellable):**
   - Service detects no `credentials.dat`, launches Tauri in `PAIRING` mode with QR + short fallback text code. Zero keyboard hooks and zero `Ctrl+Alt+Del` policies are engaged during `PAIRING` or `SELFTEST`.
3. **Automated Pre-Lock Self-Test (Safety Gate):**
   - Once `GET /api/pc/pair/status` saves encrypted credentials, Go transitions Tauri to `SELFTEST` and runs 5 automated checks before engaging the first lock:
     1. Local `C:\ProgramData\PisoLite\credentials.dat` DPAPI write/decrypt & ACL check.
     2. Live `POST /api/pc/handshake` succeeds and returns an in-memory `realtime_token`.
     3. Live Realtime WebSocket connects and joins `pc_signals`.
     4. `POST /api/pc/selftest` emits a `config` signal -> Go receives the WS ping within 5s -> pulls `GET /api/pc/config`.
     5. Local Go <-> Tauri IPC + `--helper` connectivity check.
   - **Pass:** Transitions cleanly to `LOCKED` and confirms PC readiness on the owner's phone.
   - **Fail (Including `403 SLOT_CAP_REACHED`):** Keeps PC **unlocked** (`ERROR_UNLOCKED`) showing the exact failed step (or slot-cap guidance if active slots are full) and a **Retry Self-Test** button so the owner is never locked out with an empty config cache.
4. **Distribution & Deferred Local Lifecycle Notes:**
   - **Windows SmartScreen / Code Signing:** Unsigned `.exe` builds will trigger Windows SmartScreen (*"More info -> Run anyway"*) during early testing; plan to sign `PisoLite-Setup.exe`, `pisolite-agent.exe`, and `pisolite-ui.exe` with an OV / Azure Trusted Signing certificate before public shop rollout. (Avoiding `cmd.exe`/PowerShell/obfuscation tricks keeps Defender heuristics clean.)
   - **Agent Updates on Deep Freeze `[TBD]`:** Intentional manual thaw-and-update workflow for MVP (never auto-downloading updates into a frozen disk on every reboot); version-mismatch notice on Owner App deferred post-MVP.

---

## 5. Owner-Authenticated Uninstallation & Cleanup (`--uninstall`)
Uninstallation is **local-only (Option A)** and strictly gated behind owner authentication so customers on PH Windows Administrator accounts can never self-uninstall for free playtime, while owners are guaranteed a 100% clean removal with zero leftover locks.

### Entry Points (All Launch the Same Verification Flow)
1. **Windows *Settings -> Apps & Features* (Add/Remove Programs):**
   - Runs `"C:\Program Files\PisoLite\pisolite-agent.exe" --uninstall`.
   - Because `pisolite-agent.exe` uses an `asInvoker` manifest, `--uninstall` first checks `IsUserAnAdmin()` and automatically self-elevates via `ShellExecuteW("runas")` if needed.
   - Once elevated, it immediately calls `os.Chdir(os.TempDir())` (so CLI mode holds zero CWD handle locks on `C:\Program Files\PisoLite\`), connects to the Service's **Admin-only Windows Named Pipe** (`\\.\pipe\PisoLiteAdminControl`, created by the Service with **`FILE_FLAG_FIRST_PIPE_INSTANCE`** and DACL `BUILTIN\Administrators: Read/Write` + `LocalSystem: Full`), and sends `OPEN_UI`:
     - **`OK_UI_OPENED`:** Service emits `UNINSTALL_PROMPT` to Tauri, and `--uninstall` **exits immediately** so it holds zero file locks on `C:\Program Files\PisoLite\`.
     - **`UI_UNAVAILABLE` (Broken WebView2 Fallback):** Service reports Tauri is not connected -> `--uninstall` seamlessly switches to a minimal console prompt and sends `UNINSTALL(method, code, confirm_thawed)` over that exact same pipe (still verified strictly inside `LocalSystem` with zero ACL weakening!).
2. **Maintenance Mode Action Bar:** Includes a direct **Uninstall PisoLite** button opening the exact same Tauri modal.
3. **CLI Override (`--uninstall --cli`):** Explicitly uses the Named Pipe console prompt without requiring WebView2.
4. **Windows Safe Mode Emergency Fallback (`--force-safemode`):**
   - If the owner lost both their phone and recovery password (or the Service cannot start), booting into Windows Safe Mode (`GetSystemMetrics(SM_CLEANBOOT) != 0`) allows running `pisolite-agent.exe --uninstall --force-safemode` elevated. Outside true Safe Mode, this flag is strictly ignored.
   - Because Safe Mode runs elevated as Admin (not `LocalSystem`), `--force-safemode` explicitly enables **`SeTakeOwnershipPrivilege`** + **`SeRestorePrivilege`** on its process token and takes ownership / grants `BUILTIN\Administrators: Full` on the `PisoLite` Service object and `C:\ProgramData\PisoLite\` recursively before running cleanup.

### Authorization & Deep Freeze Gate
Uninstallation **never proceeds** until both checks pass:
1. **Unpaired Fast-Path:** If `C:\ProgramData\PisoLite\credentials.dat` does **not** exist yet (e.g., owner cancelled during initial QR pairing), skip the Recovery Password / TOTP prompt (standard UAC Admin elevation is sufficient) and clean up immediately.
2. **Deep Freeze Warning Check:** Detects running freeze tools (`DFServ.exe`, `FrzState2k`, Shadow Defender) and warns the owner to ensure the drive is **THAWED** (otherwise Deep Freeze will resurrect PisoLite on reboot). Requires explicit confirmation (`confirm_thawed: true`).
3. **Owner Authentication (Verified Inside `LocalSystem` Service):**
   - **Recovery Password** (verified against DPAPI-encrypted `cached_config.dat`), **OR**
   - **Offline TOTP / Challenge-Response Code** (generated on the owner's phone from `offline_otp_secret`).
   - Failed attempts return `INVALID_CREDENTIALS` with zero side effects.

### Strict, Idempotent 6-Step Cleanup Sequence
Executed inside `LocalSystem` (or elevated in Safe Mode) so `LocalSystem`-only ACLs and the hardened Service DACL never block legitimate removal, and safe to re-run if interrupted:
1. **Restore ALL Windows Policies FIRST:**
   - Reset `DisableTaskMgr = 0`, `DisableLockWorkstation = 0`, `DisableChangePassword = 0`, and `NoLogoff = 0` across **every loaded user hive under `HKEY_USERS\*`**.
   - Reset `HideFastUserSwitching = 0` in `HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System`.
2. **Release Hooks & Disable Watchdog:**
   - Send `LOCK_RELEASE` to `--helper` (unhooking `WH_KEYBOARD_LL`), stop the Service watchdog, and cleanly terminate `--helper`.
3. **Clear Failure Actions, Unlock & Mark Service Deleted:**
   - Clear SCM `SERVICE_CONFIG_FAILURE_ACTIONS` (so Windows never auto-restarts it), restore the `PisoLite` Service DACL back to standard Administrators control, and call `DeleteService` via SCM.
4. **Remove Registry & Local Data:**
   - Delete `HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\PisoLite`.
   - Purge `C:\ProgramData\PisoLite\` (`credentials.dat`, `cached_config.dat`, `wallpaper.bin`, `logs\`) and best-effort purge `C:\Users\*\AppData\Local\PisoLite\` (WebView2 cache).
   - **Never uninstall Microsoft Edge WebView2 Runtime** (shared by Windows 10/11 and other apps).
5. **Clean Binary Self-Removal (Zero `cmd.exe`, Zero Defender Flags, Safe Immediate Reinstall):**
   - Return `{ ok: true, checklist: [...] }` to Tauri so the owner sees the **"Uninstall Complete"** confirmation screen with a **"Finish & Close"** button (10-second auto-close fallback).
   - Once Tauri exits (or 10s elapses), close the Tauri Job Object (ensuring all child `msedgewebview2.exe` processes are gone) and delete `C:\Program Files\PisoLite\pisolite-ui.exe` directly via `os.Remove`.
   - **Rename Running Service Binary:** Move `C:\Program Files\PisoLite\pisolite-agent.exe` to a unique temp path `C:\Windows\Temp\pisolite-cleanup-<random>.exe` *(Windows allows renaming a running `.exe` on the same volume)*.
   - **Instant Folder Purge:** Call `os.RemoveAll("C:\Program Files\PisoLite")` — the install directory is removed immediately with zero leftover locks, allowing an immediate clean reinstall without rebooting.
   - Register `MoveFileExW("C:\Windows\Temp\pisolite-cleanup-<random>.exe", nil, MOVEFILE_DELAY_UNTIL_REBOOT)` so Windows deletes that unique temp file silently on next reboot, then exit cleanly (`SERVICE_STOPPED`, exit code `0`).
6. **Cloud Hygiene (Zero-Privilege Safe):**
   - Because PCs hold no owner-write privileges, the PC does not mutate owner shop records directly; its active slot auto-releases within 60–90s once heartbeats stop, and the completion screen reminds the owner to tap **Unlink PC** on their phone app and re-freeze Deep Freeze if applicable.
