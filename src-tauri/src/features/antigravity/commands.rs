use tauri::{AppHandle, State};

use crate::core::error::AppResult;
use crate::features::antigravity::binary::install_agy_binary;
use crate::features::antigravity::models::{
    AgyAccountInfo, AgyLoginStartResult, AgyModel, AgyProjectTranscript, AgySendMessageRequest,
    AgySendMessageResponse, AgyStatus,
};
use crate::features::antigravity::service::AntigravityState;

#[tauri::command]
pub async fn agy_get_status(
    app: AppHandle,
    state: State<'_, AntigravityState>,
) -> AppResult<AgyStatus> {
    Ok(state.get_status(&app).await)
}

#[tauri::command]
pub async fn agy_install_binary(
    app: AppHandle,
    state: State<'_, AntigravityState>,
) -> AppResult<AgyStatus> {
    install_agy_binary(&app).await?;
    state.invalidate_models_cache();
    Ok(state.get_status(&app).await)
}

#[tauri::command]
pub async fn agy_get_account(
    app: AppHandle,
    state: State<'_, AntigravityState>,
    include_usage: Option<bool>,
) -> AppResult<AgyAccountInfo> {
    Ok(state
        .get_account_info(&app, include_usage.unwrap_or(true))
        .await)
}

#[tauri::command]
pub async fn agy_start_login(
    app: AppHandle,
    state: State<'_, AntigravityState>,
    logout_first: Option<bool>,
    use_code_flow: Option<bool>,
) -> AppResult<AgyLoginStartResult> {
    state
        .start_login(
            app,
            logout_first.unwrap_or(false),
            use_code_flow.unwrap_or(false),
        )
        .await
}

#[tauri::command]
pub async fn agy_submit_login_code(
    app: AppHandle,
    state: State<'_, AntigravityState>,
    code: String,
) -> AppResult<AgyAccountInfo> {
    state.submit_login_code(&app, code).await
}

#[tauri::command]
pub async fn agy_logout(
    app: AppHandle,
    state: State<'_, AntigravityState>,
) -> AppResult<AgyAccountInfo> {
    state.logout(&app).await
}

#[tauri::command]
pub async fn agy_list_models(
    app: AppHandle,
    state: State<'_, AntigravityState>,
) -> AppResult<Vec<AgyModel>> {
    state.list_models(&app).await
}

#[tauri::command]
pub fn agy_load_project_chat(
    state: State<'_, AntigravityState>,
    project_path: String,
) -> AppResult<AgyProjectTranscript> {
    state.load_project_chat(&project_path)
}

#[tauri::command]
pub fn agy_reset_project_chat(
    state: State<'_, AntigravityState>,
    project_path: String,
) -> AppResult<()> {
    state.reset_project_chat(&project_path)
}

#[tauri::command]
pub async fn agy_send_message(
    app: AppHandle,
    state: State<'_, AntigravityState>,
    request: AgySendMessageRequest,
) -> AppResult<AgySendMessageResponse> {
    state.send_message(app, request).await
}

#[tauri::command]
pub async fn agy_stop_run(
    state: State<'_, AntigravityState>,
    run_id: String,
) -> AppResult<bool> {
    Ok(state.stop_run(&run_id).await)
}

#[tauri::command]
pub async fn agy_respond_permission(
    state: State<'_, AntigravityState>,
    run_id: String,
    perm_id: String,
    option_id: String,
) -> AppResult<()> {
    state
        .respond_permission(&run_id, &perm_id, &option_id)
        .await
}
