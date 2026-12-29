use std::path::{Path, PathBuf};
#[cfg(all(desktop, not(feature = "playstore")))]
use std::fs::{self, File};
#[cfg(all(desktop, not(feature = "playstore")))]
use std::io::Write;
#[cfg(all(desktop, not(feature = "playstore")))]
use std::time::Duration;

use serde::Serialize;
#[cfg(all(desktop, not(feature = "playstore")))]
use tauri::{AppHandle, Emitter, Manager};

use crate::core::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineTunnelInfo {
    pub online_code: String,
    pub public_url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelStatusEvent {
    pub stage: String,
    pub message: String,
}

/// Validates a `trycloudflare.com` subdomain slug (strict lowercase alphanumeric + hyphens).
fn is_valid_cf_slug(slug: &str) -> bool {
    let bytes = slug.as_bytes();
    if bytes.len() < 3 || bytes.len() > 120 {
        return false;
    }
    if !bytes[0].is_ascii_alphanumeric() || !bytes[bytes.len() - 1].is_ascii_alphanumeric() {
        return false;
    }
    bytes
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
}

/// Parses an online Cloudflare Quick Tunnel room code or URL into
/// `(canonical_code, wss_url)`, e.g. `("CF-amber-fox-1234", "wss://amber-fox-1234.trycloudflare.com")`.
///
/// Returns `None` for normal LAN room codes (e.g. `60N1H-K7N41` or custom LAN room names).
pub fn parse_online_room_code(raw: &str) -> Option<(String, String)> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    let lower = trimmed.to_ascii_lowercase();

    // Format 1: CF-<slug>
    if let Some(rest) = lower.strip_prefix("cf-") {
        let slug = rest.trim().trim_end_matches('/');
        if is_valid_cf_slug(slug) {
            return Some((
                format!("CF-{slug}"),
                format!("wss://{slug}.trycloudflare.com"),
            ));
        }
        return None;
    }

    // Format 2: https://<slug>.trycloudflare.com[/...] or wss://... or bare host
    let host_part = lower
        .strip_prefix("https://")
        .or_else(|| lower.strip_prefix("http://"))
        .or_else(|| lower.strip_prefix("wss://"))
        .or_else(|| lower.strip_prefix("ws://"))
        .unwrap_or(&lower);

    let host_only = host_part.split('/').next().unwrap_or("");
    let slug = host_only.strip_suffix(".trycloudflare.com")?;
    if !is_valid_cf_slug(slug) {
        return None;
    }

    Some((
        format!("CF-{slug}"),
        format!("wss://{slug}.trycloudflare.com"),
    ))
}

/// Extracts `https://<slug>.trycloudflare.com` from a `cloudflared` log line.
pub fn extract_trycloudflare_url(line: &str) -> Option<String> {
    let idx = line.find("https://")?;
    let rest = &line[idx..];
    let token: String = rest
        .chars()
        .take_while(|c| !c.is_whitespace() && *c != '|' && *c != '"' && *c != '\'')
        .collect();
    let trimmed = token.trim_end_matches('/');
    let host = trimmed.strip_prefix("https://")?;
    let slug = host.strip_suffix(".trycloudflare.com")?;
    if is_valid_cf_slug(slug) {
        Some(format!("https://{slug}.trycloudflare.com"))
    } else {
        None
    }
}

#[cfg(all(desktop, not(feature = "playstore")))]
fn emit_tunnel_status(app: &AppHandle, stage: &str, message: impl Into<String>) {
    let _ = app.emit(
        "classroom:tunnel-status",
        TunnelStatusEvent {
            stage: stage.to_string(),
            message: message.into(),
        },
    );
}

#[cfg(all(desktop, not(feature = "playstore")))]
fn cloudflared_asset_info() -> AppResult<(&'static str, bool)> {
    // Returns (GitHub release asset filename, is_tgz_archive)
    if cfg!(target_os = "macos") {
        if cfg!(target_arch = "aarch64") {
            Ok(("cloudflared-darwin-arm64.tgz", true))
        } else {
            Ok(("cloudflared-darwin-amd64.tgz", true))
        }
    } else if cfg!(target_os = "windows") {
        Ok(("cloudflared-windows-amd64.exe", false))
    } else if cfg!(target_os = "linux") {
        if cfg!(target_arch = "aarch64") {
            Ok(("cloudflared-linux-arm64", false))
        } else {
            Ok(("cloudflared-linux-amd64", false))
        }
    } else {
        Err(AppError::NotSupported(
            "Host Cloudflare Quick Tunnel belum tersedia untuk platform ini.".into(),
        ))
    }
}

#[cfg(all(desktop, not(feature = "playstore")))]
fn managed_cloudflared_path(app: &AppHandle) -> AppResult<PathBuf> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::Internal(format!("Gagal membaca folder data aplikasi: {e}")))?;
    let bin_name = if cfg!(target_os = "windows") {
        "cloudflared.exe"
    } else {
        "cloudflared"
    };
    Ok(base.join("bin").join(bin_name))
}

