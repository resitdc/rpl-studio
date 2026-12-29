use std::fs;
#[cfg(not(feature = "playstore"))]
use std::net::TcpListener as StdTcpListener;
use std::net::UdpSocket;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;

use crate::core::error::{AppError, AppResult};
use crate::features::local_server::models::{
    DetectProjectTypeResponse, LocalServerStatus, StartPhpServerRequest, StartStaticServerRequest,
};

#[cfg(not(feature = "playstore"))]
use crate::features::runtime::service as runtime_service;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const CONNECTION_READ_TIMEOUT_SECS: u64 = 5;
const PHP_READY_TIMEOUT_MS: u64 = 3000;
const MAX_HTTP_BODY_BYTES: usize = 16 * 1024 * 1024;

const WORDPRESS_COMPAT_MU_PLUGIN: &str = r#"<?php
/**
 * Plugin Name: RPL Studio Compatibility Fix
 * Description: Disables CSS View Transitions and polyfills to prevent Android WebView crashes on navigation.
 * Author: RPL Studio
 */
add_action('init', function() {
    remove_action('wp_head', 'wp_view_transition_meta');
    remove_action('admin_head', 'wp_view_transition_meta');
});
add_action('admin_head', function() {
    echo "<style>@view-transition { navigation: none !important; }</style>";
    echo "<script>if (typeof document !== 'undefined') document.startViewTransition = undefined;</script>";
}, 1);
add_action('wp_head', function() {
    echo "<style>@view-transition { navigation: none !important; }</style>";
    echo "<script>if (typeof document !== 'undefined') document.startViewTransition = undefined;</script>";
}, 1);
"#;

/// Lightweight postMessage bridge injected into locally served HTML files
/// (both Static HTML and proxied PHP/WordPress/Laravel) so RPL Studio's 4-tab
/// DevTools work live on Windows, macOS, Linux, and Android.
const DEVTOOLS_BRIDGE_SCRIPT: &str = r#"<script data-rpl-devtools="1">(function(){
if(window.__RPL_DEVTOOLS_INSTALLED__||window.__rplDevTools)return;window.__RPL_DEVTOOLS_INSTALLED__=true;
function post(kind,payload){try{window.parent.postMessage({source:'rpl-devtools',kind:kind,payload:payload},'*');}catch(_){}}
function fmt(a){try{if(typeof a==='string')return a;return JSON.stringify(a);}catch(_){return String(a);}}
['log','warn','error','info'].forEach(function(lvl){
  var orig=console[lvl];
  console[lvl]=function(){
    var text=Array.prototype.slice.call(arguments).map(fmt).join(' ');
    post('console',{level:lvl,text:'['+lvl.toUpperCase()+'] '+text});
    if(orig)return orig.apply(console,arguments);
  };
});
window.addEventListener('error',function(e){post('console',{level:'error',text:'[ERROR] '+(e.message||'Script error')});});
var reqCounter=0;
var origFetch=window.fetch;
if(origFetch){
  window.fetch=async function(input,init){
    var id='net-'+(++reqCounter);
    var url=typeof input==='string'?input:(input&&input.url?input.url:String(input));
    var method=(init&&init.method)?String(init.method).toUpperCase():'GET';
    var payload=(init&&init.body)?String(init.body):'';
    var reqHeaders={};
    if(init&&init.headers){try{new Headers(init.headers).forEach(function(v,k){reqHeaders[k]=v;});}catch(_){}}
    var t0=performance.now();
    post('network',{id:id,url:url,method:method,status:'Pending',statusCode:0,contentType:'fetch',payload:payload,response:'',requestHeaders:reqHeaders,responseHeaders:{},durationMs:0,resourceType:'fetch'});
    try{
      var res=await origFetch.apply(window,arguments);
      var clone=res.clone();
      var body='';try{body=await clone.text();}catch(_){}
      var resHeaders={};res.headers.forEach(function(v,k){resHeaders[k]=v;});
      post('network',{id:id,url:url,method:method,status:res.status+' '+(res.statusText||''),statusCode:res.status,contentType:res.headers.get('content-type')||'text/plain',payload:payload,response:body.slice(0,50000),requestHeaders:reqHeaders,responseHeaders:resHeaders,durationMs:Math.round(performance.now()-t0),resourceType:'fetch'});
      return res;
    }catch(err){
      post('network',{id:id,url:url,method:method,status:'Error',statusCode:0,contentType:'text/plain',payload:payload,response:String(err),requestHeaders:reqHeaders,responseHeaders:{},durationMs:Math.round(performance.now()-t0),resourceType:'fetch'});
      throw err;
    }
  };
}
function snapshotCookies(){
  var out={};
  if(!document.cookie)return out;
  document.cookie.split(';').forEach(function(p){
    var idx=p.indexOf('=');
    if(idx>0){var k=p.slice(0,idx).trim();var v=p.slice(idx+1).trim();if(k){try{out[k]=decodeURIComponent(v);}catch(_){out[k]=v;}}}
  });
  return out;
}
function snapshotStorage(){
  var out={};
  try{for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);if(k!==null)out[k]=localStorage.getItem(k)||'';}}catch(_){}
  return out;
}
function sendSnapshot(){
  try{
    post('snapshot',{
      html:document.documentElement?document.documentElement.outerHTML:'',
      cookies:snapshotCookies(),
      localStorage:snapshotStorage(),
      title:document.title||''
    });
  }catch(_){}
}
window.addEventListener('message',function(ev){
  var msg=ev.data;
  if(!msg||msg.source!=='rpl-studio-devtools')return;
  if(msg.kind==='requestSnapshot'){sendSnapshot();}
  else if(msg.kind==='eval'){
    try{var r=(0,eval)(msg.code);post('evalResult',{ok:true,result:fmt(r)});}
    catch(e){post('evalResult',{ok:false,result:String(e)});}
    sendSnapshot();
  }else if(msg.kind==='setCookie'){
    document.cookie=encodeURIComponent(msg.key)+'='+encodeURIComponent(msg.value)+'; path=/';
    sendSnapshot();
  }else if(msg.kind==='deleteCookie'){
    document.cookie=encodeURIComponent(msg.key)+'=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    sendSnapshot();
  }else if(msg.kind==='setStorage'){
    try{localStorage.setItem(msg.key,msg.value);}catch(_){}
    sendSnapshot();
  }else if(msg.kind==='deleteStorage'){
    try{localStorage.removeItem(msg.key);}catch(_){}
    sendSnapshot();
  }
});
if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',sendSnapshot);}else{sendSnapshot();}
})();</script>"#;

