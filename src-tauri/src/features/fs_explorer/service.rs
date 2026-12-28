use std::fs;
use std::path::{Path, PathBuf};

use crate::core::error::{AppError, AppResult};
use crate::features::fs_explorer::models::{
    CreateEntryRequest, DeleteEntryRequest, FsEntry, ImportFilesRequest, ImportFilesResponse,
    ReadDirRequest, RenameEntryRequest,
};

fn validate_entry_name(name: &str) -> AppResult<&str> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput("Nama tidak boleh kosong.".into()));
    }
    if trimmed == "." || trimmed == ".." || trimmed.contains('/') || trimmed.contains('\\') {
        return Err(AppError::InvalidInput(
            "Nama tidak boleh mengandung karakter path ('/', '\\', atau '..').".into(),
        ));
    }
    Ok(trimmed)
}

fn entry_from_path(path: &Path, is_dir: bool) -> FsEntry {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned());
    let extension = if is_dir {
        None
    } else {
        path.extension()
            .map(|e| e.to_string_lossy().to_lowercase())
    };
    FsEntry {
        name,
        path: path.to_string_lossy().into_owned(),
        is_dir,
        extension,
    }
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> AppResult<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir_recursive(&src_path, &dst_path)?;
        } else if file_type.is_file() {
            fs::copy(&src_path, &dst_path)?;
        }
    }
    Ok(())
}

