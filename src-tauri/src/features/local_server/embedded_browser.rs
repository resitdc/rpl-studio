use std::sync::Mutex;

use serde::Deserialize;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl};

use crate::core::error::{AppError, AppResult};

pub const EMBEDDED_BROWSER_LABEL: &str = "rpl-embedded-browser";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbeddedBrowserSyncRequest {
    pub url: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    #[serde(default)]
    pub viewport_height: Option<f64>,
    #[serde(default)]
    pub force_navigate: bool,
}

/// Computes the vertical offset between the native parent NSView (which spans behind
/// the macOS titlebar when Tauri sets `FullSizeContentView` for `TitleBarStyle::Visible`)
/// and the main WKWebView's CSS viewport (`window.innerHeight`).
pub fn compute_macos_titlebar_offset(outer_logical_height: f64, css_viewport_height: f64) -> f64 {
    if outer_logical_height <= 0.0 || css_viewport_height <= 0.0 {
        return 0.0;
    }
    (outer_logical_height - css_viewport_height).clamp(0.0, 64.0)
}

#[derive(Default)]
pub struct EmbeddedBrowserState {
    last_url: Mutex<Option<String>>,
}

impl EmbeddedBrowserState {
    pub fn new() -> Self {
        Self {
            last_url: Mutex::new(None),
        }
    }

    pub fn sync(&self, app: &AppHandle, req: &EmbeddedBrowserSyncRequest) -> AppResult<()> {
        let parsed: Url = req
            .url
            .parse()
            .map_err(|_| AppError::InvalidInput(format!("URL tidak valid: {}", req.url)))?;

        if parsed.scheme() != "http" && parsed.scheme() != "https" {
            return Err(AppError::InvalidInput(
                "Hanya URL http:// atau https:// yang didukung.".into(),
            ));
        }

        let safe_w = req.width.max(1.0);
        let safe_h = req.height.max(1.0);
        let safe_x = req.x.max(0.0);
        let y_offset = {
            #[cfg(target_os = "macos")]
            {
                if let (Some(win), Some(vp_h)) = (app.get_window("main"), req.viewport_height) {
                    let scale = win.scale_factor().unwrap_or(1.0);
                    let outer_h = win
                        .outer_size()
                        .map(|s| s.height as f64 / scale)
                        .unwrap_or(vp_h);
                    compute_macos_titlebar_offset(outer_h, vp_h)
                } else {
                    0.0
                }
            }
            #[cfg(not(target_os = "macos"))]
            {
                0.0
            }
        };
        let safe_y = (req.y.max(0.0) + y_offset).max(0.0);

        #[cfg(desktop)]
        {
            if let Some(existing) = app.get_webview(EMBEDDED_BROWSER_LABEL) {
                let _ = existing.set_bounds(tauri::Rect {
                    position: LogicalPosition::new(safe_x, safe_y).into(),
                    size: LogicalSize::new(safe_w, safe_h).into(),
                });

                let should_navigate = {
                    let guard = self.last_url.lock().ok();
                    req.force_navigate
                        || guard.as_deref().and_then(|o| o.as_deref()) != Some(req.url.as_str())
                };

                if should_navigate {
                    existing.navigate(parsed).map_err(|e| {
                        AppError::ExecutionFailed(format!("Gagal navigasi browser native: {e}"))
                    })?;
                    if let Ok(mut guard) = self.last_url.lock() {
                        *guard = Some(req.url.clone());
                    }
                }

                let _ = existing.show();
                return Ok(());
            }

            let main_window = app.get_window("main").ok_or_else(|| {
                AppError::Internal("Jendela utama tidak ditemukan untuk browser tertanam.".into())
            })?;

            let app_for_nav = app.clone();
            let app_for_load = app.clone();
            let app_for_newwin = app.clone();

            let builder = tauri::webview::WebviewBuilder::new(
                EMBEDDED_BROWSER_LABEL,
                WebviewUrl::External(parsed),
            )
            .on_navigation(move |nav_url| {
                let url_str = nav_url.as_str().to_string();
                if url_str.starts_with("http://") || url_str.starts_with("https://") {
                    let _ = app_for_nav.emit("browser:native:url", url_str);
                }
                true
            })
            .on_page_load(move |_wv, payload| {
                let loading = matches!(payload.event(), PageLoadEvent::Started);
                let _ = app_for_load.emit("browser:native:loading", loading);
                let url_str = payload.url().as_str().to_string();
                if url_str.starts_with("http://") || url_str.starts_with("https://") {
                    let _ = app_for_load.emit("browser:native:url", url_str);
                }
            })
            .on_new_window(move |target_url, _features| {
                // Keep target="_blank" links inside the same embedded browser
                if let Some(wv) = app_for_newwin.get_webview(EMBEDDED_BROWSER_LABEL) {
                    let _ = wv.navigate(target_url);
                }
                tauri::webview::NewWindowResponse::Deny
            });

            main_window
                .add_child(
                    builder,
                    LogicalPosition::new(safe_x, safe_y),
                    LogicalSize::new(safe_w, safe_h),
                )
                .map_err(|e| {
                    AppError::ExecutionFailed(format!("Gagal membuat webview browser tertanam: {e}"))
                })?;

            if let Ok(mut guard) = self.last_url.lock() {
                *guard = Some(req.url.clone());
            }
            Ok(())
        }

        #[cfg(not(desktop))]
        {
            let _ = (app, safe_x, safe_y, safe_w, safe_h, parsed);
            Err(AppError::NotSupported(
                "Embedded child webview tersedia pada versi Desktop.".into(),
            ))
        }
    }

