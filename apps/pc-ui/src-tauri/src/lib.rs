use serde::Serialize;
use tauri::{AppHandle, Manager, WindowEvent};

#[derive(Serialize)]
struct IpcConfig {
    port: u16,
    token: String,
}

#[tauri::command]
fn get_ipc_config() -> IpcConfig {
    let port = std::env::var("PISOLITE_IPC_PORT")
        .ok()
        .and_then(|v| v.parse::<u16>().ok())
        .unwrap_or(0);
    let token = std::env::var("PISOLITE_IPC_TOKEN").unwrap_or_default();
    IpcConfig { port, token }
}

#[tauri::command]
fn sync_windows_for_mode(app: AppHandle, locked: bool) {
    if let Some(lock_win) = app.get_webview_window("lockscreen") {
        if locked {
            let _ = lock_win.set_fullscreen(true);
            let _ = lock_win.set_always_on_top(true);
            let _ = lock_win.show();
            let _ = lock_win.set_focus();
        } else {
            let _ = lock_win.hide();
        }
    }
    if let Some(bar_win) = app.get_webview_window("actionbar") {
        if locked {
            let _ = bar_win.hide();
        } else {
            let _ = bar_win.show();
        }
    }
}

#[tauri::command]
fn set_dialog_visible(app: AppHandle, visible: bool) {
    if let Some(dlg) = app.get_webview_window("dialog") {
        if visible {
            let _ = dlg.set_always_on_top(true);
            let _ = dlg.center();
            let _ = dlg.show();
            let _ = dlg.set_focus();
        } else {
            let _ = dlg.hide();
        }
    }
}

#[tauri::command]
fn exit_app(app: AppHandle) {
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_ipc_config,
            sync_windows_for_mode,
            set_dialog_visible,
            exit_app
        ])
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                if window.label() == "dialog" {
                    let _ = window.hide();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running PisoLite UI");
}
