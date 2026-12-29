use crate::core::error::{AppError, AppResult};
use crate::features::fs_search::models::{
    ReplaceWorkspaceRequest, ReplaceWorkspaceResponse, SearchWorkspaceRequest,
    SearchWorkspaceResponse,
};
use crate::features::fs_search::service;

#[tauri::command]
pub async fn search_workspace(request: SearchWorkspaceRequest) -> AppResult<SearchWorkspaceResponse> {
    tokio::task::spawn_blocking(move || service::search_workspace(request))
        .await
        .map_err(|e| AppError::Internal(format!("Search worker gagal: {e}")))?
}

#[tauri::command]
pub async fn search_replace_all(
    request: ReplaceWorkspaceRequest,
) -> AppResult<ReplaceWorkspaceResponse> {
    tokio::task::spawn_blocking(move || service::replace_workspace(request))
        .await
        .map_err(|e| AppError::Internal(format!("Replace worker gagal: {e}")))?
}
