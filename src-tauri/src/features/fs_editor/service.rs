use std::fs;
use std::path::{Path, PathBuf};

use crate::core::error::{AppError, AppResult};
use crate::features::fs_editor::models::{
    FindEntryFileRequest, ReadFileRequest, ReadFileResponse, WorkspaceFileItem, WriteFileRequest,
    WriteFileResponse,
};

const MAX_TEXT_FILE_BYTES: u64 = 50 * 1024 * 1024; // 50 MB safety guard
const LARGE_FILE_BYTES: usize = 512 * 1024; // 512 KB
const LARGE_FILE_LINES: usize = 10_000;
const LARGE_LINE_LENGTH: usize = 4_000; // catches minified files like bootstrap.min.js/css

const ENTRY_FILE_PRIORITY: &[&str] = &[
    "main.rpl",
    "index.html",
    "index.php",
    "main.py",
    "app.py",
    "index.js",
    "index.ts",
    "main.js",
    "main.ts",
    "Main.java",
    "README_FIRST.md",
    "README.md",
    "wp-config.php",
    "wp-config-sample.php",
];

const UNSUPPORTED_BINARY_EXTENSIONS: &[&str] = &[
    "zip", "tar", "gz", "exe", "dll", "so", "dylib", "png", "jpg", "jpeg", "gif", "webp", "bmp",
    "ico", "pdf", "xls", "xlsx", "db", "sqlite", "sqlite3",
];

fn looks_binary(bytes: &[u8]) -> bool {
    let sample_len = bytes.len().min(8192);
    bytes[..sample_len].contains(&0)
}

fn scan_text_metrics(bytes: &[u8]) -> (usize, usize) {
    if bytes.is_empty() {
        return (1, 0);
    }
    let mut line_count: usize = 1;
    let mut current_line_len: usize = 0;
    let mut max_line_len: usize = 0;

    for &b in bytes {
        if b == b'\n' {
            if current_line_len > max_line_len {
                max_line_len = current_line_len;
            }
            line_count += 1;
            current_line_len = 0;
        } else if b != b'\r' {
            current_line_len += 1;
        }
    }
    if current_line_len > max_line_len {
        max_line_len = current_line_len;
    }

    (line_count, max_line_len)
}

pub fn read_file(req: ReadFileRequest) -> AppResult<ReadFileResponse> {
    let path = PathBuf::from(&req.path);
    if !path.exists() {
        return Err(AppError::InvalidInput(format!(
            "File tidak ditemukan: {}",
            req.path
        )));
    }
    if !path.is_file() {
        return Err(AppError::InvalidInput(format!(
            "Path bukan file: {}",
            req.path
        )));
    }

    let metadata = fs::metadata(&path)?;
    if metadata.len() > MAX_TEXT_FILE_BYTES {
        return Err(AppError::InvalidInput(
            "Ukuran file melebihi batas maksimum editor (50 MB).".into(),
        ));
    }

    let bytes = fs::read(&path)?;
    if looks_binary(&bytes) {
        return Err(AppError::InvalidInput(
            "File biner tidak dapat dibuka di code editor.".into(),
        ));
    }

    let (line_count, max_line_length) = scan_text_metrics(&bytes);
    let content = String::from_utf8(bytes)
        .map_err(|_| AppError::InvalidInput("File bukan teks UTF-8 yang valid.".into()))?;
    let size_bytes = content.len();
    let is_large_file = size_bytes >= LARGE_FILE_BYTES
        || line_count > LARGE_FILE_LINES
        || max_line_length > LARGE_LINE_LENGTH;
    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| req.path.clone());

    Ok(ReadFileResponse {
        path: req.path,
        file_name,
        content,
        size_bytes,
        line_count,
        max_line_length,
        is_large_file,
    })
}

pub fn write_file(req: WriteFileRequest) -> AppResult<WriteFileResponse> {
    let path = PathBuf::from(&req.path);
    if req.path.trim().is_empty() {
        return Err(AppError::InvalidInput(
            "Path file tidak boleh kosong.".into(),
        ));
    }
    if path.is_dir() {
        return Err(AppError::InvalidInput(
            "Tidak dapat menulis ke path folder.".into(),
        ));
    }

    let size_bytes = req.content.len();
    fs::write(&path, req.content.as_bytes())?;

    Ok(WriteFileResponse {
        path: req.path,
        size_bytes,
    })
}

pub fn find_entry_file(req: FindEntryFileRequest) -> AppResult<Option<String>> {
    let root = PathBuf::from(&req.root_path);
    if !root.is_dir() {
        return Ok(None);
    }

    for candidate in ENTRY_FILE_PRIORITY {
        let candidate_path = root.join(candidate);
        if candidate_path.is_file() {
            return Ok(Some(candidate_path.to_string_lossy().into_owned()));
        }
    }

    let mut fallback_files: Vec<PathBuf> = fs::read_dir(&root)?
        .filter_map(|res| res.ok())
        .filter_map(|entry| {
            let file_type = entry.file_type().ok()?;
            if !file_type.is_file() {
                return None;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                return None;
            }
            let path = entry.path();
            if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
                if UNSUPPORTED_BINARY_EXTENSIONS.contains(&ext.to_lowercase().as_str()) {
                    return None;
                }
            }
            Some(path)
        })
        .collect();

    fallback_files.sort();
    Ok(fallback_files
        .first()
        .map(|p| p.to_string_lossy().into_owned()))
}

