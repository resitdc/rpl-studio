use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde::Deserialize;
#[cfg(desktop)]
use tauri::webview::PageLoadEvent;
#[cfg(desktop)]
use tauri::{Emitter, LogicalPosition, LogicalSize, Manager, WebviewUrl};
use tauri::{AppHandle, Url};

use crate::core::error::{AppError, AppResult};

#[cfg(desktop)]
pub const EMBEDDED_BROWSER_LABEL: &str = "rpl-embedded-browser";
#[cfg(any(desktop, test))]
const DEVTOOLS_TITLE_PREFIX_PLACEHOLDER: &str = "__RPL_DT__:";

#[cfg(any(desktop, test))]
fn devtools_title_prefix() -> &'static str {
    static PREFIX: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    PREFIX.get_or_init(|| {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let pid = std::process::id();
        format!("__RPL_DT_{pid:x}_{nanos:x}__:")
    })
}

#[cfg(any(desktop, test))]
fn is_allowed_embedded_navigation(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https" | "about" | "blob" | "data")
}

/// Lightweight DevTools bridge injected into every page loaded inside the embedded
/// native browser (`rpl-embedded-browser`). Uses an in-process title-channel queue so
/// DOM snapshots, console logs, fetch/XHR network events, and storage CRUD bypass all
/// third-party CSP restrictions with zero extra network traffic.
#[cfg(desktop)]
const NATIVE_DEVTOOLS_BRIDGE_SCRIPT: &str = r#"
(function () {
  if (window.__rplDevTools) return;
  window.__RPL_DEVTOOLS_INSTALLED__ = true;

  var PREFIX = '__RPL_DT__:';
  var queue = [];
  var pumping = false;
  var realTitle = '';

  function pump() {
    if (pumping || queue.length === 0) return;
    pumping = true;
    var msg = queue.shift();
    try {
      var cur = document.title || '';
      if (cur.indexOf(PREFIX) !== 0) {
        realTitle = cur;
      }
      document.title = msg;
    } catch (_) {}
    setTimeout(function () {
      pumping = false;
      if (queue.length > 0) {
        pump();
      } else {
        try {
          if ((document.title || '').indexOf(PREFIX) === 0) {
            document.title = realTitle || '';
          }
        } catch (_) {}
      }
    }, 35);
  }

  function send(kind, payload) {
    try {
      var raw = PREFIX + JSON.stringify({ kind: kind, payload: payload });
      if (queue.length > 60) queue.shift();
      queue.push(raw);
      pump();
    } catch (_) {}
  }

  function formatArg(arg) {
    if (typeof arg === 'string') return arg;
    try { return JSON.stringify(arg); } catch (_) { return String(arg); }
  }

  ['log', 'info', 'warn', 'error'].forEach(function (level) {
    var orig = console[level];
    console[level] = function () {
      var parts = [];
      for (var i = 0; i < arguments.length; i++) parts.push(formatArg(arguments[i]));
      send('console', { level: level, text: parts.join(' ') });
      if (orig) return orig.apply(console, arguments);
    };
  });

  window.addEventListener('error', function (ev) {
    send('console', { level: 'error', text: ev.message || 'Runtime Error' });
  });

  window.addEventListener('unhandledrejection', function (ev) {
    send('console', { level: 'error', text: 'Unhandled Promise Rejection: ' + formatArg(ev.reason) });
  });

  function readCookies() {
    var out = {};
    try {
      var raw = document.cookie || '';
      if (!raw) return out;
      raw.split(';').forEach(function (part) {
        var idx = part.indexOf('=');
        if (idx > 0) {
          var k = part.slice(0, idx).trim();
          var v = part.slice(idx + 1).trim();
          if (k) {
            try { out[k] = decodeURIComponent(v); } catch (_) { out[k] = v; }
          }
        }
      });
    } catch (_) {}
    return out;
  }

  function readStorage() {
    var out = {};
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k !== null) out[k] = String(localStorage.getItem(k) || '');
      }
    } catch (_) {}
    return out;
  }

  function requestSnapshot() {
    try {
      var html = '';
      if (document.documentElement) {
        html = document.documentElement.outerHTML || '';
        // Keep payload well under WebView2/WebKitGTK document.title truncation limits
        if (html.length > 12000) {
          html = html.slice(0, 12000) + '\n<!-- truncated -->';
        }
      }
      send('snapshot', {
        html: html,
        cookies: readCookies(),
        localStorage: readStorage()
      });
    } catch (_) {}
  }

  var netSeq = 0;
  var origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (input, init) {
      var id = 'nat-fetch-' + (++netSeq) + '-' + Date.now();
      var url = typeof input === 'string' ? input : (input && input.url) || String(input);
      var method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      var started = Date.now();
      send('network', {
        id: id,
        url: url,
        method: method,
        status: 'Pending',
        statusCode: 0,
        contentType: 'fetch',
        payload: init && init.body ? String(init.body).slice(0, 4000) : '',
        response: '',
        requestHeaders: {},
        responseHeaders: {},
        durationMs: 0,
        resourceType: 'fetch'
      });
      return origFetch.apply(this, arguments).then(function (resp) {
        var ct = resp.headers && resp.headers.get ? (resp.headers.get('content-type') || '') : '';
        var respHeaders = {};
        try {
          resp.headers.forEach(function (val, key) { respHeaders[key] = val; });
        } catch (_) {}
        var cloned = resp.clone();
        cloned.text().then(function (bodyText) {
          send('network', {
            id: id,
            url: url,
            method: method,
            status: resp.status + ' ' + (resp.statusText || ''),
            statusCode: resp.status,
            contentType: ct,
            payload: init && init.body ? String(init.body).slice(0, 4000) : '',
            response: bodyText.slice(0, 12000),
            requestHeaders: {},
            responseHeaders: respHeaders,
            durationMs: Date.now() - started,
            resourceType: 'fetch'
          });
        }).catch(function () {});
        return resp;
      }).catch(function (err) {
        send('network', {
          id: id,
          url: url,
          method: method,
          status: 'Failed',
          statusCode: 0,
          contentType: 'fetch',
          payload: '',
          response: String(err),
          requestHeaders: {},
          responseHeaders: {},
          durationMs: Date.now() - started,
          resourceType: 'fetch'
        });
        throw err;
      });
    };
  }

  if (typeof window.XMLHttpRequest === 'function') {
    var origOpen = XMLHttpRequest.prototype.open;
    var origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (method, url) {
      this.__rplMethod = String(method || 'GET').toUpperCase();
      this.__rplUrl = String(url || '');
      return origOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function (body) {
      var xhr = this;
      var id = 'nat-xhr-' + (++netSeq) + '-' + Date.now();
      var method = xhr.__rplMethod || 'GET';
      var url = xhr.__rplUrl || '';
      var started = Date.now();
      var payloadStr = body ? String(body).slice(0, 4000) : '';
      send('network', {
        id: id,
        url: url,
        method: method,
        status: 'Pending',
        statusCode: 0,
        contentType: 'xhr',
        payload: payloadStr,
        response: '',
        requestHeaders: {},
        responseHeaders: {},
        durationMs: 0,
        resourceType: 'xhr'
      });
      xhr.addEventListener('loadend', function () {
        var ct = '';
        try { ct = xhr.getResponseHeader('content-type') || ''; } catch (_) {}
        var bodyText = '';
        try {
          if (!xhr.responseType || xhr.responseType === 'text') {
            bodyText = String(xhr.responseText || '').slice(0, 12000);
          }
        } catch (_) {}
        send('network', {
          id: id,
          url: url,
          method: method,
          status: xhr.status ? (xhr.status + ' ' + (xhr.statusText || '')) : 'Failed',
          statusCode: xhr.status || 0,
          contentType: ct,
          payload: payloadStr,
          response: bodyText,
          requestHeaders: {},
          responseHeaders: {},
          durationMs: Date.now() - started,
          resourceType: 'xhr'
        });
      });
      return origSend.apply(this, arguments);
    };
  }

  function evalCode(code) {
    try {
      var res = (0, eval)(code);
      send('evalResult', { ok: true, result: formatArg(res) });
    } catch (err) {
      send('evalResult', { ok: false, result: String(err) });
    }
  }

  function handleCommand(cmd) {
    if (!cmd || !cmd.kind) return;
    if (cmd.kind === 'requestSnapshot') {
      requestSnapshot();
    } else if (cmd.kind === 'eval' && typeof cmd.code === 'string') {
      evalCode(cmd.code);
    } else if (cmd.kind === 'setCookie' && cmd.key) {
      document.cookie = cmd.key + '=' + encodeURIComponent(cmd.value || '') + '; path=/';
      requestSnapshot();
    } else if (cmd.kind === 'deleteCookie' && cmd.key) {
      document.cookie = cmd.key + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
      requestSnapshot();
    } else if (cmd.kind === 'setStorage' && cmd.key) {
      try { localStorage.setItem(cmd.key, String(cmd.value || '')); } catch (_) {}
      requestSnapshot();
    } else if (cmd.kind === 'deleteStorage' && cmd.key) {
      try { localStorage.removeItem(cmd.key); } catch (_) {}
      requestSnapshot();
    }
  }

  window.__rplDevTools = {
    requestSnapshot: requestSnapshot,
    evalCode: evalCode,
    handleCommand: handleCommand
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      requestSnapshot();
      setTimeout(requestSnapshot, 450);
    });
  } else {
    setTimeout(requestSnapshot, 120);
  }
  window.addEventListener('load', function () {
    requestSnapshot();
    setTimeout(requestSnapshot, 450);
  });
})();
"#;

