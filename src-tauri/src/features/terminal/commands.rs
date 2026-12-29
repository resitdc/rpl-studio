use tauri::{AppHandle, Manager, State};

use crate::core::error::{AppError, AppResult};
use crate::features::terminal::models::{
    ConsoleCommandRequest, ConsoleCommandResponse, KillTerminalRequest, ResizeTerminalRequest,
    SpawnTerminalRequest, SpawnTerminalResponse, WriteTerminalRequest,
};
use crate::features::terminal::service::{run_console_command, TerminalState};
use std::time::Duration;

#[tauri::command]
pub fn terminal_spawn(
    app: AppHandle,
    state: State<'_, TerminalState>,
    request: SpawnTerminalRequest,
) -> AppResult<SpawnTerminalResponse> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir());
    state.spawn(app, &app_data_dir, &request)
}

#[tauri::command]
pub fn terminal_write(
    state: State<'_, TerminalState>,
    request: WriteTerminalRequest,
) -> AppResult<()> {
    state.write(&request.session_id, &request.data)
}

#[tauri::command]
pub fn terminal_resize(
    state: State<'_, TerminalState>,
    request: ResizeTerminalRequest,
) -> AppResult<()> {
    state.resize(&request.session_id, request.cols, request.rows)
}

#[tauri::command]
pub fn terminal_kill(
    state: State<'_, TerminalState>,
    request: KillTerminalRequest,
) -> AppResult<()> {
    state.kill(request.session_id.as_deref())
}

#[tauri::command]
pub async fn terminal_run_console_command(
    request: ConsoleCommandRequest,
) -> AppResult<ConsoleCommandResponse> {
    let task = tokio::task::spawn_blocking(move || run_console_command(&request));
    match tokio::time::timeout(Duration::from_secs(10), task).await {
        Ok(Ok(res)) => res,
        Ok(Err(e)) => Err(AppError::ExecutionFailed(format!("Console worker gagal: {e}"))),
        Err(_) => Err(AppError::ExecutionFailed(
            "Perintah dibatalkan karena melebihi batas waktu (10 detik).".into(),
        )),
    }
}
