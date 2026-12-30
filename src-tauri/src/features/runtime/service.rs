use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use flate2::read::GzDecoder;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use tar::Archive as TarArchive;
use tauri::{AppHandle, Emitter};
use tokio::process::Command;
use zip::ZipArchive;

use crate::core::error::{AppError, AppResult};
use crate::features::runtime::models::{
    BuiltInRuntimeInfo, DeleteRuntimeRequest, DownloadRuntimeRequest, ExecuteCodeRequest,
    ExecuteCodeResponse, GeneratedImageInfo, InstalledVersionOption, ListInstalledResponse,
    RuntimeManifestResponse, RuntimeProgressEvent, RuntimeTarget, RuntimeVersionEntry,
    SystemRuntimeInfo,
};

const MANIFEST_URLS: &[&str] = &[
    "https://raw.githubusercontent.com/resitdc/rpl-studio-runtime/main/manifest/runtime.json",
    "https://raw.githubusercontent.com/resitdc/rakoda-runtime/main/manifest/runtime.json",
];

const EXECUTION_TIMEOUT_SECS: u64 = 10;
const MAX_GENERATED_IMAGE_BYTES: u64 = 8 * 1024 * 1024;

static ACTIVE_INSTALLS: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();

fn active_installs() -> &'static Mutex<HashSet<String>> {
    ACTIVE_INSTALLS.get_or_init(|| Mutex::new(HashSet::new()))
}

struct InstallLockGuard {
    runtime_id: String,
}

impl Drop for InstallLockGuard {
    fn drop(&mut self) {
        if let Ok(mut set) = active_installs().lock() {
            set.remove(&self.runtime_id);
        }
    }
}

fn parse_version_tuple(v: &str) -> Vec<u64> {
    v.split(|c: char| !c.is_ascii_digit())
        .filter(|p| !p.is_empty())
        .filter_map(|p| p.parse::<u64>().ok())
        .collect()
}

fn compare_versions_desc(a: &str, b: &str) -> std::cmp::Ordering {
    parse_version_tuple(b)
        .cmp(&parse_version_tuple(a))
        .then_with(|| b.cmp(a))
}

const PHP_EXTENSIONS: &[&str] = &[
    "mysqli",
    "pdo_mysql",
    "pgsql",
    "pdo_pgsql",
    "sqlite3",
    "pdo_sqlite",
    "curl",
    "mbstring",
    "openssl",
    "fileinfo",
    "gd",
    "zip",
    "intl",
    "exif",
    "sodium",
    "ftp",
    "bz2",
];

#[derive(Debug, Deserialize)]
struct RawRuntimeData {
    #[serde(default)]
    latest: String,
    #[serde(default)]
    versions: HashMap<String, HashMap<String, HashMap<String, RuntimeTarget>>>,
}

pub fn current_system_info() -> SystemRuntimeInfo {
    let os = if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "android") {
        "android"
    } else if cfg!(target_os = "ios") {
        "ios"
    } else {
        "linux"
    };

    let arch = if cfg!(target_arch = "aarch64") {
        "arm64"
    } else {
        "x64"
    };

    let is_playstore = cfg!(any(feature = "playstore", target_os = "ios"));

    SystemRuntimeInfo {
        os: os.to_string(),
        arch: arch.to_string(),
        distribution_mode: if is_playstore {
            "playstore".to_string()
        } else {
            "desktop".to_string()
        },
        allow_external_downloads: !is_playstore,
    }
}

pub fn built_in_runtimes(mysql_enabled: bool) -> Vec<BuiltInRuntimeInfo> {
    vec![
        BuiltInRuntimeInfo {
            id: "rakoda@6.0.0".to_string(),
            name: "RAKODA".to_string(),
            version: "6.0.0".to_string(),
            description: "Engine native Rakoda (Rust in-process, 100% offline & Play Store ready)".to_string(),
            language_key: "rpl".to_string(),
            toggleable: false,
            enabled: true,
        },
        BuiltInRuntimeInfo {
            id: "web@builtin".to_string(),
            name: "HTML / CSS / JS".to_string(),
            version: "Offline".to_string(),
            description: "Template web & aset framework CSS/JS offline bawaan RPL Studio".to_string(),
            language_key: "html".to_string(),
            toggleable: false,
            enabled: true,
        },
        BuiltInRuntimeInfo {
            id: "mysql@embedded".to_string(),
            name: "MYSQL SERVER".to_string(),
            version: "Embedded".to_string(),
            description: "Server MySQL lokal bawaan (Pure Rust, jalan offline di Desktop & Android tanpa XAMPP)".to_string(),
            language_key: "mysql".to_string(),
            toggleable: true,
            enabled: mysql_enabled,
        },
    ]
}

fn validate_segment(raw: &str, field: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains('\0')
    {
        return Err(AppError::InvalidInput(format!(
            "Parameter {field} tidak valid."
        )));
    }
    Ok(trimmed.to_string())
}

