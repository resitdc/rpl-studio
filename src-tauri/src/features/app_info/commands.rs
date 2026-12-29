use tauri::State;

use crate::core::error::AppResult;
use crate::core::state::AppState;
use crate::features::app_info::models::AppInfo;

#[tauri::command]
pub fn app_get_info(state: State<'_, AppState>) -> AppResult<AppInfo> {
    Ok(AppInfo {
        name: "RPL Studio",
        version: env!("CARGO_PKG_VERSION"),
        capabilities: state.capabilities.clone(),
    })
}

#[tauri::command]
pub fn app_quit(app: tauri::AppHandle) {
    #[cfg(desktop)]
    {
        use tauri::Manager;
        use crate::features::antigravity::service::AntigravityState;
        use crate::features::classroom::service::ClassroomState;
        use crate::features::http_client::ws_service::WsClientState;
        use crate::features::local_server::service::LocalServerState;
        use crate::features::terminal::service::TerminalState;

        if let Some(s) = app.try_state::<LocalServerState>() {
            let _ = s.stop();
        }
        if let Some(s) = app.try_state::<TerminalState>() {
            let _ = s.kill(None);
        }
        if let Some(s) = app.try_state::<ClassroomState>() {
            s.disconnect();
        }
        if let Some(s) = app.try_state::<WsClientState>() {
            s.disconnect();
        }
        if let Some(s) = app.try_state::<AntigravityState>() {
            s.stop_all_runs();
        }

        for (_label, win) in app.webview_windows() {
            let _ = win.close();
        }
        #[cfg(target_os = "macos")]
        app.exit(0);
    }
    #[cfg(not(desktop))]
    let _ = app;
}
