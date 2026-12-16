use serde::Serialize;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Position, Size, WindowEvent};

const ACTIONBAR_WIDTH: f64 = 300.0;

fn is_dev_window() -> bool {
    std::env::var("PISOLITE_DEV_WINDOW")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false)
}

fn dock_actionbar_right(app: &AppHandle) {
    let Some(bar_win) = app.get_webview_window("actionbar") else {
        return;
    };
    let monitor = bar_win
        .primary_monitor()
        .ok()
        .flatten()
        .or_else(|| app.primary_monitor().ok().flatten());
    if let Some(m) = monitor {
        let scale = m.scale_factor();
        let work_area = m.work_area();
        let area_size = work_area.size.to_logical::<f64>(scale);
        let area_pos = work_area.position.to_logical::<f64>(scale);
        let width = ACTIONBAR_WIDTH
            .min((area_size.width * 0.25).max(260.0))
            .min(area_size.width);
        let height = area_size.height;
        let x = area_pos.x + area_size.width - width;
        let y = area_pos.y;
        if !is_dev_window() {
            let _ = bar_win.set_resizable(false);
            let _ = bar_win.set_maximizable(false);
            let _ = bar_win.set_minimizable(false);
        }
        let _ = bar_win.set_size(Size::Logical(LogicalSize::new(width, height)));
        let _ = bar_win.set_position(Position::Logical(LogicalPosition::new(x, y)));
    }
}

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
    let dev_window = is_dev_window();
    if let Some(lock_win) = app.get_webview_window("lockscreen") {
        if locked {
            if dev_window {
                let _ = lock_win.set_fullscreen(false);
                let _ = lock_win.set_always_on_top(false);
            } else {
                let _ = lock_win.set_fullscreen(true);
                let _ = lock_win.set_always_on_top(true);
            }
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
            dock_actionbar_right(&app);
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
        .setup(|app| {
            if is_dev_window() {
                if let Some(lock_win) = app.get_webview_window("lockscreen") {
                    let _ = lock_win.set_fullscreen(false);
                    let _ = lock_win.set_always_on_top(false);
                    let _ = lock_win.set_decorations(true);
                    let _ = lock_win.set_resizable(true);
                    let _ = lock_win.set_skip_taskbar(false);
                    let _ = lock_win.set_size(Size::Logical(LogicalSize::new(1280.0, 720.0)));
                    let _ = lock_win.center();
                }
                if let Some(bar_win) = app.get_webview_window("actionbar") {
                    let _ = bar_win.set_always_on_top(false);
                    let _ = bar_win.set_decorations(true);
                    let _ = bar_win.set_resizable(true);
                    let _ = bar_win.set_skip_taskbar(false);
                }
            }
            dock_actionbar_right(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_ipc_config,
            sync_windows_for_mode,
            set_dialog_visible,
            exit_app
        ])
        .on_window_event(|window, event| {
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    if is_dev_window() {
                        if window.label() == "lockscreen" {
                            window.app_handle().exit(0);
                        }
                        return;
                    }
                    api.prevent_close();
                    if window.label() == "dialog" {
                        let _ = window.hide();
                    }
                }
                WindowEvent::Resized(_) | WindowEvent::Focused(false) => {
                    if !is_dev_window()
                        && window.label() == "actionbar"
                        && window.is_minimized().unwrap_or(false)
                    {
                        let _ = window.unminimize();
                        let _ = window.show();
                        dock_actionbar_right(window.app_handle());
                    }
                }
                _ => {}
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running PisoLite UI");
}