pub async fn fetch_manifest(
    app_data_dir: &Path,
    mysql_enabled: bool,
) -> AppResult<RuntimeManifestResponse> {
    let system_info = current_system_info();
    let built_ins = built_in_runtimes(mysql_enabled);

    if !system_info.allow_external_downloads {
        return Ok(RuntimeManifestResponse {
            system_info,
            built_in_runtimes: built_ins,
            entries: Vec::new(),
        });
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent("RPL-Studio/6.0")
        .build()
        .map_err(|e| AppError::Internal(format!("Gagal membuat HTTP client: {e}")))?;

    let mut raw_map: Option<HashMap<String, RawRuntimeData>> = None;
    let mut last_err = String::from("Gagal memuat manifest dari server.");

    for url in MANIFEST_URLS {
        match client.get(*url).send().await {
            Ok(resp) if resp.status().is_success() => match resp.text().await {
                Ok(body) => match serde_json::from_str::<HashMap<String, RawRuntimeData>>(&body) {
                    Ok(parsed) => {
                        raw_map = Some(parsed);
                        break;
                    }
                    Err(e) => {
                        last_err = format!("Format manifest tidak valid: {e}");
                    }
                },
                Err(e) => {
                    last_err = format!("Gagal membaca manifest: {e}");
                }
            },
            Ok(resp) => {
                last_err = format!(
                    "Gagal memuat manifest dari server (Status: {})",
                    resp.status().as_u16()
                );
            }
            Err(e) => {
                last_err = format!("Gagal menghubungi server manifest: {e}");
            }
        }
    }

    let parsed = raw_map.ok_or(AppError::ExecutionFailed(last_err))?;
    let runtimes_dir = app_data_dir.join("runtimes");

    let mut lang_keys: Vec<String> = parsed.keys().cloned().collect();
    lang_keys.sort();

    let mut entries = Vec::new();
    for runtime_key in lang_keys {
        let Some(data) = parsed.get(&runtime_key) else {
            continue;
        };
        let mut versions: Vec<String> = data.versions.keys().cloned().collect();
        versions.sort_by(|a, b| compare_versions_desc(a, b));

        for version in versions {
            let os_map = data.versions.get(&version);
            let target = os_map
                .and_then(|m| m.get(&system_info.os))
                .and_then(|arch_map| arch_map.get(&system_info.arch))
                .cloned();

            let dir = runtimes_dir.join(format!("{runtime_key}-{version}"));
            let is_installed =
                dir.is_dir() && find_runtime_binary_in_dir(&dir, &runtime_key).is_some();

            entries.push(RuntimeVersionEntry {
                id: format!("{runtime_key}@{version}"),
                runtime_key: runtime_key.clone(),
                version: version.clone(),
                is_latest: data.latest == version,
                is_compatible: target.is_some(),
                is_installed,
                install_path: if is_installed {
                    Some(dir.to_string_lossy().to_string())
                } else {
                    None
                },
                target,
            });
        }
    }

    Ok(RuntimeManifestResponse {
        system_info,
        built_in_runtimes: built_ins,
        entries,
    })
}

pub async fn download_and_install_runtime(
    app: AppHandle,
    app_data_dir: &Path,
    req: &DownloadRuntimeRequest,
) -> AppResult<String> {
    let sys = current_system_info();
    if !sys.allow_external_downloads {
        return Err(AppError::NotSupported(
            "Unduhan runtime binary eksternal dinonaktifkan pada mode Google Play Store."
                .to_string(),
        ));
    }

    let key = validate_segment(&req.runtime_key, "runtimeKey")?;
    let version = validate_segment(&req.version, "version")?;
    let runtime_id = format!("{key}@{version}");

    {
        let mut set = active_installs()
            .lock()
            .map_err(|_| AppError::Internal("Install lock poisoned".into()))?;
        if !set.insert(runtime_id.clone()) {
            return Err(AppError::InvalidInput(format!(
                "Runtime {runtime_id} sedang dalam proses pengunduhan."
            )));
        }
    }
    let _install_guard = InstallLockGuard {
        runtime_id: runtime_id.clone(),
    };

    let emit_progress = |stage: &str, progress: f64, downloaded: u64, total: u64, msg: Option<String>| {
        let _ = app.emit(
            "runtime:progress",
            RuntimeProgressEvent {
                runtime_id: runtime_id.clone(),
                stage: stage.to_string(),
                progress,
                downloaded_bytes: downloaded,
                total_bytes: total,
                message: msg,
            },
        );
    };

    let runtimes_dir = app_data_dir.join("runtimes");
    fs::create_dir_all(&runtimes_dir)?;

    let target_dir = runtimes_dir.join(format!("{key}-{version}"));
    let url_path = req.url.split('?').next().unwrap_or(&req.url).to_lowercase();
    let is_zip = url_path.ends_with(".zip");
    let ext = if is_zip { "zip" } else { "tar.gz" };
    let archive_path = runtimes_dir.join(format!("{key}-{version}.download.{ext}"));

    emit_progress("downloading", 0.0, 0, 0, None);

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(600))
        .user_agent("RPL-Studio/6.0")
        .build()
        .map_err(|e| AppError::Internal(format!("Gagal membuat HTTP client: {e}")))?;

    let mut response = client
        .get(&req.url)
        .send()
        .await
        .map_err(|e| {
            emit_progress("error", 0.0, 0, 0, Some(format!("Gagal mengunduh: {e}")));
            AppError::ExecutionFailed(format!("Gagal mengunduh runtime: {e}"))
        })?;

    if !response.status().is_success() {
        let msg = format!("Server mengembalikan status HTTP {}", response.status().as_u16());
        emit_progress("error", 0.0, 0, 0, Some(msg.clone()));
        return Err(AppError::ExecutionFailed(msg));
    }

    let total_bytes = response.content_length().unwrap_or(0);
    let mut out_file = File::create(&archive_path)?;
    let mut hasher = Sha256::new();
    let mut downloaded: u64 = 0;
    let mut last_emitted_pct: i32 = -1;
    let mut last_emitted_unknown_bytes: u64 = 0;

    while let Some(chunk) = response.chunk().await.map_err(|e| {
        let _ = fs::remove_file(&archive_path);
        let msg = format!("Koneksi terputus saat mengunduh: {e}");
        emit_progress("error", 0.0, downloaded, total_bytes, Some(msg.clone()));
        AppError::ExecutionFailed(msg)
    })? {
        out_file.write_all(&chunk)?;
        hasher.update(&chunk);
        downloaded += chunk.len() as u64;

        if total_bytes > 0 {
            let pct = ((downloaded as f64 / total_bytes as f64) * 100.0).min(100.0);
            let pct_int = pct as i32;
            if pct_int != last_emitted_pct {
                last_emitted_pct = pct_int;
                emit_progress("downloading", pct / 100.0, downloaded, total_bytes, None);
            }
        } else if downloaded.saturating_sub(last_emitted_unknown_bytes) >= 256 * 1024 {
            last_emitted_unknown_bytes = downloaded;
            emit_progress("downloading", 0.0, downloaded, 0, None);
        }
    }
    out_file.flush()?;
    drop(out_file);

    // SHA-256 verification (prevents corrupted installs, zero silent dummy fallback)
    let expected_sha = req.sha256.trim().to_lowercase();
    if !expected_sha.is_empty() {
        emit_progress("verifying", 1.0, downloaded, total_bytes, None);
        let actual_sha = format!("{:x}", hasher.finalize());
        if actual_sha != expected_sha {
            let _ = fs::remove_file(&archive_path);
            let msg = "Verifikasi checksum SHA-256 gagal (file unduhan rusak). Silakan coba lagi."
                .to_string();
            emit_progress("error", 0.0, downloaded, total_bytes, Some(msg.clone()));
            return Err(AppError::ExecutionFailed(msg));
        }
    }

    // Atomic streaming extraction into a staging dir before swapping into target_dir
    emit_progress("extracting", 1.0, downloaded, total_bytes, None);
    let archive_clone = archive_path.clone();
    let target_clone = target_dir.clone();
    let key_clone = key.clone();

    let extract_res = tokio::task::spawn_blocking(move || -> AppResult<()> {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let staging_dir = target_clone.with_file_name(format!(
            "{}.staging-{nanos}",
            target_clone
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "runtime".into())
        ));
        fs::create_dir_all(&staging_dir)?;

        let run_extract = (|| -> AppResult<()> {
            if is_zip {
                extract_zip_file(&archive_clone, &staging_dir)?;
            } else {
                extract_tar_gz_file(&archive_clone, &staging_dir)?;
            }
            ensure_runtime_permissions(&staging_dir, &key_clone);
            if key_clone == "php" {
                configure_php_ini(&staging_dir)?;
            }
            Ok(())
        })();

        let _ = fs::remove_file(&archive_clone);
        if let Err(err) = run_extract {
            let _ = fs::remove_dir_all(&staging_dir);
            return Err(err);
        }

        if target_clone.exists() {
            fs::remove_dir_all(&target_clone)?;
        }
        fs::rename(&staging_dir, &target_clone)?;
        Ok(())
    })
    .await
    .map_err(|e| AppError::Internal(format!("Task ekstraksi gagal: {e}")))?;

    if let Err(err) = extract_res {
        let _ = fs::remove_file(&archive_path);
        let _ = fs::remove_dir_all(&target_dir);
        emit_progress("error", 0.0, downloaded, total_bytes, Some(err.to_string()));
        return Err(err);
    }

    emit_progress("installed", 1.0, downloaded, total_bytes, None);
    Ok(target_dir.to_string_lossy().to_string())
}

