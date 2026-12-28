use std::fs;
use std::path::{Path, PathBuf};

use crate::core::error::{AppError, AppResult};
use crate::features::database::models::{DbConnectionConfig, QueryHistoryItem};

const MAX_HISTORY_ITEMS: usize = 200;

fn rpl_studio_dir(project_path: &str) -> AppResult<PathBuf> {
    if project_path.trim().is_empty() {
        return Err(AppError::InvalidInput("Path proyek tidak boleh kosong.".into()));
    }
    let dir = Path::new(project_path).join(".rpl_studio");
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

pub fn load_connections(project_path: &str) -> AppResult<Vec<DbConnectionConfig>> {
    if project_path.trim().is_empty() {
        return Ok(Vec::new());
    }
    let file = Path::new(project_path)
        .join(".rpl_studio")
        .join("connections.json");
    if !file.exists() {
        return Ok(Vec::new());
    }
    let content = fs::read_to_string(&file)?;
    let list: Vec<DbConnectionConfig> = serde_json::from_str(&content).unwrap_or_default();
    Ok(list)
}

pub fn save_connections(
    project_path: &str,
    connections: &[DbConnectionConfig],
) -> AppResult<()> {
    if project_path.trim().is_empty() {
        return Ok(());
    }
    let dir = rpl_studio_dir(project_path)?;
    let file = dir.join("connections.json");
    let json = serde_json::to_string_pretty(connections)
        .map_err(|e| AppError::Internal(format!("Gagal serialisasi connections.json: {e}")))?;
    fs::write(file, json)?;
    Ok(())
}

pub fn load_query_history(project_path: &str) -> AppResult<Vec<QueryHistoryItem>> {
    if project_path.trim().is_empty() {
        return Ok(Vec::new());
    }
    let file = Path::new(project_path)
        .join(".rpl_studio")
        .join("query_history.json");
    if !file.exists() {
        return Ok(Vec::new());
    }
    let content = fs::read_to_string(&file)?;
    let list: Vec<QueryHistoryItem> = serde_json::from_str(&content).unwrap_or_default();
    Ok(list)
}

pub fn save_query_history(
    project_path: &str,
    history: &[QueryHistoryItem],
) -> AppResult<()> {
    if project_path.trim().is_empty() {
        return Ok(());
    }
    let dir = rpl_studio_dir(project_path)?;
    let file = dir.join("query_history.json");
    let capped: Vec<&QueryHistoryItem> = history.iter().take(MAX_HISTORY_ITEMS).collect();
    let json = serde_json::to_string_pretty(&capped)
        .map_err(|e| AppError::Internal(format!("Gagal serialisasi query_history.json: {e}")))?;
    fs::write(file, json)?;
    Ok(())
}
