use super::*;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Write,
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
    Download,
    Activate { version: String },
    Remove { version: String },
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Inventory {
    versions: Vec<&'static str>,
    installed: Vec<&'static str>,
    received: u64,
    total: u64,
    busy: bool,
}
fn failure<T>(_: T) -> EngineError {
    EngineError::Download
}

pub(super) fn directory(root: &Path, release: &Release, create: bool) -> Result<PathBuf> {
    let mut dir = root.to_owned();
    for part in ["engines", "opencode", release.version] {
        dir.push(part);
        if create && !dir.exists() {
            fs::create_dir(&dir).map_err(failure)?;
        }
        let meta = fs::symlink_metadata(&dir).map_err(|_| EngineError::Missing)?;
        if !meta.is_dir() || meta.file_attributes() & 0x400 != 0 {
            return Err(EngineError::InvalidFile);
        }
    }
    let file = dir.join(EXE);
    if let Ok(meta) = fs::symlink_metadata(&file) {
        if !meta.is_file() || meta.file_attributes() & 0x400 != 0 {
            return Err(EngineError::InvalidFile);
        }
    }
    Ok(dir)
}

pub(super) fn selected(root: &Path) -> String {
    let path = cache(root).join("active");
    if directory(root, &RELEASES[0], false).is_err()
        && directory(root, &RELEASES[1], false).is_err()
    {
        return VERSION.into();
    }
    if fs::symlink_metadata(&path)
        .is_ok_and(|m| m.is_file() && m.len() <= 32 && m.file_attributes() & 0x400 == 0)
    {
        if let Ok(value) = fs::read_to_string(path) {
            if RELEASES.iter().any(|r| r.version == value) || value == "external" {
                return value;
            }
        }
    }
    VERSION.into()
}

fn select(root: &Path, version: &str) -> Result<()> {
    let mut choice = tempfile::NamedTempFile::new_in(cache(root)).map_err(failure)?;
    choice.write_all(version.as_bytes()).map_err(failure)?;
    choice.as_file().sync_all().map_err(failure)?;
    choice
        .persist(cache(root).join("active"))
        .map_err(failure)?;
    Ok(())
}

fn inventory(root: &Path) -> Inventory {
    Inventory {
        versions: RELEASES.iter().map(|r| r.version).collect(),
        installed: RELEASES
            .iter()
            .filter(|r| directory(root, r, false).is_ok_and(|d| d.join(EXE).is_file()))
            .map(|r| r.version)
            .collect(),
        received: BYTES.load(Ordering::Relaxed),
        total: TOTAL.load(Ordering::Relaxed),
        busy: CHANGE.try_lock().is_err(),
    }
}

pub(super) async fn acquire(
    root: &Path,
    release: &'static Release,
    archive: Option<PathBuf>,
) -> Result<EngineInfo> {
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
        Box::pin(install::prepare(&dir, release, archive)),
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
    select(root, release.version)?;
    Ok(EngineInfo {
        path: path.to_string_lossy().into_owned(),
        version: result.1.version,
    })
}

pub(super) async fn ensure(app: &tauri::AppHandle) -> Result<EngineInfo> {
    let _lock = CHANGE.try_lock().map_err(|_| EngineError::Busy)?;
    let root = app.path().app_local_data_dir().map_err(failure)?;
    if let Ok(binary) = discover(&root).await {
        return check(binary).await;
    }
    acquire(&root, &RELEASES[0], None).await
}