#[cfg(all(desktop, not(feature = "playstore")))]
fn find_existing_cloudflared(app: &AppHandle) -> Option<PathBuf> {
    if let Ok(managed) = managed_cloudflared_path(app) {
        if managed.is_file() {
            return Some(managed);
        }
    }

    let bin_name = if cfg!(target_os = "windows") {
        "cloudflared.exe"
    } else {
        "cloudflared"
    };

    #[cfg(not(target_os = "windows"))]
    {
        for p in [
            "/opt/homebrew/bin/cloudflared",
            "/usr/local/bin/cloudflared",
            "/usr/bin/cloudflared",
        ] {
            let path = PathBuf::from(p);
            if path.is_file() {
                return Some(path);
            }
        }
    }

    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join(bin_name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    None
}

#[cfg(all(desktop, not(feature = "playstore")))]
async fn ensure_cloudflared_binary(app: &AppHandle) -> AppResult<PathBuf> {
    if let Some(existing) = find_existing_cloudflared(app) {
        return Ok(existing);
    }

    let (asset_name, is_tgz) = cloudflared_asset_info()?;
    let target_path = managed_cloudflared_path(app)?;
    if let Some(parent) = target_path.parent() {
        fs::create_dir_all(parent)?;
    }

    let url = format!(
        "https://github.com/cloudflare/cloudflared/releases/latest/download/{asset_name}"
    );
    emit_tunnel_status(
        app,
        "downloading",
        "Mengunduh engine Cloudflare Tunnel (sekali saja)...",
    );

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(180))
        .user_agent("RPL-Studio/0.0.2")
        .build()
        .map_err(|e| AppError::ExecutionFailed(format!("Gagal membuat HTTP client: {e}")))?;

    let resp = client.get(&url).send().await.map_err(|e| {
        AppError::ExecutionFailed(format!(
            "Gagal mengunduh Cloudflare Tunnel. Pastikan koneksi internet aktif ({e})."
        ))
    })?;

    if !resp.status().is_success() {
        return Err(AppError::ExecutionFailed(format!(
            "Gagal mengunduh Cloudflare Tunnel (HTTP {}).",
            resp.status().as_u16()
        )));
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| AppError::ExecutionFailed(format!("Unduhan Cloudflare Tunnel terputus: {e}")))?;

    let temp_path = target_path.with_extension("download.tmp");
    let _ = fs::remove_file(&temp_path);

    if is_tgz {
        emit_tunnel_status(app, "downloading", "Mengekstrak Cloudflare Tunnel...");
        let gz = flate2::read::GzDecoder::new(&bytes[..]);
        let mut archive = tar::Archive::new(gz);
        let mut extracted = false;
        for entry_res in archive
            .entries()
            .map_err(|e| AppError::ExecutionFailed(format!("Arsip cloudflared tidak valid: {e}")))?
        {
            let mut entry = entry_res
                .map_err(|e| AppError::ExecutionFailed(format!("Gagal membaca arsip cloudflared: {e}")))?;
            let path = entry
                .path()
                .map_err(|e| AppError::ExecutionFailed(format!("Path arsip tidak valid: {e}")))?;
            let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if file_name == "cloudflared" {
                let mut out = File::create(&temp_path)?;
                std::io::copy(&mut entry, &mut out)?;
                out.flush()?;
                extracted = true;
                break;
            }
        }
        if !extracted {
            let _ = fs::remove_file(&temp_path);
            return Err(AppError::ExecutionFailed(
                "Binary cloudflared tidak ditemukan di dalam arsip.".into(),
            ));
        }
    } else {
        let mut out = File::create(&temp_path)?;
        out.write_all(&bytes)?;
        out.flush()?;
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&temp_path, fs::Permissions::from_mode(0o755))?;
    }

    let _ = fs::remove_file(&target_path);
    fs::rename(&temp_path, &target_path)?;
    Ok(target_path)
}

pub struct CloudflareTunnelHandle {
    pub info: OnlineTunnelInfo,
    #[cfg(all(desktop, not(feature = "playstore")))]
    child: std::sync::Mutex<Option<tokio::process::Child>>,
}

impl CloudflareTunnelHandle {
    pub fn stop(&self) {
        #[cfg(all(desktop, not(feature = "playstore")))]
        if let Ok(mut guard) = self.child.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.start_kill();
            }
        }
    }
}

