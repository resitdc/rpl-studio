use serde::Serialize;

/// Describes runtime capabilities of the host platform so the frontend
/// can adapt gracefully between Desktop (Windows/macOS/Linux) and Android.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformCapabilities {
    pub os: &'static str,
    pub arch: &'static str,
    pub is_mobile: bool,
    pub supports_pty: bool,
    pub supports_external_runtimes: bool,
    pub supports_local_fs: bool,
}

impl PlatformCapabilities {
    pub fn current() -> Self {
        let is_mobile = cfg!(mobile);
        Self {
            os: std::env::consts::OS,
            arch: std::env::consts::ARCH,
            is_mobile,
            supports_pty: !is_mobile,
            supports_external_runtimes: cfg!(not(any(feature = "playstore", target_os = "ios"))),
            supports_local_fs: true,
        }
    }
}
