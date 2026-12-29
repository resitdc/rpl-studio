use tauri::{AppHandle, State};

use crate::core::error::{AppError, AppResult};
use crate::features::fs_explorer::models::{
    CreateEntryRequest, DeleteEntryRequest, FsEntry, ImportFilesRequest, ImportFilesResponse,
    PasteEntryRequest, ReadDirRequest, RenameEntryRequest, WatchDirRequest,
};
use crate::features::fs_explorer::service;
use crate::features::fs_explorer::watcher::FsWatcherState;

#[tauri::command]
pub async fn fs_read_dir(request: ReadDirRequest) -> AppResult<Vec<FsEntry>> {
    tokio::task::spawn_blocking(move || service::read_dir(request))
        .await
        .map_err(|e| AppError::Internal(format!("Read-dir worker gagal: {e}")))?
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
pub async fn fs_delete_entry(request: DeleteEntryRequest) -> AppResult<()> {
    tokio::task::spawn_blocking(move || service::delete_entry(request))
        .await
        .map_err(|e| AppError::Internal(format!("Delete worker gagal: {e}")))?
}

#[tauri::command]
pub async fn fs_copy_entry(request: PasteEntryRequest) -> AppResult<FsEntry> {
    tokio::task::spawn_blocking(move || service::copy_entry(request))
        .await
        .map_err(|e| AppError::Internal(format!("Copy worker gagal: {e}")))?
}

#[tauri::command]
pub async fn fs_move_entry(request: PasteEntryRequest) -> AppResult<FsEntry> {
    tokio::task::spawn_blocking(move || service::move_entry(request))
        .await
        .map_err(|e| AppError::Internal(format!("Move worker gagal: {e}")))?
}

#[tauri::command]
pub async fn fs_import_files(request: ImportFilesRequest) -> AppResult<ImportFilesResponse> {
    tokio::task::spawn_blocking(move || service::import_files(request))
        .await
        .map_err(|e| AppError::Internal(format!("Import worker gagal: {e}")))?
}

#[tauri::command]
pub fn fs_watch_dir(
    app: AppHandle,
    watcher: State<'_, FsWatcherState>,
    request: WatchDirRequest,
) -> AppResult<()> {
    watcher.watch(app, request.path)
}

#[tauri::command]
pub fn fs_unwatch_dir(watcher: State<'_, FsWatcherState>) -> AppResult<()> {
    watcher.unwatch();
    Ok(())
}