enum RunningBackend {
    Static {
        shutdown_tx: Option<oneshot::Sender<()>>,
    },
    #[cfg(not(feature = "playstore"))]
    Php {
        child: std::process::Child,
        proxy_shutdown_tx: Option<oneshot::Sender<()>>,
    },
}

impl Drop for RunningBackend {
    fn drop(&mut self) {
        match self {
            RunningBackend::Static { shutdown_tx } => {
                if let Some(tx) = shutdown_tx.take() {
                    let _ = tx.send(());
                }
            }
            #[cfg(not(feature = "playstore"))]
            RunningBackend::Php {
                child,
                proxy_shutdown_tx,
            } => {
                if let Some(tx) = proxy_shutdown_tx.take() {
                    let _ = tx.send(());
                }
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

struct ActiveServer {
    kind: String,
    port: u16,
    root_path: String,
    local_url: String,
    network_url: String,
    backend: RunningBackend,
}

pub struct LocalServerState {
    active: Mutex<Option<ActiveServer>>,
}

impl Default for LocalServerState {
    fn default() -> Self {
        Self::new()
    }
}

impl LocalServerState {
    pub fn new() -> Self {
        Self {
            active: Mutex::new(None),
        }
    }

    pub fn status(&self) -> AppResult<LocalServerStatus> {
        let mut guard = self
            .active
            .lock()
            .map_err(|_| AppError::Internal("Server state lock poisoned".into()))?;

        #[cfg(not(feature = "playstore"))]
        if let Some(active) = guard.as_mut() {
            if let RunningBackend::Php { ref mut child, .. } = active.backend {
                if let Ok(Some(_)) = child.try_wait() {
                    // PHP child exited unexpectedly; clean up proxy and report stopped.
                    guard.take();
                }
            }
        }

        match guard.as_ref() {
            Some(s) => Ok(LocalServerStatus {
                is_running: true,
                kind: Some(s.kind.clone()),
                port: Some(s.port),
                local_url: Some(s.local_url.clone()),
                network_url: Some(s.network_url.clone()),
                root_path: Some(s.root_path.clone()),
            }),
            None => Ok(LocalServerStatus {
                is_running: false,
                kind: None,
                port: None,
                local_url: None,
                network_url: None,
                root_path: None,
            }),
        }
    }

    pub fn stop(&self) -> AppResult<LocalServerStatus> {
        let mut guard = self
            .active
            .lock()
            .map_err(|_| AppError::Internal("Server state lock poisoned".into()))?;
        if let Some(active) = guard.take() {
            // Drop impl on RunningBackend signals shutdown_tx and kills + reaps PHP child
            drop(active);
        }
        Ok(LocalServerStatus {
            is_running: false,
            kind: None,
            port: None,
            local_url: None,
            network_url: None,
            root_path: None,
        })
    }

    pub async fn start_static(
        &self,
        req: &StartStaticServerRequest,
    ) -> AppResult<LocalServerStatus> {
        self.stop()?;

        let root = PathBuf::from(&req.root_path);
        if !root.is_dir() {
            return Err(AppError::InvalidInput(format!(
                "Folder proyek tidak ditemukan: {}",
                req.root_path
            )));
        }

        let listener = match TcpListener::bind(("0.0.0.0", req.port)).await {
            Ok(l) => l,
            Err(_) => TcpListener::bind(("0.0.0.0", 0))
                .await
                .map_err(|e| AppError::ExecutionFailed(format!("Gagal membuka port server: {e}")))?,
        };
        let port = listener.local_addr()?.port();
        let (shutdown_tx, mut shutdown_rx) = oneshot::channel::<()>();
        let root_clone = root.clone();

        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = &mut shutdown_rx => break,
                    accept_res = listener.accept() => {
                        match accept_res {
                            Ok((stream, _)) => {
                                let dir = root_clone.clone();
                                tokio::spawn(async move {
                                    let _ = handle_http_connection(stream, &dir).await;
                                });
                            }
                            Err(_) => break,
                        }
                    }
                }
            }
        });

        let lan_ip = detect_local_ip();
        // Always use 127.0.0.1 instead of localhost to avoid Windows IPv6 (::1) resolution stalls
        let local_url = format!("http://127.0.0.1:{port}");
        let network_url = format!("http://{lan_ip}:{port}");

        let mut guard = self
            .active
            .lock()
            .map_err(|_| AppError::Internal("Server state lock poisoned".into()))?;
        *guard = Some(ActiveServer {
            kind: "static".to_string(),
            port,
            root_path: req.root_path.clone(),
            local_url: local_url.clone(),
            network_url: network_url.clone(),
            backend: RunningBackend::Static {
                shutdown_tx: Some(shutdown_tx),
            },
        });

        Ok(LocalServerStatus {
            is_running: true,
            kind: Some("static".to_string()),
            port: Some(port),
            local_url: Some(local_url),
            network_url: Some(network_url),
            root_path: Some(req.root_path.clone()),
        })
    }

