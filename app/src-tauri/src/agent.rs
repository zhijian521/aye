use serde::Serialize;

#[cfg(windows)]
pub mod chat;
#[cfg(all(windows, feature = "agent-desktop-acceptance"))]
pub(crate) mod desktop_acceptance;
#[cfg(windows)]
mod key_dialog;
#[cfg(windows)]
pub mod opencode;
#[cfg(windows)]
mod probe;
#[cfg(windows)]
pub mod projects;
#[cfg(windows)]
pub mod provider;
#[cfg(windows)]
mod windows;

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum EngineError {
    #[cfg(not(windows))]
    Unsupported,
    Download,
    ManifestUnavailable,
    ReleaseUnavailable,
    Busy,
    Cancelled,
    Space,
    Missing,
    InvalidFile,
    Untrusted,
    Incompatible,
    LaunchFailed,
    Timeout,
    Protocol,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct EngineInfo {
    path: String,
    version: String,
}
