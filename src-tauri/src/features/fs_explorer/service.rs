use std::fs;
use std::path::{Path, PathBuf};

use crate::core::error::{AppError, AppResult};
use crate::features::fs_explorer::models::{
    CreateEntryRequest, DeleteEntryRequest, FsEntry, ImportFilesRequest, ImportFilesResponse,
    PasteEntryRequest, ReadDirRequest, RenameEntryRequest,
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
        let Ok(item) = item else {
            continue;
        };
        let path = item.path();
        let name = item.file_name().to_string_lossy().into_owned();
        if !req.include_hidden && name.starts_with('.') {
            continue;
        }
        let Ok(ft) = item.file_type() else {
            continue;
        };
        let is_dir = ft.is_dir();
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

    let old_name = old_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("");
    if old_name == new_name {
        return Ok(entry_from_path(&old_path, old_path.is_dir()));
    }

    let is_case_only_rename = old_name.eq_ignore_ascii_case(new_name);
    if new_path.exists() && !is_case_only_rename {
        return Err(AppError::InvalidInput(format!(
            "Nama \"{new_name}\" sudah digunakan."
        )));
    }

    let is_dir = old_path.is_dir();
    if is_case_only_rename {
        // Two-step rename through a unique sibling temp name so case-insensitive
        // filesystems (macOS APFS / Windows NTFS) reliably update the filename casing.
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let temp_path = parent.join(format!(".rpl_case_rename_{nonce}_{new_name}"));
        fs::rename(&old_path, &temp_path)?;
        if let Err(err) = fs::rename(&temp_path, &new_path) {
            let _ = fs::rename(&temp_path, &old_path);
            return Err(err.into());
        }
    } else {
        fs::rename(&old_path, &new_path)?;
    }

    Ok(entry_from_path(&new_path, is_dir))
}

pub fn delete_entry(req: DeleteEntryRequest) -> AppResult<()> {
    let target = PathBuf::from(&req.path);
    if req.path.trim().is_empty() || target.parent().is_none() {
        return Err(AppError::InvalidInput(
            "Path tidak valid untuk dihapus.".into(),
        ));
    }
    let meta = fs::symlink_metadata(&target).map_err(|_| {
        AppError::InvalidInput("File atau folder tidak ditemukan.".into())
    })?;
    // Delete symlinks (including broken symlinks and directory symlinks) directly without following them
    if meta.file_type().is_symlink() || !meta.is_dir() {
        fs::remove_file(&target)?;
    } else {
        fs::remove_dir_all(&target)?;
    }
    Ok(())
}

fn unique_copy_destination(target_dir: &Path, src: &Path) -> PathBuf {
    let file_name = src
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "copy".into());
    let candidate = target_dir.join(&file_name);
    if !candidate.exists() {
        return candidate;
    }

    let is_dir = src.is_dir();
    let (stem, ext) = if is_dir {
        (file_name.as_str(), None)
    } else {
        match file_name.rfind('.') {
            Some(idx) if idx > 0 => (&file_name[..idx], Some(&file_name[idx..])),
            _ => (file_name.as_str(), None),
        }
    };

    for i in 1..=999 {
        let suffix = if i == 1 {
            " copy".to_string()
        } else {
            format!(" copy {i}")
        };
        let next_name = match ext {
            Some(e) => format!("{stem}{suffix}{e}"),
            None => format!("{stem}{suffix}"),
        };
        let next_path = target_dir.join(next_name);
        if !next_path.exists() {
            return next_path;
        }
    }
    target_dir.join(format!("{file_name}_copy"))
}

fn is_same_or_descendant(src: &Path, dst_dir: &Path) -> bool {
    let src_canon = fs::canonicalize(src).unwrap_or_else(|_| src.to_path_buf());
    let dst_canon = fs::canonicalize(dst_dir).unwrap_or_else(|_| dst_dir.to_path_buf());
    dst_canon == src_canon || dst_canon.starts_with(&src_canon)
}

pub fn copy_entry(req: PasteEntryRequest) -> AppResult<FsEntry> {
    let src = PathBuf::from(&req.source_path);
    let target_dir = PathBuf::from(&req.target_dir);
    if !src.exists() {
        return Err(AppError::InvalidInput(
            "File atau folder asal tidak ditemukan.".into(),
        ));
    }
    if !target_dir.is_dir() {
        return Err(AppError::InvalidInput(
            "Folder tujuan tempel tidak valid.".into(),
        ));
    }
    let is_dir = src.is_dir();
    if is_dir && is_same_or_descendant(&src, &target_dir) {
        return Err(AppError::InvalidInput(
            "Tidak dapat menyalin folder ke dalam dirinya sendiri.".into(),
        ));
    }

    let dst = unique_copy_destination(&target_dir, &src);
    if is_dir {
        copy_dir_recursive(&src, &dst)?;
    } else {
        fs::copy(&src, &dst)?;
    }
    Ok(entry_from_path(&dst, is_dir))
}

