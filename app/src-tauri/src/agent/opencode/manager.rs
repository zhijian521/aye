use super::*;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    os::windows::fs::MetadataExt,
    sync::atomic::{AtomicU64, Ordering},
};
use tokio::sync::{watch, Mutex};

static CHANGE: Mutex<()> = Mutex::const_new(());
static CANCEL: std::sync::Mutex<Option<watch::Sender<bool>>> = std::sync::Mutex::new(None);
static TOTAL: AtomicU64 = AtomicU64::new(1);
pub(super) static BYTES: AtomicU64 = AtomicU64::new(0);

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Operation {
    Status,
    Cancel,
    Import,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Inventory {
    version: &'static str,
    received: u64,
    total: u64,
    busy: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    ready: Option<EngineInfo>,
}

fn failure<T>(_: T) -> EngineError {
    EngineError::Download
}

fn directories(root: &Path, parts: &[&str], create: bool) -> Result<PathBuf> {
    let mut dir = root.to_owned();
    for part in parts {
        dir.push(part);
        if create && !dir.exists() {
            fs::create_dir(&dir).map_err(failure)?;
        }
        let meta = fs::symlink_metadata(&dir).map_err(|_| EngineError::Missing)?;
        if !meta.is_dir() || meta.file_attributes() & 0x400 != 0 {
            return Err(EngineError::InvalidFile);
        }
    }
    Ok(dir)
}

pub(super) fn directory(root: &Path, release: &Release, create: bool) -> Result<PathBuf> {
    let dir = directories(root, &["engines", "opencode", release.version], create)?;
    let file = dir.join(EXE);
    if let Ok(meta) = fs::symlink_metadata(&file) {
        if !meta.is_file() || meta.file_attributes() & 0x400 != 0 {
            return Err(EngineError::InvalidFile);
        }
    }
    Ok(dir)
}

fn inventory(ready: Option<EngineInfo>) -> Inventory {
    Inventory {
        version: server::VERSION,
        received: BYTES.load(Ordering::Relaxed),
        total: TOTAL.load(Ordering::Relaxed),
        busy: CHANGE.try_lock().is_err(),
        ready,
    }
}

pub(super) async fn acquire(root: &Path, archive: Option<PathBuf>) -> Result<EngineInfo> {
    let release = server_release();
    fs::create_dir_all(root).map_err(failure)?;
    let dir = directory(root, release, true)?;
    let (send, mut receive) = watch::channel(false);
    TOTAL.store(release.length, Ordering::Relaxed);
    BYTES.store(0, Ordering::Relaxed);
    *CANCEL.lock().unwrap() = Some(send);
    struct Clear;
    impl Drop for Clear {
        fn drop(&mut self) {
            *CANCEL.lock().unwrap() = None;
        }
    }
    let _clear = Clear;
    use futures_util::future::{select as race, Either};
    let result = match race(
        Box::pin(receive.changed()),
        Box::pin(async {
            if archive.is_none() {
                manifest::authorize(&cache(root), release).await?;
            }
            install::prepare(&dir, release, archive).await
        }),
    )
    .await
    {
        Either::Left(_) => return Err(EngineError::Cancelled),
        Either::Right((result, _)) => result?,
    };
    let _exclusive = ACTIVE.try_write().map_err(|_| EngineError::Busy)?;
    if *receive.borrow() {
        return Err(EngineError::Cancelled);
    }
    let path = directory(root, release, false)?.join(EXE);
    fs::rename(result.0.path().join(EXE), &path).map_err(failure)?;
    Ok(EngineInfo {
        path: path.to_string_lossy().into_owned(),
        version: result.1.version,
    })
}

pub(super) async fn ensure(app: &tauri::AppHandle) -> Result<EngineInfo> {
    let _lock = CHANGE.try_lock().map_err(|_| EngineError::Busy)?;
    let root = app.path().app_local_data_dir().map_err(failure)?;
    acquire(&root, None).await
}

#[tauri::command]
pub async fn manage_opencode(window: tauri::WebviewWindow, action: Operation) -> Result<Inventory> {
    let root = window.path().app_local_data_dir().map_err(failure)?;
    match action {
        Operation::Status => return Ok(inventory(None)),
        Operation::Cancel => {
            if let Some(sender) = CANCEL.lock().unwrap().as_ref() {
                let _ = sender.send(true);
            }
            return Ok(inventory(None));
        }
        _ => {}
    }
    let lock = CHANGE.try_lock().map_err(|_| EngineError::Busy)?;
    let ready = match action {
        Operation::Import => {
            let owner = window.hwnd().map_err(failure)?.0 as isize;
            let path = tauri::async_runtime::spawn_blocking(move || {
                super::super::projects::picker::pick(owner, false).map_err(failure)
            })
            .await
            .map_err(failure)??
            .ok_or(EngineError::Cancelled)?;
            let len = fs::metadata(&path).map_err(failure)?.len();
            if len != server_release().length {
                return Err(EngineError::Incompatible);
            }
            acquire(&root, Some(path)).await?
        }
        _ => unreachable!(),
    };
    drop(lock);
    Ok(inventory(Some(ready)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;

    fn change_test_directory_acl(dir: &Path, action: &str, entry: &str) {
        let icacls = PathBuf::from(env::var_os("SystemRoot").unwrap())
            .join("System32")
            .join("icacls.exe");
        let output = std::process::Command::new(icacls)
            .arg(dir)
            .args([action, entry])
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "icacls {action} failed: {} {}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
    }

    #[test]
    fn old_install_and_selection_do_not_unlock_server() {
        let tmp = tempfile::tempdir().unwrap();
        let old = cache(tmp.path()).join("1.19.6");
        fs::create_dir_all(&old).unwrap();
        fs::write(old.join(EXE), b"old").unwrap();
        fs::write(cache(tmp.path()).join("active"), "1.19.6").unwrap();
        assert!(matches!(find(tmp.path()), Err(EngineError::Missing)));
        assert_eq!(inventory(None).version, "2.6.7");
    }

    #[test]
    #[ignore = "Uses the AYE_ENGINE_PACKAGES archives without inherited Node or OpenCode paths"]
    fn isolated_distribution_preflight() {
        let dir = tempfile::tempdir().unwrap();
        let mut cmd = std::process::Command::new(env::current_exe().unwrap());
        cmd.current_dir(dir.path()).env_clear();
        for var in [
            "SystemRoot",
            "WINDIR",
            "SystemDrive",
            "COMSPEC",
            "AYE_ENGINE_PACKAGES",
        ] {
            cmd.env(var, env::var_os(var).unwrap());
        }
        for var in ["USERPROFILE", "TEMP", "TMP", "LOCALAPPDATA", "APPDATA"] {
            cmd.env(var, dir.path());
        }
        let status = cmd
            .args(["offline_server_install", "--ignored", "--test-threads=1"])
            .status()
            .unwrap();
        assert!(status.success());
    }

    #[test]
    #[ignore = "Requires the approved 2.6.7 archive in AYE_ENGINE_PACKAGES"]
    fn offline_server_install() {
        tauri::async_runtime::block_on(async {
            let tmp = tempfile::tempdir().unwrap();
            let root = tmp.path().join("版本 测试");
            fs::create_dir(&root).unwrap();
            let source = PathBuf::from(env::var_os("AYE_ENGINE_PACKAGES").unwrap());
            let file = source.join(format!("{}.tgz", server::VERSION));
            let import = acquire(&root, Some(file.clone()));
            let stop = async {
                while CANCEL.lock().unwrap().is_none() {
                    tokio::task::yield_now().await;
                }
                CANCEL.lock().unwrap().as_ref().unwrap().send(true).unwrap();
            };
            let (result, _) = futures_util::future::join(import, stop).await;
            assert_eq!(result.unwrap_err(), EngineError::Cancelled);
            assert!(matches!(find(&root), Err(EngineError::Missing)));

            let damaged = root.join("damaged.tgz");
            fs::write(&damaged, b"invalid package").unwrap();
            assert_eq!(
                acquire(&root, Some(damaged)).await.unwrap_err(),
                EngineError::Untrusted
            );
            assert!(matches!(find(&root), Err(EngineError::Missing)));

            let history = root.join("agent.sqlite3");
            fs::write(&history, b"unchanged").unwrap();
            let legacy = cache(&root).join("1.19.6");
            fs::create_dir(&legacy).unwrap();
            fs::write(legacy.join(EXE), b"old").unwrap();
            let target = directory(&root, server_release(), false).unwrap();
            change_test_directory_acl(&target, "/deny", "*S-1-1-0:(W)");
            let direct_write = fs::create_dir(target.join("write-probe"));
            let blocked = acquire(&root, Some(file.clone())).await;
            change_test_directory_acl(&target, "/remove:d", "*S-1-1-0");
            assert_eq!(
                direct_write.unwrap_err().kind(),
                std::io::ErrorKind::PermissionDenied
            );
            assert_eq!(blocked.unwrap_err(), EngineError::Download);
            assert!(fs::read_dir(&target).unwrap().next().is_none());
            assert!(matches!(find(&root), Err(EngineError::Missing)));
            assert_eq!(fs::read(&history).unwrap(), b"unchanged");
            assert_eq!(fs::read(legacy.join(EXE)).unwrap(), b"old");

            let info = acquire(&root, Some(file.clone())).await.unwrap();
            assert_eq!(info.version, server::VERSION);
            let held = discover(&root).await.unwrap();
            assert!(ACTIVE.try_write().is_err());
            drop(held);
            fs::write(&info.path, b"invalid executable").unwrap();
            assert!(find(&root).is_err());
            assert_eq!(
                acquire(&root, Some(file)).await.unwrap().version,
                server::VERSION
            );
            assert_eq!(fs::read(history).unwrap(), b"unchanged");
            assert_eq!(fs::read(legacy.join(EXE)).unwrap(), b"old");
        })
    }
}