fn extract_zip_file(archive_path: &Path, dest: &Path) -> AppResult<()> {
    let file = File::open(archive_path)?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| AppError::ExecutionFailed(format!("Arsip ZIP runtime tidak valid: {e}")))?;

    for idx in 0..archive.len() {
        let mut entry = archive
            .by_index(idx)
            .map_err(|e| AppError::ExecutionFailed(format!("Gagal membaca isi ZIP: {e}")))?;
        let Some(safe_rel) = entry.enclosed_name() else {
            continue;
        };
        let out_path = dest.join(safe_rel);
        if entry.is_dir() {
            fs::create_dir_all(&out_path)?;
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent)?;
            }
            let mut out_file = File::create(&out_path)?;
            std::io::copy(&mut entry, &mut out_file)?;
            #[cfg(unix)]
            if let Some(mode) = entry.unix_mode() {
                use std::os::unix::fs::PermissionsExt;
                let _ = fs::set_permissions(&out_path, fs::Permissions::from_mode(mode));
            }
        }
    }
    Ok(())
}

fn extract_tar_gz_file(archive_path: &Path, dest: &Path) -> AppResult<()> {
    let file = File::open(archive_path)?;
    let gz = GzDecoder::new(file);
    let mut archive = TarArchive::new(gz);
    archive.set_preserve_permissions(true);

    for item in archive
        .entries()
        .map_err(|e| AppError::ExecutionFailed(format!("Arsip tar.gz runtime tidak valid: {e}")))?
    {
        let mut entry = item
            .map_err(|e| AppError::ExecutionFailed(format!("Gagal membaca entri tar: {e}")))?;
        let rel_path = entry
            .path()
            .map_err(|e| AppError::ExecutionFailed(format!("Path tar tidak valid: {e}")))?
            .into_owned();

        if rel_path
            .components()
            .any(|c| matches!(c, Component::ParentDir | Component::RootDir | Component::Prefix(_)))
        {
            continue;
        }

        entry
            .unpack_in(dest)
            .map_err(|e| AppError::ExecutionFailed(format!("Gagal mengekstrak file runtime: {e}")))?;
    }
    Ok(())
}

