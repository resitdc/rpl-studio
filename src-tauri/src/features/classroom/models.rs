use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ConnectedStudent {
    pub uuid: String,
    pub name: String,
    pub avatar: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IdentityPayload {
    pub uuid: String,
    pub name: String,
    pub avatar: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClassroomPacket {
    #[serde(default)]
    pub uuid: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub avatar: String,
    #[serde(default)]
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_base64: Option<String>,
    #[serde(default)]
    pub is_mine: bool,
    pub event_type: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub selection_start: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub selection_end: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub selection_start_line: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub selection_start_column: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub selection_end_line: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub selection_end_column: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timestamp: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub students: Option<Vec<ConnectedStudent>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomSessionInfo {
    pub room_code: String,
    pub is_host: bool,
    pub local_ip: String,
    pub port: u16,
    #[serde(default)]
    pub is_online: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub online_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub public_url: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveCodePayload {
    pub code: String,
    pub file_name: Option<String>,
    pub selection_start: Option<u32>,
    pub selection_end: Option<u32>,
    pub selection_start_line: Option<u32>,
    pub selection_start_column: Option<u32>,
    pub selection_end_line: Option<u32>,
    pub selection_end_column: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedAttachmentResult {
    pub saved_path: String,
    pub size_bytes: usize,
}
