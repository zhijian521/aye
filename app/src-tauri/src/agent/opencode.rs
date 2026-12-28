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
#[allow(
    dead_code,
    reason = "Native tests exercise the candidate until P1.3 migrates its consumers"
)]
pub(super) mod server;
pub(super) use acp::{Endpoint, Session};

type Result<T> = std::result::Result<T, EngineError>;
use tokio::sync::{RwLock, RwLockReadGuard};
mod manager;
pub use manager::*;
static ACTIVE: RwLock<()> = RwLock::const_new(());
pub(super) struct Binary {
    path: PathBuf,
    _file: File,
    release: &'static Release,
    lease: Option<RwLockReadGuard<'static, ()>>,
}
impl Binary {
    pub(super) fn version(&self) -> &'static str {
        self.release.version
    }
}
const VERSION: &str = "1.19.6";
const EXE: &str = "opencode.exe";
const SIGNER: &str = "Anomaly Innovations, Inc https://anoma.ly/";
struct Release {
    version: &'static str,
    binary_len: u64,
    sha256: &'static str,
    length: u64,
    sha512: &'static str,
}
static RELEASES: [Release;2] = [
    Release {version:VERSION, binary_len:213026184, length:79835475,
        sha256:"9a735720499bfaed8fc62db6f45123aebff929f33af885038068e8068da51cf5",
        sha512:"a82877e213615f8c9a36639f5d95e3c5b6a2e58fc75e04e058a69393fe537c3100b3ed105abf4e16279b254fc9dedbd99c22e4b63b043005c9b28630288da6c6"},
    Release {version:"1.19.5",binary_len:211564424,length:79636104,
        sha256:"d7b473388cb62555970e400ce54cdfb6d6573608beea6f8fdf382cd1a698a3fa",
        sha512:"c4255bac0f00fea41301d0482b284ae6dc77fe672ad7cc85f36322f2986bcb43096f6eb7d679e7a7117d9ba1457d60151f27abe2a146aceee16d65deb074351a"},
];

fn verified(path: &Path, release: &'static Release) -> Result<Binary> {
    let (path, file) = verified_file(path, release.binary_len, release.sha256)?;
    Ok(Binary {
        path,
        _file: file,
        release,
        lease: None,
    })
}

fn verified_file(path: &Path, binary_len: u64, sha256: &str) -> Result<(PathBuf, File)> {
    let (path, mut file) = windows::verified_binary(path, EXE, SIGNER)?;
    if file.metadata().map_err(|_| EngineError::InvalidFile)?.len() != binary_len {
        return Err(EngineError::Incompatible);
    }
    let mut digest = Sha256::new();
    std::io::copy(&mut file, &mut digest).map_err(|_| EngineError::InvalidFile)?;
    if format!("{:x}", digest.finalize()) != sha256 {
        return Err(EngineError::Untrusted);
    }
    Ok((path, file))
}

fn cache(root: &Path) -> PathBuf {
    root.join("engines").join("opencode")
}

pub(super) async fn discover(root: &Path) -> Result<Binary> {
    let lease = ACTIVE.read().await;
    let root = root.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        let mut binary = find(&root)?;
        binary.lease = Some(lease);
        Ok(binary)
    })
    .await
    .map_err(|_| EngineError::LaunchFailed)?
}
fn find(root: &Path) -> Result<Binary> {
    let mut last = EngineError::Missing;
    let choice = manager::selected(root);
    for release in RELEASES.iter().filter(|r| r.version == choice) {
        if let Ok(dir) = manager::directory(root, release, false) {
            match verified(&dir.join(EXE), release) {
                Ok(file) => return Ok(file),
                Err(error) => last = error,
            }
        }
    }
    let path = env::var_os("PATH").unwrap_or_default();
    let local = env::split_paths(&path).flat_map(|dir| {
        [
            dir.join(EXE),
            dir.join("node_modules/opencode-ai/bin").join(EXE),
            dir.join("node_modules/opencode-ai/node_modules/opencode-windows-x64/bin")
                .join(EXE),
        ]
    });
    let home = env::var_os("USERPROFILE").map(|p| PathBuf::from(p).join(".opencode/bin").join(EXE));

    for path in local.chain(home) {
        if !windows::local_executable(&path, EXE) || !path.is_file() {
            continue;
        }
        match verified(&path, &RELEASES[0]) {
            Ok(file) => return Ok(file),
            Err(error) => last = error,
        }
    }
    if choice != VERSION && choice != "external" {
        if let Ok(dir) = manager::directory(root, &RELEASES[0], false) {
            if let Ok(binary) = verified(&dir.join(EXE), &RELEASES[0]) {
                return Ok(binary);
            }
        }
    }
    if choice == "external" {
        return Err(EngineError::Removed);
    }
    Err(last)
}

async fn check(binary: Binary) -> Result<EngineInfo> {
    let version = binary.release.version;
    let path = binary
        .path
        .to_string_lossy()
        .trim_start_matches(r"\\?\")
        .to_owned();
    let session = tokio::time::timeout(Duration::from_secs(15), Session::start(binary, None))
        .await
        .map_err(|_| EngineError::Timeout)??;
    session.close().await;
    Ok(EngineInfo {
        path,
        version: version.into(),
    })
}

#[tauri::command]
pub async fn check_opencode(app: tauri::AppHandle) -> Result<EngineInfo> {
    #[cfg(feature = "agent-desktop-acceptance")]
    {
        let fixture = app.state::<super::desktop_acceptance::Fixture>();
        if let Some(path) = &fixture.candidate {
            return server::Server::fixture_info(path).await;
        }
    }
    let root = app
        .path()
        .app_local_data_dir()
        .map_err(|_| EngineError::LaunchFailed)?;
    check(discover(&root).await?).await
}

#[tauri::command]
pub async fn install_opencode(app: tauri::AppHandle) -> Result<EngineInfo> {
    manager::ensure(&app).await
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
            let info = manager::acquire(tmp.path(), &RELEASES[0], None)
                .await
                .unwrap();
            assert_eq!(info.version, VERSION);
            assert!(verified(&cache(tmp.path()).join(VERSION).join(EXE), &RELEASES[0]).is_ok());
        });
    }
}
