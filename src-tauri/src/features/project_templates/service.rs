use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Cursor, Read};
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::json;
use zip::ZipArchive;

use crate::core::error::{AppError, AppResult};
use crate::features::project_templates::models::{
    CreateProjectRequest, CreateProjectResponse, RecentProjectEntry,
};

const RECENT_PROJECTS_FILE: &str = ".rpl_recent_projects.json";
const MAX_PERSISTED_RECENTS: usize = 15;

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedRecentProjectsFile {
    #[serde(default)]
    items: Vec<RecentProjectEntry>,
    #[serde(default)]
    dismissed: Vec<String>,
}

pub fn is_dir_writable(dir: &Path) -> bool {
    if !dir.exists() && fs::create_dir_all(dir).is_err() {
        return false;
    }
    if !dir.is_dir() {
        return false;
    }
    let probe = dir.join(".rpl_write_probe");
    match fs::write(&probe, b"ok") {
        Ok(()) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

fn read_recent_file(dir: &Path) -> Option<PersistedRecentProjectsFile> {
    let file_path = dir.join(RECENT_PROJECTS_FILE);
    let raw = fs::read_to_string(&file_path).ok()?;
    if let Ok(structured) = serde_json::from_str::<PersistedRecentProjectsFile>(&raw) {
        return Some(structured);
    }
    if let Ok(items) = serde_json::from_str::<Vec<RecentProjectEntry>>(&raw) {
        return Some(PersistedRecentProjectsFile {
            items,
            dismissed: Vec::new(),
        });
    }
    None
}

pub fn load_persisted_recent_projects(search_dirs: &[PathBuf]) -> Vec<RecentProjectEntry> {
    let mut by_path: HashMap<String, RecentProjectEntry> = HashMap::new();
    let mut dismissed: HashSet<String> = HashSet::new();

    for dir in search_dirs {
        if let Some(file_data) = read_recent_file(dir) {
            for d in file_data.dismissed {
                dismissed.insert(d);
            }
            for item in file_data.items {
                if item.path.trim().is_empty() || !Path::new(&item.path).is_dir() {
                    continue;
                }
                by_path
                    .entry(item.path.clone())
                    .and_modify(|existing| {
                        if item.last_opened > existing.last_opened {
                            existing.last_opened = item.last_opened;
                        }
                    })
                    .or_insert(item);
            }
        }
    }

    // Auto-discover any surviving project directories inside RPLProjects roots
    // (e.g., after Android uninstall -> reinstall when projects survived on external storage).
    for dir in search_dirs {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            let path_str = path.to_string_lossy().to_string();
            if dismissed.contains(&path_str) || by_path.contains_key(&path_str) {
                continue;
            }
            let modified_ms = entry
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0);
            by_path.insert(
                path_str.clone(),
                RecentProjectEntry {
                    name,
                    path: path_str,
                    last_opened: modified_ms,
                },
            );
        }
    }

    let mut result: Vec<RecentProjectEntry> = by_path
        .into_values()
        .filter(|item| !dismissed.contains(&item.path))
        .collect();
    result.sort_by(|a, b| b.last_opened.cmp(&a.last_opened));
    result.truncate(MAX_PERSISTED_RECENTS);
    result
}

pub fn save_persisted_recent_projects(
    target_dir: &Path,
    items: &[RecentProjectEntry],
    dismissed_path: Option<&str>,
) -> AppResult<()> {
    if !target_dir.exists() {
        fs::create_dir_all(target_dir)?;
    }

    let mut existing = read_recent_file(target_dir).unwrap_or_default();
    let active_paths: HashSet<&str> = items.iter().map(|i| i.path.as_str()).collect();
    existing
        .dismissed
        .retain(|p| !active_paths.contains(p.as_str()));

    if let Some(removed) = dismissed_path {
        if !removed.trim().is_empty() && !existing.dismissed.iter().any(|p| p == removed) {
            existing.dismissed.push(removed.to_string());
        }
    }

    let payload = PersistedRecentProjectsFile {
        items: items.iter().take(MAX_PERSISTED_RECENTS).cloned().collect(),
        dismissed: existing.dismissed,
    };

    let json = serde_json::to_string_pretty(&payload)
        .map_err(|e| AppError::InvalidInput(format!("Gagal serialisasi riwayat project: {e}")))?;
    let file_path = target_dir.join(RECENT_PROJECTS_FILE);
    fs::write(&file_path, json)?;
    Ok(())
}

const HTML_FRAMEWORKS_ZIP: &[u8] = include_bytes!("../../../assets/html_frameworks.zip");