pub fn move_entry(req: PasteEntryRequest) -> AppResult<FsEntry> {
    let src = PathBuf::from(&req.source_path);
    let target_dir = PathBuf::from(&req.target_dir);
    if !src.exists() {
        return Err(AppError::InvalidInput(
            "File atau folder asal tidak ditemukan.".into(),
        ));
    }
    if !target_dir.is_dir() {
        return Err(AppError::InvalidInput(
            "Folder tujuan tempel tidak valid.".into(),
        ));
    }
    let is_dir = src.is_dir();
    if is_dir && is_same_or_descendant(&src, &target_dir) {
        return Err(AppError::InvalidInput(
            "Tidak dapat memindahkan folder ke dalam dirinya sendiri.".into(),
        ));
    }

    let file_name = src
        .file_name()
        .ok_or_else(|| AppError::InvalidInput("Nama file asal tidak valid.".into()))?;
    let dst = target_dir.join(file_name);

    let src_canon = fs::canonicalize(&src).unwrap_or_else(|_| src.clone());
    let dst_parent_canon = fs::canonicalize(&target_dir).unwrap_or_else(|_| target_dir.clone());
    if src_canon.parent() == Some(dst_parent_canon.as_path()) {
        return Ok(entry_from_path(&src, is_dir));
    }

    if dst.exists() {
        return Err(AppError::InvalidInput(format!(
            "\"{}\" sudah ada di folder tujuan.",
            file_name.to_string_lossy()
        )));
    }

    if fs::rename(&src, &dst).is_err() {
        if is_dir {
            copy_dir_recursive(&src, &dst)?;
            fs::remove_dir_all(&src)?;
        } else {
            fs::copy(&src, &dst)?;
            fs::remove_file(&src)?;
        }
    }
    Ok(entry_from_path(&dst, is_dir))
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
        if src.file_name().is_none() {
            continue;
        }
        if src.is_dir() && is_same_or_descendant(&src, &target_dir) {
            return Err(AppError::InvalidInput(
                "Tidak dapat mengimpor folder ke dalam dirinya sendiri.".into(),
            ));
        }
        let dst = unique_copy_destination(&target_dir, &src);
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

    #[test]
    fn copy_and_move_entry_handle_duplicates_folders_and_self_guard() {
        let root = make_temp_dir("copy_move");
        let sub = root.join("sub");
        fs::create_dir(&sub).unwrap();
        let file = root.join("main.rpl");
        fs::write(&file, "cetak \"hi\"").unwrap();

        // Copy into same folder auto-generates `main copy.rpl`
        let dup = copy_entry(PasteEntryRequest {
            source_path: file.to_string_lossy().into_owned(),
            target_dir: root.to_string_lossy().into_owned(),
        })
        .unwrap();
        assert_eq!(dup.name, "main copy.rpl");
        assert!(root.join("main copy.rpl").is_file());

        // Move `main copy.rpl` into `sub`
        let moved = move_entry(PasteEntryRequest {
            source_path: dup.path,
            target_dir: sub.to_string_lossy().into_owned(),
        })
        .unwrap();
        assert_eq!(moved.name, "main copy.rpl");
        assert!(!root.join("main copy.rpl").exists());
        assert!(sub.join("main copy.rpl").is_file());

        // Guard against copying folder into itself
        assert!(copy_entry(PasteEntryRequest {
            source_path: sub.to_string_lossy().into_owned(),
            target_dir: sub.to_string_lossy().into_owned(),
        })
        .is_err());

        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn rename_supports_case_only_change_and_import_blocks_self_descendant() {
        let root = make_temp_dir("case_and_import");
        let created = create_file(CreateEntryRequest {
            parent_path: root.to_string_lossy().into_owned(),
            name: "main.rpl".into(),
        })
        .unwrap();

        let renamed = rename_entry(RenameEntryRequest {
            old_path: created.path,
            new_name: "Main.rpl".into(),
        })
        .unwrap();
        assert_eq!(renamed.name, "Main.rpl");

        // Importing a directory into itself or its child must fail
        let sub = root.join("nested");
        fs::create_dir(&sub).unwrap();
        assert!(import_files(ImportFilesRequest {
            target_dir: sub.to_string_lossy().into_owned(),
            source_paths: vec![root.to_string_lossy().into_owned()],
        })
        .is_err());

        // Importing an existing file name into the same directory should not silently overwrite
        let original = root.join("note.txt");
        fs::write(&original, "original").unwrap();
        let src_other = make_temp_dir("import_dup_src");
        let incoming = src_other.join("note.txt");
        fs::write(&incoming, "incoming").unwrap();
        let res = import_files(ImportFilesRequest {
            target_dir: root.to_string_lossy().into_owned(),
            source_paths: vec![incoming.to_string_lossy().into_owned()],
        })
        .unwrap();
        assert_eq!(res.count, 1);
        assert_eq!(fs::read_to_string(&original).unwrap(), "original");
        assert!(root.join("note copy.txt").is_file());

        fs::remove_dir_all(&root).unwrap();
        fs::remove_dir_all(&src_other).unwrap();
    }
}