impl Drop for CloudflareTunnelHandle {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(all(desktop, not(feature = "playstore")))]
pub async fn start_quick_tunnel(
    app: &AppHandle,
    local_ws_port: u16,
) -> AppResult<CloudflareTunnelHandle> {
    use tokio::io::{AsyncBufReadExt, BufReader};

    let bin_path = ensure_cloudflared_binary(app).await?;
    emit_tunnel_status(app, "starting", "Membuka jalur Cloudflare Quick Tunnel...");

    let target_url = format!("http://127.0.0.1:{local_ws_port}");
    let mut cmd = tokio::process::Command::new(&bin_path);
    cmd.args([
        "tunnel",
        "--no-autoupdate",
        "--protocol",
        "http2",
        "--url",
        &target_url,
    ])
    .stdout(std::process::Stdio::piped())
    .stderr(std::process::Stdio::piped())
    .kill_on_drop(true);

    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }

    let mut child = cmd.spawn().map_err(|e| {
        AppError::ExecutionFailed(format!("Gagal menjalankan cloudflared: {e}"))
    })?;

    let stderr = child.stderr.take().ok_or_else(|| {
        AppError::ExecutionFailed("Gagal membaca output cloudflared.".into())
    })?;
    let stdout = child.stdout.take();

    // Drain stdout in background so buffer never fills up
    if let Some(out) = stdout {
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(out).lines();
            while let Ok(Some(_)) = lines.next_line().await {}
        });
    }

    let (url_tx, mut url_rx) = tokio::sync::oneshot::channel::<String>();
    tauri::async_runtime::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        let mut sender = Some(url_tx);
        while let Ok(Some(line)) = lines.next_line().await {
            if let Some(url) = extract_trycloudflare_url(&line) {
                if let Some(tx) = sender.take() {
                    let _ = tx.send(url);
                }
            }
        }
    });

    let public_url = match tokio::time::timeout(Duration::from_secs(25), &mut url_rx).await {
        Ok(Ok(url)) => url,
        _ => {
            let _ = child.start_kill();
            let _ = child.wait().await;
            emit_tunnel_status(app, "error", "Gagal mendapatkan alamat Cloudflare Tunnel.");
            return Err(AppError::ExecutionFailed(
                "Timeout saat membuka Cloudflare Quick Tunnel (25 detik). Periksa koneksi internet Anda."
                    .into(),
            ));
        }
    };

    let (online_code, _) = parse_online_room_code(&public_url).ok_or_else(|| {
        let _ = child.start_kill();
        AppError::ExecutionFailed(format!("URL tunnel tidak valid: {public_url}"))
    })?;

    emit_tunnel_status(app, "ready", format!("Room online aktif: {online_code}"));

    Ok(CloudflareTunnelHandle {
        info: OnlineTunnelInfo {
            online_code,
            public_url,
        },
        child: std::sync::Mutex::new(Some(child)),
    })
}

#[cfg(not(all(desktop, not(feature = "playstore"))))]
pub async fn start_quick_tunnel(
    _app: &tauri::AppHandle,
    _local_ws_port: u16,
) -> AppResult<CloudflareTunnelHandle> {
    Err(AppError::NotSupported(
        "Host Online (Cloudflare Quick Tunnel) saat ini tersedia di versi Desktop. Perangkat mobile tetap dapat bergabung ke Room Online dengan kode CF-...".into(),
    ))
}

#[allow(dead_code)]
fn _keep_path_import(_: &Path) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_online_cf_codes_and_urls_and_ignores_lan_codes() {
        assert_eq!(
            parse_online_room_code("CF-solar-tiger-river-lake"),
            Some((
                "CF-solar-tiger-river-lake".into(),
                "wss://solar-tiger-river-lake.trycloudflare.com".into()
            ))
        );
        assert_eq!(
            parse_online_room_code("  https://Bright-Moon-42.trycloudflare.com/ "),
            Some((
                "CF-bright-moon-42".into(),
                "wss://bright-moon-42.trycloudflare.com".into()
            ))
        );
        assert_eq!(
            parse_online_room_code("wss://ocean-breeze.trycloudflare.com"),
            Some((
                "CF-ocean-breeze".into(),
                "wss://ocean-breeze.trycloudflare.com".into()
            ))
        );
        // Normal LAN codes must return None so LAN decoder handles them
        assert_eq!(parse_online_room_code("60N1H-K7N41"), None);
        assert_eq!(parse_online_room_code("KELAS-11-RPL"), None);
        // Reject arbitrary non-trycloudflare URLs
        assert_eq!(parse_online_room_code("https://evil.example.com"), None);
        assert_eq!(parse_online_room_code("CF-../bad"), None);
    }

    #[test]
    fn extracts_trycloudflare_url_from_cloudflared_banner_line() {
        let log_line =
            "2026-12-30T00:05:00Z INF |  https://copper-forest-bright-wave.trycloudflare.com  |";
        assert_eq!(
            extract_trycloudflare_url(log_line),
            Some("https://copper-forest-bright-wave.trycloudflare.com".into())
        );
        assert_eq!(extract_trycloudflare_url("INF Starting tunnel"), None);
    }
}
