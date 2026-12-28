use crate::core::error::AppResult;
use crate::features::http_client::models::{HttpSendRequest, HttpSendResponse};
use crate::features::http_client::service;

#[tauri::command]
pub async fn http_send_request(request: HttpSendRequest) -> AppResult<HttpSendResponse> {
    service::send_http_request(&request).await
}
