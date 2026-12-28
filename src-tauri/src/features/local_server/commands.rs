use tauri::{AppHandle, Manager, State};

use crate::core::error::AppResult;
use crate::features::local_server::models::{
    DetectProjectTypeRequest, DetectProjectTypeResponse, LocalServerStatus, StartPhpServerRequest,
    StartStaticServerRequest,
};
use crate::features::local_server::service::{detect_project_type, LocalServerState};

#[tauri::command]
pub async fn server_start_static(
    state: State<'_, LocalServerState>,
    request: StartStaticServerRequest,
) -> AppResult<LocalServerStatus> {
    state.start_static(&request).await
}

#[tauri::command]
pub fn server_start_php(
    app: AppHandle,
    state: State<'_, LocalServerState>,
    request: StartPhpServerRequest,
) -> AppResult<LocalServerStatus> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir());
    state.start_php(&app_data_dir, &request)
}

#[tauri::command]
pub fn server_stop(state: State<'_, LocalServerState>) -> AppResult<LocalServerStatus> {
    state.stop()
}

#[tauri::command]
pub fn server_status(state: State<'_, LocalServerState>) -> AppResult<LocalServerStatus> {
    state.status()
}

#[tauri::command]
pub fn server_detect_project_type(
    request: DetectProjectTypeRequest,
) -> AppResult<DetectProjectTypeResponse> {
    Ok(detect_project_type(&request.root_path))
}