#[cfg(unix)]
fn ensure_runtime_permissions(target_dir: &Path, key: &str) {
    use std::os::unix::fs::PermissionsExt;

    let dirs_to_chmod = [
        target_dir.join("bin"),
        target_dir.join(key).join("bin"),
        target_dir.join("lib"),
        target_dir.join(key).join("lib"),
    ];
    for dir in &dirs_to_chmod {
        if let Ok(entries) = fs::read_dir(dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_file() {
                    let _ = fs::set_permissions(&p, fs::Permissions::from_mode(0o755));
                }
            }
        }
    }

    for direct in [
        target_dir.join(key),
        target_dir.join(format!("{key}.bin")),
        target_dir.join(format!("{key}3")),
    ] {
        if direct.is_file() {
            let _ = fs::set_permissions(&direct, fs::Permissions::from_mode(0o755));
        }
    }
}

/// Resolves the actual program, prefix args, and optional `LD_LIBRARY_PATH`
/// for launching a managed runtime executable. On Android (Direct APK),
/// shell wrappers (`#!`) are launched via `/system/bin/sh` and ELF binaries
/// via `/system/bin/linker64` with the runtime's `lib/` directories prepended
/// to `LD_LIBRARY_PATH` (matching Flutter RPL Studio's proven execution model).
pub fn prepare_runtime_command_parts(exe_path: &Path) -> (PathBuf, Vec<String>, Option<String>) {
    #[cfg(target_os = "android")]
    {
        let mut is_shell_script = false;
        if let Ok(mut f) = File::open(exe_path) {
            let mut magic = [0u8; 2];
            if f.read_exact(&mut magic).is_ok() && &magic == b"#!" {
                is_shell_script = true;
            }
        }

        let mut lib_dirs: Vec<String> = Vec::new();
        if let Some(parent) = exe_path.parent() {
            let lib1 = parent.join("lib");
            if lib1.is_dir() {
                lib_dirs.push(lib1.to_string_lossy().to_string());
            }
            if let Some(grandparent) = parent.parent() {
                let lib2 = grandparent.join("lib");
                if lib2.is_dir() {
                    lib_dirs.push(lib2.to_string_lossy().to_string());
                }
            }
        }

        let ld_library_path = if !lib_dirs.is_empty() {
            let existing = std::env::var("LD_LIBRARY_PATH").unwrap_or_default();
            if existing.is_empty() {
                Some(lib_dirs.join(":"))
            } else {
                Some(format!("{}:{existing}", lib_dirs.join(":")))
            }
        } else {
            None
        };

        let launcher = if is_shell_script {
            PathBuf::from("/system/bin/sh")
        } else {
            PathBuf::from("/system/bin/linker64")
        };
        return (
            launcher,
            vec![exe_path.to_string_lossy().to_string()],
            ld_library_path,
        );
    }

    #[cfg(not(target_os = "android"))]
    {
        (exe_path.to_path_buf(), Vec::new(), None)
    }
}

#[cfg(not(unix))]
fn ensure_runtime_permissions(_target_dir: &Path, _key: &str) {}

