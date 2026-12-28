use tauri::{AppHandle, State};

use crate::core::error::AppResult;
use crate::features::fs_explorer::models::{
    CreateEntryRequest, DeleteEntryRequest, FsEntry, ImportFilesRequest, ImportFilesResponse,
    PasteEntryRequest, ReadDirRequest, RenameEntryRequest, WatchDirRequest,
};
use crate::features::fs_explorer::service;
use crate::features::fs_explorer::watcher::FsWatcherState;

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

#[tauri::command]
pub fn fs_copy_entry(request: PasteEntryRequest) -> AppResult<FsEntry> {
    service::copy_entry(request)
}

#[tauri::command]
pub fn fs_move_entry(request: PasteEntryRequest) -> AppResult<FsEntry> {
    service::move_entry(request)
}

#[tauri::command]
pub fn fs_import_files(request: ImportFilesRequest) -> AppResult<ImportFilesResponse> {
    service::import_files(request)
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
