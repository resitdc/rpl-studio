use serde::{Deserialize, Serialize};

pub const DEFAULT_MYSQL_HOST: &str = "127.0.0.1";
pub const LAN_MYSQL_BIND_HOST: &str = "0.0.0.0";
pub const DEFAULT_MYSQL_PORT: u16 = 3306;
pub const DEFAULT_MYSQL_USER: &str = "root";
pub const DEFAULT_MYSQL_VERSION: &str = "8.0.36-RPLStudio-Lite";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MysqlServerConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_host")]
    pub host: String,
    #[serde(default = "default_port")]
    pub port: u16,
    #[serde(default = "default_user")]
    pub username: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub auto_start: bool,
    #[serde(default)]
    pub allow_lan: bool,
}

fn default_host() -> String {
    DEFAULT_MYSQL_HOST.to_string()
}

fn default_port() -> u16 {
    DEFAULT_MYSQL_PORT
}

fn default_user() -> String {
    DEFAULT_MYSQL_USER.to_string()
}

impl Default for MysqlServerConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            host: DEFAULT_MYSQL_HOST.to_string(),
            port: DEFAULT_MYSQL_PORT,
            username: DEFAULT_MYSQL_USER.to_string(),
            password: String::new(),
            auto_start: false,
            allow_lan: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MysqlUpdateConfigRequest {
    pub username: String,
    pub password: String,
    pub port: u16,
    pub auto_start: bool,
    #[serde(default)]
    pub allow_lan: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MysqlQueryLogEntry {
    pub id: u64,
    pub timestamp_ms: u64,
    pub database: Option<String>,
    pub sql: String,
    pub duration_ms: u64,
    pub ok: bool,
    pub error: Option<String>,
    pub rows_affected: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MysqlGrant {
    pub database: String,
    pub table: String,
    pub privileges: Vec<String>,
    #[serde(default)]
    pub with_grant_option: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MysqlUserInfo {
    pub username: String,
    pub host: String,
    pub has_password: bool,
    pub is_primary_admin: bool,
    pub grants: Vec<MysqlGrant>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MysqlCreateUserRequest {
    pub username: String,
    #[serde(default = "default_user_host")]
    pub host: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub grants: Vec<MysqlGrant>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MysqlUpdateUserRequest {
    pub username: String,
    pub host: String,
    /// `None` = keep existing password, `Some("")` = clear password, `Some(pw)` = set new password
    pub password: Option<String>,
    pub grants: Option<Vec<MysqlGrant>>,
}

fn default_user_host() -> String {
    "%".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MysqlServerStatus {
    pub enabled: bool,
    pub running: bool,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub password: String,
    pub auto_start: bool,
    pub allow_lan: bool,
    pub lan_ip: Option<String>,
    pub data_dir: String,
    pub version: String,
    pub databases: Vec<String>,
    pub users: Vec<MysqlUserInfo>,
    pub active_connections: usize,
    pub port_conflict: bool,
    pub suggested_port: Option<u16>,
    pub last_error: Option<String>,
    pub logs: Vec<MysqlQueryLogEntry>,
}