    pub async fn start_php(
        &self,
        app_data_dir: &Path,
        req: &StartPhpServerRequest,
    ) -> AppResult<LocalServerStatus> {
        #[cfg(feature = "playstore")]
        {
            let _ = (app_data_dir, req);
            return Err(AppError::NotSupported(
                "PHP built-in server tidak tersedia pada edisi Google Play Store.".into(),
            ));
        }

        #[cfg(not(feature = "playstore"))]
        {
            self.stop()?;

            let root = PathBuf::from(&req.root_path);
            if !root.is_dir() {
                return Err(AppError::InvalidInput(format!(
                    "Folder proyek tidak ditemukan: {}",
                    req.root_path
                )));
            }

            ensure_wordpress_compat_plugin(&root);

            let php_exe = match &req.php_path {
                Some(p) if !p.trim().is_empty() => p.clone(),
                _ => {
                    let installed =
                        runtime_service::list_installed_for_language(app_data_dir, "php")?;
                    installed
                        .options
                        .first()
                        .map(|o| o.exe_path.clone())
                        .ok_or_else(|| {
                            AppError::InvalidInput(
                                "Runtime PHP belum terpasang. Silakan unduh melalui Pengelola Runtime."
                                    .to_string(),
                            )
                        })?
                }
            };

            // Bind public proxy listener first (preferred port or fallback ephemeral)
            let public_listener = match TcpListener::bind(("0.0.0.0", req.port)).await {
                Ok(l) => l,
                Err(_) => TcpListener::bind(("0.0.0.0", 0))
                    .await
                    .map_err(|e| AppError::ExecutionFailed(format!("Gagal membuka port server: {e}")))?,
            };
            let public_port = public_listener.local_addr()?.port();

            // Pick an internal loopback port for PHP built-in server
            let internal_php_port = find_available_port(0)?;
            let php_bind = format!("127.0.0.1:{internal_php_port}");

            let (php_program, php_prefix_args, php_ld_path) =
                runtime_service::prepare_runtime_command_parts(Path::new(&php_exe));
            let mut cmd = std::process::Command::new(&php_program);
            for arg in &php_prefix_args {
                cmd.arg(arg);
            }
            if let Some(ld) = &php_ld_path {
                cmd.env("LD_LIBRARY_PATH", ld);
            }
            cmd.args([
                "-d",
                "opcache.enable=0",
                "-d",
                "opcache.enable_cli=0",
                "-d",
                "error_reporting=22527",
                "-S",
                &php_bind,
                "-t",
                &req.root_path,
            ])
            .env("TMPDIR", std::env::temp_dir())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());

            #[cfg(target_os = "windows")]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(CREATE_NO_WINDOW);
            }

            let mut child = cmd
                .spawn()
                .map_err(|e| AppError::ExecutionFailed(format!("Gagal menjalankan PHP server: {e}")))?;

            // Wait until PHP is actually accepting TCP connections (prevents Windows ERR_CONNECTION_REFUSED)
            if !wait_for_port_ready(internal_php_port, PHP_READY_TIMEOUT_MS).await {
                let _ = child.kill();
                let _ = child.wait();
                return Err(AppError::ExecutionFailed(
                    "PHP server tidak merespons dalam 3 detik. Pastikan runtime PHP berfungsi dengan benar."
                        .to_string(),
                ));
            }

