use crate::core::error::{AppError, AppResult};
use crate::features::fs_editor::models::{
    FindEntryFileRequest, ReadFileRequest, ReadFileResponse, WorkspaceFileItem, WriteFileRequest,
    WriteFileResponse,
};
use crate::features::fs_editor::service;

#[tauri::command]
pub async fn fs_read_file(request: ReadFileRequest) -> AppResult<ReadFileResponse> {
    tokio::task::spawn_blocking(move || service::read_file(request))
        .await
        .map_err(|e| AppError::Internal(format!("Read worker gagal: {e}")))?
}

#[tauri::command]
pub async fn fs_write_file(request: WriteFileRequest) -> AppResult<WriteFileResponse> {
    tokio::task::spawn_blocking(move || service::write_file(request))
        .await
        .map_err(|e| AppError::Internal(format!("Write worker gagal: {e}")))?
}

#[tauri::command]
pub async fn fs_find_entry_file(request: FindEntryFileRequest) -> AppResult<Option<String>> {
    tokio::task::spawn_blocking(move || service::find_entry_file(request))
        .await
        .map_err(|e| AppError::Internal(format!("Entry-file worker gagal: {e}")))?
}

#[tauri::command]
pub async fn fs_list_workspace_files(root_path: String) -> AppResult<Vec<WorkspaceFileItem>> {
    tokio::task::spawn_blocking(move || service::list_workspace_files(&root_path))
        .await
        .map_err(|e| AppError::Internal(format!("List-files worker gagal: {e}")))?
}
