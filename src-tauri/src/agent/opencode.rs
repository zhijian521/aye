use super::{probe, windows, EngineError, EngineInfo};
use sha2::{Digest, Sha256};
use std::{
    env,
    fs::File,
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::Manager;

mod acp;
mod install;
pub(super) use acp::{Endpoint, Session};

type Result<T> = std::result::Result<T, EngineError>;
type Binary = (PathBuf, File);
const VERSION: &str = "1.19.6";
const EXE: &str = "opencode.exe";
const SIGNER: &str = "Anomaly Innovations, Inc https://anoma.ly/";
const BINARY_LEN: u64 = 213026184;
const SHA256: &str = "9a735720499bfaed8fc62db6f45123aebff929f33af885038068e8068da51cf5";

fn verified(path: &Path) -> Result<Binary> {
    let (path, mut file) = windows::verified_binary(path, EXE, SIGNER)?;
    if file.metadata().map_err(|_| EngineError::InvalidFile)?.len() != BINARY_LEN {
        return Err(EngineError::Incompatible);
    }
    let mut digest = Sha256::new();
    std::io::copy(&mut file, &mut digest).map_err(|_| EngineError::InvalidFile)?;
    if format!("{:x}", digest.finalize()) != SHA256 {
        return Err(EngineError::Untrusted);
    }
    Ok((path, file))
}

fn cache(root: &Path) -> PathBuf {
    root.join("engines").join("opencode").join(VERSION)
}

pub(super) async fn discover(root: &Path) -> Result<Binary> {
    let cached = cache(root).join(EXE);
    tauri::async_runtime::spawn_blocking(move || {
        let path = env::var_os("PATH").unwrap_or_default();
        let local = env::split_paths(&path).flat_map(|dir| {
            [
                dir.join(EXE),
                dir.join("node_modules/opencode-ai/bin").join(EXE),
                dir.join("node_modules/opencode-ai/node_modules/opencode-windows-x64/bin")
                    .join(EXE),
            ]
        });
        let home =
            env::var_os("USERPROFILE").map(|p| PathBuf::from(p).join(".opencode/bin").join(EXE));
        let mut last = EngineError::Missing;
        for path in local.chain(home).chain([cached]) {
            if !windows::local_executable(&path, EXE) || !path.is_file() {
                continue;
            }
            match verified(&path) {
                Ok(file) => return Ok(file),
                Err(error) => last = error,
            }
        }
        Err(last)
    })
    .await
    .map_err(|_| EngineError::LaunchFailed)?
}

async fn check(binary: Binary) -> Result<EngineInfo> {
    let path = binary
        .0
        .to_string_lossy()
        .trim_start_matches(r"\\?\")
        .to_owned();
    let session = tokio::time::timeout(Duration::from_secs(15), Session::start(binary, None))
        .await
        .map_err(|_| EngineError::Timeout)??;
    session.close().await;
    Ok(EngineInfo {
        path,
        version: VERSION.into(),
        manual: false,
    })
}

#[tauri::command]
pub async fn check_opencode(app: tauri::AppHandle) -> Result<EngineInfo> {
    let root = app
        .path()
        .app_local_data_dir()
        .map_err(|_| EngineError::LaunchFailed)?;
    check(discover(&root).await?).await
}

#[tauri::command]
pub async fn install_opencode(app: tauri::AppHandle) -> Result<EngineInfo> {
    static INSTALL: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _lock = INSTALL.lock().await;
    let root = app
        .path()
        .app_local_data_dir()
        .map_err(|_| EngineError::Download)?;
    if let Ok(binary) = discover(&root).await {
        return check(binary).await;
    }
    install::download(&cache(&root)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "Requires the pinned signed OpenCode executable"]
    fn local_opencode_handshake() {
        tauri::async_runtime::block_on(async {
            let tmp = tempfile::tempdir().unwrap();
            let info = check(discover(tmp.path()).await.unwrap()).await.unwrap();
            assert_eq!(info.version, VERSION);
        });
    }
    #[test]
    #[ignore = "Downloads the pinned Windows package to a temporary directory"]
    fn download_opencode_verified_package() {
        tauri::async_runtime::block_on(async {
            let tmp = tempfile::tempdir().unwrap();
            let info = install::download(tmp.path()).await.unwrap();
            assert_eq!(info.version, VERSION);
            assert!(verified(&tmp.path().join(EXE)).is_ok());
        });
    }
}