const REMOTE_RUNTIMES: &[&str] = &["node", "php", "python", "java"];

pub fn resolve_default_projects_dir(base_dir: &Path) -> AppResult<String> {
    let target = base_dir.join("RPLProjects");
    if !target.exists() {
        fs::create_dir_all(&target)?;
    }
    Ok(target.to_string_lossy().to_string())
}

pub fn detect_installed_runtimes(app_data_dir: &Path) -> Vec<String> {
    let runtimes_dir = app_data_dir.join("runtimes");
    if !runtimes_dir.is_dir() {
        return Vec::new();
    }

    let entries: Vec<PathBuf> = match fs::read_dir(&runtimes_dir) {
        Ok(rd) => rd
            .filter_map(|e| e.ok())
            .map(|e| e.path())
            .filter(|p| p.is_dir())
            .collect(),
        Err(_) => return Vec::new(),
    };

    let mut installed = Vec::new();
    for lang in REMOTE_RUNTIMES {
        let prefix = format!("{lang}-");
        let found = entries.iter().any(|entry| {
            let dir_name = entry
                .file_name()
                .map(|n| n.to_string_lossy())
                .unwrap_or_default();
            if !dir_name.starts_with(&prefix) {
                return false;
            }
            has_runtime_binary(entry, lang)
        });
        if found {
            installed.push((*lang).to_string());
        }
    }
    installed
}

fn has_runtime_binary(entry: &Path, language: &str) -> bool {
    let exe_suffix = if cfg!(windows) { ".exe" } else { "" };
    let candidates = [
        entry.join("bin").join(format!("{language}_wrapper")),
        entry
            .join(language)
            .join("bin")
            .join(format!("{language}_wrapper")),
        entry.join(format!("{language}{exe_suffix}")),
        entry.join("bin").join(format!("{language}{exe_suffix}")),
        entry
            .join(language)
            .join("bin")
            .join(format!("{language}{exe_suffix}")),
        entry
            .join(language)
            .join("bin")
            .join(format!("{language}3{exe_suffix}")),
        entry.join(format!("{language}3{exe_suffix}")),
        entry.join(language),
        entry.join("bin").join(language),
        entry.join(language).join("bin").join(language),
        entry.join(language).join("bin").join(format!("{language}3")),
        entry.join(format!("{language}3")),
    ];

    candidates.iter().any(|p| p.is_file())
}

fn escape_string_literal(s: &str) -> String {
    s.replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace(['\n', '\r'], " ")
}

fn escape_html_text(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn validate_project_name(raw: &str) -> AppResult<&str> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput(
            "Nama project tidak boleh kosong.".to_string(),
        ));
    }
    if trimmed == "."
        || trimmed == ".."
        || trimmed.ends_with('.')
        || trimmed.chars().any(|c| {
            matches!(
                c,
                '/' | '\\' | '\0' | '<' | '>' | ':' | '"' | '|' | '?' | '*'
            ) || c.is_control()
        })
    {
        return Err(AppError::InvalidInput(
            "Nama project mengandung karakter tidak valid untuk sistem file.".to_string(),
        ));
    }
    let upper = trimmed.to_ascii_uppercase();
    let stem = upper.split('.').next().unwrap_or(&upper);
    if matches!(
        stem,
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    ) {
        return Err(AppError::InvalidInput(format!(
            "Nama project \"{trimmed}\" termasuk nama tercadang sistem."
        )));
    }
    Ok(trimmed)
}

pub async fn create_project_from_template(
    request: &CreateProjectRequest,
) -> AppResult<CreateProjectResponse> {
    let name = validate_project_name(&request.name)?;
    let parent_trimmed = request.parent_path.trim();
    if parent_trimmed.is_empty() {
        return Err(AppError::InvalidInput(
            "Pilih folder penyimpanan terlebih dahulu.".to_string(),
        ));
    }

    let parent_dir = PathBuf::from(parent_trimmed);
    if !parent_dir.exists() {
        fs::create_dir_all(&parent_dir)?;
    }

    let project_path = parent_dir.join(name);
    if project_path.exists() {
        return Err(AppError::InvalidInput(format!(
            "Folder \"{name}\" sudah ada di lokasi tersebut."
        )));
    }

    fs::create_dir_all(&project_path)?;

    let generation_result = generate_template_files(
        &project_path,
        &request.template_id,
        name,
        request.use_type_script,
        request.use_sqlite,
    )
    .await;

    if let Err(err) = generation_result {
        let _ = fs::remove_dir_all(&project_path);
        return Err(err);
    }

    Ok(CreateProjectResponse {
        name: name.to_string(),
        path: project_path.to_string_lossy().to_string(),
        template_id: request.template_id.clone(),
    })
}