            // Start async reverse proxy that strips X-Frame-Options/frame-ancestors & injects DevTools bridge
            let (proxy_shutdown_tx, mut proxy_shutdown_rx) = oneshot::channel::<()>();
            let client = reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(30))
                .build()
                .map_err(|e| AppError::Internal(format!("Gagal membuat proxy client: {e}")))?;

            tokio::spawn(async move {
                loop {
                    tokio::select! {
                        _ = &mut proxy_shutdown_rx => break,
                        accept_res = public_listener.accept() => {
                            match accept_res {
                                Ok((stream, _)) => {
                                    let c = client.clone();
                                    tokio::spawn(async move {
                                        let _ = handle_php_proxy_connection(
                                            stream,
                                            internal_php_port,
                                            public_port,
                                            &c,
                                        )
                                        .await;
                                    });
                                }
                                Err(_) => break,
                            }
                        }
                    }
                }
            });

            let lan_ip = detect_local_ip();
            let local_url = format!("http://127.0.0.1:{public_port}");
            let network_url = format!("http://{lan_ip}:{public_port}");

            let mut guard = self
                .active
                .lock()
                .map_err(|_| AppError::Internal("Server state lock poisoned".into()))?;
            *guard = Some(ActiveServer {
                kind: "php".to_string(),
                port: public_port,
                root_path: req.root_path.clone(),
                local_url: local_url.clone(),
                network_url: network_url.clone(),
                backend: RunningBackend::Php {
                    child,
                    proxy_shutdown_tx: Some(proxy_shutdown_tx),
                },
            });

            Ok(LocalServerStatus {
                is_running: true,
                kind: Some("php".to_string()),
                port: Some(public_port),
                local_url: Some(local_url),
                network_url: Some(network_url),
                root_path: Some(req.root_path.clone()),
            })
        }
    }
}

pub async fn wait_for_port_ready(port: u16, timeout_ms: u64) -> bool {
    let deadline = Instant::now() + Duration::from_millis(timeout_ms);
    while Instant::now() < deadline {
        if TcpStream::connect(("127.0.0.1", port)).await.is_ok() {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    false
}

/// Filters out frame-blocking headers (`X-Frame-Options` and CSP `frame-ancestors`)
/// so WordPress admin, Laravel, and CodeIgniter render cleanly inside RPL Browser.
pub fn strip_frame_blocking_headers(
    headers: &[(String, String)],
) -> Vec<(String, String)> {
    let mut out = Vec::with_capacity(headers.len());
    for (k, v) in headers {
        let lower = k.to_lowercase();
        if lower == "x-frame-options"
            || lower == "content-length"
            || lower == "transfer-encoding"
            || lower == "connection"
            || lower == "content-encoding"
        {
            continue;
        }
        if lower == "content-security-policy" {
            let filtered: Vec<&str> = v
                .split(';')
                .map(|part| part.trim())
                .filter(|part| !part.is_empty() && !part.to_lowercase().starts_with("frame-ancestors"))
                .collect();
            if !filtered.is_empty() {
                out.push((k.clone(), filtered.join("; ")));
            }
            continue;
        }
        out.push((k.clone(), v.clone()));
    }
    out
}

pub fn ensure_wordpress_compat_plugin(root: &Path) -> bool {
    if !root.join("wp-config.php").is_file() && !root.join("wp-config-sample.php").is_file() {
        return false;
    }
    let mu_dir = root.join("wp-content").join("mu-plugins");
    if fs::create_dir_all(&mu_dir).is_err() {
        return false;
    }
    fs::write(mu_dir.join("rpl_studio_compat.php"), WORDPRESS_COMPAT_MU_PLUGIN).is_ok()
}

pub fn detect_project_type(root_path: &str) -> DetectProjectTypeResponse {
    let root = Path::new(root_path);
    if !root.is_dir() {
        return DetectProjectTypeResponse {
            project_type: "none".to_string(),
        };
    }

    let is_php_web = [
        "wp-config.php",
        "wp-config-sample.php",
        "artisan",
        "spark",
        "index.php",
    ]
    .iter()
    .any(|name| root.join(name).is_file());

    if is_php_web {
        return DetectProjectTypeResponse {
            project_type: "php-web".to_string(),
        };
    }

    if root.join("index.html").is_file() || root.join("index.htm").is_file() {
        return DetectProjectTypeResponse {
            project_type: "static-html".to_string(),
        };
    }

    DetectProjectTypeResponse {
        project_type: "none".to_string(),
    }
}

#[cfg(not(feature = "playstore"))]
fn find_available_port(preferred: u16) -> AppResult<u16> {
    if preferred != 0 {
        if let Ok(listener) = StdTcpListener::bind(("127.0.0.1", preferred)) {
            return Ok(listener.local_addr()?.port());
        }
    }
    let listener = StdTcpListener::bind(("127.0.0.1", 0))?;
    Ok(listener.local_addr()?.port())
}

fn detect_local_ip() -> String {
    if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
        if sock.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = sock.local_addr() {
                return addr.ip().to_string();
            }
        }
    }
    "127.0.0.1".to_string()
}

#[cfg(not(feature = "playstore"))]
enum RawHttpRead {
    Empty,
    PayloadTooLarge,
    Request {
        header_text: String,
        body: Vec<u8>,
    },
}

