use std::env;
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

use flate2::read::GzDecoder;
use serde::Deserialize;
use sha2::{Digest, Sha512};
use tar::Archive as TarArchive;
use tauri::{AppHandle, Emitter, Manager};
use zip::ZipArchive;

use crate::core::error::{AppError, AppResult};
use crate::features::antigravity::models::AgyInstallProgressEvent;

const AGY_MANIFEST_BASE: &str =
    "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests";

#[derive(Debug, Deserialize)]
struct AgyReleaseManifest {
    version: String,
    url: String,
    sha512: String,
}

pub fn current_agy_platform() -> &'static str {
    if cfg!(target_os = "macos") {
        if cfg!(target_arch = "aarch64") {
            "darwin_arm64"
        } else {
            "darwin_amd64"
        }
    } else if cfg!(target_os = "windows") {
        if cfg!(target_arch = "aarch64") {
            "windows_arm64"
        } else {
            "windows_amd64"
        }
    } else if cfg!(target_os = "android") {
        if cfg!(target_arch = "aarch64") {
            "android_arm64"
        } else if cfg!(target_arch = "x86_64") {
            "android_amd64"
        } else if cfg!(target_arch = "arm") {
            "android_armv7"
        } else {
            "android_arm64"
        }
    } else if cfg!(target_arch = "aarch64") {
        "linux_arm64"
    } else {
        "linux_amd64"
    }
}

pub fn is_android_platform() -> bool {
    cfg!(target_os = "android")
}

fn agy_binary_filename() -> &'static str {
    if cfg!(target_os = "windows") {
        "agy.exe"
    } else {
        "agy"
    }
}

pub fn managed_agy_dir(app: &AppHandle) -> AppResult<PathBuf> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::Internal(format!("Gagal membaca direktori data aplikasi: {e}")))?;
    Ok(base.join("antigravity").join("bin"))
}

fn is_executable_file(path: &Path) -> bool {
    fs::metadata(path).map(|m| m.is_file()).unwrap_or(false)
}

pub(crate) fn is_agy_archive_entry_name(entry_name: &str, bin_name: &str) -> bool {
    entry_name == bin_name
        || matches!(
            entry_name,
            "agy" | "agy.exe" | "antigravity" | "antigravity.exe"
        )
}

#[cfg(target_os = "android")]
fn find_android_native_lib_agy() -> Option<PathBuf> {
    // 1. Prefer the exact nativeLibraryDir exported by MainActivity.kt via Os.setenv.
    if let Ok(native_dir) = env::var("RPL_ANDROID_NATIVE_LIB_DIR") {
        let trimmed = native_dir.trim();
        if !trimmed.is_empty() {
            let candidate = Path::new(trimmed).join("libagy.so");
            if is_executable_file(&candidate) {
                return Some(candidate);
            }
        }
    }

    // 2. Fallback: discover nativeLibraryDir from /proc/self/maps where SELinux permits execution.
    if let Ok(maps) = fs::read_to_string("/proc/self/maps") {
        for line in maps.lines() {
            if let Some(idx) = line.find('/') {
                let p = Path::new(line[idx..].trim());
                if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                    if name.ends_with(".so") && line.contains("/lib/") {
                        if let Some(dir) = p.parent() {
                            let candidate = dir.join("libagy.so");
                            if is_executable_file(&candidate) {
                                return Some(candidate);
                            }
                        }
                    }
                }
            }
        }
    }
    None
}

/// Ensures writable `HOME`, `XDG_*`, and `TMPDIR` environment variables when running
/// Antigravity CLI on Android so OAuth tokens, sessions, and temporary files persist
/// inside the app's private storage instead of failing on read-only root paths.
pub fn configure_agy_env(cmd: &mut tokio::process::Command, app: Option<&AppHandle>) {
    cmd.env("PATH", build_enhanced_path());

    #[cfg(target_os = "android")]
    {
        if let Some(handle) = app {
            if let Ok(base) = handle.path().app_data_dir() {
                let home = base.join("antigravity_home");
                let config = home.join(".config");
                let data = home.join(".local").join("share");
                let cache = base.join("antigravity_cache");
                let tmp = base.join("antigravity_tmp");
                let _ = fs::create_dir_all(&config);
                let _ = fs::create_dir_all(&data);
                let _ = fs::create_dir_all(&cache);
                let _ = fs::create_dir_all(&tmp);

                if env::var_os("HOME").is_none() {
                    cmd.env("HOME", &home);
                }
                if env::var_os("XDG_CONFIG_HOME").is_none() {
                    cmd.env("XDG_CONFIG_HOME", &config);
                }
                if env::var_os("XDG_DATA_HOME").is_none() {
                    cmd.env("XDG_DATA_HOME", &data);
                }
                if env::var_os("XDG_CACHE_HOME").is_none() {
                    cmd.env("XDG_CACHE_HOME", &cache);
                }
                if env::var_os("TMPDIR").is_none() {
                    cmd.env("TMPDIR", &tmp);
                }
            }
        }
    }

    #[cfg(not(target_os = "android"))]
    let _ = app;
}