async fn switch(root: &Path, version: &str, remove: bool) -> Result<()> {
    let release = RELEASES
        .iter()
        .find(|r| r.version == version)
        .ok_or(EngineError::Incompatible)?;
    let _exclusive = ACTIVE.try_write().map_err(|_| EngineError::Busy)?;
    let path = directory(root, release, false)?.join(EXE);
    if remove {
        let binary = verified(&path, release)?;
        let active = selected(root) == version;
        if active {
            let alternative = RELEASES.iter().find(|r| {
                r.version != version
                    && directory(root, r, false).is_ok_and(|d| d.join(EXE).is_file())
            });
            if let Some(other) = alternative {
                check(verified(&directory(root, other, false)?.join(EXE), other)?).await?;
                select(root, other.version)?;
            } else {
                select(root, "external")?;
            }
        }
        drop(binary);
        if fs::remove_file(path).is_err() {
            if active {
                select(root, version)?;
            }
            return Err(EngineError::Download);
        }
    } else {
        check(verified(&path, release)?).await?;
        select(root, version)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn manage_opencode(window: tauri::WebviewWindow, action: Operation) -> Result<Inventory> {
    let root = window.path().app_local_data_dir().map_err(failure)?;
    match action {
        Operation::Status => return Ok(inventory(&root)),
        Operation::Cancel => {
            if let Some(sender) = CANCEL.lock().unwrap().as_ref() {
                let _ = sender.send(true);
            }
            return Ok(inventory(&root));
        }
        _ => {}
    }
    let lock = CHANGE.try_lock().map_err(|_| EngineError::Busy)?;
    match action {
        Operation::Import => {
            let owner = window.hwnd().map_err(failure)?.0 as isize;
            let path = tauri::async_runtime::spawn_blocking(move || {
                super::super::projects::picker::pick(owner, false).map_err(failure)
            })
            .await
            .map_err(failure)??
            .ok_or(EngineError::Cancelled)?;
            let len = fs::metadata(&path).map_err(failure)?.len();
            let release = RELEASES
                .iter()
                .find(|r| r.length == len)
                .ok_or(EngineError::Incompatible)?;
            acquire(&root, release, Some(path)).await?;
        }
        Operation::Download => {
            acquire(&root, &RELEASES[0], None).await?;
        }
        Operation::Activate { version } => switch(&root, &version, false).await?,
        Operation::Remove { version } => switch(&root, &version, true).await?,
        _ => unreachable!(),
    }
    drop(lock);
    Ok(inventory(&root))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn invalid_offline_file_keeps_selection() {
        tauri::async_runtime::block_on(async {
            let tmp = tempfile::tempdir().unwrap();
            let file = tmp.path().join("broken.tgz");
            fs::write(&file, b"broken").unwrap();
            assert_eq!(
                acquire(tmp.path(), &RELEASES[0], Some(file))
                    .await
                    .unwrap_err(),
                EngineError::Untrusted
            );
            assert!(inventory(tmp.path()).installed.is_empty());
            assert_eq!(selected(tmp.path()), VERSION);
            assert_eq!(
                switch(tmp.path(), "../external", true).await,
                Err(EngineError::Incompatible)
            );
        })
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
            .args(["offline_engine_matrix", "--ignored", "--test-threads=1"])
            .status()
            .unwrap();
        assert!(status.success());
    }

    #[test]
    #[ignore = "Requires both approved official archives in AYE_ENGINE_PACKAGES"]
    fn offline_engine_matrix() {
        tauri::async_runtime::block_on(async {
            let tmp = tempfile::tempdir().unwrap();
            let root = tmp.path().join("版本 测试");
            fs::create_dir(&root).unwrap();
            let source = PathBuf::from(env::var_os("AYE_ENGINE_PACKAGES").unwrap());
            for r in &RELEASES {
                let file = source.join(format!("{}.tgz", r.version));
                let info = acquire(&root, r, Some(file)).await.unwrap();
                assert_eq!(info.version, r.version);
                assert_eq!(find(&root).unwrap().release.version, r.version);
            }
            let import = acquire(
                &root,
                &RELEASES[0],
                Some(source.join(format!("{VERSION}.tgz"))),
            );
            let stop = async {
                while CANCEL.lock().unwrap().is_none() {
                    tokio::task::yield_now().await;
                }
                CANCEL.lock().unwrap().as_ref().unwrap().send(true).unwrap();
            };
            let (result, _) = futures_util::future::join(import, stop).await;
            assert_eq!(result.unwrap_err(), EngineError::Cancelled);
            assert_eq!(selected(&root), RELEASES[1].version);
            let held = discover(&root).await.unwrap();
            assert_eq!(switch(&root, VERSION, false).await, Err(EngineError::Busy));
            drop(held);
            switch(&root, VERSION, false).await.unwrap();
            switch(&root, RELEASES[1].version, false).await.unwrap();
            assert_eq!(find(&root).unwrap().release.version, RELEASES[1].version);
            switch(&root, VERSION, false).await.unwrap();
            switch(&root, RELEASES[1].version, true).await.unwrap();
            assert_eq!(inventory(&root).installed, vec![VERSION]);
            assert_eq!(check(find(&root).unwrap()).await.unwrap().version, VERSION);
            let history = root.join("agent.sqlite3");
            fs::write(&history, b"unchanged").unwrap();
            switch(&root, VERSION, true).await.unwrap();
            assert_eq!(fs::read(history).unwrap(), b"unchanged");
            assert!(inventory(&root).installed.is_empty());
            assert_eq!(selected(&root), "external");
            if env::var_os("PATH").is_none() {
                assert!(matches!(find(&root), Err(EngineError::Removed)));
            }
        })
    }
}