#[cfg(not(feature = "playstore"))]
fn decode_chunked_body(raw: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut pos = 0;
    loop {
        let crlf_rel = raw[pos..].windows(2).position(|w| w == b"\r\n")?;
        let size_line = std::str::from_utf8(&raw[pos..pos + crlf_rel]).ok()?;
        let size_hex = size_line.split(';').next().unwrap_or("").trim();
        let chunk_size = usize::from_str_radix(size_hex, 16).ok()?;
        pos += crlf_rel + 2;
        if chunk_size == 0 {
            // Expect final CRLF (or trailers ending in CRLFCRLF)
            if raw[pos..].starts_with(b"\r\n") || raw[pos..].windows(4).any(|w| w == b"\r\n\r\n") {
                return Some(out);
            }
            return None;
        }
        if pos + chunk_size + 2 > raw.len() {
            return None;
        }
        out.extend_from_slice(&raw[pos..pos + chunk_size]);
        pos += chunk_size + 2;
        if out.len() > MAX_HTTP_BODY_BYTES {
            return Some(out);
        }
    }
}

#[cfg(not(feature = "playstore"))]
async fn read_raw_http_request(stream: &mut TcpStream) -> std::io::Result<RawHttpRead> {
    let mut data = Vec::new();
    let mut chunk = [0u8; 8192];
    let mut header_end: Option<usize> = None;
    let mut content_length: usize = 0;
    let mut is_chunked = false;
    let mut sent_continue = false;

    loop {
        let read_res = tokio::time::timeout(
            Duration::from_secs(CONNECTION_READ_TIMEOUT_SECS),
            stream.read(&mut chunk),
        )
        .await;

        let n = match read_res {
            Ok(Ok(0)) => break,
            Ok(Ok(n)) => n,
            _ => break,
        };
        data.extend_from_slice(&chunk[..n]);

        if header_end.is_none() {
            if let Some(pos) = data.windows(4).position(|w| w == b"\r\n\r\n") {
                header_end = Some(pos + 4);
                let header_str = String::from_utf8_lossy(&data[..pos]);
                let mut wants_continue = false;
                for line in header_str.lines().skip(1) {
                    if let Some((k, v)) = line.split_once(':') {
                        let key = k.trim();
                        let val = v.trim();
                        if key.eq_ignore_ascii_case("content-length") {
                            content_length = val.parse::<usize>().unwrap_or(0);
                        } else if key.eq_ignore_ascii_case("transfer-encoding")
                            && val.to_ascii_lowercase().contains("chunked")
                        {
                            is_chunked = true;
                        } else if key.eq_ignore_ascii_case("expect")
                            && val.to_ascii_lowercase().contains("100-continue")
                        {
                            wants_continue = true;
                        }
                    }
                }
                if content_length > MAX_HTTP_BODY_BYTES {
                    return Ok(RawHttpRead::PayloadTooLarge);
                }
                if wants_continue && !sent_continue {
                    sent_continue = true;
                    let _ = stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").await;
                    let _ = stream.flush().await;
                }
            }
        }

        if let Some(end) = header_end {
            if is_chunked {
                if data.len() - end > MAX_HTTP_BODY_BYTES + 65536 {
                    return Ok(RawHttpRead::PayloadTooLarge);
                }
                if decode_chunked_body(&data[end..]).is_some() {
                    break;
                }
            } else if data.len() >= end + content_length {
                break;
            }
        } else if data.len() >= 65536 {
            break;
        }
    }

    if data.is_empty() {
        return Ok(RawHttpRead::Empty);
    }
    let Some(end) = header_end else {
        return Ok(RawHttpRead::Empty);
    };
    let header_text = String::from_utf8_lossy(&data[..end - 4]).into_owned();
    let body = if is_chunked {
        match decode_chunked_body(&data[end..]) {
            Some(decoded) if decoded.len() <= MAX_HTTP_BODY_BYTES => decoded,
            Some(_) => return Ok(RawHttpRead::PayloadTooLarge),
            None => Vec::new(),
        }
    } else {
        let take = content_length.min(data.len().saturating_sub(end));
        data[end..end + take].to_vec()
    };
    Ok(RawHttpRead::Request { header_text, body })
}