pub fn find_agy_binary(app: Option<&AppHandle>) -> Option<PathBuf> {
    if let Ok(explicit) = env::var("RPL_AGY_BIN") {
        let p = PathBuf::from(explicit.trim());
        if is_executable_file(&p) {
            return Some(p);
        }
    }

    #[cfg(target_os = "android")]
    if let Some(native) = find_android_native_lib_agy() {
        return Some(native);
    }

    let bin_name = agy_binary_filename();

    if let Some(handle) = app {
        if let Ok(dir) = managed_agy_dir(handle) {
            let candidate = dir.join(bin_name);
            if is_executable_file(&candidate) {
                return Some(candidate);
            }
        }
    }

    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(home) = env::var("HOME") {
        let h = PathBuf::from(home);
        candidates.push(h.join(".local").join("bin").join(bin_name));
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(profile) = env::var("USERPROFILE") {
            let p = PathBuf::from(profile);
            candidates.push(p.join(".local").join("bin").join(bin_name));
        }
        if let Ok(local_app) = env::var("LOCALAPPDATA") {
            let l = PathBuf::from(local_app);
            candidates.push(l.join("Programs").join("agy").join(bin_name));
            candidates.push(l.join("antigravity").join(bin_name));
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        candidates.push(PathBuf::from("/opt/homebrew/bin/agy"));
        candidates.push(PathBuf::from("/usr/local/bin/agy"));
        candidates.push(PathBuf::from("/usr/bin/agy"));
    }

    for candidate in candidates {
        if is_executable_file(&candidate) {
            return Some(candidate);
        }
    }

    if let Ok(path_var) = env::var("PATH") {
        for dir in env::split_paths(&path_var) {
            let candidate = dir.join(bin_name);
            if is_executable_file(&candidate) {
                return Some(candidate);
            }
        }
    }

    None
}

pub fn build_enhanced_path() -> String {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Ok(home) = env::var("HOME") {
        dirs.push(PathBuf::from(&home).join(".local").join("bin"));
    }
    #[cfg(not(target_os = "windows"))]
    {
        dirs.push(PathBuf::from("/opt/homebrew/bin"));
        dirs.push(PathBuf::from("/usr/local/bin"));
        dirs.push(PathBuf::from("/usr/bin"));
        dirs.push(PathBuf::from("/bin"));
    }
    if let Ok(existing) = env::var("PATH") {
        for p in env::split_paths(&existing) {
            if !dirs.contains(&p) {
                dirs.push(p);
            }
        }
    }
    env::join_paths(dirs)
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|_| env::var("PATH").unwrap_or_default())
}

fn emit_progress(app: &AppHandle, stage: &str, message: impl Into<String>, progress: u8) {
    let _ = app.emit(
        "agy:install-progress",
        AgyInstallProgressEvent {
            stage: stage.to_string(),
            message: message.into(),
            progress,
        },
    );
}

fn hex_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

