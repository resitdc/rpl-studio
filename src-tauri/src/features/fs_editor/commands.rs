use crate::core::error::AppResult;
use crate::features::fs_editor::models::{
    FindEntryFileRequest, ReadFileRequest, ReadFileResponse, WorkspaceFileItem, WriteFileRequest,
    WriteFileResponse,
};
use crate::features::fs_editor::service;

#[tauri::command]
pub fn fs_read_file(request: ReadFileRequest) -> AppResult<ReadFileResponse> {
    service::read_file(request)
}

#[tauri::command]
pub fn fs_write_file(request: WriteFileRequest) -> AppResult<WriteFileResponse> {
    service::write_file(request)
}

#[tauri::command]
pub fn fs_find_entry_file(request: FindEntryFileRequest) -> AppResult<Option<String>> {
    service::find_entry_file(request)
}

#[tauri::command]
pub fn fs_list_workspace_files(root_path: String) -> AppResult<Vec<WorkspaceFileItem>> {
    service::list_workspace_files(&root_path)
}