async fn generate_template_files(
    project_path: &Path,
    template_id: &str,
    project_name: &str,
    use_type_script: bool,
    use_sqlite: bool,
) -> AppResult<()> {
    match template_id {
        // ── Rakoda ──────────────────────────────────────────────────
        "rakoda_empty" => {
            write_text(
                &project_path.join("main.rpl"),
                &format!("tampilkan \"Halo Dunia dari {project_name}!\"\n"),
            )?;
        }

        // ── HTML (offline bundled frameworks) ───────────────────────
        "html_empty" => {
            write_text(&project_path.join("index.html"), &html_empty_template(project_name))?;
            write_text(&project_path.join("style.css"), CSS_EMPTY_TEMPLATE)?;
        }
        "html_bootstrap" => {
            write_text(
                &project_path.join("index.html"),
                &html_bootstrap_template(project_name),
            )?;
            extract_embedded_asset(
                "bootstrap.min.css",
                &project_path.join("assets/css/bootstrap.min.css"),
            )?;
            extract_embedded_asset(
                "bootstrap.bundle.min.js",
                &project_path.join("assets/js/bootstrap.bundle.min.js"),
            )?;
        }
        "html_tailwind" => {
            write_text(
                &project_path.join("index.html"),
                &html_tailwind_template(project_name),
            )?;
            extract_embedded_asset(
                "tailwindcss.js",
                &project_path.join("assets/js/tailwindcss.js"),
            )?;
        }
        "html_bulma" => {
            write_text(
                &project_path.join("index.html"),
                &html_bulma_template(project_name),
            )?;
            extract_embedded_asset(
                "bulma.min.css",
                &project_path.join("assets/css/bulma.min.css"),
            )?;
        }
        "html_foundation" => {
            write_text(
                &project_path.join("index.html"),
                &html_foundation_template(project_name),
            )?;
            extract_embedded_asset(
                "foundation.min.css",
                &project_path.join("assets/css/foundation.min.css"),
            )?;
            extract_embedded_asset(
                "foundation.min.js",
                &project_path.join("assets/js/foundation.min.js"),
            )?;
        }
        "html_semantic" => {
            write_text(
                &project_path.join("index.html"),
                &html_semantic_template(project_name),
            )?;
            extract_embedded_asset(
                "semantic.min.css",
                &project_path.join("assets/css/semantic.min.css"),
            )?;
            extract_embedded_asset(
                "semantic.min.js",
                &project_path.join("assets/js/semantic.min.js"),
            )?;
        }

        // ── PHP ─────────────────────────────────────────────────────
        "php_empty" => {
            write_text(
                &project_path.join("index.php"),
                &php_empty_template(project_name),
            )?;
        }
        "php_wordpress" => {
            download_and_extract_zip(
                "https://wordpress.org/latest.zip",
                project_path,
                Some("wordpress"),
            )
            .await?;
            configure_wordpress(project_path, use_sqlite).await?;
        }
        "php_ci4" => {
            download_and_extract_zip(
                "https://github.com/codeigniter4/framework/archive/refs/tags/v4.4.7.zip",
                project_path,
                Some("framework-4.4.7"),
            )
            .await?;
        }
        "php_ci3" => {
            download_and_extract_zip(
                "https://github.com/bcit-ci/CodeIgniter/archive/refs/tags/3.1.13.zip",
                project_path,
                Some("CodeIgniter-3.1.13"),
            )
            .await?;
        }
        "php_laravel12" => {
            download_and_extract_zip(
                "https://github.com/laravel/laravel/archive/refs/heads/12.x.zip",
                project_path,
                Some("laravel-12.x"),
            )
            .await?;
            write_laravel_readme(project_path, project_name, "Laravel 12")?;
        }
        "php_laravel10" => {
            download_and_extract_zip(
                "https://github.com/laravel/laravel/archive/refs/heads/10.x.zip",
                project_path,
                Some("laravel-10.x"),
            )
            .await?;
            write_laravel_readme(project_path, project_name, "Laravel 10")?;
        }

        // ── Node.js ─────────────────────────────────────────────────
        "node_empty" => {
            write_text(
                &project_path.join("index.js"),
                &node_empty_template(project_name),
            )?;
        }
        "node_express" => {
            generate_express_template(project_path, project_name, use_type_script)?;
        }
        "node_react" => {
            let cmd = if use_type_script {
                "npx create-react-app . --template typescript"
            } else {
                "npx create-react-app ."
            };
            write_cli_readme(project_path, project_name, "React", cmd, use_type_script)?;
        }
        "node_vue" => {
            let cmd = if use_type_script {
                "npx create-vue@latest . --ts"
            } else {
                "npx create-vue@latest ."
            };
            write_cli_readme(project_path, project_name, "Vue 3", cmd, use_type_script)?;
        }
        "node_next" => {
            let cmd = if use_type_script {
                "npx create-next-app@latest . --typescript"
            } else {
                "npx create-next-app@latest . --javascript"
            };
            write_cli_readme(project_path, project_name, "Next.js", cmd, use_type_script)?;
        }
        "node_nest" => {
            let cmd = if use_type_script {
                "npx @nestjs/cli new ."
            } else {
                "npx @nestjs/cli new . --language js"
            };
            write_cli_readme(project_path, project_name, "NestJS", cmd, use_type_script)?;
        }

        // ── Python ──────────────────────────────────────────────────
        "python_empty" => {
            write_text(
                &project_path.join("main.py"),
                &python_empty_template(project_name),
            )?;
        }

        // ── Java ────────────────────────────────────────────────────
        "java_empty" => {
            write_text(
                &project_path.join("Main.java"),
                &java_empty_template(project_name),
            )?;
        }

        other => {
            return Err(AppError::InvalidInput(format!(
                "Template tidak dikenal: {other}"
            )));
        }
    }

    Ok(())
}

