use crate::core::platform::PlatformCapabilities;

/// Shared application state managed by Tauri.
/// Keep feature-specific state inside each feature module (using separate `.manage(...)`
/// calls or isolated fields) to prevent tight coupling.
#[derive(Debug)]
pub struct AppState {
    pub capabilities: PlatformCapabilities,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            capabilities: PlatformCapabilities::current(),
        }
    }
}

impl Default for AppState {
    fn default() -> Self {
        Self::new()
    }
}
