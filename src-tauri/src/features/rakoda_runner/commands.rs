use crate::core::error::AppResult;
use crate::features::rakoda_runner::diagnostics::{self, RakodaDiagnostic};
use crate::features::rakoda_runner::models::{ExecuteRakodaRequest, ExecuteRakodaResponse};
use crate::features::rakoda_runner::service;

#[tauri::command]
pub fn rakoda_execute(request: ExecuteRakodaRequest) -> AppResult<ExecuteRakodaResponse> {
    service::execute_rakoda(request)
}

#[tauri::command]
pub fn rakoda_check_diagnostics(code: String) -> AppResult<Vec<RakodaDiagnostic>> {
    Ok(diagnostics::check_rakoda_diagnostics(&code))
}
