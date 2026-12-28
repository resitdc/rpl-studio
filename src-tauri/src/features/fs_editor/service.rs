use std::fs;
use std::path::PathBuf;

use crate::core::error::{AppError, AppResult};
use crate::features::fs_editor::models::{
    FindEntryFileRequest, ReadFileRequest, ReadFileResponse, WriteFileRequest, WriteFileResponse,
};

const MAX_TEXT_FILE_BYTES: u64 = 20 * 1024 * 1024; // 20 MB safety guard for low-RAM PCs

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
            "Ukuran file melebihi batas maksimum editor (20 MB).".into(),
        ));
    }

    let bytes = fs::read(&path)?;
    if looks_binary(&bytes) {
        return Err(AppError::InvalidInput(
            "File biner tidak dapat dibuka di code editor.".into(),
        ));
    }

    let content = String::from_utf8(bytes)
        .map_err(|_| AppError::InvalidInput("File bukan teks UTF-8 yang valid.".into()))?;
    let size_bytes = content.len();
    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| req.path.clone());

    Ok(ReadFileResponse {
        path: req.path,
        file_name,
        content,
        size_bytes,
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
}
