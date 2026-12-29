use std::path::PathBuf;

use tauri::{AppHandle, Manager};

use crate::core::error::AppResult;
use crate::features::project_templates::models::{
    CreateProjectRequest, CreateProjectResponse, DefaultProjectsDirResponse,
    InstalledRuntimesResponse,
};
use crate::features::project_templates::service;

#[tauri::command]
pub fn project_get_default_dir(app: AppHandle) -> AppResult<DefaultProjectsDirResponse> {
    // On Android 10+ (Scoped Storage), external shared Documents is not directly writable
    // via std::fs without MANAGE_EXTERNAL_STORAGE, so default to app-private storage.
    #[cfg(target_os = "android")]
    let base_dir = app
        .path()
        .app_data_dir()
        .or_else(|_| app.path().document_dir())
        .unwrap_or_else(|_| std::env::temp_dir());

    #[cfg(not(target_os = "android"))]
    let base_dir = app
        .path()
        .document_dir()
        .or_else(|_| app.path().app_data_dir())
        .unwrap_or_else(|_| std::env::temp_dir());

    let path = service::resolve_default_projects_dir(&base_dir)?;
    Ok(DefaultProjectsDirResponse { path })
}

#[tauri::command]
pub fn project_detect_installed_runtimes(app: AppHandle) -> AppResult<InstalledRuntimesResponse> {
    let app_data_dir: PathBuf = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir());

    let runtimes = service::detect_installed_runtimes(&app_data_dir);
    Ok(InstalledRuntimesResponse { runtimes })
}

#[tauri::command]
pub async fn project_create_from_template(
    request: CreateProjectRequest,
) -> AppResult<CreateProjectResponse> {
    service::create_project_from_template(&request).await
}