const SKIP_DIRS: &[&str] = &[
    "node_modules",
    "build",
    "target",
    "dist",
    "ios",
    "android",
    "macos",
    ".git",
    ".rpl_studio",
];

fn walk_workspace_files(
    root: &Path,
    dir: &Path,
    out: &mut Vec<WorkspaceFileItem>,
    max_files: usize,
) {
    if out.len() >= max_files {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut dirs = Vec::new();
    let mut files = Vec::new();

    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name == ".DS_Store" {
            continue;
        }
        let path = entry.path();
        if let Ok(ft) = entry.file_type() {
            if ft.is_dir() {
                if !name.starts_with('.') && !SKIP_DIRS.contains(&name.as_str()) {
                    dirs.push(path);
                }
            } else if ft.is_file() {
                // Include dotfiles like .env, .gitignore, .htaccess in Quick Open
                files.push((path, name));
            }
        }
    }

    files.sort_by(|a, b| a.1.cmp(&b.1));
    dirs.sort();

    for (path, file_name) in files {
        if out.len() >= max_files {
            return;
        }
        let relative_path = path
            .strip_prefix(root)
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .unwrap_or_else(|_| file_name.clone());
        out.push(WorkspaceFileItem {
            path: path.to_string_lossy().into_owned(),
            relative_path,
            file_name,
        });
    }

    for sub in dirs {
        walk_workspace_files(root, &sub, out, max_files);
    }
}

pub fn list_workspace_files(root_path: &str) -> AppResult<Vec<WorkspaceFileItem>> {
    let root = PathBuf::from(root_path);
    if !root.is_dir() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    walk_workspace_files(&root, &root, &mut out, 3000);
    Ok(out)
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
        let dir = std::env::temp_dir().join(format!("rpl_editor_test_{label}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn write_and_read_utf8_file_succeeds() {
        let root = make_temp_dir("rw");
        let file = root.join("main.rpl");
        let file_str = file.to_string_lossy().into_owned();

        let written = write_file(WriteFileRequest {
            path: file_str.clone(),
            content: "tampilkan \"Halo Rakoda\"".into(),
        })
        .unwrap();
        assert_eq!(written.size_bytes, 23);

        let read = read_file(ReadFileRequest { path: file_str }).unwrap();
        assert_eq!(read.file_name, "main.rpl");
        assert_eq!(read.content, "tampilkan \"Halo Rakoda\"");

        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn read_file_rejects_binary_nul_bytes() {
        let root = make_temp_dir("bin");
        let file = root.join("data.bin");
        fs::write(&file, [0x89, 0x50, 0x4E, 0x47, 0x00, 0x0A]).unwrap();

        let res = read_file(ReadFileRequest {
            path: file.to_string_lossy().into_owned(),
        });
        assert!(res.is_err());

        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn find_entry_file_follows_flutter_priority_order() {
        let root = make_temp_dir("entry");
        fs::write(root.join("README.md"), "# Hi").unwrap();
        fs::write(root.join("index.html"), "<h1>Hi</h1>").unwrap();
        fs::write(root.join("main.rpl"), "cetak 1").unwrap();

        let chosen = find_entry_file(FindEntryFileRequest {
            root_path: root.to_string_lossy().into_owned(),
        })
        .unwrap()
        .unwrap();
        assert!(chosen.ends_with("main.rpl"));

        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn read_file_flags_minified_and_multi_thousand_line_files_as_large() {
        let root = make_temp_dir("large_metrics");

        // Minified JS (like bootstrap.min.js): single 6,000-byte line
        let minified = root.join("bootstrap.min.js");
        fs::write(&minified, "a".repeat(6_000)).unwrap();
        let min_res = read_file(ReadFileRequest {
            path: minified.to_string_lossy().into_owned(),
        })
        .unwrap();
        assert_eq!(min_res.line_count, 1);
        assert_eq!(min_res.max_line_length, 6_000);
        assert!(min_res.is_large_file);

        // Multi-thousand line file (11,000 lines)
        let many_lines = root.join("big.log");
        let body = "line\n".repeat(11_000);
        fs::write(&many_lines, body).unwrap();
        let lines_res = read_file(ReadFileRequest {
            path: many_lines.to_string_lossy().into_owned(),
        })
        .unwrap();
        assert!(lines_res.line_count > 10_000);
        assert!(lines_res.is_large_file);

        fs::remove_dir_all(&root).unwrap();
    }
}
