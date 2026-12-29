use super::{probe, windows, EngineError, EngineInfo};
use sha2::{Digest, Sha256};
use std::{
    fs::File,
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::Manager;

mod install;
mod manifest;
pub(super) mod server;
pub(super) struct Endpoint {
    pub url: String,
    pub key: String,
    pub window: u32,
}

type Result<T> = std::result::Result<T, EngineError>;
use tokio::sync::{RwLock, RwLockReadGuard};
mod manager;
pub use manager::*;
static ACTIVE: RwLock<()> = RwLock::const_new(());
pub(in crate::agent) struct Binary {
    path: PathBuf,
    _file: File,
    // Windows denies deletion while the verified executable is pinned. Drop the
    // handle first, even when the installer stops awaiting unpack or self-check.
    staging: Option<std::sync::Arc<tempfile::TempDir>>,
    release: &'static Release,
    lease: Option<RwLockReadGuard<'static, ()>>,
}
impl Binary {
    pub(super) fn version(&self) -> &'static str {
        self.release.version
    }
}
const EXE: &str = "opencode.exe";
const SIGNER: &str = "Anomaly Innovations, Inc https://anoma.ly/";
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Package<'a> {
    version: &'a str,
    adapter: &'a str,
    package: &'a str,
    binary_len: u64,
    sha256: &'a str,
    length: u64,
    sha512: &'a str,
}
type Release = Package<'static>;
static RELEASES: std::sync::LazyLock<[Release; 1]> = std::sync::LazyLock::new(|| {
    let releases: [Release; 1] = serde_json::from_str(include_str!("opencode/releases.json"))
        .expect("embedded release catalog");
    assert_eq!(
        (releases[0].version, releases[0].adapter),
        (server::VERSION, "server")
    );
    releases
});

fn server_release() -> &'static Release {
    &RELEASES[0]
}

fn verified(path: &Path, release: &'static Release) -> Result<Binary> {
    let (path, file) = verified_file(path, release.binary_len, release.sha256)?;
    Ok(Binary {
        path,
        _file: file,
        staging: None,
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
    leased_binary(root, ACTIVE.read().await).await
}

async fn leased_binary(root: &Path, lease: RwLockReadGuard<'static, ()>) -> Result<Binary> {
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
    let release = server_release();
    let path = manager::directory(root, release, false)?.join(EXE);
    if !path.try_exists().map_err(|_| EngineError::InvalidFile)? {
        return Err(EngineError::Missing);
    }
    verified(&path, release)
}

async fn check(binary: Binary) -> Result<EngineInfo> {
    let version = binary.release.version;
    let path = binary
        .path
        .to_string_lossy()
        .trim_start_matches(r"\\?\")
        .to_owned();
    server::Server::self_check(binary).await?;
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
    #[ignore = "Downloads the pinned Server package to a temporary directory"]
    fn download_server_verified_package() {
        tauri::async_runtime::block_on(async {
            let tmp = tempfile::tempdir().unwrap();
            let info = manager::acquire(tmp.path(), None).await.unwrap();
            assert_eq!(info.version, server::VERSION);
            assert_eq!(
                discover(tmp.path()).await.unwrap().version(),
                server::VERSION
            );
        });
    }
}
