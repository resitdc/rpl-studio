use crate::core::error::AppResult;
use crate::features::fs_search::models::{
    ReplaceWorkspaceRequest, ReplaceWorkspaceResponse, SearchWorkspaceRequest,
    SearchWorkspaceResponse,
};
use crate::features::fs_search::service;

#[tauri::command]
pub fn search_workspace(request: SearchWorkspaceRequest) -> AppResult<SearchWorkspaceResponse> {
    service::search_workspace(request)
}

#[tauri::command]
pub fn search_replace_all(request: ReplaceWorkspaceRequest) -> AppResult<ReplaceWorkspaceResponse> {
    service::replace_workspace(request)
}
