use std::fs;
use std::io::{Cursor, Read, Write};
use std::path::Path;

use base64::Engine as _;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::core::error::{AppError, AppResult};
use crate::features::classroom::chat_db::MAX_ATTACHMENT_BYTES;

const MAX_STARTER_FILES: usize = 2_000;
const MAX_EXTRACTED_BYTES: u64 = 50 * 1024 * 1024; // 50 MB uncompressed cap against zip-bombs

const SKIP_DIRS: &[&str] = &[
    ".git",
    ".rpl_studio",
    "node_modules",
    "build",
    "target",
    "dist",
    "downloads",
];

fn add_dir_to_zip(
    root: &Path,
    dir: &Path,
    zip: &mut ZipWriter<Cursor<Vec<u8>>>,
    total_bytes: &mut usize,
) -> AppResult<()> {
    let entries = fs::read_dir(dir)?;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || SKIP_DIRS.contains(&name.as_str()) {
            continue;
        }
        let path = entry.path();
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_dir() {
            add_dir_to_zip(root, &path, zip, total_bytes)?;
        } else if ft.is_file() {
            let meta_len = fs::metadata(&path)?.len() as usize;
            if meta_len > MAX_ATTACHMENT_BYTES || *total_bytes + meta_len > MAX_ATTACHMENT_BYTES {
                return Err(AppError::InvalidInput(
                    "Ukuran starter project melebihi batas maksimal 20 MB.".into(),
                ));
            }
            let rel = path
                .strip_prefix(root)
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .unwrap_or(name);
            let bytes = fs::read(&path)?;
            *total_bytes += bytes.len();
            if *total_bytes > MAX_ATTACHMENT_BYTES {
                return Err(AppError::InvalidInput(
                    "Ukuran starter project melebihi batas maksimal 20 MB.".into(),
                ));
            }
            let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
            zip.start_file(rel, opts)
                .map_err(|e| AppError::Internal(format!("Gagal menambah file ke ZIP: {e}")))?;
            zip.write_all(&bytes)?;
        }
    }
    Ok(())
}

/// Zips a project folder into a base64 string (skipping build/node_modules/dotfiles, max 20 MB).
pub fn zip_project_to_base64(project_path: &str) -> AppResult<(String, String, usize)> {
    let root = Path::new(project_path);
    if !root.is_dir() {
        return Err(AppError::InvalidInput("Folder proyek tidak valid.".into()));
    }
    let project_name = root
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("starter_project");

    let cursor = Cursor::new(Vec::new());
    let mut zip = ZipWriter::new(cursor);
    let mut total_bytes = 0usize;
    add_dir_to_zip(root, root, &mut zip, &mut total_bytes)?;

    let cursor = zip
        .finish()
        .map_err(|e| AppError::Internal(format!("Gagal finalisasi ZIP: {e}")))?;
    let raw_zip = cursor.into_inner();
    if raw_zip.len() > MAX_ATTACHMENT_BYTES {
        return Err(AppError::InvalidInput(
            "Ukuran arsip ZIP melebihi batas 20 MB.".into(),
        ));
    }

    let b64 = base64::engine::general_purpose::STANDARD.encode(&raw_zip);
    Ok((format!("{project_name}.zip"), b64, raw_zip.len()))
}

