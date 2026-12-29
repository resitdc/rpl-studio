use std::fs;
use std::path::{Path, PathBuf};

use crate::core::error::{AppError, AppResult};
use crate::features::fs_search::models::{
    ReplaceWorkspaceRequest, ReplaceWorkspaceResponse, SearchFileResult, SearchMatch,
    SearchWorkspaceRequest, SearchWorkspaceResponse,
};

const DEFAULT_MAX_MATCHES: usize = 2000;
const MAX_SEARCH_FILE_BYTES: u64 = 5 * 1024 * 1024; // 5 MB cap per file for low-RAM PCs

const IGNORED_DIRS: &[&str] = &[
    "build",
    "ios",
    "android",
    "macos",
    "node_modules",
    "target",
    "dist",
];

const IGNORED_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "pdf", "zip", "tar", "gz", "exe", "dll",
    "so", "dylib", "db", "sqlite", "sqlite3", "xls", "xlsx",
];

fn should_skip_dir(name: &str) -> bool {
    name.starts_with('.') || IGNORED_DIRS.contains(&name.to_lowercase().as_str())
}

fn should_skip_file(path: &Path, name: &str) -> bool {
    if name.starts_with('.') {
        return true;
    }
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        if IGNORED_EXTENSIONS.contains(&ext.to_lowercase().as_str()) {
            return true;
        }
    }
    false
}

fn read_searchable_text(path: &Path) -> Option<String> {
    let meta = fs::metadata(path).ok()?;
    if meta.len() > MAX_SEARCH_FILE_BYTES {
        return None;
    }
    let bytes = fs::read(path).ok()?;
    let sample_len = bytes.len().min(4096);
    if bytes[..sample_len].contains(&0) {
        return None;
    }
    String::from_utf8(bytes).ok()
}

fn collect_text_files(_root: &Path, current: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(current) else {
        return;
    };
    let mut dirs = Vec::new();
    let mut files = Vec::new();

    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if ft.is_dir() {
            if !should_skip_dir(&name) {
                dirs.push(path);
            }
        } else if ft.is_file() && !should_skip_file(&path, &name) {
            files.push(path);
        }
    }

    dirs.sort();
    files.sort();
    out.extend(files);
    for dir in dirs {
        collect_text_files(_root, &dir, out);
    }
}

fn replace_case_insensitive(content: &str, query: &str, replacement: &str) -> (String, usize) {
    if query.is_empty() {
        return (content.to_string(), 0);
    }
    let lower_query = query.to_lowercase();

    // Only use byte-offset slicing when both content and query are pure ASCII,
    // where 1-to-1 byte correspondence with `to_lowercase()` is guaranteed.
    // Non-ASCII strings (e.g. 'İ' +1B paired with 'ẞ' -1B) must use char-based matching
    // so byte offsets never shift across UTF-8 character boundaries.
    if !content.is_ascii() || !query.is_ascii() {
        return replace_case_insensitive_unicode(content, &lower_query, replacement);
    }

    let lower_content = content.to_ascii_lowercase();
    let mut result = String::with_capacity(content.len());
    let mut count = 0usize;
    let mut last_idx = 0usize;

    for (idx, _) in lower_content.match_indices(&lower_query) {
        if idx < last_idx {
            continue;
        }
        result.push_str(&content[last_idx..idx]);
        result.push_str(replacement);
        last_idx = idx + lower_query.len();
        count += 1;
    }

    if count == 0 {
        return (content.to_string(), 0);
    }
    result.push_str(&content[last_idx..]);
    (result, count)
}

fn replace_case_insensitive_unicode(
    content: &str,
    lower_query: &str,
    replacement: &str,
) -> (String, usize) {
    let query_chars: Vec<char> = lower_query.chars().collect();
    let content_chars: Vec<char> = content.chars().collect();
    if query_chars.is_empty() || content_chars.len() < query_chars.len() {
        return (content.to_string(), 0);
    }

    let mut result = String::with_capacity(content.len());
    let mut count = 0usize;
    let mut i = 0usize;
    while i < content_chars.len() {
        if i + query_chars.len() <= content_chars.len() {
            let slice: String = content_chars[i..i + query_chars.len()]
                .iter()
                .collect::<String>()
                .to_lowercase();
            if slice == lower_query {
                result.push_str(replacement);
                i += query_chars.len();
                count += 1;
                continue;
            }
        }
        result.push(content_chars[i]);
        i += 1;
    }
    (result, count)
}

