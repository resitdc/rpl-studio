use std::path::PathBuf;

use tauri::{AppHandle, Manager};

use crate::core::error::AppResult;
use crate::features::project_archive::models::{ExportZipRequest, ExportZipResponse};
use crate::features::project_archive::service;

#[tauri::command]
pub fn project_export_zip(
    app: AppHandle,
    request: ExportZipRequest,
) -> AppResult<ExportZipResponse> {
    let output_dir = app
        .path()
        .document_dir()
        .or_else(|_| app.path().app_data_dir())
        .unwrap_or_else(|_| {
            PathBuf::from(&request.project_path)
                .parent()
                .map(|p| p.to_path_buf())
                .unwrap_or_else(std::env::temp_dir)
        });

    service::export_project_to_zip(&request.project_path, &output_dir)
}
