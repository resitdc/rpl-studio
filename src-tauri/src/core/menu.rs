use serde::Serialize;
use tauri::menu::{
    AboutMetadata, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu, HELP_SUBMENU_ID,
    WINDOW_SUBMENU_ID,
};
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::features::local_server::embedded_browser::{
    EmbeddedBrowserState, EMBEDDED_BROWSER_LABEL,
};

pub const MENU_CLOSE_TAB_ID: &str = "rpl-file-close-tab";
pub const MENU_CLOSE_WINDOW_ID: &str = "rpl-file-close-window";
pub const MENU_UNDO_ID: &str = "rpl-edit-undo";
pub const MENU_REDO_ID: &str = "rpl-edit-redo";
pub const MENU_SELECT_ALL_ID: &str = "rpl-edit-select-all";
pub const EVENT_EDIT_ACTION: &str = "rpl:edit-action";
pub const EVENT_CLOSE_TAB: &str = "rpl:close-tab";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditActionPayload {
    pub action: &'static str,
    pub child_browser_visible: bool,
}

/// Builds the macOS native application menu.
///
/// 1. Replaces `PredefinedMenuItem::close_window` (`Cmd+W`) with `Close Tab` (`Cmd+W`) and
///    `Close Window` (`Cmd+Shift+W`) so pressing `Cmd+W` closes the active IDE tab instead of
///    closing the entire application (quitting the app remains `Cmd+Q`).
/// 2. Replaces `PredefinedMenuItem::undo`, `redo`, and `select_all` with custom `MenuItem`s
///    bound to `Cmd+Z`, `Cmd+Shift+Z`, and `Cmd+A` so Monaco Editor receives them reliably.
pub fn build_macos_menu<R: Runtime>(app_handle: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let pkg_info = app_handle.package_info();
    let config = app_handle.config();
    let about_metadata = AboutMetadata {
        name: Some(pkg_info.name.clone()),
        version: Some(pkg_info.version.to_string()),
        copyright: config.bundle.copyright.clone(),
        authors: config.bundle.publisher.clone().map(|p| vec![p]),
        ..Default::default()
    };

    let close_tab_item = MenuItem::with_id(
        app_handle,
        MENU_CLOSE_TAB_ID,
        "Close Tab",
        true,
        Some("CmdOrCtrl+W"),
    )?;
    let close_window_item = MenuItem::with_id(
        app_handle,
        MENU_CLOSE_WINDOW_ID,
        "Close Window",
        true,
        Some("CmdOrCtrl+Shift+W"),
    )?;

    let undo_item = MenuItem::with_id(
        app_handle,
        MENU_UNDO_ID,
        "Undo",
        true,
        Some("CmdOrCtrl+Z"),
    )?;
    let redo_item = MenuItem::with_id(
        app_handle,
        MENU_REDO_ID,
        "Redo",
        true,
        Some("CmdOrCtrl+Shift+Z"),
    )?;
    let select_all_item = MenuItem::with_id(
        app_handle,
        MENU_SELECT_ALL_ID,
        "Select All",
        true,
        Some("CmdOrCtrl+A"),
    )?;

    let window_menu = Submenu::with_id_and_items(
        app_handle,
        WINDOW_SUBMENU_ID,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app_handle, None)?,
            &PredefinedMenuItem::maximize(app_handle, None)?,
        ],
    )?;

    let help_menu = Submenu::with_id_and_items(app_handle, HELP_SUBMENU_ID, "Help", true, &[])?;

    Menu::with_items(
        app_handle,
        &[
            &Submenu::with_items(
                app_handle,
                pkg_info.name.clone(),
                true,
                &[
                    &PredefinedMenuItem::about(app_handle, None, Some(about_metadata))?,
                    &PredefinedMenuItem::separator(app_handle)?,
                    &PredefinedMenuItem::services(app_handle, None)?,
                    &PredefinedMenuItem::separator(app_handle)?,
                    &PredefinedMenuItem::hide(app_handle, None)?,
                    &PredefinedMenuItem::hide_others(app_handle, None)?,
                    &PredefinedMenuItem::separator(app_handle)?,
                    &PredefinedMenuItem::quit(app_handle, None)?,
                ],
            )?,
            &Submenu::with_items(
                app_handle,
                "File",
                true,
                &[&close_tab_item, &close_window_item],
            )?,
            &Submenu::with_items(
                app_handle,
                "Edit",
                true,
                &[
                    &undo_item,
                    &redo_item,
                    &PredefinedMenuItem::separator(app_handle)?,
                    &PredefinedMenuItem::cut(app_handle, None)?,
                    &PredefinedMenuItem::copy(app_handle, None)?,
                    &PredefinedMenuItem::paste(app_handle, None)?,
                    &select_all_item,
                ],
            )?,
            &Submenu::with_items(
                app_handle,
                "View",
                true,
                &[&PredefinedMenuItem::fullscreen(app_handle, None)?],
            )?,
            &window_menu,
            &help_menu,
        ],
    )
}

pub fn handle_menu_event<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    match event.id().as_ref() {
        MENU_CLOSE_TAB_ID => {
            // If a standalone preview popup window is focused, close that popup window only.
            for (label, win) in app.webview_windows() {
                if label != "main" && win.is_focused().unwrap_or(false) {
                    let _ = win.close();
                    return;
                }
            }
            // Otherwise ask the main IDE to close its active tab (never closes the app).
            let _ = app.emit_to("main", EVENT_CLOSE_TAB, ());
            return;
        }
        MENU_CLOSE_WINDOW_ID => {
            for (label, win) in app.webview_windows() {
                if label != "main" && win.is_focused().unwrap_or(false) {
                    let _ = win.close();
                    return;
                }
            }
            if let Some(main_win) = app.get_webview_window("main") {
                let _ = main_win.close();
            }
            return;
        }
        _ => {}
    }

    let action = match event.id().as_ref() {
        MENU_UNDO_ID => "undo",
        MENU_REDO_ID => "redo",
        MENU_SELECT_ALL_ID => "selectAll",
        _ => return,
    };

    let exec_cmd = format!("document.execCommand('{action}');");

    // If a standalone preview window (not `main`) is currently focused, handle the action there.
    for (label, win) in app.webview_windows() {
        if label != "main" && win.is_focused().unwrap_or(false) {
            let _ = win.eval(&exec_cmd);
            return;
        }
    }

    let child_browser_visible = app.state::<EmbeddedBrowserState>().is_visible();
    if child_browser_visible {
        if let Some(child) = app.get_webview(EMBEDDED_BROWSER_LABEL) {
            let _ = child.eval(&format!("if (document.hasFocus()) {{ {exec_cmd} }}"));
        }
    }

    let _ = app.emit_to(
        "main",
        EVENT_EDIT_ACTION,
        EditActionPayload {
            action,
            child_browser_visible,
        },
    );
}
