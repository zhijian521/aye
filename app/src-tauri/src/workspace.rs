//! Local personal data. All operations are scoped to the current native workspace.
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::Path;
use tauri::Manager;
use uuid::Uuid;
mod archive;
mod backup;
mod board;
mod copy_tasks;
mod objects;
mod outbox;
mod receive;
#[cfg(test)]
mod tests;

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Error {
    Unavailable,
    Busy,
    Full,
    NewerSchema,
    Invalid,
    Conflict,
    Changed,
    Denied,
}
type Result<T> = std::result::Result<T, Error>;
impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        use rusqlite::ErrorCode::*;
        match e.sqlite_error_code() {
            Some(DatabaseBusy | DatabaseLocked) => Self::Busy,
            Some(DiskFull) => Self::Full,
            Some(ConstraintViolation) => Self::Conflict,
            _ => Self::Unavailable,
        }
    }
}
fn decode(s: &str) -> Result<Value> {
    serde_json::from_str(s).map_err(|_| Error::Invalid)
}
fn text(v: &Value) -> Result<&str> {
    v.as_str().ok_or(Error::Invalid)
}
fn number(v: &Value) -> Result<i64> {
    v.as_i64()
        .filter(|n| (0..=9007199254740991).contains(n))
        .ok_or(Error::Invalid)
}
fn uuid() -> String {
    Uuid::new_v4().to_string()
}
fn checksum(value: &Value) -> String {
    let mut stable = value.clone();
    stable.sort_all_objects();
    format!("{:x}", Sha256::digest(stable.to_string().as_bytes()))
}
fn open(path: &Path) -> Result<Connection> {
    let mut db = Connection::open(path)?;
    db.busy_timeout(std::time::Duration::from_secs(3))?;
    db.pragma_update(None, "foreign_keys", true)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    match tx.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))? {
        0 => tx.execute_batch(include_str!("workspace/schema.sql"))?,
        1..=5 => (),
        _ => return Err(Error::NewerSchema),
    }
    if tx.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))? < 2 {
        tx.execute_batch("CREATE TABLE operation_results(space TEXT NOT NULL REFERENCES spaces(id),operation TEXT NOT NULL,digest TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(space,operation)); PRAGMA user_version=2;")?;
    }
    if tx.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))? < 3 {
        tx.execute_batch(include_str!("workspace/sync.sql"))?;
    }
    if tx.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))? < 4 {
        tx.execute_batch(
            "CREATE INDEX history_groups ON archives(space,restored,project,project_title);
        CREATE INDEX history_month ON archives(space,restored,substr(completed,1,7),completed);
        PRAGMA user_version=4;",
        )?;
    }
    if tx.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))? < 5 {
        tx.execute_batch(
            "CREATE TABLE agent_team_revocations (
                space TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
                team TEXT NOT NULL,
                version INTEGER NOT NULL,
                PRIMARY KEY(space,team)
            );
            PRAGMA user_version=5;",
        )?;
    }
    tx.commit()?;
    Ok(db)
}
fn active(db: &Connection) -> Result<(String, String)> {
    Ok(
        db.query_row("SELECT current_id,lease FROM context", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?,
    )
}
fn apply_space_defaults(
    db: &Connection,
    id: &str,
    owner: Option<&str>,
    mut settings: Value,
) -> Result<Value> {
    let preferences = settings.as_object_mut().ok_or(Error::Invalid)?;
    let mut changed = false;
    if !preferences.contains_key("automaticBackup") {
        preferences.insert("automaticBackup".to_owned(), json!(true));
        changed = true;
    }
    if owner.is_some() {
        if let Some(shortcuts) = preferences.remove("shortcuts") {
            // An explicit opt-out in either old setting carries over to workbench sync.
            if shortcuts == false {
                preferences.insert("bookmarks".to_owned(), json!(false));
            }
            changed = true;
        }
        for key in [
            "todos",
            "habits",
            "reminders",
            "notes",
            "bookmarks",
            "fantasy",
        ] {
            if !preferences.contains_key(key) {
                preferences.insert(key.to_owned(), json!(true));
                changed = true;
            }
        }
    }
    if changed {
        db.execute(
            "UPDATE spaces SET settings=? WHERE id=?",
            params![settings.to_string(), id],
        )?;
    }
    Ok(settings)
}
fn select(db: &Connection, req: &Value, verified: Option<&str>) -> Result<Value> {
    let (current, lease) = active(db)?;
    let id = match text(&req["mode"])? {
        "account" => {
            let owner = verified.ok_or(Error::Denied)?;
            if req["existingOnly"] == true
                && !db.query_row(
                    "SELECT EXISTS(SELECT 1 FROM spaces WHERE owner=?)",
                    [owner],
                    |r| r.get::<_, bool>(0),
                )?
            {
                return select(db, &json!({"mode":"local"}), None);
            }
            db.execute(
                "INSERT OR IGNORE INTO spaces(id,owner,label) VALUES(?,?,'')",
                params![uuid(), owner],
            )?;
            db.query_row("SELECT id FROM spaces WHERE owner=?", [owner], |r| r.get(0))?
        }
        "local" => db.query_row("SELECT local_id FROM context", [], |r| r.get(0))?,
        "resume" => {
            let owner: Option<String> =
                db.query_row("SELECT owner FROM spaces WHERE id=?", [&current], |r| {
                    r.get(0)
                })?;
            if let Some(value) = owner {
                let identity = decode(&value)?;
                if identity[0] != req["origin"] || identity[0].is_null() {
                    return select(db, &json!({"mode":"local"}), None);
                }
            }
            current.clone()
        }
        "copy" => {
            if req["lease"] != lease {
                return Err(Error::Changed);
            }
            let id = text(&req["id"])?;
            if !db.query_row(
                "SELECT EXISTS(SELECT 1 FROM spaces WHERE id=? AND owner IS NULL)",
                [id],
                |r| r.get::<_, bool>(0),
            )? {
                return Err(Error::Denied);
            }
            db.execute("UPDATE context SET local_id=?", [id])?;
            id.to_owned()
        }
        _ => return Err(Error::Invalid),
    };
    let lease = if id != current || lease.is_empty() {
        uuid()
    } else {
        lease
    };
    db.execute(
        "UPDATE context SET current_id=?,lease=?",
        params![id, lease],
    )?;
    let (owner, raw_settings): (Option<String>, String) =
        db.query_row("SELECT owner,settings FROM spaces WHERE id=?", [&id], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?;
    let settings = apply_space_defaults(db, &id, owner.as_deref(), decode(&raw_settings)?)?;
    Ok(
        json!({"id":id,"lease":lease,"owner":owner,"settings":settings,"partial":backup::partial(db,&id)?}),
    )
}

fn handle(db: &Connection, req: &Value, verified: Option<&str>) -> Result<Value> {
    let op = text(&req["op"])?;
    if op == "select" {
        return select(db, req, verified);
    }
    let (id, lease) = active(db)?;
    if lease.is_empty() || req["lease"] != lease {
        return Err(Error::Changed);
    }
    let space = id.as_str();
    match op {
        "readObject" | "writeObject" => objects::run(db, space, req),
        "board" => board::read(db, space),
        "history" | "stats" | "detail" => archive::run(db, space, req),
        "save" | "archive" | "restore" => outbox::apply(db, space, req),
        "cursor" | "receive" => receive::run(db, space, req),
        "queue" | "ack" | "preferences" | "block" | "resolve" => outbox::run(db, space, req),
        "copyTasks" => copy_tasks::run(db, space, req),
        "export" | "snapshot" | "storedBackup" | "maintain" | "restoreBackup" | "spaces"
        | "inspectBackup" => backup::run(db, space, req),
        _ => Err(Error::Invalid),
    }
}
fn revision(db: &Connection, space: &str) -> Result<i64> {
    Ok(
        db.query_row("SELECT revision FROM spaces WHERE id=?", [space], |r| {
            r.get(0)
        })?,
    )
}
fn mutate(db: &Connection, space: &str, req: &Value) -> Result<Value> {
    if req["op"] == "archive" && req["scope"] == "automatic" {
        return archive::run(db, space, req);
    }
    // Check the displayed revision only after outbox::apply has replayed any receipt.
    let rev = number(&req["expected"])?;
    if rev != revision(db, space)? {
        return Err(Error::Conflict);
    }
    if req["op"] != "save" {
        Uuid::parse_str(text(&req["operation"])?).map_err(|_| Error::Invalid)?;
        return archive::run(db, space, req);
    }
    if req.get("board").is_none() {
        board::update_task(db, space, &req["command"], rev)?;
    } else {
        let next = &req["board"];
        if number(&next["revision"])? != rev + 1 {
            return Err(Error::Invalid);
        }
        board::write(db, space, next)?;
    }
    Ok(json!(true))
}
fn execute(db: &mut Connection, req: &Value, verified: Option<&str>) -> Result<Value> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let result = handle(&tx, req, verified)?;
    tx.commit()?;
    Ok(result)
}
pub(crate) fn workspace_file() -> &'static str {
    if cfg!(debug_assertions) {
        "workspace-dev.sqlite3"
    } else {
        "workspace.sqlite3"
    }
}

