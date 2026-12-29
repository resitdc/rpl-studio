use crate::core::error::{AppError, AppResult};
use crate::features::viewers::models::{
    ViewerBinaryResponse, ViewerReadRequest, ViewerSpreadsheetResponse,
};
use crate::features::viewers::service;

#[tauri::command]
pub async fn viewer_read_binary(request: ViewerReadRequest) -> AppResult<ViewerBinaryResponse> {
    tokio::task::spawn_blocking(move || service::read_binary_file(&request.path))
        .await
        .map_err(|e| AppError::Internal(format!("Viewer binary worker gagal: {e}")))?
}

#[tauri::command]
pub async fn viewer_read_spreadsheet(
    request: ViewerReadRequest,
) -> AppResult<ViewerSpreadsheetResponse> {
    tokio::task::spawn_blocking(move || service::read_spreadsheet_file(&request.path))
        .await
        .map_err(|e| AppError::Internal(format!("Viewer spreadsheet worker gagal: {e}")))?
}