#[cfg(any(desktop, test))]
pub fn parse_devtools_title_message(title: &str) -> Option<serde_json::Value> {
    let json_str = title.strip_prefix(devtools_title_prefix())?;
    serde_json::from_str::<serde_json::Value>(json_str).ok()
}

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
    last_url: Arc<Mutex<Option<String>>>,
    visible: AtomicBool,
}

impl EmbeddedBrowserState {
    pub fn new() -> Self {
        Self {
            last_url: Arc::new(Mutex::new(None)),
            visible: AtomicBool::new(false),
        }
    }

    pub fn is_visible(&self) -> bool {
        self.visible.load(Ordering::Relaxed)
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

        let canonical_url = parsed.as_str().to_string();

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
                        || guard.as_deref().and_then(|o| o.as_deref())
                            != Some(canonical_url.as_str())
                };

                if should_navigate {
                    existing.navigate(parsed).map_err(|e| {
                        AppError::ExecutionFailed(format!("Gagal navigasi browser native: {e}"))
                    })?;
                    if let Ok(mut guard) = self.last_url.lock() {
                        *guard = Some(canonical_url);
                    }
                }

                let _ = existing.show();
                self.visible.store(true, Ordering::Relaxed);
                if !should_navigate {
                    let _ = app.emit("browser:native:loading", false);
                    let _ = existing.eval(
                        "window.__rplDevTools && window.__rplDevTools.requestSnapshot()",
                    );
                }
                return Ok(());
            }

            let main_window = app.get_window("main").ok_or_else(|| {
                AppError::Internal("Jendela utama tidak ditemukan untuk browser tertanam.".into())
            })?;

            let app_for_nav = app.clone();
            let app_for_load = app.clone();
            let app_for_newwin = app.clone();
            let app_for_dt = app.clone();
            let last_url_for_nav = Arc::clone(&self.last_url);
            let last_url_for_load = Arc::clone(&self.last_url);

            let init_script = NATIVE_DEVTOOLS_BRIDGE_SCRIPT.replace(
                DEVTOOLS_TITLE_PREFIX_PLACEHOLDER,
                devtools_title_prefix(),
            );

            let builder = tauri::webview::WebviewBuilder::new(
                EMBEDDED_BROWSER_LABEL,
                WebviewUrl::External(parsed),
            )
            .initialization_script(&init_script)
            .on_document_title_changed(move |_wv, title| {
                if let Some(payload) = parse_devtools_title_message(&title) {
                    let _ = app_for_dt.emit("browser:native:devtools", payload);
                }
            })
            .on_navigation(move |nav_url| {
                if !is_allowed_embedded_navigation(nav_url) {
                    return false;
                }
                let url_str = nav_url.as_str().to_string();
                if url_str.starts_with("http://") || url_str.starts_with("https://") {
                    if let Ok(mut guard) = last_url_for_nav.lock() {
                        *guard = Some(url_str.clone());
                    }
                    let _ = app_for_nav.emit("browser:native:url", url_str);
                }
                true
            })
            .on_page_load(move |wv, payload| {
                let loading = matches!(payload.event(), PageLoadEvent::Started);
                let _ = app_for_load.emit("browser:native:loading", loading);
                let url_str = payload.url().as_str().to_string();
                if url_str.starts_with("http://") || url_str.starts_with("https://") {
                    if let Ok(mut guard) = last_url_for_load.lock() {
                        *guard = Some(url_str.clone());
                    }
                    let _ = app_for_load.emit("browser:native:url", url_str);
                }
                if matches!(payload.event(), PageLoadEvent::Finished) {
                    let _ = wv.eval("window.__rplDevTools && window.__rplDevTools.requestSnapshot()");
                }
            })
            .on_new_window(move |target_url, _features| {
                // Keep http/https target="_blank" links inside the same embedded browser; block internal schemes
                if matches!(target_url.scheme(), "http" | "https") {
                    if let Some(wv) = app_for_newwin.get_webview(EMBEDDED_BROWSER_LABEL) {
                        let _ = wv.navigate(target_url);
                    }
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
                *guard = Some(canonical_url);
            }
            self.visible.store(true, Ordering::Relaxed);
            Ok(())
        }

        #[cfg(not(desktop))]
        {
            let _ = (app, safe_x, safe_y, safe_w, safe_h, parsed, canonical_url);
            Err(AppError::NotSupported(
                "Embedded child webview tersedia pada versi Desktop.".into(),
            ))
        }
    }

    pub fn hide(&self, app: &AppHandle) -> AppResult<()> {
        self.visible.store(false, Ordering::Relaxed);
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
        self.visible.store(false, Ordering::Relaxed);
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

    #[test]
    fn parses_native_devtools_title_messages_and_ignores_normal_titles() {
        assert!(parse_devtools_title_message("resitdc.id - Story Engineered").is_none());
        // Static spoofed prefix without runtime nonce must be rejected
        assert!(parse_devtools_title_message(
            r#"__RPL_DT__:{"kind":"snapshot","payload":{"html":"spoofed"}}"#
        )
        .is_none());
        let valid = format!(
            r#"{}{{"kind":"snapshot","payload":{{"html":"<html><body>ok</body></html>"}}}}"#,
            devtools_title_prefix()
        );
        let parsed = parse_devtools_title_message(&valid).expect("should parse devtools payload");
        assert_eq!(parsed["kind"], "snapshot");
        assert_eq!(parsed["payload"]["html"], "<html><body>ok</body></html>");

        // Navigation allowlist blocks internal schemes
        assert!(is_allowed_embedded_navigation(&Url::parse("https://example.com").unwrap()));
        assert!(is_allowed_embedded_navigation(&Url::parse("http://127.0.0.1:8080").unwrap()));
        assert!(!is_allowed_embedded_navigation(&Url::parse("tauri://localhost").unwrap()));
        assert!(!is_allowed_embedded_navigation(&Url::parse("file:///etc/passwd").unwrap()));
    }
}
