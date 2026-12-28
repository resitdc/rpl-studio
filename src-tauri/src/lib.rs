pub mod core;
pub mod features;

use crate::core::state::AppState;

/// Composition root for RPL Studio (shared by Desktop and Android/iOS).
///
/// Architecture Rule:
/// - Keep this file thin. Never put feature business logic here.
/// - Only register plugins, shared state, and feature Tauri commands.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(AppState::new())
        .invoke_handler(tauri::generate_handler![
            features::app_info::commands::app_get_info,
            features::rakoda_runner::commands::rakoda_execute,
        ])
        .run(tauri::generate_context!())
        .expect("error while running RPL Studio");
}
