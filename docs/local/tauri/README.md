# Tauri 2 Display UI Spec (`docs/local/tauri/`)

Dedicated specification for the **Tauri 2 (TypeScript / WebView2) Customer-Facing Display UI (`pisolite-ui.exe`)**.

## Boundaries & Philosophy
- **Strictly Thin & Dumb Display Layer:** Tauri renders whatever state Go pushes over [ipc-contract.md](../ipc-contract.md) and sends user actions back over loopback HTTP.
- **Near-Zero Custom Rust:** Keep `src-tauri` minimal (~20–30 lines of Rust glue):
  1. One read-only command `get_ipc_config()` returning `PISOLITE_IPC_PORT` and `PISOLITE_IPC_TOKEN` from process env.
  2. Simple window visibility/positioning helpers (switching between `lockscreen`, `actionbar`, and the hidden-until-needed centered `dialog` window, re-applying current monitor bounds on lock, plus sizing multi-monitor curtains).
  3. Block accidental user window close on `lockscreen` and `actionbar` (`CloseRequested` -> `prevent_default()`), hide the `dialog` window cleanly on close (`prevent_default()` + `hide()`), and expose a single `exit_app()` command invoked by Uninstall's **"Finish & Close"** button.
- **Zero Cloud Credentials & Zero OS Lockdown:** Tauri never touches `device_secret`, `offline_otp_secret`, Supabase, Windows Registry, or keyboard hooks. All of that lives exclusively in [docs/local/go/](../go/README.md).

## Spec Index
- [01 — Windows, Screens, Hardening & Component Flows](./01-screens-and-windows.md)
