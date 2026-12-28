use crate::core::error::AppResult;
use crate::features::viewers::models::{
    ViewerBinaryResponse, ViewerReadRequest, ViewerSpreadsheetResponse,
};
use crate::features::viewers::service;

#[tauri::command]
pub fn viewer_read_binary(request: ViewerReadRequest) -> AppResult<ViewerBinaryResponse> {
    service::read_binary_file(&request.path)
}

#[tauri::command]
pub fn viewer_read_spreadsheet(
    request: ViewerReadRequest,
) -> AppResult<ViewerSpreadsheetResponse> {
    service::read_spreadsheet_file(&request.path)
}
