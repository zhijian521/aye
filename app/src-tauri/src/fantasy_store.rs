//! 首发前各库只维护当前结构。已有库只读版本，首次建库才申请写锁。
use rusqlite::{Connection, TransactionBehavior};
use std::{
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tauri::{AppHandle, Manager};

static READY: AtomicBool = AtomicBool::new(false);

pub(crate) fn workspace_ready() {
    READY.store(true, Ordering::Release);
}

// 访客库留在原位置。账号和恢复空间只接受由原生工作区生成的标识。
#[cfg(windows)]
fn directory(root: &Path, id: &str) -> Option<PathBuf> {
    if id == "guest" {
        return Some(root.to_owned());
    }
    let account = uuid::Uuid::parse_str(id).is_ok_and(|v| v.to_string() == id);
    let copy = id
        .strip_prefix("copy-")
        .is_some_and(|suffix| suffix.len() == 64 && suffix.bytes().all(|b| b.is_ascii_hexdigit()));
    (account || copy).then(|| root.join("fantasy").join("spaces").join(id))
}

// 通过只读事务固定当前空间直到业务事务结束。禁止通过 JS 传入路径或指定其他空间。
#[cfg(windows)]
pub(crate) fn in_space<T, E: From<rusqlite::Error>>(
    root: &Path,
    lease: Option<&str>,
    work: impl FnOnce(&Path, &str, &Connection) -> Result<T, E>,
) -> Result<T, E> {
    let mut db = Connection::open_with_flags(
        root.join(crate::workspace::workspace_file()),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )?;
    db.busy_timeout(Duration::from_secs(3))?;
    let tx = db.transaction()?;
    let (space, current): (String, String) =
        tx.query_row("SELECT current_id,lease FROM context", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?;
    if current.is_empty() || lease.is_some_and(|v| v != current) {
        return Err(rusqlite::Error::InvalidQuery.into());
    }
    let dir = directory(root, &space).ok_or(rusqlite::Error::InvalidQuery)?;
    work(&dir, &space, &tx)
}

#[cfg(windows)]
pub(crate) fn ready() -> bool {
    READY.load(Ordering::Acquire)
}

pub(crate) async fn run<T: Send + 'static, E: From<rusqlite::Error> + Send + 'static>(
    app: AppHandle,
    lease: String,
    work: impl FnOnce(&Path) -> Result<T, E> + Send + 'static,
) -> Result<T, E> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = app
            .path()
            .app_local_data_dir()
            .map_err(|_| rusqlite::Error::InvalidPath(PathBuf::new()))?;
        #[cfg(not(windows))]
        {
            let _ = lease;
            work(&root)
        }
        #[cfg(windows)]
        in_space(&root, Some(&lease), |dir, _, _| {
            std::fs::create_dir_all(dir)
                .map_err(|_| rusqlite::Error::InvalidPath(dir.to_owned()))?;
            work(dir)
        })
    })
    .await
    .map_err(|_| {
        rusqlite::Error::SqliteFailure(rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_ABORT), None)
    })?
}

pub(crate) fn open<E: From<rusqlite::Error>>(
    path: &Path,
    schema: i64,
    unsupported: E,
    create: impl FnOnce(&Connection) -> Result<(), E>,
) -> Result<Connection, E> {
    let mut db = Connection::open(path)?;
    db.busy_timeout(Duration::from_secs(3))?;
    db.pragma_update(None, "foreign_keys", true)?;
    let version =
        |conn: &Connection| conn.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0));
    match version(&db)? {
        current if current == schema => return Ok(db),
        0 => {}
        _ => return Err(unsupported),
    }
    // 并发首次访问时，另一个连接可能已经完成建库。未标版本的非空库也不能覆盖。
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    match version(&tx)? {
        current if current == schema => {}
        0 if !tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*')",
            [],
            |r| r.get::<_, bool>(0),
        )? =>
        {
            create(&tx)?;
            tx.pragma_update(None, "user_version", schema)?;
        }
        _ => return Err(unsupported),
    }
    tx.commit()?;
    Ok(db)
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn account_paths_and_background_work_follow_the_current_lease() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let db = Connection::open(root.join(crate::workspace::workspace_file())).unwrap();
        db.execute_batch(include_str!("workspace/schema.sql"))
            .unwrap();
        let lookup = |lease: Option<&str>| {
            in_space(root, lease, |dir, _, _| {
                Ok::<_, rusqlite::Error>(dir.to_owned())
            })
        };
        assert!(lookup(None).is_err());
        db.execute("UPDATE context SET lease='original'", [])
            .unwrap();
        assert_eq!(lookup(Some("original")).unwrap(), root);
        let mut previous = root.to_owned();
        for id in [
            uuid::Uuid::new_v4().to_string(),
            uuid::Uuid::new_v4().to_string(),
            format!("copy-{}", "a".repeat(64)),
        ] {
            db.execute("INSERT INTO spaces(id,label) VALUES(?,'test')", [&id])
                .unwrap();
            db.execute("UPDATE context SET current_id=?1,lease=?1", [&id])
                .unwrap();
            assert!(lookup(Some("original")).is_err());
            let path = lookup(Some(&id)).unwrap();
            assert_ne!(path, previous);
            assert_eq!(path, lookup(None).unwrap());
            assert_eq!(path, root.join("fantasy").join("spaces").join(&id));
            previous = path;
        }
        for invalid in ["..", "copy-../guest", "guest/../account", "", "a:b"] {
            assert!(directory(root, invalid).is_none());
        }
    }

    #[test]
    fn unsupported_or_unversioned_nonempty_files_are_not_rewritten() {
        let file =
            std::env::temp_dir().join(format!("aye-schema-{}.sqlite3", uuid::Uuid::new_v4()));
        let db = Connection::open(&file).unwrap();
        db.execute_batch("CREATE TABLE original(id INTEGER); INSERT INTO original VALUES(42)")
            .unwrap();
        for version in [0, 1, 99] {
            db.pragma_update(None, "user_version", version).unwrap();
            assert!(matches!(
                crate::characters::open(&file),
                Err(crate::characters::CharacterError::UnsupportedSchema)
            ));
            assert_eq!(
                db.query_row("SELECT id FROM original", [], |r| r.get::<_, i64>(0))
                    .unwrap(),
                42
            );
            assert_eq!(
                db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))
                    .unwrap(),
                version
            );
        }
        drop(db);
        std::fs::remove_file(file).unwrap();
    }
}