    pub fn hide(&self, app: &AppHandle) -> AppResult<()> {
        #[cfg(desktop)]
        {
            if let Some(wv) = app.get_webview(EMBEDDED_BROWSER_LABEL) {
                let _ = wv.hide();
            }
        }
        #[cfg(not(desktop))]
        {
            let _ = app;
        }
        Ok(())
    }

    pub fn close(&self, app: &AppHandle) {
        #[cfg(desktop)]
        {
            if let Some(wv) = app.get_webview(EMBEDDED_BROWSER_LABEL) {
                let _ = wv.close();
            }
        }
        #[cfg(not(desktop))]
        {
            let _ = app;
        }
        if let Ok(mut guard) = self.last_url.lock() {
            *guard = None;
        }
    }

    pub fn run_action(
        &self,
        app: &AppHandle,
        action: &str,
        script: Option<&str>,
    ) -> AppResult<()> {
        #[cfg(desktop)]
        {
            let Some(wv) = app.get_webview(EMBEDDED_BROWSER_LABEL) else {
                return Ok(());
            };
            match action {
                "back" => {
                    let _ = wv.eval("window.history.back()");
                }
                "forward" => {
                    let _ = wv.eval("window.history.forward()");
                }
                "reload" => {
                    let _ = wv.eval("window.location.reload()");
                }
                "eval" => {
                    if let Some(js) = script {
                        let _ = wv.eval(js);
                    }
                }
                _ => {}
            }
        }
        #[cfg(not(desktop))]
        {
            let _ = (app, action, script);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_exact_macos_titlebar_inset_and_clamps_fullscreen() {
        // Normal macOS window: 800pt outer frame, 772pt CSS innerHeight -> 28pt titlebar
        assert_eq!(compute_macos_titlebar_offset(800.0, 772.0), 28.0);
        // Fullscreen macOS window: outer == innerHeight -> 0pt offset
        assert_eq!(compute_macos_titlebar_offset(900.0, 900.0), 0.0);
        // Guard invalid or negative values
        assert_eq!(compute_macos_titlebar_offset(700.0, 720.0), 0.0);
        assert_eq!(compute_macos_titlebar_offset(0.0, 772.0), 0.0);
    }
}
