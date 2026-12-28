use tauri::{AppHandle, State};

use crate::core::error::AppResult;
use crate::features::http_client::models::{HttpSendRequest, HttpSendResponse};
use crate::features::http_client::service;
use crate::features::http_client::storage::{self, HttpWorkspaceData};
use crate::features::http_client::ws_service::WsClientState;

#[tauri::command]
pub async fn http_send_request(request: HttpSendRequest) -> AppResult<HttpSendResponse> {
    service::send_http_request(&request).await
}

#[tauri::command]
pub fn http_load_workspace_data(project_path: String) -> AppResult<HttpWorkspaceData> {
    storage::load_workspace_data(&project_path)
}

#[tauri::command]
pub fn http_save_workspace_data(
    project_path: String,
    data: HttpWorkspaceData,
) -> AppResult<()> {
    storage::save_workspace_data(&project_path, &data)
}

#[tauri::command]
pub async fn http_ws_connect(
    app: AppHandle,
    state: State<'_, WsClientState>,
    url: String,
) -> AppResult<()> {
    state.connect(app, url).await
}

#[tauri::command]
pub fn http_ws_send(state: State<'_, WsClientState>, text: String) -> AppResult<()> {
    state.send(text)
}

#[tauri::command]
pub fn http_ws_disconnect(state: State<'_, WsClientState>) -> AppResult<()> {
    state.disconnect();
    Ok(())
}