#[cfg(not(feature = "playstore"))]
async fn handle_php_proxy_connection(
    mut stream: TcpStream,
    php_port: u16,
    public_port: u16,
    client: &reqwest::Client,
) -> std::io::Result<()> {
    let (header_text, body_bytes) = match read_raw_http_request(&mut stream).await? {
        RawHttpRead::Empty => return Ok(()),
        RawHttpRead::PayloadTooLarge => {
            return write_http_response(
                &mut stream,
                413,
                "Payload Too Large",
                "text/plain; charset=utf-8",
                b"413 Payload Too Large (max 16 MB)",
                false,
            )
            .await;
        }
        RawHttpRead::Request { header_text, body } => (header_text, body),
    };

    let mut lines = header_text.lines();
    let first_line = lines.next().unwrap_or("");
    let mut parts = first_line.split_whitespace();
    let method_str = parts.next().unwrap_or("GET");
    let target = parts.next().unwrap_or("/");

    let method = reqwest::Method::from_bytes(method_str.as_bytes()).unwrap_or(reqwest::Method::GET);
    let url = format!("http://127.0.0.1:{php_port}{target}");
    let mut incoming_host: Option<String> = None;

    let mut req_builder = client.request(method, &url);
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim();
            let val = v.trim();
            if key.eq_ignore_ascii_case("host") {
                incoming_host = Some(val.to_string());
            }
            if key.eq_ignore_ascii_case("accept-encoding")
                || key.eq_ignore_ascii_case("connection")
                || key.eq_ignore_ascii_case("transfer-encoding")
                || key.eq_ignore_ascii_case("content-length")
                || key.eq_ignore_ascii_case("expect")
            {
                continue;
            }
            req_builder = req_builder.header(key, val);
        }
    }
    // Always request uncompressed upstream responses so HTML DevTools injection & header
    // stripping never return raw gzip bytes to the browser.
    req_builder = req_builder.header("Accept-Encoding", "identity");
    if !body_bytes.is_empty() {
        req_builder = req_builder.body(body_bytes);
    }

    let resp = match req_builder.send().await {
        Ok(r) => r,
        Err(err) => {
            let msg = format!("502 Bad Gateway: {err}");
            return write_http_response(
                &mut stream,
                502,
                "Bad Gateway",
                "text/plain; charset=utf-8",
                msg.as_bytes(),
                false,
            )
            .await;
        }
    };

    let status_code = resp.status().as_u16();
    let reason = resp.status().canonical_reason().unwrap_or("OK");
    let public_host = incoming_host.unwrap_or_else(|| format!("127.0.0.1:{public_port}"));
    let internal_prefix_ip = format!("http://127.0.0.1:{php_port}");
    let internal_prefix_lh = format!("http://localhost:{php_port}");
    let public_prefix = format!("http://{public_host}");

    let raw_headers: Vec<(String, String)> = resp
        .headers()
        .iter()
        .filter_map(|(k, v)| {
            v.to_str().ok().map(|val| {
                let name = k.as_str().to_string();
                let mut value = val.to_string();
                if name.eq_ignore_ascii_case("location") {
                    if value.starts_with(&internal_prefix_ip) {
                        value = value.replacen(&internal_prefix_ip, &public_prefix, 1);
                    } else if value.starts_with(&internal_prefix_lh) {
                        value = value.replacen(&internal_prefix_lh, &public_prefix, 1);
                    }
                }
                (name, value)
            })
        })
        .collect();
    let is_html = raw_headers
        .iter()
        .any(|(k, v)| k.eq_ignore_ascii_case("content-type") && v.to_lowercase().contains("text/html"));

    let mut resp_body = resp.bytes().await.map(|b| b.to_vec()).unwrap_or_default();
    if is_html {
        if let Ok(html) = String::from_utf8(resp_body.clone()) {
            resp_body = inject_devtools_bridge(&html).into_bytes();
        }
    }

    let safe_headers = strip_frame_blocking_headers(&raw_headers);
    let has_cache_control = safe_headers
        .iter()
        .any(|(k, _)| k.eq_ignore_ascii_case("cache-control"));
    let mut header_out = format!("HTTP/1.1 {status_code} {reason}\r\n");
    for (k, v) in safe_headers {
        header_out.push_str(&format!("{k}: {v}\r\n"));
    }
    header_out.push_str(&format!("Content-Length: {}\r\n", resp_body.len()));
    if !has_cache_control {
        header_out.push_str("Cache-Control: no-cache, no-store, must-revalidate\r\n");
    }
    header_out.push_str("Connection: close\r\n\r\n");

    stream.write_all(header_out.as_bytes()).await?;
    if method_str != "HEAD" {
        stream.write_all(&resp_body).await?;
    }
    stream.flush().await
}

fn parse_byte_range(header_val: &str, total_len: u64) -> Option<(u64, u64)> {
    if total_len == 0 {
        return None;
    }
    let spec = header_val.trim().strip_prefix("bytes=")?;
    let first = spec.split(',').next()?.trim();
    let (start_s, end_s) = first.split_once('-')?;
    if start_s.is_empty() {
        let suffix: u64 = end_s.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = total_len.saturating_sub(suffix);
        return Some((start, total_len - 1));
    }
    let start: u64 = start_s.parse().ok()?;
    if start >= total_len {
        return None;
    }
    let end = if end_s.is_empty() {
        total_len - 1
    } else {
        end_s.parse::<u64>().ok()?.min(total_len - 1)
    };
    if start > end {
        return None;
    }
    Some((start, end))
}

