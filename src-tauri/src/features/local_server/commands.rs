use tauri::{AppHandle, Manager, State};

use crate::core::error::{AppError, AppResult};
use crate::features::local_server::embedded_browser::{
    EmbeddedBrowserState, EmbeddedBrowserSyncRequest,
};
use crate::features::local_server::models::{
    DetectProjectTypeRequest, DetectProjectTypeResponse, LocalServerStatus, StartPhpServerRequest,
    StartStaticServerRequest,
};
use crate::features::local_server::service::{detect_project_type, LocalServerState};

#[tauri::command]
pub async fn server_start_static(
    state: State<'_, LocalServerState>,
    request: StartStaticServerRequest,
) -> AppResult<LocalServerStatus> {
    state.start_static(&request).await
}

#[tauri::command]
pub async fn server_start_php(
    app: AppHandle,
    state: State<'_, LocalServerState>,
    request: StartPhpServerRequest,
) -> AppResult<LocalServerStatus> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir());
    state.start_php(&app_data_dir, &request).await
}

#[tauri::command]
pub fn server_stop(state: State<'_, LocalServerState>) -> AppResult<LocalServerStatus> {
    state.stop()
}

#[tauri::command]
pub fn server_status(state: State<'_, LocalServerState>) -> AppResult<LocalServerStatus> {
    state.status()
}

#[tauri::command]
pub fn server_detect_project_type(
    request: DetectProjectTypeRequest,
) -> AppResult<DetectProjectTypeResponse> {
    Ok(detect_project_type(&request.root_path))
}

/// Opens an external URL in a native Tauri WebView2/WKWebView window (no iframe
/// X-Frame-Options restrictions) on Desktop builds.
#[tauri::command]
pub fn browser_open_native_window(app: AppHandle, url: String) -> AppResult<()> {
    let parsed: tauri::Url = url
        .parse()
        .map_err(|_| AppError::InvalidInput(format!("URL tidak valid: {url}")))?;

    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err(AppError::InvalidInput(
            "Hanya URL http:// atau https:// yang diizinkan.".into(),
        ));
    }

    #[cfg(desktop)]
    {
        if let Some(existing) = app.get_webview_window("rpl-external-browser") {
            let _ = existing.navigate(parsed);
            let _ = existing.set_focus();
            return Ok(());
        }

        tauri::WebviewWindowBuilder::new(
            &app,
            "rpl-external-browser",
            tauri::WebviewUrl::External(parsed),
        )
        .title("RPL Browser")
        .inner_size(1100.0, 740.0)
        .center()
        .build()
        .map_err(|e| AppError::ExecutionFailed(format!("Gagal membuka jendela browser: {e}")))?;
        Ok(())
    }

    #[cfg(not(desktop))]
    {
        let _ = app;
        Err(AppError::NotSupported(
            "Jendela browser native tersedia pada versi Desktop.".into(),
        ))
    }
}

#[tauri::command]
pub fn browser_embedded_sync(
    app: AppHandle,
    state: State<'_, EmbeddedBrowserState>,
    request: EmbeddedBrowserSyncRequest,
) -> AppResult<()> {
    state.sync(&app, &request)
}

#[tauri::command]
pub fn browser_embedded_hide(
    app: AppHandle,
    state: State<'_, EmbeddedBrowserState>,
) -> AppResult<()> {
    state.hide(&app)
}

#[tauri::command]
pub fn browser_embedded_action(
    app: AppHandle,
    state: State<'_, EmbeddedBrowserState>,
    action: String,
    script: Option<String>,
) -> AppResult<()> {
    state.run_action(&app, &action, script.as_deref())
}