/// Automatically enables the 17 standard PHP extensions + `extension_dir = "ext"`
/// and disables opcache (exact Flutter parity).
pub fn configure_php_ini(runtime_dir: &Path) -> AppResult<Option<PathBuf>> {
    let mut php_ini: Option<PathBuf> = None;
    let mut php_ini_template: Option<PathBuf> = None;

    let mut stack = vec![runtime_dir.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                if name == "php.ini" {
                    php_ini = Some(path);
                    break;
                } else if name == "php.ini-development" || name == "php.ini-production" {
                    php_ini_template = Some(path);
                }
            }
        }
        if php_ini.is_some() {
            break;
        }
    }

    let ini_path = match (php_ini, php_ini_template) {
        (Some(p), _) => p,
        (None, Some(tpl)) => {
            let dest = tpl.parent().unwrap_or(runtime_dir).join("php.ini");
            fs::copy(&tpl, &dest)?;
            dest
        }
        (None, None) => return Ok(None),
    };

    let content = fs::read_to_string(&ini_path)?;
    let mut out_lines = Vec::new();
    for line in content.lines() {
        let trimmed = line.trim();
        let mut replaced = line.to_string();

        if trimmed.starts_with(';') {
            let uncommented = trimmed.trim_start_matches(';').trim();
            if uncommented == r#"extension_dir = "ext""# || uncommented == r#"extension_dir="ext""# {
                replaced = r#"extension_dir = "ext""#.to_string();
            } else if let Some(rest) = uncommented.strip_prefix("extension") {
                let rhs = rest.trim();
                if let Some(val) = rhs.strip_prefix('=') {
                    let ext_val = val.trim();
                    for ext in PHP_EXTENSIONS {
                        let win_dll = format!("php_{ext}.dll");
                        if ext_val == *ext || ext_val == win_dll {
                            replaced = format!("extension={ext_val}");
                            break;
                        }
                    }
                }
            }
        }
        out_lines.push(replaced);
    }

    let mut final_content = out_lines.join("\n");
    if !final_content.contains("opcache.enable=0") {
        final_content.push_str(
            "\n\n; Otomatis ditambahkan oleh RPL Studio\nopcache.enable=0\nopcache.enable_cli=0\n",
        );
    }

    fs::write(&ini_path, final_content)?;
    Ok(Some(ini_path))
}

pub fn delete_runtime(app_data_dir: &Path, req: &DeleteRuntimeRequest) -> AppResult<()> {
    let key = validate_segment(&req.runtime_key, "runtimeKey")?;
    let version = validate_segment(&req.version, "version")?;

    let target_dir = app_data_dir.join("runtimes").join(format!("{key}-{version}"));
    if target_dir.is_dir() {
        fs::remove_dir_all(&target_dir)?;
    }
    Ok(())
}

pub fn list_installed_for_language(
    app_data_dir: &Path,
    language: &str,
) -> AppResult<ListInstalledResponse> {
    let lang = language.trim().to_lowercase();
    if !current_system_info().allow_external_downloads {
        return Ok(ListInstalledResponse {
            language: lang,
            options: Vec::new(),
        });
    }
    let mut options = Vec::new();

    // 1. Managed runtimes in `<app_data_dir>/runtimes/<lang>-*`
    let runtimes_dir = app_data_dir.join("runtimes");
    if runtimes_dir.is_dir() {
        if let Ok(entries) = fs::read_dir(&runtimes_dir) {
            let prefix = format!("{lang}-");
            let mut dirs: Vec<(String, PathBuf)> = entries
                .flatten()
                .map(|e| e.path())
                .filter(|p| p.is_dir())
                .filter_map(|p| {
                    let name = p.file_name()?.to_string_lossy().to_string();
                    let ver = name.strip_prefix(&prefix)?.to_string();
                    Some((ver, p))
                })
                .collect();
            dirs.sort_by(|a, b| compare_versions_desc(&a.0, &b.0));

            for (version, dir) in dirs {
                if let Some(exe) = find_runtime_binary_in_dir(&dir, &lang) {
                    options.push(InstalledVersionOption {
                        label: format!("{} v{} (RPL Studio)", lang.to_uppercase(), version),
                        exe_path: exe.to_string_lossy().to_string(),
                        source: "managed".to_string(),
                    });
                }
            }
        }
    }

    // 2. System PATH fallback on desktop builds (never runs on Play Store mobile)
    if let Some(sys_exe) = find_in_system_path(&lang) {
        let sys_str = sys_exe.to_string_lossy().to_string();
        if !options.iter().any(|o| o.exe_path == sys_str) {
            options.push(InstalledVersionOption {
                label: format!("{} (Sistem)", lang.to_uppercase()),
                exe_path: sys_str,
                source: "system".to_string(),
            });
        }
    }

    Ok(ListInstalledResponse {
        language: lang,
        options,
    })
}

