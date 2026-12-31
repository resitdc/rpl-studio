pub mod core;
pub mod features;

use tauri::{Manager, WindowEvent};

use crate::core::state::AppState;
use crate::features::antigravity::service::AntigravityState;
use crate::features::classroom::service::ClassroomState;
use crate::features::fs_explorer::watcher::FsWatcherState;
use crate::features::http_client::ws_service::WsClientState;
use crate::features::local_server::embedded_browser::EmbeddedBrowserState;
use crate::features::local_server::service::LocalServerState;
use crate::features::mysql_server::service::MysqlServerState;
use crate::features::terminal::service::TerminalState;

/// Composition root for RPL Studio (shared by Desktop and Android/iOS).
///
/// Architecture Rule:
/// - Keep this file thin. Never put feature business logic here.
/// - Only register plugins, shared state, and feature Tauri commands.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::new())
        .manage(AntigravityState::new())
        .manage(ClassroomState::new())
        .manage(WsClientState::new())
        .manage(EmbeddedBrowserState::new())
        .manage(FsWatcherState::new())
        .manage(LocalServerState::new())
        .manage(MysqlServerState::new())
        .manage(TerminalState::new())
        .setup(|app| {
            let handle = app.handle().clone();
            let cfg = app.state::<MysqlServerState>().load_config(&handle);
            if cfg.enabled && cfg.auto_start {
                tauri::async_runtime::spawn(async move {
                    let _ = handle.state::<MysqlServerState>().start(&handle).await;
                });
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Ensure no zombie php.exe or PTY shells linger after closing the main window (especially on Windows).
            if matches!(event, WindowEvent::Destroyed) && window.label() == "main" {
                window.state::<FsWatcherState>().unwatch();
                window.state::<AntigravityState>().stop_all_sync();
                window.state::<ClassroomState>().disconnect();
                window.state::<WsClientState>().disconnect();
                window.state::<EmbeddedBrowserState>().close(window.app_handle());
                window.state::<MysqlServerState>().stop_sync();
                let _ = window.state::<LocalServerState>().stop();
                let _ = window.state::<TerminalState>().kill(None);
            }
        });

    #[cfg(target_os = "macos")]
    let builder = builder
        .menu(core::menu::build_macos_menu)
        .on_menu_event(core::menu::handle_menu_event);

    builder
        .invoke_handler(tauri::generate_handler![
            features::antigravity::commands::agy_get_status,
            features::antigravity::commands::agy_install_binary,
            features::antigravity::commands::agy_get_account,
            features::antigravity::commands::agy_start_login,
            features::antigravity::commands::agy_submit_login_code,
            features::antigravity::commands::agy_logout,
            features::antigravity::commands::agy_list_models,
            features::antigravity::commands::agy_load_project_chat,
            features::antigravity::commands::agy_reset_project_chat,
            features::antigravity::commands::agy_send_message,
            features::antigravity::commands::agy_stop_run,
            features::antigravity::commands::agy_respond_permission,
            features::app_info::commands::app_get_info,
            features::app_info::commands::app_quit,
            features::classroom::commands::classroom_host_room,
            features::classroom::commands::classroom_join_room,
            features::classroom::commands::classroom_disconnect,
            features::classroom::commands::classroom_send_chat,
            features::classroom::commands::classroom_send_live_code,
            features::classroom::commands::classroom_set_live_code_sharing,
            features::classroom::commands::classroom_request_student_code,
            features::classroom::commands::classroom_broadcast_terminal,
            features::classroom::commands::classroom_load_chat_history,
            features::classroom::commands::classroom_save_attachment,
            features::classroom::commands::classroom_broadcast_project_zip,
            features::classroom::commands::classroom_extract_project_zip,
            features::classroom::commands::classroom_set_collaborative_mode,
            features::classroom::commands::classroom_send_peer_cursor,
            features::classroom::commands::classroom_enable_online_tunnel,
            features::classroom::commands::classroom_disable_online_tunnel,
            features::database::commands::db_load_connections,
            features::database::commands::db_save_connections,
            features::database::commands::db_load_query_history,
            features::database::commands::db_save_query_history,
            features::database::commands::db_test_connection,
            features::database::commands::db_list_databases,
            features::database::commands::db_create_database,
            features::database::commands::db_drop_database,
            features::database::commands::db_list_schemas,
            features::database::commands::db_list_tables,
            features::database::commands::db_get_table_structure,
            features::database::commands::db_get_table_data,
            features::database::commands::db_insert_row,
            features::database::commands::db_update_row,
            features::database::commands::db_delete_row,
            features::database::commands::db_create_table,
            features::database::commands::db_alter_table,
            features::database::commands::db_drop_table,
            features::database::commands::db_execute_query,
            features::fs_editor::commands::fs_read_file,
            features::fs_editor::commands::fs_write_file,
            features::fs_editor::commands::fs_find_entry_file,
            features::fs_editor::commands::fs_list_workspace_files,
            features::fs_explorer::commands::fs_read_dir,
            features::fs_explorer::commands::fs_create_file,
            features::fs_explorer::commands::fs_create_dir,
            features::fs_explorer::commands::fs_rename_entry,
            features::fs_explorer::commands::fs_delete_entry,
            features::fs_explorer::commands::fs_copy_entry,
            features::fs_explorer::commands::fs_move_entry,
            features::fs_explorer::commands::fs_import_files,
            features::fs_explorer::commands::fs_watch_dir,
            features::fs_explorer::commands::fs_unwatch_dir,
            features::fs_search::commands::search_workspace,
            features::fs_search::commands::search_replace_all,
            features::http_client::commands::http_send_request,
            features::http_client::commands::http_load_workspace_data,
            features::http_client::commands::http_save_workspace_data,
            features::http_client::commands::http_ws_connect,
            features::http_client::commands::http_ws_send,
            features::http_client::commands::http_ws_disconnect,
            features::local_server::commands::server_start_static,
            features::local_server::commands::server_start_php,
            features::local_server::commands::server_stop,
            features::local_server::commands::server_status,
            features::local_server::commands::server_detect_project_type,
            features::local_server::commands::browser_open_native_window,
            features::local_server::commands::browser_embedded_sync,
            features::local_server::commands::browser_embedded_hide,
            features::local_server::commands::browser_embedded_action,
            features::mysql_server::commands::mysql_get_status,
            features::mysql_server::commands::mysql_set_enabled,
            features::mysql_server::commands::mysql_start,
            features::mysql_server::commands::mysql_stop,
            features::mysql_server::commands::mysql_restart,
            features::mysql_server::commands::mysql_update_config,
            features::mysql_server::commands::mysql_clear_logs,
            features::mysql_server::commands::mysql_create_user,
            features::mysql_server::commands::mysql_update_user,
            features::mysql_server::commands::mysql_delete_user,
            features::project_archive::commands::project_export_zip,
            features::project_templates::commands::project_get_default_dir,
            features::project_templates::commands::project_load_recent_projects,
            features::project_templates::commands::project_save_recent_projects,
            features::project_templates::commands::project_detect_installed_runtimes,
            features::project_templates::commands::project_create_from_template,
            features::rakoda_runner::commands::rakoda_execute,
            features::rakoda_runner::commands::rakoda_check_diagnostics,
            features::runtime::commands::runtime_get_manifest,
            features::runtime::commands::runtime_download,
            features::runtime::commands::runtime_delete,
            features::runtime::commands::runtime_list_installed,
            features::runtime::commands::runtime_execute_code,
            features::terminal::commands::terminal_spawn,
            features::terminal::commands::terminal_write,
            features::terminal::commands::terminal_resize,
            features::terminal::commands::terminal_kill,
            features::terminal::commands::terminal_run_console_command,
            features::viewers::commands::viewer_read_binary,
            features::viewers::commands::viewer_read_spreadsheet,
        ])
        .run(tauri::generate_context!())
        .expect("error while running RPL Studio");
}