#[cfg(windows)]
pub(crate) use objects::agent_teams::{read_team, read_workspace, Role, Team};

#[cfg(all(test, windows))]
pub(crate) fn test_request(path: &Path, req: &Value, owner: Option<&str>) -> Result<Value> {
    execute(&mut open(path)?, req, owner)
}

#[cfg(windows)]
pub(crate) fn current_lease(app: &tauri::AppHandle, lease: &str) -> bool {
    let Ok(dir) = app.path().app_local_data_dir() else {
        return false;
    };
    let Ok(db) = Connection::open_with_flags(
        dir.join(workspace_file()),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    ) else {
        return false;
    };
    !lease.is_empty() && active(&db).is_ok_and(|(_, current)| current == lease)
}

#[tauri::command]
pub async fn workspace_data(app: tauri::AppHandle, request: Value) -> Result<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = app
            .path()
            .app_local_data_dir()
            .map_err(|_| Error::Unavailable)?;
        std::fs::create_dir_all(&dir).map_err(|_| Error::Unavailable)?;
        let mut db = open(&dir.join(workspace_file()))?;
        let select = request["op"] == "select";
        let run = |db: &mut Connection, owner: Option<&str>| {
            let result = execute(db, &request, owner)?;
            if select {
                crate::fantasy_store::workspace_ready();
            }
            Ok(result)
        };
        if select && request["mode"] == "account" {
            let account = app.state::<crate::account::AccountHttp>();
            let origin = text(&request["origin"])?;
            let user = text(&request["user"])?;
            let generation = account
                .verified_session(origin, user)
                .ok_or(Error::Denied)?;
            let owner = json!([origin, user]).to_string();
            return account
                .with_current_session(generation, Some((origin, user)), || {
                    run(&mut db, Some(&owner))
                })
                .ok_or(Error::Changed)?;
        }
        run(&mut db, None)
    })
    .await
    .map_err(|_| Error::Unavailable)?
}
