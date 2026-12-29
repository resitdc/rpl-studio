use tauri::menu::{
    AboutMetadata, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu, HELP_SUBMENU_ID,
    WINDOW_SUBMENU_ID,
};
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::features::local_server::embedded_browser::{
    EmbeddedBrowserState, EMBEDDED_BROWSER_LABEL,
};

pub const MENU_SELECT_ALL_ID: &str = "rpl-edit-select-all";
pub const EVENT_SELECT_ALL: &str = "rpl:select-all";

/// Builds the macOS native application menu.
///
/// Replaces `PredefinedMenuItem::select_all` with a custom `MenuItem` bound to `Cmd+A`.
/// On macOS, `PredefinedMenuItem::select_all` triggers AppKit's native `selectAll:` selector
/// before WKWebView dispatches a JavaScript `keydown` event, which breaks Monaco Editor
/// because Monaco's focused hidden `<textarea class="inputarea">` only holds a tiny slice
/// of the document rather than the full PieceTree buffer.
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
            &PredefinedMenuItem::separator(app_handle)?,
            &PredefinedMenuItem::close_window(app_handle, None)?,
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
                &[&PredefinedMenuItem::close_window(app_handle, None)?],
            )?,
            &Submenu::with_items(
                app_handle,
                "Edit",
                true,
                &[
                    &PredefinedMenuItem::undo(app_handle, None)?,
                    &PredefinedMenuItem::redo(app_handle, None)?,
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
    if event.id().as_ref() != MENU_SELECT_ALL_ID {
        return;
    }

    // If a standalone preview window (not `main`) is currently focused, handle select-all there.
    for (label, win) in app.webview_windows() {
        if label != "main" && win.is_focused().unwrap_or(false) {
            let _ = win.eval("document.execCommand('selectAll');");
            return;
        }
    }

    let child_browser_visible = app.state::<EmbeddedBrowserState>().is_visible();
    if child_browser_visible {
        if let Some(child) = app.get_webview(EMBEDDED_BROWSER_LABEL) {
            let _ = child.eval("if (document.hasFocus()) { document.execCommand('selectAll'); }");
        }
    }

    let _ = app.emit_to("main", EVENT_SELECT_ALL, child_browser_visible);
}