pub fn read_dir(req: ReadDirRequest) -> AppResult<Vec<FsEntry>> {
    let dir_path = PathBuf::from(&req.path);
    if !dir_path.exists() {
        return Err(AppError::InvalidInput(format!(
            "Folder tidak ditemukan: {}",
            req.path
        )));
    }
    if !dir_path.is_dir() {
        return Err(AppError::InvalidInput(format!(
            "Path bukan folder: {}",
            req.path
        )));
    }

    let mut entries = Vec::new();
    for item in fs::read_dir(&dir_path)? {
        let item = item?;
        let path = item.path();
        let name = item.file_name().to_string_lossy().into_owned();
        if !req.include_hidden && name.starts_with('.') {
            continue;
        }
        let is_dir = item.file_type()?.is_dir();
        entries.push(entry_from_path(&path, is_dir));
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(entries)
}

pub fn create_file(req: CreateEntryRequest) -> AppResult<FsEntry> {
    let name = validate_entry_name(&req.name)?;
    let parent = PathBuf::from(&req.parent_path);
    if !parent.is_dir() {
        return Err(AppError::InvalidInput(
            "Folder tujuan tidak valid.".into(),
        ));
    }
    let target = parent.join(name);
    if target.exists() {
        return Err(AppError::InvalidInput(format!(
            "File atau folder \"{name}\" sudah ada."
        )));
    }
    fs::File::create(&target)?;
    Ok(entry_from_path(&target, false))
}

pub fn create_dir(req: CreateEntryRequest) -> AppResult<FsEntry> {
    let name = validate_entry_name(&req.name)?;
    let parent = PathBuf::from(&req.parent_path);
    if !parent.is_dir() {
        return Err(AppError::InvalidInput(
            "Folder tujuan tidak valid.".into(),
        ));
    }
    let target = parent.join(name);
    if target.exists() {
        return Err(AppError::InvalidInput(format!(
            "File atau folder \"{name}\" sudah ada."
        )));
    }
    fs::create_dir(&target)?;
    Ok(entry_from_path(&target, true))
}

pub fn rename_entry(req: RenameEntryRequest) -> AppResult<FsEntry> {
    let new_name = validate_entry_name(&req.new_name)?;
    let old_path = PathBuf::from(&req.old_path);
    if !old_path.exists() {
        return Err(AppError::InvalidInput(
            "File atau folder asal tidak ditemukan.".into(),
        ));
    }
    let parent = old_path
        .parent()
        .ok_or_else(|| AppError::InvalidInput("Tidak dapat mengubah nama root.".into()))?;
    let new_path = parent.join(new_name);
    if new_path.exists() {
        return Err(AppError::InvalidInput(format!(
            "Nama \"{new_name}\" sudah digunakan."
        )));
    }
    let is_dir = old_path.is_dir();
    fs::rename(&old_path, &new_path)?;
    Ok(entry_from_path(&new_path, is_dir))
}

pub fn delete_entry(req: DeleteEntryRequest) -> AppResult<()> {
    let target = PathBuf::from(&req.path);
    if req.path.trim().is_empty() || target.parent().is_none() {
        return Err(AppError::InvalidInput(
            "Path tidak valid untuk dihapus.".into(),
        ));
    }
    if !target.exists() {
        return Err(AppError::InvalidInput(
            "File atau folder tidak ditemukan.".into(),
        ));
    }
    if target.is_dir() {
        fs::remove_dir_all(&target)?;
    } else {
        fs::remove_file(&target)?;
    }
    Ok(())
}

pub fn import_files(req: ImportFilesRequest) -> AppResult<ImportFilesResponse> {
    let target_dir = PathBuf::from(&req.target_dir);
    if !target_dir.is_dir() {
        return Err(AppError::InvalidInput(
            "Folder tujuan impor tidak valid.".into(),
        ));
    }

    let mut imported_paths = Vec::new();
    for raw_src in &req.source_paths {
        let src = PathBuf::from(raw_src);
        if !src.exists() {
            continue;
        }
        let Some(file_name) = src.file_name() else {
            continue;
        };
        let dst = target_dir.join(file_name);
        if dst == src {
            continue;
        }
        if src.is_dir() {
            copy_dir_recursive(&src, &dst)?;
        } else if src.is_file() {
            fs::copy(&src, &dst)?;
        }
        imported_paths.push(dst.to_string_lossy().into_owned());
    }

    let count = imported_paths.len();
    Ok(ImportFilesResponse {
        imported_paths,
        count,
    })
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
        let dir = std::env::temp_dir().join(format!("rpl_studio_test_{label}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn read_dir_sorts_dirs_first_and_hides_dotfiles() {
        let root = make_temp_dir("sort");
        fs::File::create(root.join("zebra.rpl")).unwrap();
        fs::File::create(root.join("alpha.rpl")).unwrap();
        fs::File::create(root.join(".hidden")).unwrap();
        fs::create_dir(root.join("src")).unwrap();
        fs::create_dir(root.join("assets")).unwrap();

        let entries = read_dir(ReadDirRequest {
            path: root.to_string_lossy().into_owned(),
            include_hidden: false,
        })
        .unwrap();

        let names: Vec<&str> = entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, vec!["assets", "src", "alpha.rpl", "zebra.rpl"]);

        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn create_rename_delete_lifecycle_and_validation() {
        let root = make_temp_dir("crud");
        let root_str = root.to_string_lossy().into_owned();

        assert!(create_file(CreateEntryRequest {
            parent_path: root_str.clone(),
            name: "../evil.rpl".into(),
        })
        .is_err());

        let created = create_file(CreateEntryRequest {
            parent_path: root_str.clone(),
            name: "main.rpl".into(),
        })
        .unwrap();
        assert_eq!(created.extension.as_deref(), Some("rpl"));
        assert!(create_file(CreateEntryRequest {
            parent_path: root_str.clone(),
            name: "main.rpl".into(),
        })
        .is_err());

        let renamed = rename_entry(RenameEntryRequest {
            old_path: created.path,
            new_name: "app.rpl".into(),
        })
        .unwrap();
        assert_eq!(renamed.name, "app.rpl");

        delete_entry(DeleteEntryRequest { path: renamed.path }).unwrap();
        assert!(!root.join("app.rpl").exists());

        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn import_files_copies_files_and_folders() {
        let src_dir = make_temp_dir("import_src");
        let dst_dir = make_temp_dir("import_dst");

        let src_file = src_dir.join("hello.rpl");
        fs::write(&src_file, "cetak \"halo\"").unwrap();

        let src_sub = src_dir.join("assets");
        fs::create_dir(&src_sub).unwrap();
        fs::write(src_sub.join("note.txt"), "ok").unwrap();

        let res = import_files(ImportFilesRequest {
            target_dir: dst_dir.to_string_lossy().into_owned(),
            source_paths: vec![
                src_file.to_string_lossy().into_owned(),
                src_sub.to_string_lossy().into_owned(),
            ],
        })
        .unwrap();

        assert_eq!(res.count, 2);
        assert_eq!(
            fs::read_to_string(dst_dir.join("hello.rpl")).unwrap(),
            "cetak \"halo\""
        );
        assert_eq!(
            fs::read_to_string(dst_dir.join("assets").join("note.txt")).unwrap(),
            "ok"
        );

        fs::remove_dir_all(&src_dir).unwrap();
        fs::remove_dir_all(&dst_dir).unwrap();
    }
}