fn write_text(path: &Path, content: &str) -> AppResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(path, content)?;
    Ok(())
}

fn extract_embedded_asset(asset_name: &str, dest: &Path) -> AppResult<()> {
    let reader = Cursor::new(HTML_FRAMEWORKS_ZIP);
    let mut archive = ZipArchive::new(reader)
        .map_err(|e| AppError::Internal(format!("Gagal membaca aset template offline: {e}")))?;

    let mut entry = archive.by_name(asset_name).map_err(|e| {
        AppError::Internal(format!("Aset template '{asset_name}' tidak ditemukan: {e}"))
    })?;

    let mut buffer = Vec::new();
    entry.read_to_end(&mut buffer)?;

    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(dest, buffer)?;
    Ok(())
}

async fn download_and_extract_zip(
    url: &str,
    dest_path: &Path,
    extract_subfolder: Option<&str>,
) -> AppResult<()> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .user_agent("RPL-Studio/6.0")
        .build()
        .map_err(|e| AppError::Internal(format!("Gagal membuat HTTP client: {e}")))?;

    let response = client
        .get(url)
        .send()
        .await
        .map_err(|e| AppError::ExecutionFailed(format!("Gagal mengunduh template: {e}")))?;

    if !response.status().is_success() {
        return Err(AppError::ExecutionFailed(format!(
            "Gagal mengunduh template (Status {})",
            response.status().as_u16()
        )));
    }

    let bytes = response
        .bytes()
        .await
        .map_err(|e| AppError::ExecutionFailed(format!("Gagal membaca data template: {e}")))?
        .to_vec();

    let dest_owned = dest_path.to_path_buf();
    let sub_owned = extract_subfolder.map(|s| s.to_string());
    tokio::task::spawn_blocking(move || extract_zip_bytes(&bytes, &dest_owned, sub_owned.as_deref()))
        .await
        .map_err(|e| AppError::Internal(format!("Gagal mengekstrak ZIP template: {e}")))?
}

fn extract_zip_bytes(
    bytes: &[u8],
    dest_path: &Path,
    extract_subfolder: Option<&str>,
) -> AppResult<()> {
    let mut archive = ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| AppError::ExecutionFailed(format!("Arsip ZIP template tidak valid: {e}")))?;

    let prefix = extract_subfolder.map(|sub| {
        if sub.ends_with('/') {
            sub.to_string()
        } else {
            format!("{sub}/")
        }
    });

    for idx in 0..archive.len() {
        let mut file = archive
            .by_index(idx)
            .map_err(|e| AppError::ExecutionFailed(format!("Gagal membaca isi ZIP: {e}")))?;

        if file.is_dir() {
            continue;
        }

        let Some(safe_rel) = file.enclosed_name() else {
            continue;
        };

        let raw_name = safe_rel.to_string_lossy().replace('\\', "/");
        let relative = match &prefix {
            Some(pref) => match raw_name.strip_prefix(pref) {
                Some(stripped) if !stripped.is_empty() => stripped.to_string(),
                _ => continue,
            },
            None => raw_name,
        };

        let rel_path = Path::new(&relative);
        if rel_path
            .components()
            .any(|c| matches!(c, Component::ParentDir | Component::RootDir | Component::Prefix(_)))
        {
            continue;
        }

        let out_file = dest_path.join(rel_path);
        if let Some(parent) = out_file.parent() {
            fs::create_dir_all(parent)?;
        }

        let mut content = Vec::new();
        file.read_to_end(&mut content)?;
        fs::write(&out_file, content)?;
    }

    Ok(())
}

