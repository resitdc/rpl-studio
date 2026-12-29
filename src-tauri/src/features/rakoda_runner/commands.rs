use crate::core::error::{AppError, AppResult};
use crate::features::rakoda_runner::diagnostics::{self, RakodaDiagnostic};
use crate::features::rakoda_runner::models::{ExecuteRakodaRequest, ExecuteRakodaResponse};
use crate::features::rakoda_runner::service;

#[tauri::command]
pub async fn rakoda_execute(request: ExecuteRakodaRequest) -> AppResult<ExecuteRakodaResponse> {
    tokio::task::spawn_blocking(move || service::execute_rakoda(request))
        .await
        .map_err(|e| AppError::ExecutionFailed(format!("Rakoda worker gagal: {e}")))?
}

#[tauri::command]
pub async fn rakoda_check_diagnostics(code: String) -> AppResult<Vec<RakodaDiagnostic>> {
    tokio::task::spawn_blocking(move || diagnostics::check_rakoda_diagnostics(&code))
        .await
        .map_err(|e| AppError::Internal(format!("Diagnostics worker gagal: {e}")))
}
