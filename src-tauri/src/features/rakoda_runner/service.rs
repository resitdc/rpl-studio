use std::time::Instant;

use crate::core::error::{AppError, AppResult};
use crate::features::rakoda_runner::models::{ExecuteRakodaRequest, ExecuteRakodaResponse};

pub fn execute_rakoda(req: ExecuteRakodaRequest) -> AppResult<ExecuteRakodaResponse> {
    if req.code.trim().is_empty() {
        return Err(AppError::InvalidInput(
            "Kode Rakoda tidak boleh kosong.".to_string(),
        ));
    }

    let started = Instant::now();
    let output = runtime::execute_string(&req.code)
        .map_err(|err| AppError::ExecutionFailed(err.to_string()))?;

    Ok(ExecuteRakodaResponse {
        output,
        duration_ms: started.elapsed().as_millis(),
    })
}
