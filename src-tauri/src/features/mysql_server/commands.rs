use tauri::{AppHandle, State};

use crate::core::error::AppResult;
use crate::features::mysql_server::models::{MysqlServerStatus, MysqlUpdateConfigRequest};
use crate::features::mysql_server::service::MysqlServerState;

#[tauri::command]
pub fn mysql_get_status(
    app: AppHandle,
    state: State<'_, MysqlServerState>,
) -> AppResult<MysqlServerStatus> {
    Ok(state.get_status(&app))
}

#[tauri::command]
pub async fn mysql_set_enabled(
    app: AppHandle,
    state: State<'_, MysqlServerState>,
    enabled: bool,
) -> AppResult<MysqlServerStatus> {
    state.set_enabled(&app, enabled).await
}

#[tauri::command]
pub async fn mysql_start(
    app: AppHandle,
    state: State<'_, MysqlServerState>,
) -> AppResult<MysqlServerStatus> {
    state.start(&app).await
}

#[tauri::command]
pub async fn mysql_stop(
    app: AppHandle,
    state: State<'_, MysqlServerState>,
) -> AppResult<MysqlServerStatus> {
    state.stop(&app).await
}

#[tauri::command]
pub async fn mysql_restart(
    app: AppHandle,
    state: State<'_, MysqlServerState>,
) -> AppResult<MysqlServerStatus> {
    state.restart(&app).await
}

#[tauri::command]
pub async fn mysql_update_config(
    app: AppHandle,
    state: State<'_, MysqlServerState>,
    request: MysqlUpdateConfigRequest,
) -> AppResult<MysqlServerStatus> {
    state.update_config(&app, request).await
}

#[tauri::command]
pub fn mysql_clear_logs(
    app: AppHandle,
    state: State<'_, MysqlServerState>,
) -> AppResult<MysqlServerStatus> {
    Ok(state.clear_logs(&app))
}
