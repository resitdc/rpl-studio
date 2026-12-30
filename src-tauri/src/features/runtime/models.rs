use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemRuntimeInfo {
    pub os: String,
    pub arch: String,
    /// `"desktop"` allows managed downloads from `rpl-studio-runtime` + system PATH;
    /// `"playstore"` uses Google Play compliant built-in engines (no external executable downloads).
    pub distribution_mode: String,
    pub allow_external_downloads: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeTarget {
    pub url: String,
    #[serde(default)]
    pub sha256: String,
    #[serde(default)]
    pub size: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuiltInRuntimeInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub language_key: String,
    pub toggleable: bool,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeVersionEntry {
    pub id: String,
    pub runtime_key: String,
    pub version: String,
    pub is_latest: bool,
    pub is_compatible: bool,
    pub is_installed: bool,
    pub install_path: Option<String>,
    pub target: Option<RuntimeTarget>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeManifestResponse {
    pub system_info: SystemRuntimeInfo,
    pub built_in_runtimes: Vec<BuiltInRuntimeInfo>,
    pub entries: Vec<RuntimeVersionEntry>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadRuntimeRequest {
    pub runtime_key: String,
    pub version: String,
    pub url: String,
    #[serde(default)]
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeProgressEvent {
    pub runtime_id: String,
    pub stage: String,
    pub progress: f64,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub message: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteRuntimeRequest {
    pub runtime_key: String,
    pub version: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListInstalledRequest {
    pub language: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledVersionOption {
    pub label: String,
    pub exe_path: String,
    /// `"managed"` (downloaded into app_data/runtimes) or `"system"` (found on PATH).
    pub source: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListInstalledResponse {
    pub language: String,
    pub options: Vec<InstalledVersionOption>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecuteCodeRequest {
    pub file_path: String,
    pub content: String,
    pub exe_path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedImageInfo {
    pub path: String,
    pub file_name: String,
    pub data_url: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecuteCodeResponse {
    pub output: String,
    pub exit_code: i32,
    pub duration_ms: u64,
    pub timed_out: bool,
    pub generated_image: Option<GeneratedImageInfo>,
}
