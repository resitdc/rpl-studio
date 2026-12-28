use crate::core::error::AppResult;
use crate::features::rakoda_runner::models::{ExecuteRakodaRequest, ExecuteRakodaResponse};
use crate::features::rakoda_runner::service;

#[tauri::command]
pub fn rakoda_execute(request: ExecuteRakodaRequest) -> AppResult<ExecuteRakodaResponse> {
    service::execute_rakoda(request)
}