fn find_runtime_binary_in_dir(entry: &Path, language: &str) -> Option<PathBuf> {
    let exe_suffix = if cfg!(windows) { ".exe" } else { "" };
    let bin_names: Vec<String> = match language {
        "kt" => {
            if cfg!(windows) {
                vec!["kotlinc.bat".into(), "kotlinc.exe".into(), "kotlin.bat".into()]
            } else {
                vec!["kotlinc".into(), "kotlin".into()]
            }
        }
        "python" => vec![
            format!("python3{exe_suffix}"),
            format!("python{exe_suffix}"),
            "python3".into(),
            "python".into(),
        ],
        other => vec![format!("{other}{exe_suffix}"), other.to_string()],
    };

    let subdirs = [
        entry.to_path_buf(),
        entry.join("bin"),
        entry.join(language).join("bin"),
        entry.join("kotlinc").join("bin"),
    ];

    for dir in &subdirs {
        for name in &bin_names {
            let p = dir.join(name);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

fn find_in_system_path(language: &str) -> Option<PathBuf> {
    let bin_names: Vec<&str> = match language {
        "python" => vec!["python3", "python"],
        "node" => vec!["node"],
        "php" => vec!["php"],
        "java" => vec!["java"],
        "go" => vec!["go"],
        "ruby" => vec!["ruby"],
        "dart" => vec!["dart"],
        "kt" => vec!["kotlinc", "kotlin"],
        other => vec![other],
    };

    let path_var = std::env::var_os("PATH")?;
    let exe_suffix = if cfg!(windows) { ".exe" } else { "" };

    for dir in std::env::split_paths(&path_var) {
        for name in &bin_names {
            let candidate = dir.join(format!("{name}{exe_suffix}"));
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

fn map_extension_to_language(file_path: &str) -> Option<&'static str> {
    let ext = Path::new(file_path)
        .extension()
        .and_then(|e| e.to_str())?
        .to_lowercase();
    match ext.as_str() {
        "php" => Some("php"),
        "js" | "mjs" | "cjs" => Some("node"),
        "py" => Some("python"),
        "java" => Some("java"),
        "go" => Some("go"),
        "rb" => Some("ruby"),
        "dart" => Some("dart"),
        "kt" | "kts" => Some("kt"),
        _ => None,
    }
}

pub async fn execute_code(
    app_data_dir: &Path,
    req: &ExecuteCodeRequest,
) -> AppResult<ExecuteCodeResponse> {
    let started = Instant::now();
    let run_start_time = SystemTime::now();
    let file_dir = Path::new(&req.file_path)
        .parent()
        .filter(|p| p.is_dir())
        .map(|p| p.to_path_buf());

    let Some(language) = map_extension_to_language(&req.file_path) else {
        let ext = Path::new(&req.file_path)
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_lowercase())
            .unwrap_or_default();
        if ext != "rpl" && !ext.is_empty() {
            return Err(AppError::InvalidInput(format!(
                "Ekstensi file '.{ext}' tidak dapat dijalankan langsung. Buka file .rpl, .html, .php, .js, .py, .java, .go, .rb, .dart, atau .kt."
            )));
        }

        // Native Rakoda (.rpl) execution — works identically on Desktop & Android Play Store!
        let code = req.content.clone();
        let exec_future = tokio::task::spawn_blocking(move || runtime::execute_string(&code));

        let result = match tokio::time::timeout(Duration::from_secs(EXECUTION_TIMEOUT_SECS), exec_future).await {
            Ok(Ok(Ok(output))) => (output, 0, false),
            Ok(Ok(Err(err))) => (format!("Error: {err}"), 1, false),
            Ok(Err(join_err)) => (format!("Execution error: {join_err}"), 1, false),
            Err(_) => (
                "Eksekusi dibatalkan karena melebihi batas waktu (10 detik).".to_string(),
                124,
                true,
            ),
        };

        let generated_image = file_dir
            .as_deref()
            .and_then(|dir| detect_generated_image(dir, run_start_time));

        return Ok(ExecuteCodeResponse {
            output: result.0,
            exit_code: result.1,
            duration_ms: started.elapsed().as_millis() as u64,
            timed_out: result.2,
            generated_image,
        });
    };

    if !current_system_info().allow_external_downloads {
        return Err(AppError::NotSupported(format!(
            "Eksekusi runtime eksternal '{}' belum tersedia di mode Play Store.",
            language.to_uppercase()
        )));
    }

    let exe_path = match &req.exe_path {
        Some(p) if !p.trim().is_empty() => p.clone(),
        _ => {
            let installed = list_installed_for_language(app_data_dir, language)?;
            installed
                .options
                .first()
                .map(|o| o.exe_path.clone())
                .ok_or_else(|| {
                    AppError::InvalidInput(format!(
                        "Runtime {} belum terpasang. Silakan unduh melalui Pengelola Runtime.",
                        language.to_uppercase()
                    ))
                })?
        }
    };

    let orig_ext = Path::new(&req.file_path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();
    let ext = match language {
        "node" => match orig_ext.as_str() {
            "mjs" => "mjs",
            "cjs" => "cjs",
            _ => "js",
        },
        "python" => "py",
        "ruby" => "rb",
        "kt" => "kts",
        other => other,
    };
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    // Write temp script inside the source file's directory when possible so relative
    // imports, ESM resolution, and PHP `__DIR__` work identically to running the real file.
    let preferred_temp = file_dir
        .as_ref()
        .map(|dir| dir.join(format!(".rpl_temp_{nanos}.{ext}")));
    let temp_file = match preferred_temp {
        Some(path) if fs::write(&path, &req.content).is_ok() => path,
        _ => {
            let fallback = std::env::temp_dir().join(format!("rpl_temp_{nanos}.{ext}"));
            fs::write(&fallback, &req.content)?;
            fallback
        }
    };

    let (program, prefix_args, ld_library_path) =
        prepare_runtime_command_parts(Path::new(&exe_path));
    let mut cmd = Command::new(&program);
    for arg in &prefix_args {
        cmd.arg(arg);
    }
    if let Some(ld) = &ld_library_path {
        cmd.env("LD_LIBRARY_PATH", ld);
    }
    cmd.env("TMPDIR", std::env::temp_dir());
    if language == "python" {
        if let Some(runtime_root) = Path::new(&exe_path).parent().and_then(|p| p.parent()) {
            if runtime_root.join("lib").is_dir() {
                cmd.env("PYTHONHOME", runtime_root);
            }
        }
    }
    match language {
        "php" => {
            if let Some(php_dir) = Path::new(&exe_path).parent() {
                let ini_candidate = [
                    php_dir.join("php.ini"),
                    php_dir.parent().map(|p| p.join("php.ini")).unwrap_or_default(),
                ]
                .into_iter()
                .find(|p| p.is_file());
                if let Some(ini_path) = ini_candidate {
                    cmd.arg("-c").arg(&ini_path);
                }
            }
            cmd.args([
                "-d",
                "opcache.enable=0",
                "-d",
                "opcache.enable_cli=0",
                "-d",
                "error_reporting=22527",
            ]);
            cmd.arg(&temp_file);
        }
        "go" => {
            cmd.arg("run").arg(&temp_file);
        }
        "kt" => {
            cmd.arg("-script").arg(&temp_file);
        }
        _ => {
            cmd.arg(&temp_file);
        }
    }

    if let Some(dir) = &file_dir {
        cmd.current_dir(dir);
    }

    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW — avoid flashing black CMD window
    }

    let pre_run_images: HashMap<PathBuf, (u64, SystemTime)> = file_dir
        .as_deref()
        .map(snapshot_dir_images)
        .unwrap_or_default();

    let mut child = cmd
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| {
            let _ = fs::remove_file(&temp_file);
            AppError::ExecutionFailed(format!("Gagal menjalankan {language}: {e}"))
        })?;

    let mut stdout_pipe = child.stdout.take();
    let mut stderr_pipe = child.stderr.take();
    let stdout_task = tokio::spawn(async move {
        use tokio::io::AsyncReadExt;
        let mut buf = Vec::new();
        if let Some(ref mut pipe) = stdout_pipe {
            let _ = pipe.read_to_end(&mut buf).await;
        }
        buf
    });
    let stderr_task = tokio::spawn(async move {
        use tokio::io::AsyncReadExt;
        let mut buf = Vec::new();
        if let Some(ref mut pipe) = stderr_pipe {
            let _ = pipe.read_to_end(&mut buf).await;
        }
        buf
    });

    let wait_res =
        tokio::time::timeout(Duration::from_secs(EXECUTION_TIMEOUT_SECS), child.wait()).await;

    let (output, exit_code, timed_out) = match wait_res {
        Ok(Ok(status)) => {
            let stdout_bytes = stdout_task.await.unwrap_or_default();
            let stderr_bytes = stderr_task.await.unwrap_or_default();
            let stdout = String::from_utf8_lossy(&stdout_bytes).into_owned();
            let stderr = String::from_utf8_lossy(&stderr_bytes).into_owned();
            let code = status.code().unwrap_or(1);
            let combined = if stdout.is_empty() {
                stderr
            } else if stderr.is_empty() {
                stdout
            } else {
                format!("{stdout}\n{stderr}")
            };
            (combined, code, false)
        }
        Ok(Err(e)) => {
            let _ = child.kill().await;
            let _ = child.wait().await;
            stdout_task.abort();
            stderr_task.abort();
            (format!("Gagal mengeksekusi kode: {e}"), 1, false)
        }
        Err(_) => {
            // Explicitly kill and reap timed-out child so no 100%-CPU orphan remains.
            let _ = child.kill().await;
            let _ = child.wait().await;
            stdout_task.abort();
            stderr_task.abort();
            (
                "Eksekusi dibatalkan karena melebihi batas waktu (10 detik).".to_string(),
                124,
                true,
            )
        }
    };

    let _ = fs::remove_file(&temp_file);

    let generated_image = file_dir
        .as_deref()
        .and_then(|dir| detect_generated_image_with_baseline(dir, run_start_time, Some(&pre_run_images)));

    Ok(ExecuteCodeResponse {
        output,
        exit_code,
        duration_ms: started.elapsed().as_millis() as u64,
        timed_out,
        generated_image,
    })
}

fn snapshot_dir_images(dir: &Path) -> HashMap<PathBuf, (u64, SystemTime)> {
    let mut map = HashMap::new();
    let Ok(entries) = fs::read_dir(dir) else {
        return map;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        if let Ok(meta) = fs::metadata(&path) {
            if let Ok(modified) = meta.modified() {
                map.insert(path, (meta.len(), modified));
            }
        }
    }
    map
}

/// Detects any newly created/modified image in `dir` after `run_start - 1s`
/// (exact Flutter 1-second filesystem buffer) and returns it as a base64 data URL.
pub fn detect_generated_image(dir: &Path, run_start: SystemTime) -> Option<GeneratedImageInfo> {
    detect_generated_image_with_baseline(dir, run_start, None)
}

fn detect_generated_image_with_baseline(
    dir: &Path,
    run_start: SystemTime,
    baseline: Option<&HashMap<PathBuf, (u64, SystemTime)>>,
) -> Option<GeneratedImageInfo> {
    let threshold = run_start
        .checked_sub(Duration::from_secs(1))
        .unwrap_or(UNIX_EPOCH);

    let entries = fs::read_dir(dir).ok()?;
    let mut newest: Option<(SystemTime, PathBuf, &'static str)> = None;

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let mime = match path
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_lowercase())
            .as_deref()
        {
            Some("png") => "image/png",
            Some("jpg") | Some("jpeg") => "image/jpeg",
            Some("gif") => "image/gif",
            Some("webp") => "image/webp",
            Some("bmp") => "image/bmp",
            _ => continue,
        };

        let Ok(meta) = fs::metadata(&path) else {
            continue;
        };
        if meta.len() == 0 || meta.len() > MAX_GENERATED_IMAGE_BYTES {
            continue;
        }
        let Ok(modified) = meta.modified() else {
            continue;
        };
        if let Some(prev_map) = baseline {
            if let Some(&(prev_len, prev_mod)) = prev_map.get(&path) {
                if prev_len == meta.len() && prev_mod == modified {
                    // Untouched pre-existing image; skip even if within 1s filesystem tolerance
                    continue;
                }
            }
        }
        if modified >= threshold {
            let should_replace = newest.as_ref().map(|(t, _, _)| modified > *t).unwrap_or(true);
            if should_replace {
                newest = Some((modified, path, mime));
            }
        }
    }

    let (_, path, mime) = newest?;
    let mut bytes = Vec::new();
    File::open(&path).ok()?.read_to_end(&mut bytes).ok()?;
    let b64 = base64_encode(&bytes);
    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "output.png".to_string());

    Some(GeneratedImageInfo {
        path: path.to_string_lossy().to_string(),
        file_name,
        data_url: format!("data:{mime};base64,{b64}"),
    })
}

fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);

    for chunk in input.chunks(3) {
        let b0 = chunk[0];
        let b1 = chunk.get(1).copied().unwrap_or(0);
        let b2 = chunk.get(2).copied().unwrap_or(0);

        out.push(TABLE[(b0 >> 2) as usize] as char);
        out.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(b2 & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("rpl_rt_test_{label}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn configure_php_ini_enables_extensions_and_disables_opcache() {
        let root = make_temp_dir("php_ini");
        fs::write(
            root.join("php.ini-production"),
            ";extension_dir = \"ext\"\n;extension=mysqli\n;extension=php_pdo_sqlite.dll\n;extension=curl\n",
        )
        .unwrap();

        let ini_path = configure_php_ini(&root).unwrap().unwrap();
        let text = fs::read_to_string(&ini_path).unwrap();
        assert!(text.contains(r#"extension_dir = "ext""#));
        assert!(text.contains("extension=mysqli"));
        assert!(text.contains("extension=php_pdo_sqlite.dll"));
        assert!(text.contains("extension=curl"));
        assert!(text.contains("opcache.enable=0"));
        assert!(text.contains("opcache.enable_cli=0"));

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn delete_runtime_rejects_path_traversal() {
        let root = make_temp_dir("del_guard");
        let res = delete_runtime(
            &root,
            &DeleteRuntimeRequest {
                runtime_key: "../escape".into(),
                version: "1.0".into(),
            },
        );
        assert!(res.is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn detect_generated_image_returns_base64_data_url_for_new_png() {
        let root = make_temp_dir("img_detect");
        let before = SystemTime::now();
        fs::write(root.join("chart.png"), [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A]).unwrap();

        let detected = detect_generated_image(&root, before).unwrap();
        assert_eq!(detected.file_name, "chart.png");
        assert!(detected.data_url.starts_with("data:image/png;base64,"));

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn execute_code_runs_native_rakoda_script_and_lists_managed_runtimes() {
        let root = make_temp_dir("exec_rpl");
        let managed_bin = root.join("runtimes/php-8.4.0/bin");
        fs::create_dir_all(&managed_bin).unwrap();
        let php_bin = if cfg!(windows) { "php.exe" } else { "php" };
        fs::write(managed_bin.join(php_bin), b"fake-php").unwrap();

        let installed = list_installed_for_language(&root, "php").unwrap();
        assert!(installed.options.iter().any(|o| o.source == "managed"));

        let rpl_file = root.join("main.rpl");
        let res = tauri::async_runtime::block_on(execute_code(
            &root,
            &ExecuteCodeRequest {
                file_path: rpl_file.to_string_lossy().to_string(),
                content: "tampilkan \"Halo dari Runtime Step 9\"".into(),
                exe_path: None,
            },
        ))
        .unwrap();
        assert_eq!(res.exit_code, 0);
        assert!(res.output.contains("Halo dari Runtime Step 9"));

        let _ = fs::remove_dir_all(root);
    }
}
