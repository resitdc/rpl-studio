use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartStaticServerRequest {
    pub root_path: String,
    #[serde(default = "default_port")]
    pub port: u16,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartPhpServerRequest {
    pub root_path: String,
    #[serde(default = "default_port")]
    pub port: u16,
    pub php_path: Option<String>,
}

fn default_port() -> u16 {
    8000
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalServerStatus {
    pub is_running: bool,
    /// `"static"` | `"php"` | `None`
    pub kind: Option<String>,
    pub port: Option<u16>,
    pub local_url: Option<String>,
    pub network_url: Option<String>,
    pub root_path: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectProjectTypeRequest {
    pub root_path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectProjectTypeResponse {
    /// `"php-web"` | `"static-html"` | `"none"`
    pub project_type: String,
}