async fn handle_http_connection(mut stream: TcpStream, root: &Path) -> std::io::Result<()> {
    let mut buf = [0u8; 8192];
    let n = match tokio::time::timeout(
        Duration::from_secs(CONNECTION_READ_TIMEOUT_SECS),
        stream.read(&mut buf),
    )
    .await
    {
        Ok(Ok(n)) if n > 0 => n,
        _ => return Ok(()),
    };

    let req_text = String::from_utf8_lossy(&buf[..n]);
    let mut lines = req_text.lines();
    let first_line = lines.next().unwrap_or("");
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_target = parts.next().unwrap_or("/");

    let mut range_header: Option<String> = None;
    for line in lines {
        if line.is_empty() {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("range") {
                range_header = Some(v.trim().to_string());
            }
        }
    }

    if method != "GET" && method != "HEAD" {
        return write_http_response(
            &mut stream,
            405,
            "Method Not Allowed",
            "text/plain",
            b"405 Method Not Allowed",
            false,
        )
        .await;
    }

    let path_only = raw_target.split('?').next().unwrap_or("/");
    let decoded = percent_decode(path_only);

    let rel_str = decoded.trim_start_matches('/');
    let rel_path = PathBuf::from(rel_str);

    if rel_path
        .components()
        .any(|c| matches!(c, Component::ParentDir | Component::RootDir | Component::Prefix(_)))
    {
        return write_http_response(
            &mut stream,
            403,
            "Forbidden",
            "text/plain",
            b"403 Forbidden",
            false,
        )
        .await;
    }

    let mut target_file = if rel_str.is_empty() {
        root.to_path_buf()
    } else {
        root.join(&rel_path)
    };
    if target_file.is_dir() {
        let html_idx = target_file.join("index.html");
        let htm_idx = target_file.join("index.htm");
        target_file = if html_idx.is_file() {
            html_idx
        } else if htm_idx.is_file() {
            htm_idx
        } else {
            html_idx
        };
    }

    if !target_file.is_file() {
        return write_http_response(
            &mut stream,
            404,
            "Not Found",
            "text/plain; charset=utf-8",
            b"404 Not Found",
            false,
        )
        .await;
    }

    // Prevent symlink escapes outside the served project root
    if let (Ok(canon_root), Ok(canon_target)) = (fs::canonicalize(root), fs::canonicalize(&target_file)) {
        if !canon_target.starts_with(&canon_root) {
            return write_http_response(
                &mut stream,
                403,
                "Forbidden",
                "text/plain",
                b"403 Forbidden",
                false,
            )
            .await;
        }
    }

    let ext = target_file
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();
    let content_type = mime_for_ext(&ext);

    let meta = match tokio::fs::metadata(&target_file).await {
        Ok(m) => m,
        Err(_) => {
            return write_http_response(
                &mut stream,
                500,
                "Internal Server Error",
                "text/plain",
                b"500 Internal Server Error",
                false,
            )
            .await;
        }
    };
    let file_len = meta.len();

    // Support HTTP Range (206 Partial Content) for non-HTML assets (video/audio/media seeking)
    if ext != "html" && ext != "htm" {
        if let Some(ref rh) = range_header {
            if let Some((start, end)) = parse_byte_range(rh, file_len) {
                let slice_len = (end - start + 1) as usize;
                let max_chunk = slice_len.min(32 * 1024 * 1024);
                let actual_end = start + max_chunk as u64 - 1;
                if let Ok(mut file) = tokio::fs::File::open(&target_file).await {
                    use tokio::io::AsyncSeekExt;
                    if file.seek(std::io::SeekFrom::Start(start)).await.is_ok() {
                        let mut slice = vec![0u8; max_chunk];
                        if tokio::io::AsyncReadExt::read_exact(&mut file, &mut slice)
                            .await
                            .is_ok()
                        {
                            let header = format!(
                                "HTTP/1.1 206 Partial Content\r\n\
                                 Content-Type: {content_type}\r\n\
                                 Content-Length: {}\r\n\
                                 Content-Range: bytes {start}-{actual_end}/{file_len}\r\n\
                                 Accept-Ranges: bytes\r\n\
                                 Access-Control-Allow-Origin: *\r\n\
                                 Connection: close\r\n\r\n",
                                slice.len()
                            );
                            stream.write_all(header.as_bytes()).await?;
                            if method != "HEAD" {
                                stream.write_all(&slice).await?;
                            }
                            return stream.flush().await;
                        }
                    }
                }
            }
        }
    }

    if file_len > 128 * 1024 * 1024 {
        return write_http_response(
            &mut stream,
            413,
            "Payload Too Large",
            "text/plain; charset=utf-8",
            b"413 File exceeds 128 MB static server limit",
            false,
        )
        .await;
    }

    let mut body = match tokio::fs::read(&target_file).await {
        Ok(b) => b,
        Err(_) => {
            return write_http_response(
                &mut stream,
                500,
                "Internal Server Error",
                "text/plain",
                b"500 Internal Server Error",
                false,
            )
            .await;
        }
    };

    // Inject DevTools bridge into served HTML pages so live Elements/Console/Network/Application work
    if ext == "html" || ext == "htm" {
        if let Ok(html) = String::from_utf8(body.clone()) {
            let injected = inject_devtools_bridge(&html);
            body = injected.into_bytes();
        }
    }

    write_http_response(&mut stream, 200, "OK", content_type, &body, method == "HEAD").await
}

fn rfind_ascii_case_insensitive(haystack: &str, needle: &str) -> Option<usize> {
    let h = haystack.as_bytes();
    let n = needle.as_bytes();
    if n.is_empty() || h.len() < n.len() {
        return None;
    }
    (0..=h.len() - n.len())
        .rev()
        .find(|&i| h[i..i + n.len()].eq_ignore_ascii_case(n))
}

fn inject_devtools_bridge(html: &str) -> String {
    if let Some(pos) = rfind_ascii_case_insensitive(html, "</body>") {
        let mut out = String::with_capacity(html.len() + DEVTOOLS_BRIDGE_SCRIPT.len());
        out.push_str(&html[..pos]);
        out.push_str(DEVTOOLS_BRIDGE_SCRIPT);
        out.push_str(&html[pos..]);
        out
    } else {
        format!("{html}{DEVTOOLS_BRIDGE_SCRIPT}")
    }
}

