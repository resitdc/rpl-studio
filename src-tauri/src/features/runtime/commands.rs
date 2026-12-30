use tauri::{AppHandle, Manager, State};

use crate::core::error::AppResult;
use crate::features::mysql_server::service::MysqlServerState;
use crate::features::runtime::models::{
    DeleteRuntimeRequest, DownloadRuntimeRequest, ExecuteCodeRequest, ExecuteCodeResponse,
    ListInstalledRequest, ListInstalledResponse, RuntimeManifestResponse,
};
use crate::features::runtime::service;

fn resolve_app_data_dir(app: &AppHandle) -> std::path::PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir())
}

#[tauri::command]
pub async fn runtime_get_manifest(
    app: AppHandle,
    mysql_state: State<'_, MysqlServerState>,
) -> AppResult<RuntimeManifestResponse> {
    let dir = resolve_app_data_dir(&app);
    let mysql_enabled = mysql_state.is_enabled(&app);
    service::fetch_manifest(&dir, mysql_enabled).await
}

#[tauri::command]
pub async fn runtime_download(
    app: AppHandle,
    request: DownloadRuntimeRequest,
) -> AppResult<String> {
    let dir = resolve_app_data_dir(&app);
    service::download_and_install_runtime(app, &dir, &request).await
}

#[tauri::command]
pub fn runtime_delete(app: AppHandle, request: DeleteRuntimeRequest) -> AppResult<()> {
    let dir = resolve_app_data_dir(&app);
    service::delete_runtime(&dir, &request)
}

#[tauri::command]
pub fn runtime_list_installed(
    app: AppHandle,
    request: ListInstalledRequest,
) -> AppResult<ListInstalledResponse> {
    let dir = resolve_app_data_dir(&app);
    service::list_installed_for_language(&dir, &request.language)
}

#[tauri::command]
pub async fn runtime_execute_code(
    app: AppHandle,
    request: ExecuteCodeRequest,
) -> AppResult<ExecuteCodeResponse> {
    let dir = resolve_app_data_dir(&app);
    service::execute_code(&dir, &request).await
}
