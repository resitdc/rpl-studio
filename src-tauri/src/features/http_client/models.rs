use std::collections::HashMap;

use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpKeyValue {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpSendRequest {
    pub method: String,
    pub url: String,
    #[serde(default)]
    pub headers: Vec<HttpKeyValue>,
    /// `"none"` | `"json"` | `"form-data"`
    #[serde(default = "default_body_type")]
    pub body_type: String,
    #[serde(default)]
    pub raw_body: String,
    #[serde(default)]
    pub form_fields: Vec<HttpKeyValue>,
}

fn default_body_type() -> String {
    "none".to_string()
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpSendResponse {
    pub status_code: u16,
    pub status_text: String,
    pub duration_ms: u64,
    pub size_bytes: usize,
    pub headers: HashMap<String, String>,
    pub body: String,
    pub is_json: bool,
}