async fn configure_wordpress(project_path: &Path, use_sqlite: bool) -> AppResult<()> {
    if use_sqlite {
        let wp_content = project_path.join("wp-content");
        fs::create_dir_all(&wp_content)?;

        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(30))
            .user_agent("RPL-Studio/6.0")
            .build()
            .map_err(|e| AppError::Internal(format!("Gagal membuat HTTP client: {e}")))?;

        let resp = client
            .get("https://raw.githubusercontent.com/aaemnnosttv/wp-sqlite-db/master/src/db.php")
            .send()
            .await
            .map_err(|e| {
                AppError::ExecutionFailed(format!(
                    "Gagal mengunduh driver SQLite WordPress (db.php): {e}"
                ))
            })?;

        if !resp.status().is_success() {
            return Err(AppError::ExecutionFailed(format!(
                "Gagal mengunduh driver SQLite WordPress (HTTP {})",
                resp.status().as_u16()
            )));
        }

        let bytes = resp.bytes().await.map_err(|e| {
            AppError::ExecutionFailed(format!(
                "Gagal membaca driver SQLite WordPress (db.php): {e}"
            ))
        })?;
        fs::write(wp_content.join("db.php"), bytes)?;

        write_text(&project_path.join("wp-config.php"), WP_SQLITE_CONFIG)?;
    } else {
        let sample_path = project_path.join("wp-config-sample.php");
        if sample_path.is_file() {
            let content = fs::read_to_string(&sample_path)?;
            let patched = content.replacen(
                "<?php",
                "<?php\n// Otomatis ditambahkan oleh RPL Studio (MySQL Mode)\ndefine( 'WP_HOME', 'http://' . $_SERVER['HTTP_HOST'] );\ndefine( 'WP_SITEURL', 'http://' . $_SERVER['HTTP_HOST'] );\n",
                1,
            );
            fs::write(&sample_path, patched)?;
        }
    }
    Ok(())
}

fn write_laravel_readme(project_path: &Path, project_name: &str, template_name: &str) -> AppResult<()> {
    let content = format!(
        "# {project_name}\n\nTemplate: {template_name}\n\nJalankan perintah berikut di terminal:\n1. `composer install`\n2. `cp .env.example .env`\n3. `php artisan key:generate`\n"
    );
    write_text(&project_path.join("README_FIRST.md"), &content)
}

fn write_cli_readme(
    project_path: &Path,
    project_name: &str,
    template_name: &str,
    cli_command: &str,
    use_type_script: bool,
) -> AppResult<()> {
    let ts_label = if use_type_script { " (TypeScript)" } else { "" };
    let content = format!(
        "# {project_name}\n\nTemplate: {template_name}{ts_label}\n\nJalankan perintah berikut di terminal untuk mengunduh framework:\n\n```\n{cli_command}\n```\n"
    );
    write_text(&project_path.join("README.md"), &content)
}

