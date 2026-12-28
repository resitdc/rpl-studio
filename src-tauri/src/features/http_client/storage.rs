use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::core::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedKeyValue {
    pub id: String,
    pub enabled: bool,
    pub key: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedHttpRequest {
    pub id: String,
    pub name: String,
    pub method: String,
    pub url: String,
    #[serde(default)]
    pub headers: Vec<SavedKeyValue>,
    #[serde(default = "default_body_type")]
    pub body_type: String,
    #[serde(default)]
    pub json_body: String,
    #[serde(default)]
    pub form_fields: Vec<SavedKeyValue>,
    pub updated_at: u64,
}

fn default_body_type() -> String {
    "none".to_string()
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpWorkspaceData {
    #[serde(default)]
    pub collections: Vec<SavedHttpRequest>,
    #[serde(default)]
    pub env_vars: Vec<SavedKeyValue>,
}

pub fn load_workspace_data(project_path: &str) -> AppResult<HttpWorkspaceData> {
    if project_path.trim().is_empty() {
        return Ok(HttpWorkspaceData::default());
    }
    let file = Path::new(project_path)
        .join(".rpl_studio")
        .join("http_collections.json");
    if !file.exists() {
        return Ok(HttpWorkspaceData::default());
    }
    let content = fs::read_to_string(&file)?;
    let parsed: HttpWorkspaceData = serde_json::from_str(&content).unwrap_or_default();
    Ok(parsed)
}

pub fn save_workspace_data(project_path: &str, data: &HttpWorkspaceData) -> AppResult<()> {
    if project_path.trim().is_empty() {
        return Ok(());
    }
    let dir = Path::new(project_path).join(".rpl_studio");
    fs::create_dir_all(&dir)?;
    let file = dir.join("http_collections.json");
    let json = serde_json::to_string_pretty(data)
        .map_err(|e| AppError::Internal(format!("Gagal simpan http_collections.json: {e}")))?;
    fs::write(file, json)?;
    Ok(())
}
