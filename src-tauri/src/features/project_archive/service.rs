use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

use crate::core::error::{AppError, AppResult};
use crate::features::project_archive::models::ExportZipResponse;

fn should_skip_entry(name: &str, is_dir: bool) -> bool {
    if name.starts_with('.') {
        return true;
    }
    if is_dir && name.to_lowercase().starts_with("build") {
        return true;
    }
    false
}

fn add_dir_to_zip(
    root: &Path,
    current: &Path,
    zip: &mut ZipWriter<File>,
    options: SimpleFileOptions,
    file_count: &mut usize,
) -> AppResult<()> {
    for entry in fs::read_dir(current)? {
        let entry = entry?;
        let path = entry.path();
        let file_type = entry.file_type()?;
        let name = entry.file_name().to_string_lossy().into_owned();

        if should_skip_entry(&name, file_type.is_dir()) {
            continue;
        }

        let rel_path = path
            .strip_prefix(root)
            .map_err(|e| AppError::Internal(e.to_string()))?;
        let zip_name = rel_path.to_string_lossy().replace('\\', "/");

        if file_type.is_dir() {
            add_dir_to_zip(root, &path, zip, options, file_count)?;
        } else if file_type.is_file() {
            zip.start_file(&zip_name, options)
                .map_err(|e| AppError::Internal(format!("Gagal menambah file ke ZIP: {e}")))?;
            let mut src = File::open(&path)?;
            io::copy(&mut src, zip)?;
            *file_count += 1;
        }
    }
    Ok(())
}

pub fn export_project_to_zip(
    project_path: &str,
    output_dir: &Path,
) -> AppResult<ExportZipResponse> {
    let root = PathBuf::from(project_path);
    if !root.is_dir() {
        return Err(AppError::InvalidInput(format!(
            "Folder project tidak ditemukan: {project_path}"
        )));
    }

    fs::create_dir_all(output_dir)?;

    let project_name = root
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "project".into());
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let file_name = format!("{project_name}_{timestamp}.zip");
    let output_path = output_dir.join(&file_name);

    let file = File::create(&output_path)?;
    let mut zip = ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let mut file_count = 0usize;

    add_dir_to_zip(&root, &root, &mut zip, options, &mut file_count)?;
    zip.finish()
        .map_err(|e| AppError::Internal(format!("Gagal menyelesaikan arsip ZIP: {e}")))?;

    Ok(ExportZipResponse {
        output_path: output_path.to_string_lossy().into_owned(),
        file_name,
        file_count,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use zip::ZipArchive;

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("rpl_zip_test_{label}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn export_project_zip_skips_hidden_and_build_dirs() {
        let proj = make_temp_dir("proj");
        let out_dir = make_temp_dir("out");

        fs::write(proj.join("main.rpl"), "tampilkan \"halo\"").unwrap();
        fs::write(proj.join(".env"), "SECRET=1").unwrap();
        fs::create_dir(proj.join(".git")).unwrap();
        fs::write(proj.join(".git").join("HEAD"), "ref: main").unwrap();
        fs::create_dir(proj.join("build_output")).unwrap();
        fs::write(proj.join("build_output").join("app.bin"), "bin").unwrap();
        fs::create_dir(proj.join("src")).unwrap();
        fs::write(proj.join("src").join("utils.rpl"), "cetak 1").unwrap();

        let res = export_project_to_zip(&proj.to_string_lossy(), &out_dir).unwrap();
        assert_eq!(res.file_count, 2);
        assert!(res.file_name.ends_with(".zip"));

        let archive_file = File::open(&res.output_path).unwrap();
        let mut archive = ZipArchive::new(archive_file).unwrap();
        let mut names = Vec::new();
        for i in 0..archive.len() {
            names.push(archive.by_index(i).unwrap().name().to_string());
        }
        names.sort();
        assert_eq!(names, vec!["main.rpl", "src/utils.rpl"]);

        fs::remove_dir_all(&proj).unwrap();
        fs::remove_dir_all(&out_dir).unwrap();
    }
}