fn generate_express_template(
    project_path: &Path,
    project_name: &str,
    use_type_script: bool,
) -> AppResult<()> {
    let pkg_name = project_name.to_lowercase().replace(' ', "-");
    if use_type_script {
        let pkg = json!({
            "name": pkg_name,
            "version": "1.0.0",
            "scripts": {
                "dev": "npx tsx watch src/index.ts",
                "build": "npx tsc",
                "start": "node dist/index.js"
            },
            "dependencies": {
                "express": "^4.21.0"
            },
            "devDependencies": {
                "@types/express": "^4.17.21",
                "@types/node": "^22.0.0",
                "tsx": "^4.19.0",
                "typescript": "^5.6.0"
            }
        });
        write_text(
            &project_path.join("package.json"),
            &serde_json::to_string_pretty(&pkg).map_err(|e| AppError::Internal(e.to_string()))?,
        )?;

        let safe_name = escape_string_literal(project_name);
        let index_ts = format!(
            r#"import express from "express";

const app = express();
const PORT = 3000;

app.get("/", (req, res) => {{
  res.json({{ message: "Halo Dunia dari {safe_name}! 🚀" }});
}});

app.listen(PORT, () => {{
  console.log(`Server berjalan di http://localhost:${{PORT}}`);
}});
"#
        );
        write_text(&project_path.join("src/index.ts"), &index_ts)?;

        let tsconfig = json!({
            "compilerOptions": {
                "target": "ES2022",
                "module": "commonjs",
                "outDir": "./dist",
                "rootDir": "./src",
                "strict": true,
                "esModuleInterop": true
            },
            "include": ["src/**/*"]
        });
        write_text(
            &project_path.join("tsconfig.json"),
            &serde_json::to_string_pretty(&tsconfig)
                .map_err(|e| AppError::Internal(e.to_string()))?,
        )?;
    } else {
        let pkg = json!({
            "name": pkg_name,
            "version": "1.0.0",
            "scripts": {
                "dev": "node --watch index.js",
                "start": "node index.js"
            },
            "dependencies": {
                "express": "^4.21.0"
            }
        });
        write_text(
            &project_path.join("package.json"),
            &serde_json::to_string_pretty(&pkg).map_err(|e| AppError::Internal(e.to_string()))?,
        )?;

        let safe_name = escape_string_literal(project_name);
        let index_js = format!(
            r#"const express = require("express");

const app = express();
const PORT = 3000;

app.get("/", (req, res) => {{
  res.json({{ message: "Halo Dunia dari {safe_name}! 🚀" }});
}});

app.listen(PORT, () => {{
  console.log(`Server berjalan di http://localhost:${{PORT}}`);
}});
"#
        );
        write_text(&project_path.join("index.js"), &index_js)?;
    }

    let ts_label = if use_type_script { " (TypeScript)" } else { "" };
    let readme = format!(
        "# {project_name}\n\nTemplate: Express{ts_label}\n\n## Cara Memulai\n\n1. Jalankan `npm install` di terminal\n2. Jalankan `npm run dev` untuk memulai server\n3. Buka http://localhost:3000 di browser\n"
    );
    write_text(&project_path.join("README.md"), &readme)
}

fn html_empty_template(project_name: &str) -> String {
    let safe = escape_html_text(project_name);
    format!(
        r#"<!DOCTYPE html>
<html lang="id">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>{safe}</title>
    <link rel="stylesheet" href="style.css">
</head>
<body>
    <div class="container">
        <h1>Selamat Datang di {safe}! 🎉</h1>
        <p>Edit file <code>index.html</code> untuk memulai.</p>
    </div>
</body>
</html>
"#
    )
}

fn html_bootstrap_template(project_name: &str) -> String {
    format!(
        r#"<!DOCTYPE html>
<html lang="id">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>{project_name}</title>
    <link href="assets/css/bootstrap.min.css" rel="stylesheet">
</head>
<body>
    
    <script src="assets/js/bootstrap.bundle.min.js"></script>
</body>
</html>
"#
    )
}

fn html_tailwind_template(project_name: &str) -> String {
    format!(
        r#"<!DOCTYPE html>
<html lang="id">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>{project_name}</title>
    <script src="assets/js/tailwindcss.js"></script>
</head>
<body class="bg-gray-100 p-8">
    
</body>
</html>
"#
    )
}

fn html_bulma_template(project_name: &str) -> String {
    format!(
        r#"<!DOCTYPE html>
<html lang="id">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>{project_name}</title>
    <link href="assets/css/bulma.min.css" rel="stylesheet">
</head>
<body>
    
</body>
</html>
"#
    )
}

fn html_foundation_template(project_name: &str) -> String {
    format!(
        r#"<!DOCTYPE html>
<html lang="id">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>{project_name}</title>
    <link href="assets/css/foundation.min.css" rel="stylesheet">
</head>
<body>
    
    <script src="assets/js/foundation.min.js"></script>
</body>
</html>
"#
    )
}

fn html_semantic_template(project_name: &str) -> String {
    format!(
        r#"<!DOCTYPE html>
<html lang="id">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>{project_name}</title>
    <link href="assets/css/semantic.min.css" rel="stylesheet">
</head>
<body>
    
    <script src="assets/js/semantic.min.js"></script>
</body>
</html>
"#
    )
}

fn php_empty_template(project_name: &str) -> String {
    let safe = escape_string_literal(project_name);
    format!(
        r#"<?php
/**
 * {safe}
 * Dibuat dengan RPL Studio
 */

echo "Halo Dunia dari {safe}!\n";
"#
    )
}

fn node_empty_template(project_name: &str) -> String {
    let safe = escape_string_literal(project_name);
    format!(
        r#"// {safe}
// Dibuat dengan RPL Studio

console.log("Halo Dunia dari {safe}! 🚀");
"#
    )
}