async fn write_http_response(
    stream: &mut TcpStream,
    status: u16,
    reason: &str,
    content_type: &str,
    body: &[u8],
    head_only: bool,
) -> std::io::Result<()> {
    let header = format!(
        "HTTP/1.1 {status} {reason}\r\n\
         Content-Type: {content_type}\r\n\
         Content-Length: {}\r\n\
         Accept-Ranges: bytes\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Cache-Control: no-cache, no-store, must-revalidate\r\n\
         Connection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(header.as_bytes()).await?;
    if !head_only {
        stream.write_all(body).await?;
    }
    stream.flush().await
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn mime_for_ext(ext: &str) -> &'static str {
    match ext {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "json" | "map" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "m4a" => "audio/mp4",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "wasm" => "application/wasm",
        "pdf" => "application/pdf",
        "csv" => "text/csv; charset=utf-8",
        "xml" => "application/xml; charset=utf-8",
        "txt" | "md" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("rpl_srv_test_{label}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn static_server_uses_ipv4_127_url_serves_html_and_blocks_traversal() {
        let root = make_temp_dir("static");
        fs::write(root.join("index.html"), "<html><body><h1>Halo</h1></body></html>").unwrap();

        let state = LocalServerState::new();
        tauri::async_runtime::block_on(async {
            let status = state
                .start_static(&StartStaticServerRequest {
                    root_path: root.to_string_lossy().to_string(),
                    port: 0,
                })
                .await
                .unwrap();
            assert!(status.is_running);
            let port = status.port.unwrap();
            assert_eq!(status.local_url.as_deref(), Some(format!("http://127.0.0.1:{port}").as_str()));
            assert!(wait_for_port_ready(port, 1000).await);

            let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
            stream
                .write_all(b"GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
                .await
                .unwrap();
            let mut resp = String::new();
            stream.read_to_string(&mut resp).await.unwrap();
            assert!(resp.starts_with("HTTP/1.1 200 OK"));
            assert!(resp.contains("Access-Control-Allow-Origin: *"));
            assert!(resp.contains("<h1>Halo</h1>"));
            assert!(resp.contains("data-rpl-devtools=\"1\""));

            let mut stream2 = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
            stream2
                .write_all(b"GET /../secret.txt HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
                .await
                .unwrap();
            let mut resp2 = String::new();
            stream2.read_to_string(&mut resp2).await.unwrap();
            assert!(resp2.starts_with("HTTP/1.1 403 Forbidden"));

            let stopped = state.stop().unwrap();
            assert!(!stopped.is_running);
        });

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn strip_frame_blocking_headers_removes_xfo_and_csp_frame_ancestors() {
        let headers = vec![
            ("Content-Type".into(), "text/html".into()),
            ("X-Frame-Options".into(), "SAMEORIGIN".into()),
            (
                "Content-Security-Policy".into(),
                "default-src 'self'; frame-ancestors 'none'; img-src *".into(),
            ),
            ("Set-Cookie".into(), "sid=123; Path=/".into()),
        ];

        let cleaned = strip_frame_blocking_headers(&headers);
        assert!(!cleaned.iter().any(|(k, _)| k.eq_ignore_ascii_case("x-frame-options")));
        let csp = cleaned
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case("content-security-policy"))
            .map(|(_, v)| v.as_str())
            .unwrap();
        assert!(!csp.contains("frame-ancestors"));
        assert!(csp.contains("default-src 'self'"));
        assert!(cleaned.iter().any(|(k, _)| k == "Set-Cookie"));
    }

    #[test]
    fn wordpress_compat_plugin_and_project_type_detection() {
        let root = make_temp_dir("wp");
        fs::write(root.join("wp-config.php"), "<?php").unwrap();

        assert_eq!(detect_project_type(&root.to_string_lossy()).project_type, "php-web");
        assert!(ensure_wordpress_compat_plugin(&root));
        assert!(root.join("wp-content/mu-plugins/rpl_studio_compat.php").is_file());

        let html_root = make_temp_dir("html");
        fs::write(html_root.join("index.html"), "<h1>Hi</h1>").unwrap();
        assert_eq!(
            detect_project_type(&html_root.to_string_lossy()).project_type,
            "static-html"
        );

        let _ = fs::remove_dir_all(root);
        let _ = fs::remove_dir_all(html_root);
    }

    #[test]
    fn inject_devtools_bridge_handles_non_ascii_utf8_html_without_panic() {
        // Turkish dotted 'İ' expands from 2 to 3 bytes when lowercased;
        // ASCII byte scanning must find </body> safely without corrupting UTF-8.
        let html = "<html><body><h1>İstanbul İZMİR 🚀</h1></BODY></html>";
        let injected = inject_devtools_bridge(html);
        assert!(injected.contains("<h1>İstanbul İZMİR 🚀</h1>"));
        assert!(injected.contains("data-rpl-devtools=\"1\""));
        assert!(injected.ends_with("</BODY></html>"));
    }
}