pub async fn install_agy_binary(app: &AppHandle) -> AppResult<PathBuf> {
    #[cfg(feature = "playstore")]
    {
        let _ = app;
        return Err(AppError::NotSupported(
            "Unduhan binary eksternal dinonaktifkan pada edisi Google Play Store.".into(),
        ));
    }

    #[cfg(not(feature = "playstore"))]
    {
    #[cfg(target_os = "android")]
    if let Some(native) = find_android_native_lib_agy() {
        emit_progress(
            app,
            "done",
            "Binary Antigravity Android (libagy.so) sudah terpasang di APK!",
            100,
        );
        return Ok(native);
    }

    let platform = current_agy_platform();
    let manifest_url = format!("{AGY_MANIFEST_BASE}/{platform}.json");

    emit_progress(
        app,
        "manifest",
        format!("Mengambil manifest Antigravity CLI ({platform})..."),
        10,
    );

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(180))
        .user_agent("RPL-Studio/6.0")
        .build()
        .map_err(|e| AppError::ExecutionFailed(format!("Gagal inisialisasi HTTP client: {e}")))?;

    let manifest_text = client
        .get(&manifest_url)
        .send()
        .await
        .map_err(|e| AppError::ExecutionFailed(format!("Gagal mengunduh manifest agy: {e}")))?
        .error_for_status()
        .map_err(|e| {
            AppError::ExecutionFailed(format!(
                "Platform {platform} tidak tersedia di manifest agy ({e})"
            ))
        })?
        .text()
        .await
        .map_err(|e| AppError::ExecutionFailed(format!("Gagal membaca manifest agy: {e}")))?;

    let manifest: AgyReleaseManifest = serde_json::from_str(&manifest_text)
        .map_err(|e| AppError::ExecutionFailed(format!("Format manifest agy tidak valid: {e}")))?;

    emit_progress(
        app,
        "downloading",
        format!("Mengunduh Antigravity CLI v{}...", manifest.version),
        35,
    );

    let archive_bytes = client
        .get(&manifest.url)
        .send()
        .await
        .map_err(|e| AppError::ExecutionFailed(format!("Gagal mengunduh arsip agy: {e}")))?
        .error_for_status()
        .map_err(|e| AppError::ExecutionFailed(format!("Server mengembalikan error saat unduh: {e}")))?
        .bytes()
        .await
        .map_err(|e| AppError::ExecutionFailed(format!("Gagal membaca file unduhan: {e}")))?;

    emit_progress(app, "verifying", "Memverifikasi integritas SHA-512...", 70);

    let expected_sha = manifest.sha512.trim();
    if expected_sha.is_empty() {
        return Err(AppError::ExecutionFailed(
            "Manifest Antigravity tidak menyertakan checksum SHA-512 yang valid.".into(),
        ));
    }
    let mut hasher = Sha512::new();
    hasher.update(&archive_bytes);
    let actual_hash = hex_encode(&hasher.finalize());
    if !actual_hash.eq_ignore_ascii_case(expected_sha) {
        return Err(AppError::ExecutionFailed(
            "Verifikasi SHA-512 gagal. File unduhan mungkin rusak, silakan coba lagi.".into(),
        ));
    }

    emit_progress(app, "extracting", "Mengekstrak binary Antigravity...", 85);

    let target_dir = managed_agy_dir(app)?;
    fs::create_dir_all(&target_dir)?;
    let bin_name = agy_binary_filename();
    let target_bin = target_dir.join(bin_name);
    let temp_bin = target_dir.join(format!("{bin_name}.tmp"));

    let mut extracted = false;
    if manifest.url.ends_with(".zip") {
        let cursor = std::io::Cursor::new(&archive_bytes);
        let mut archive = ZipArchive::new(cursor)
            .map_err(|e| AppError::ExecutionFailed(format!("Gagal membuka arsip ZIP: {e}")))?;
        for i in 0..archive.len() {
            let mut entry = archive
                .by_index(i)
                .map_err(|e| AppError::ExecutionFailed(format!("Gagal membaca entri ZIP: {e}")))?;
            if entry.is_dir() {
                continue;
            }
            let entry_name = Path::new(entry.name())
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("");
            if is_agy_archive_entry_name(entry_name, bin_name) {
                let mut out = File::create(&temp_bin)?;
                std::io::copy(&mut entry, &mut out)?;
                out.flush()?;
                extracted = true;
                break;
            }
        }
    } else {
        let gz = GzDecoder::new(std::io::Cursor::new(&archive_bytes));
        let mut archive = TarArchive::new(gz);
        for entry_res in archive
            .entries()
            .map_err(|e| AppError::ExecutionFailed(format!("Gagal membaca arsip tar.gz: {e}")))?
        {
            let mut entry = entry_res
                .map_err(|e| AppError::ExecutionFailed(format!("Entri tar rusak: {e}")))?;
            if !entry.header().entry_type().is_file() {
                continue;
            }
            let path = entry
                .path()
                .map_err(|e| AppError::ExecutionFailed(format!("Path tar tidak valid: {e}")))?;
            let entry_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if is_agy_archive_entry_name(entry_name, bin_name) {
                let mut out = File::create(&temp_bin)?;
                std::io::copy(&mut entry, &mut out)?;
                out.flush()?;
                extracted = true;
                break;
            }
        }
    }

    if !extracted {
        let _ = fs::remove_file(&temp_bin);
        return Err(AppError::ExecutionFailed(
            "Binary `agy` tidak ditemukan di dalam arsip rilis.".into(),
        ));
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = fs::metadata(&temp_bin)?.permissions();
        perms.set_mode(0o755);
        fs::set_permissions(&temp_bin, perms)?;
    }

    fs::rename(&temp_bin, &target_bin)?;

    #[cfg(target_os = "android")]
    {
        let mut probe = tokio::process::Command::new(&target_bin);
        configure_agy_env(&mut probe, Some(app));
        if let Err(err) = probe.arg("--version").output().await {
            if err.kind() == std::io::ErrorKind::PermissionDenied {
                let _ = fs::remove_file(&target_bin);
                return Err(AppError::ExecutionFailed(
                    "Android 10+ (SELinux) memblokir eksekusi binary yang diunduh ke folder data. Build APK dengan `pnpm tauri:android:build` (otomatis membundel jniLibs/arm64-v8a/libagy.so).".into(),
                ));
            }
        }
    }

    emit_progress(
        app,
        "done",
        format!("Antigravity CLI v{} berhasil dipasang!", manifest.version),
        100,
    );

    Ok(target_bin)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_both_agy_and_antigravity_archive_binary_names() {
        assert!(is_agy_archive_entry_name("antigravity", "agy"));
        assert!(is_agy_archive_entry_name("antigravity.exe", "agy.exe"));
        assert!(is_agy_archive_entry_name("agy", "agy"));
        assert!(is_agy_archive_entry_name("agy.exe", "agy.exe"));
        assert!(!is_agy_archive_entry_name("README.md", "agy"));
        assert!(!is_agy_archive_entry_name("LICENSE", "agy"));
    }
}