pub fn search_workspace(req: SearchWorkspaceRequest) -> AppResult<SearchWorkspaceResponse> {
    let root = PathBuf::from(&req.root_path);
    if !root.is_dir() {
        return Err(AppError::InvalidInput(format!(
            "Folder pencarian tidak valid: {}",
            req.root_path
        )));
    }
    let query = req.query.trim();
    if query.is_empty() {
        return Ok(SearchWorkspaceResponse {
            results: Vec::new(),
            total_matches: 0,
            truncated: false,
        });
    }

    let lower_query = query.to_lowercase();
    let max_matches = req.max_results.unwrap_or(DEFAULT_MAX_MATCHES);
    let mut files = Vec::new();
    collect_text_files(&root, &root, &mut files);

    let mut results = Vec::new();
    let mut total_matches = 0usize;
    let mut truncated = false;

    for file_path in files {
        if total_matches >= max_matches {
            truncated = true;
            break;
        }
        let Some(content) = read_searchable_text(&file_path) else {
            continue;
        };

        let mut matches = Vec::new();
        for (idx, line) in content.lines().enumerate() {
            if line.to_lowercase().contains(&lower_query) {
                matches.push(SearchMatch {
                    line_number: idx + 1,
                    line_text: line.trim().to_string(),
                });
                total_matches += 1;
                if total_matches >= max_matches {
                    truncated = true;
                    break;
                }
            }
        }

        if !matches.is_empty() {
            let file_name = file_path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            let relative_path = file_path
                .strip_prefix(&root)
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .unwrap_or_else(|_| file_name.clone());

            results.push(SearchFileResult {
                file_path: file_path.to_string_lossy().into_owned(),
                file_name,
                relative_path,
                matches,
            });
        }
    }

    Ok(SearchWorkspaceResponse {
        results,
        total_matches,
        truncated,
    })
}

pub fn replace_workspace(req: ReplaceWorkspaceRequest) -> AppResult<ReplaceWorkspaceResponse> {
    let root = PathBuf::from(&req.root_path);
    if !root.is_dir() {
        return Err(AppError::InvalidInput(format!(
            "Folder target tidak valid: {}",
            req.root_path
        )));
    }
    if req.query.is_empty() {
        return Err(AppError::InvalidInput(
            "Kata kunci pencarian tidak boleh kosong.".into(),
        ));
    }

    let mut files = Vec::new();
    collect_text_files(&root, &root, &mut files);

    let mut replaced_count = 0usize;
    let mut modified_paths = Vec::new();

    for file_path in files {
        let Some(content) = read_searchable_text(&file_path) else {
            continue;
        };
        let (updated, count) = replace_case_insensitive(&content, &req.query, &req.replacement);
        if count > 0 {
            fs::write(&file_path, updated.as_bytes())?;
            replaced_count += count;
            modified_paths.push(file_path.to_string_lossy().into_owned());
        }
    }

    let file_count = modified_paths.len();
    Ok(ReplaceWorkspaceResponse {
        replaced_count,
        file_count,
        modified_paths,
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
        let dir = std::env::temp_dir().join(format!("rpl_search_test_{label}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn search_workspace_matches_case_insensitively_and_skips_ignored_dirs() {
        let root = make_temp_dir("find");
        fs::write(root.join("main.rpl"), "tampilkan \"Halo\"\ncetak \"halo dunia\"").unwrap();
        fs::create_dir(root.join("node_modules")).unwrap();
        fs::write(root.join("node_modules").join("dep.js"), "halo").unwrap();
        fs::create_dir(root.join("build")).unwrap();
        fs::write(root.join("build").join("out.js"), "halo").unwrap();
        fs::write(root.join(".hidden.rpl"), "halo").unwrap();

        let res = search_workspace(SearchWorkspaceRequest {
            root_path: root.to_string_lossy().into_owned(),
            query: "HALO".into(),
            max_results: None,
        })
        .unwrap();

        assert_eq!(res.results.len(), 1);
        assert_eq!(res.results[0].file_name, "main.rpl");
        assert_eq!(res.total_matches, 2);
        assert!(!res.truncated);

        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn replace_workspace_replaces_case_insensitively_across_files() {
        let root = make_temp_dir("replace");
        fs::write(root.join("a.rpl"), "tampilkan \"Halo\" // halo").unwrap();
        fs::write(root.join("b.rpl"), "cetak \"HALO\"").unwrap();
        fs::write(root.join("c.rpl"), "cetak \"tidak cocok\"").unwrap();

        let res = replace_workspace(ReplaceWorkspaceRequest {
            root_path: root.to_string_lossy().into_owned(),
            query: "halo".into(),
            replacement: "hai".into(),
        })
        .unwrap();

        assert_eq!(res.replaced_count, 3);
        assert_eq!(res.file_count, 2);
        assert_eq!(
            fs::read_to_string(root.join("a.rpl")).unwrap(),
            "tampilkan \"hai\" // hai"
        );
        assert_eq!(
            fs::read_to_string(root.join("b.rpl")).unwrap(),
            "cetak \"hai\""
        );

        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn replace_workspace_handles_unicode_case_folding_without_panic() {
        let root = make_temp_dir("unicode_replace");
        // Turkish dotted capital 'İ' (U+0130, 2 bytes) lowercases to 'i\u{307}' (3 bytes)
        let content = "İstanbul halo İZMİR Halo 🚀";
        fs::write(root.join("uni.rpl"), content).unwrap();

        let res = replace_workspace(ReplaceWorkspaceRequest {
            root_path: root.to_string_lossy().into_owned(),
            query: "halo".into(),
            replacement: "hai".into(),
        })
        .unwrap();

        assert_eq!(res.replaced_count, 2);
        assert_eq!(
            fs::read_to_string(root.join("uni.rpl")).unwrap(),
            "İstanbul hai İZMİR hai 🚀"
        );

        fs::remove_dir_all(&root).unwrap();
    }
}
