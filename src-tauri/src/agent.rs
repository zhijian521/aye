use serde::Serialize;
use std::{path::PathBuf, sync::Mutex};

#[cfg(windows)]
pub mod chat;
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

// 只保存原生选择器的结果，WebView 不能指定要启动的文件或命令行。
#[derive(Default)]
pub struct EngineSelection(Mutex<Option<PathBuf>>);

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum EngineError {
    #[cfg(not(windows))]
    Unsupported,
    Download,
    Missing,
    InvalidFile,
    Untrusted,
    Incompatible,
    LaunchFailed,
    Timeout,
    Protocol,
    Dialog,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct EngineInfo {
    path: String,
    version: String,
    manual: bool,
}

#[tauri::command]
pub async fn choose_agent_engine(
    window: tauri::WebviewWindow,
    selection: tauri::State<'_, EngineSelection>,
) -> Result<bool, EngineError> {
    #[cfg(windows)]
    {
        let owner = window.hwnd().map_err(|_| EngineError::Dialog)?.0 as isize;
        let path = tauri::async_runtime::spawn_blocking(move || windows::choose(owner))
            .await
            .map_err(|_| EngineError::Dialog)??;
        let Some(path) = path else { return Ok(false) };
        *selection.0.lock().map_err(|_| EngineError::Dialog)? = Some(path);
        Ok(true)
    }
    #[cfg(not(windows))]
    {
        let _ = (window, selection);
        Err(EngineError::Unsupported)
    }
}

#[tauri::command]
pub async fn check_agent_engine(
    selection: tauri::State<'_, EngineSelection>,
    reset: bool,
) -> Result<EngineInfo, EngineError> {
    #[cfg(windows)]
    {
        let path = {
            let mut path = selection.0.lock().map_err(|_| EngineError::LaunchFailed)?;
            if reset {
                *path = None;
            }
            path.clone()
        };
        probe::probe(path).await
    }
    #[cfg(not(windows))]
    {
        let _ = (selection, reset);
        Err(EngineError::Unsupported)
    }
}
