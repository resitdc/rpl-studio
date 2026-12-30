use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyStatus {
    pub installed: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    pub platform: String,
    pub is_android: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyInstallProgressEvent {
    pub stage: String,
    pub message: String,
    pub progress: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyModel {
    pub id: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyUsageBucket {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    pub window: String,
    pub remaining_fraction: f64,
    pub remaining_pct: i32,
    #[serde(default)]
    pub reset_time: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyUsageGroup {
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    pub buckets: Vec<AgyUsageBucket>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyUsageData {
    #[serde(default)]
    pub description: Option<String>,
    pub groups: Vec<AgyUsageGroup>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyAccountInfo {
    pub signed_in: bool,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub method: Option<String>,
    pub raw_status: String,
    #[serde(default)]
    pub usage: Option<AgyUsageData>,
    #[serde(default)]
    pub usage_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyLoginStartResult {
    /// "browser" (desktop OAuth auto-opened) | "code" (manual/Android --no-browser OAuth URL)
    pub mode: String,
    pub message: String,
    #[serde(default)]
    pub auth_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyToolStep {
    pub step_index: usize,
    pub name: String,
    #[serde(default)]
    pub title: Option<String>,
    /// ACTIVE | PENDING | DONE | FAILED
    pub state: String,
    #[serde(default)]
    pub duration_seconds: Option<f64>,
    #[serde(default)]
    pub parameters: Option<Value>,
    #[serde(default)]
    pub output: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyPlanStep {
    pub title: String,
    /// pending | in_progress | done | skipped | failed
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyEditedFile {
    pub path: String,
    /// edited | created
    pub action: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyAttachment {
    pub id: String,
    pub name: String,
    pub path: String,
    /// image | file
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyUsageSummary {
    #[serde(default)]
    pub input_tokens: u64,
    #[serde(default)]
    pub output_tokens: u64,
    #[serde(default)]
    pub total_tokens: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyChatMessage {
    pub id: String,
    /// user | assistant
    pub role: String,
    pub text: String,
    #[serde(default)]
    pub thought: Option<String>,
    #[serde(default)]
    pub focus: Option<String>,
    #[serde(default)]
    pub steps: Vec<AgyPlanStep>,
    #[serde(default)]
    pub edited_files: Vec<AgyEditedFile>,
    #[serde(default)]
    pub attachments: Vec<AgyAttachment>,
    #[serde(default)]
    pub tools: Vec<AgyToolStep>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub duration_seconds: Option<f64>,
    #[serde(default)]
    pub usage: Option<AgyUsageSummary>,
    /// streaming | done | stopped | error
    #[serde(default)]
    pub status: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AgyProjectTranscript {
    pub project_path: String,
    pub conversation_id: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub updated_at: String,
    #[serde(default)]
    pub messages: Vec<AgyChatMessage>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgySendMessageRequest {
    pub project_path: String,
    pub prompt: String,
    #[serde(default)]
    pub model: Option<String>,
    /// turbo (Selalu Izinkan) | ask (Tanya Izin)
    #[serde(default)]
    pub mode: Option<String>,
    #[serde(default)]
    pub attachments: Vec<AgyAttachment>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgySendMessageResponse {
    pub run_id: String,
}