/// Safely extracts a base64-encoded starter project ZIP into `project_path`
/// with Zip-Slip, symlink-escape, entry-count, and uncompressed zip-bomb protection.
pub fn extract_project_from_base64(project_path: &str, file_base64: &str) -> AppResult<usize> {
    let root = Path::new(project_path);
    if !root.is_dir() {
        return Err(AppError::InvalidInput(
            "Buka folder proyek terlebih dahulu untuk menerapkan starter project.".into(),
        ));
    }
    let root_canon = fs::canonicalize(root)?;

    let trimmed = file_base64.trim();
    // Base64 expands bytes by ~4/3; cap raw encoded size before allocating decoded buffer.
    if trimmed.len() > MAX_ATTACHMENT_BYTES * 2 {
        return Err(AppError::InvalidInput(
            "Data starter project melebihi batas ukuran maksimal.".into(),
        ));
    }

    let bytes = base64::engine::general_purpose::STANDARD
        .decode(trimmed)
        .map_err(|e| AppError::InvalidInput(format!("Data ZIP tidak valid: {e}")))?;

    let cursor = Cursor::new(bytes);
    let mut archive = ZipArchive::new(cursor)
        .map_err(|e| AppError::InvalidInput(format!("Arsip ZIP rusak: {e}")))?;

    if archive.len() > MAX_STARTER_FILES {
        return Err(AppError::InvalidInput(format!(
            "Arsip starter project berisi terlalu banyak file (maks {MAX_STARTER_FILES})."
        )));
    }

    let mut extracted_count = 0usize;
    let mut total_extracted_bytes = 0u64;
    for i in 0..archive.len() {
        let file = archive
            .by_index(i)
            .map_err(|e| AppError::Internal(format!("Gagal membaca entri ZIP: {e}")))?;

        // Strict Zip-Slip guard
        let Some(safe_rel) = file.enclosed_name().map(|p| p.to_path_buf()) else {
            continue;
        };

        let out_path = root_canon.join(&safe_rel);
        // Reject symlinks anywhere along the target path to prevent symlink-escape writes.
        if let Ok(meta) = out_path.symlink_metadata() {
            if meta.file_type().is_symlink() {
                return Err(AppError::InvalidInput(
                    "Ekstraksi dibatalkan: ditemukan symlink pada jalur tujuan.".into(),
                ));
            }
        }

        if file.is_dir() {
            fs::create_dir_all(&out_path)?;
            let dir_canon = fs::canonicalize(&out_path)?;
            if !dir_canon.starts_with(&root_canon) {
                return Err(AppError::InvalidInput(
                    "Ekstraksi dibatalkan: jalur tujuan keluar dari folder proyek.".into(),
                ));
            }
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent)?;
                let parent_canon = fs::canonicalize(parent)?;
                if !parent_canon.starts_with(&root_canon) {
                    return Err(AppError::InvalidInput(
                        "Ekstraksi dibatalkan: jalur file keluar dari folder proyek.".into(),
                    ));
                }
            }
            let remaining = MAX_EXTRACTED_BYTES.saturating_sub(total_extracted_bytes);
            let mut content = Vec::new();
            file.take(remaining.saturating_add(1))
                .read_to_end(&mut content)?;
            total_extracted_bytes = total_extracted_bytes.saturating_add(content.len() as u64);
            if total_extracted_bytes > MAX_EXTRACTED_BYTES {
                return Err(AppError::InvalidInput(
                    "Arsip starter project melebihi batas ukuran ekstraksi maksimal (50 MB).".into(),
                ));
            }
            fs::write(&out_path, content)?;
            extracted_count += 1;
        }
    }

    Ok(extracted_count)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;

    #[test]
    fn zip_and_extract_project_roundtrip_skips_ignored_dirs() {
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis();
        let src_dir = env::temp_dir().join(format!("rpl_sync_src_{ts}"));
        let dst_dir = env::temp_dir().join(format!("rpl_sync_dst_{ts}"));
        fs::create_dir_all(src_dir.join("src")).unwrap();
        fs::create_dir_all(src_dir.join("node_modules")).unwrap();
        fs::create_dir_all(&dst_dir).unwrap();

        fs::write(src_dir.join("main.rpl"), "cetak(\"starter\")").unwrap();
        fs::write(src_dir.join("src/helper.rpl"), "buat a = 1").unwrap();
        fs::write(src_dir.join("node_modules/skip.js"), "ignored").unwrap();

        let (file_name, b64, zip_len) =
            zip_project_to_base64(&src_dir.to_string_lossy()).unwrap();
        assert!(file_name.ends_with(".zip"));
        assert!(zip_len > 0);

        let count = extract_project_from_base64(&dst_dir.to_string_lossy(), &b64).unwrap();
        assert_eq!(count, 2);
        assert_eq!(
            fs::read_to_string(dst_dir.join("main.rpl")).unwrap(),
            "cetak(\"starter\")"
        );
        assert!(!dst_dir.join("node_modules/skip.js").exists());

        let _ = fs::remove_dir_all(&src_dir);
        let _ = fs::remove_dir_all(&dst_dir);
    }

    #[test]
    fn extract_project_rejects_oversized_decompressed_zip_payload() {
        use base64::Engine;
        use std::io::Cursor;

        // Build a highly-compressible zip bomb (~12 MB zeros compressed to ~12 KB)
        // that exceeds MAX_EXTRACTED_BYTES when expanded across a few entries.
        let mut buf = Cursor::new(Vec::new());
        {
            let mut zip = ZipWriter::new(&mut buf);
            let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
            let chunk = vec![b'A'; 10 * 1024 * 1024]; // 10 MB per entry
            for idx in 0..6 {
                zip.start_file(format!("file_{idx}.txt"), opts).unwrap();
                zip.write_all(&chunk).unwrap();
            }
            zip.finish().unwrap();
        }
        let b64 = base64::engine::general_purpose::STANDARD.encode(buf.into_inner());
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis();
        let dst_dir = env::temp_dir().join(format!("rpl_sync_bomb_{ts}"));
        fs::create_dir_all(&dst_dir).unwrap();

        let result = extract_project_from_base64(&dst_dir.to_string_lossy(), &b64);
        assert!(result.is_err());

        let _ = fs::remove_dir_all(&dst_dir);
    }
}
