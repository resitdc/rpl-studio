use tauri::{AppHandle, State};

use crate::core::error::AppResult;
use crate::features::classroom::models::{
    ClassroomPacket, IdentityPayload, LiveCodePayload, RoomSessionInfo, SavedAttachmentResult,
};
use crate::features::classroom::service::ClassroomState;
use crate::features::classroom::tunnel::OnlineTunnelInfo;

#[tauri::command]
pub async fn classroom_host_room(
    app: AppHandle,
    state: State<'_, ClassroomState>,
    custom_code: Option<String>,
    identity: IdentityPayload,
    project_path: String,
) -> AppResult<RoomSessionInfo> {
    state
        .host_room(app, custom_code, identity, project_path)
        .await
}

#[tauri::command]
pub async fn classroom_join_room(
    app: AppHandle,
    state: State<'_, ClassroomState>,
    room_code: String,
    identity: IdentityPayload,
    project_path: String,
) -> AppResult<RoomSessionInfo> {
    state
        .join_room(app, room_code, identity, project_path)
        .await
}

#[tauri::command]
pub fn classroom_disconnect(state: State<'_, ClassroomState>) -> AppResult<()> {
    state.disconnect();
    Ok(())
}

#[tauri::command]
pub fn classroom_send_chat(
    state: State<'_, ClassroomState>,
    text: String,
    file_name: Option<String>,
    file_base64: Option<String>,
) -> AppResult<ClassroomPacket> {
    state.send_chat(text, file_name, file_base64)
}

#[tauri::command]
pub fn classroom_send_live_code(
    state: State<'_, ClassroomState>,
    payload: LiveCodePayload,
) -> AppResult<()> {
    state.send_live_code(payload)
}

#[tauri::command]
pub fn classroom_set_live_code_sharing(
    state: State<'_, ClassroomState>,
    enabled: bool,
) -> AppResult<()> {
    state.set_live_code_sharing(enabled)
}

#[tauri::command]
pub fn classroom_request_student_code(
    state: State<'_, ClassroomState>,
    target_uuid: String,
    enable: bool,
) -> AppResult<()> {
    state.request_student_code(target_uuid, enable)
}

#[tauri::command]
pub fn classroom_broadcast_terminal(
    state: State<'_, ClassroomState>,
    output: String,
) -> AppResult<()> {
    state.broadcast_terminal_output(output)
}

#[tauri::command]
pub fn classroom_load_chat_history(
    state: State<'_, ClassroomState>,
    project_path: String,
    room_code: String,
) -> AppResult<Vec<ClassroomPacket>> {
    state.load_history(project_path, room_code)
}

#[tauri::command]
pub fn classroom_save_attachment(
    state: State<'_, ClassroomState>,
    project_path: String,
    file_name: String,
    file_base64: String,
) -> AppResult<SavedAttachmentResult> {
    state.save_attachment(project_path, file_name, file_base64)
}

#[tauri::command]
pub fn classroom_broadcast_project_zip(
    state: State<'_, ClassroomState>,
) -> AppResult<ClassroomPacket> {
    state.broadcast_project_zip()
}

#[tauri::command]
pub fn classroom_extract_project_zip(
    state: State<'_, ClassroomState>,
    project_path: String,
    file_base64: String,
) -> AppResult<usize> {
    state.extract_project_zip(project_path, file_base64)
}

#[tauri::command]
pub fn classroom_set_collaborative_mode(
    state: State<'_, ClassroomState>,
    enabled: bool,
) -> AppResult<()> {
    state.set_collaborative_mode(enabled)
}

#[tauri::command]
pub fn classroom_send_peer_cursor(
    state: State<'_, ClassroomState>,
    payload: LiveCodePayload,
) -> AppResult<()> {
    state.send_peer_cursor(payload)
}

#[tauri::command]
pub async fn classroom_enable_online_tunnel(
    app: AppHandle,
    state: State<'_, ClassroomState>,
) -> AppResult<OnlineTunnelInfo> {
    state.enable_online_tunnel(app).await
}

#[tauri::command]
pub fn classroom_disable_online_tunnel(state: State<'_, ClassroomState>) -> AppResult<()> {
    state.disable_online_tunnel()
}
