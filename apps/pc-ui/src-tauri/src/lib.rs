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
fn exit_app(app: AppHandle) {
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![get_ipc_config, exit_app])
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_default();
                if window.label() == "dialog" {
                    let _ = window.hide();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running PisoLite UI");
}
