use serde::Serialize;

use crate::core::platform::PlatformCapabilities;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: &'static str,
    pub version: &'static str,
    pub capabilities: PlatformCapabilities,
}