fn python_empty_template(project_name: &str) -> String {
    let safe = escape_string_literal(project_name);
    format!(
        r#"# {safe}
# Dibuat dengan RPL Studio

def main():
    print("Halo Dunia dari {safe}! 🐍")

if __name__ == "__main__":
    main()
"#
    )
}

fn java_empty_template(project_name: &str) -> String {
    let safe = escape_string_literal(project_name);
    format!(
        r#"// {safe}
// Dibuat dengan RPL Studio

public class Main {{
    public static void main(String[] args) {{
        System.out.println("Halo Dunia dari {safe}! ☕");
    }}
}}
"#
    )
}

const CSS_EMPTY_TEMPLATE: &str = r#"* {
    margin: 0;
    padding: 0;
    box-sizing: border-box;
}

body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    background-color: #1a1a2e;
    color: #eee;
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
}

.container {
    text-align: center;
    padding: 2rem;
}

h1 {
    font-size: 2rem;
    margin-bottom: 1rem;
    background: linear-gradient(135deg, #667eea, #764ba2);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
}

code {
    background: rgba(255, 255, 255, 0.1);
    padding: 0.2rem 0.5rem;
    border-radius: 4px;
    font-size: 0.9em;
}
"#;

const WP_SQLITE_CONFIG: &str = r#"<?php
// Otomatis digenerate oleh RPL Studio (SQLite Mode)
define( 'WP_HOME', 'http://' . $_SERVER['HTTP_HOST'] );
define( 'WP_SITEURL', 'http://' . $_SERVER['HTTP_HOST'] );

define( 'DB_NAME', 'sqlite_database' );
define( 'DB_USER', 'sqlite_user' );
define( 'DB_PASSWORD', 'sqlite_password' );
define( 'DB_HOST', 'localhost' );
define( 'DB_CHARSET', 'utf8mb4' );
define( 'DB_COLLATE', '' );

define( 'AUTH_KEY',         'rpl_studio_dummy_key_1' );
define( 'SECURE_AUTH_KEY',  'rpl_studio_dummy_key_2' );
define( 'LOGGED_IN_KEY',    'rpl_studio_dummy_key_3' );
define( 'NONCE_KEY',        'rpl_studio_dummy_key_4' );
define( 'AUTH_SALT',        'rpl_studio_dummy_salt_1' );
define( 'SECURE_AUTH_SALT', 'rpl_studio_dummy_salt_2' );
define( 'LOGGED_IN_SALT',   'rpl_studio_dummy_salt_3' );
define( 'NONCE_SALT',       'rpl_studio_dummy_salt_4' );

$table_prefix = 'wp_';
define( 'WP_DEBUG', true );

if ( ! defined( 'ABSPATH' ) ) {
	define( 'ABSPATH', __DIR__ . '/' );
}
require_once ABSPATH . 'wp-settings.php';
"#;

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("rpl_tpl_test_{label}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn offline_html_templates_extract_real_bundled_assets() {
        let root = make_temp_dir("html_offline");

        let rt = tauri::async_runtime::handle();
        let _ = rt;

        // Directly test offline generation synchronously via futures executor
        futures_test_block_on(async {
            for (tpl_id, expected_files) in [
                ("rakoda_empty", vec!["main.rpl"]),
                ("html_empty", vec!["index.html", "style.css"]),
                (
                    "html_bootstrap",
                    vec![
                        "index.html",
                        "assets/css/bootstrap.min.css",
                        "assets/js/bootstrap.bundle.min.js",
                    ],
                ),
                ("html_tailwind", vec!["index.html", "assets/js/tailwindcss.js"]),
                ("html_bulma", vec!["index.html", "assets/css/bulma.min.css"]),
                (
                    "html_foundation",
                    vec![
                        "index.html",
                        "assets/css/foundation.min.css",
                        "assets/js/foundation.min.js",
                    ],
                ),
                (
                    "html_semantic",
                    vec![
                        "index.html",
                        "assets/css/semantic.min.css",
                        "assets/js/semantic.min.js",
                    ],
                ),
                ("php_empty", vec!["index.php"]),
                ("node_empty", vec!["index.js"]),
                ("python_empty", vec!["main.py"]),
                ("java_empty", vec!["Main.java"]),
            ] {
                let req = CreateProjectRequest {
                    name: format!("proj_{tpl_id}"),
                    parent_path: root.to_string_lossy().to_string(),
                    template_id: tpl_id.to_string(),
                    use_type_script: false,
                    use_sqlite: false,
                };
                let res = create_project_from_template(&req).await.unwrap();
                for rel in expected_files {
                    let p = Path::new(&res.path).join(rel);
                    assert!(p.is_file(), "expected {rel} for template {tpl_id}");
                    assert!(fs::metadata(&p).unwrap().len() > 10);
                }
            }
        });

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn express_and_cli_templates_respect_typescript_toggle_and_reject_duplicates() {
        let root = make_temp_dir("node_ts");

        futures_test_block_on(async {
            let ts_req = CreateProjectRequest {
                name: "api_ts".to_string(),
                parent_path: root.to_string_lossy().to_string(),
                template_id: "node_express".to_string(),
                use_type_script: true,
                use_sqlite: false,
            };
            let res = create_project_from_template(&ts_req).await.unwrap();
            assert!(Path::new(&res.path).join("src/index.ts").is_file());
            assert!(Path::new(&res.path).join("tsconfig.json").is_file());

            // Duplicate must fail
            let dup = create_project_from_template(&ts_req).await;
            assert!(dup.is_err());

            // Invalid name must fail
            let bad = create_project_from_template(&CreateProjectRequest {
                name: "../escape".to_string(),
                parent_path: root.to_string_lossy().to_string(),
                template_id: "rakoda_empty".to_string(),
                use_type_script: false,
                use_sqlite: false,
            })
            .await;
            assert!(bad.is_err());

            // Windows reserved name must be rejected
            let reserved = create_project_from_template(&CreateProjectRequest {
                name: "CON".to_string(),
                parent_path: root.to_string_lossy().to_string(),
                template_id: "rakoda_empty".to_string(),
                use_type_script: false,
                use_sqlite: false,
            })
            .await;
            assert!(reserved.is_err());

            // React CLI README includes correct --template typescript flag
            let react = create_project_from_template(&CreateProjectRequest {
                name: "web_react".to_string(),
                parent_path: root.to_string_lossy().to_string(),
                template_id: "node_react".to_string(),
                use_type_script: true,
                use_sqlite: false,
            })
            .await
            .unwrap();
            let readme = fs::read_to_string(Path::new(&react.path).join("README.md")).unwrap();
            assert!(readme.contains("npx create-react-app . --template typescript"));
        });

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn detect_installed_runtimes_finds_matching_runtime_binaries() {
        let root = make_temp_dir("runtimes");
        let php_bin_dir = root.join("runtimes/php-8.3.10/bin");
        fs::create_dir_all(&php_bin_dir).unwrap();
        let php_bin = if cfg!(windows) { "php.exe" } else { "php" };
        fs::write(php_bin_dir.join(php_bin), b"fake-php").unwrap();

        let detected = detect_installed_runtimes(&root);
        assert_eq!(detected, vec!["php".to_string()]);

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn persisted_recent_projects_survive_reinstall_and_respect_dismissed() {
        let root = make_temp_dir("recents");
        let proj_a = root.join("Web1");
        let proj_b = root.join("Toko");
        fs::create_dir_all(&proj_a).unwrap();
        fs::create_dir_all(&proj_b).unwrap();

        // Fresh install with no JSON auto-discovers existing folders
        let discovered = load_persisted_recent_projects(std::slice::from_ref(&root));
        assert_eq!(discovered.len(), 2);

        // Save recents and dismiss proj_b
        let saved = vec![RecentProjectEntry {
            name: "Web1".to_string(),
            path: proj_a.to_string_lossy().to_string(),
            last_opened: 1_700_000_000_000,
        }];
        save_persisted_recent_projects(
            &root,
            &saved,
            Some(&proj_b.to_string_lossy()),
        )
        .unwrap();

        let reloaded = load_persisted_recent_projects(std::slice::from_ref(&root));
        assert_eq!(reloaded.len(), 1);
        assert_eq!(reloaded[0].name, "Web1");

        // Re-opening proj_b clears its dismissed state
        let reopened = vec![
            RecentProjectEntry {
                name: "Toko".to_string(),
                path: proj_b.to_string_lossy().to_string(),
                last_opened: 1_700_000_001_000,
            },
            saved[0].clone(),
        ];
        save_persisted_recent_projects(&root, &reopened, None).unwrap();
        let reloaded2 = load_persisted_recent_projects(std::slice::from_ref(&root));
        assert_eq!(reloaded2.len(), 2);
        assert_eq!(reloaded2[0].name, "Toko");

        let _ = fs::remove_dir_all(root);
    }

    fn futures_test_block_on<F: std::future::Future>(fut: F) -> F::Output {
        tauri::async_runtime::block_on(fut)
    }
}
