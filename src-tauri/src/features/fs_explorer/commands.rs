use crate::core::error::AppResult;
use crate::features::fs_explorer::models::{
    CreateEntryRequest, DeleteEntryRequest, FsEntry, ReadDirRequest, RenameEntryRequest,
};
use crate::features::fs_explorer::service;

#[tauri::command]
pub fn fs_read_dir(request: ReadDirRequest) -> AppResult<Vec<FsEntry>> {
    service::read_dir(request)
}

#[tauri::command]
pub fn fs_create_file(request: CreateEntryRequest) -> AppResult<FsEntry> {
    service::create_file(request)
}

#[tauri::command]
pub fn fs_create_dir(request: CreateEntryRequest) -> AppResult<FsEntry> {
    service::create_dir(request)
}

#[tauri::command]
pub fn fs_rename_entry(request: RenameEntryRequest) -> AppResult<FsEntry> {
    service::rename_entry(request)
}

#[tauri::command]
pub fn fs_delete_entry(request: DeleteEntryRequest) -> AppResult<()> {
    service::delete_entry(request)
}
