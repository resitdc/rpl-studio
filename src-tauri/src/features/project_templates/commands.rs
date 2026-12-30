use std::path::PathBuf;

use serde::Deserialize;
use tauri::{AppHandle, Manager};

use crate::core::error::AppResult;
use crate::features::project_templates::models::{
    CreateProjectRequest, CreateProjectResponse, DefaultProjectsDirResponse,
    InstalledRuntimesResponse, RecentProjectEntry,
};
use crate::features::project_templates::service;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveRecentProjectsRequest {
    pub items: Vec<RecentProjectEntry>,
    #[serde(default)]
    pub dismissed_path: Option<String>,
}

fn candidate_project_roots(app: &AppHandle) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();

    #[cfg(target_os = "android")]
    {
        // Prefer shared external Documents/RPLProjects when accessible so projects &
        // recent history survive app uninstall/reinstall on Android.
        let ext_docs = std::env::var("RPL_ANDROID_EXTERNAL_DOCS_DIR")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("/storage/emulated/0/Documents"));
        dirs.push(ext_docs.join("RPLProjects"));

        if let Ok(app_data) = app.path().app_data_dir() {
            let private_projects = app_data.join("RPLProjects");
            if !dirs.contains(&private_projects) {
                dirs.push(private_projects);
            }
        }
    }

    #[cfg(not(target_os = "android"))]
    {
        let base_dir = app
            .path()
            .document_dir()
            .or_else(|_| app.path().app_data_dir())
            .unwrap_or_else(|_| std::env::temp_dir());
        dirs.push(base_dir.join("RPLProjects"));
    }

    if dirs.is_empty() {
        dirs.push(std::env::temp_dir().join("RPLProjects"));
    }
    dirs
}

fn resolve_writable_projects_root(app: &AppHandle) -> PathBuf {
    let candidates = candidate_project_roots(app);
    for dir in &candidates {
        if service::is_dir_writable(dir) {
            return dir.clone();
        }
    }
    candidates
        .into_iter()
        .last()
        .unwrap_or_else(|| std::env::temp_dir().join("RPLProjects"))
}

#[tauri::command]
pub fn project_get_default_dir(app: AppHandle) -> AppResult<DefaultProjectsDirResponse> {
    let target = resolve_writable_projects_root(&app);
    if !target.exists() {
        std::fs::create_dir_all(&target)?;
    }
    Ok(DefaultProjectsDirResponse {
        path: target.to_string_lossy().to_string(),
    })
}

#[tauri::command]
pub fn project_load_recent_projects(app: AppHandle) -> AppResult<Vec<RecentProjectEntry>> {
    let dirs = candidate_project_roots(&app);
    Ok(service::load_persisted_recent_projects(&dirs))
}

#[tauri::command]
pub fn project_save_recent_projects(
    app: AppHandle,
    request: SaveRecentProjectsRequest,
) -> AppResult<()> {
    let target = resolve_writable_projects_root(&app);
    service::save_persisted_recent_projects(
        &target,
        &request.items,
        request.dismissed_path.as_deref(),
    )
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
