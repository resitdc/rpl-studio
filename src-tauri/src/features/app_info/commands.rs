use tauri::State;

use crate::core::error::AppResult;
use crate::core::state::AppState;
use crate::features::app_info::models::AppInfo;

#[tauri::command]
pub fn app_get_info(state: State<'_, AppState>) -> AppResult<AppInfo> {
    Ok(AppInfo {
        name: "RPL Studio",
        version: env!("CARGO_PKG_VERSION"),
        capabilities: state.capabilities.clone(),
    })
}
