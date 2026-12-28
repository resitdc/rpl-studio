use serde::Serialize;

/// Unified, structured error type returned across all Tauri IPC commands.
/// Serializes cleanly to `{ "code": "...", "message": "..." }` on the frontend.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("{0}")]
    InvalidInput(String),

    #[error("{0}")]
    NotSupported(String),

    #[error("{0}")]
    ExecutionFailed(String),

    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("{0}")]
    Internal(String),
}

#[derive(Serialize)]
struct SerializedError<'a> {
    code: &'a str,
    message: String,
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        let code = match self {
            Self::InvalidInput(_) => "INVALID_INPUT",
            Self::NotSupported(_) => "NOT_SUPPORTED",
            Self::ExecutionFailed(_) => "EXECUTION_FAILED",
            Self::Io(_) => "IO_ERROR",
            Self::Internal(_) => "INTERNAL_ERROR",
        };
        let payload = SerializedError {
            code,
            message: self.to_string(),
        };
        payload.serialize(serializer)
    }
}

pub type AppResult<T> = Result<T, AppError>;
