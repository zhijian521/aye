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
        1..=4 => (),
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
    let (owner, settings): (Option<String>, String) =
        db.query_row("SELECT owner,settings FROM spaces WHERE id=?", [&id], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?;
    let mut stmt = db.prepare("SELECT kind FROM migrations WHERE space=?")?;
    let imported = stmt
        .query_map([&id], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(
        json!({"id":id,"lease":lease,"owner":owner,"settings":decode(&settings)?,"imported":imported,"partial":backup::partial(db,&id)?}),
    )
}

fn migrate(db: &Connection, space: &str, req: &Value) -> Result<Value> {
    let data = &req["board"];
    let sum = checksum(data);
    let old: Option<String> = db
        .query_row(
            "SELECT checksum FROM migrations WHERE space=? AND kind='board'",
            [space],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(prior) = old {
        return if prior == sum {
            board::read(db, space)
        } else {
            Err(Error::Conflict)
        };
    }
    if board::read(db, space)?["revision"] != 0 {
        return Err(Error::Conflict);
    }
    let owner: Option<String> =
        db.query_row("SELECT owner FROM spaces WHERE id=?", [space], |r| r.get(0))?;
    if let Some(baseline) = data.get("lastSync") {
        if owner.as_deref() != Some(text(&baseline["owner"])?) {
            return Err(Error::Denied);
        }
        number(&baseline["cloudRevision"])?;
        if number(&baseline["localRevision"])? > number(&data["revision"])? {
            return Err(Error::Invalid);
        }
    } else if owner.is_some() && !data["projects"].as_array().is_some_and(Vec::is_empty) {
        return Err(Error::Denied);
    }
    if let Some(review) = req.get("review").filter(|v| !v.is_null()) {
        board::validate(review)?;
        if owner.is_none() || owner.as_deref() != review["lastSync"]["owner"].as_str() {
            return Err(Error::Denied);
        }
        db.execute(
            "INSERT INTO migrations VALUES(?,'review',?,?)",
            params![space, checksum(review), review.to_string()],
        )?;
    }
    db.execute(
        "INSERT INTO migrations VALUES(?,'board',?,?)",
        params![space, sum, data.to_string()],
    )?;
    let backup: String = db.query_row(
        "SELECT original FROM migrations WHERE space=? AND kind='board'",
        [space],
        |r| r.get(0),
    )?;
    if checksum(&decode(&backup)?) != sum {
        return Err(Error::Invalid);
    }
    board::write(db, space, data)?;
    let restored = board::read(db, space)?;
    if checksum(&restored) != sum {
        return Err(Error::Invalid);
    }
    Ok(restored)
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
        "legacyCopy" | "legacyCount" => {
            let raw: Option<String> = db
                .query_row(
                    "SELECT original FROM migrations WHERE space=? AND kind='review'",
                    [space],
                    |r| r.get(0),
                )
                .optional()?;
            if op == "legacyCount" && raw.is_none() {
                return Ok(Value::Null);
            }
            let mut board = decode(&raw.ok_or(Error::Invalid)?)?;
            if op == "legacyCount" {
                return Ok(json!(board["projects"]
                    .as_array()
                    .ok_or(Error::Invalid)?
                    .iter()
                    .map(|p| p["tasks"].as_array().map_or(0, Vec::len))
                    .sum::<usize>()));
            }
            board::validate(&board)?;
            let owner: Option<String> =
                db.query_row("SELECT owner FROM spaces WHERE id=?", [space], |r| r.get(0))?;
            if owner.is_none() || board["lastSync"]["owner"].as_str() != owner.as_deref() {
                return Err(Error::Denied);
            }
            board.as_object_mut().unwrap().remove("lastSync");
            let payload = json!({"board":board,"history":[],"objects":{}});
            let file = json!({"format":"aye-workspace","version":1,"checksum":checksum(&payload),"payload":payload});
            let copy = backup::run(
                db,
                space,
                &json!({"op":"restoreBackup","file":file,"label":req["label"]}),
            )?;
            db.execute(
                "UPDATE migrations SET kind='recovered' WHERE space=? AND kind='review'",
                [space],
            )?;
            Ok(copy)
        }
        "migrate" => migrate(db, space, req),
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
fn mutate(db: &Connection, space: &str, req: &Value) -> Result<Value> {
    match text(&req["op"])? {
        "save" => {
            let rev: i64 =
                db.query_row("SELECT revision FROM spaces WHERE id=?", [space], |r| {
                    r.get(0)
                })?;
            if rev != number(&req["expected"])? {
                return Err(Error::Conflict);
            }
            let next = &req["board"];
            if number(&next["revision"])? != rev + 1 {
                return Err(Error::Invalid);
            }
            board::write(db, space, next)?;
            Ok(json!(true))
        }
        _ => archive::run(db, space, req),
    }
}
fn execute(db: &mut Connection, req: &Value, verified: Option<&str>) -> Result<Value> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let result = handle(&tx, req, verified)?;
    tx.commit()?;
    Ok(result)
}
#[tauri::command]
pub async fn workspace_data(app: tauri::AppHandle, request: Value) -> Result<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = app
            .path()
            .app_local_data_dir()
            .map_err(|_| Error::Unavailable)?;
        std::fs::create_dir_all(&dir).map_err(|_| Error::Unavailable)?;
        let file = if cfg!(debug_assertions) {
            "workspace-dev.sqlite3"
        } else {
            "workspace.sqlite3"
        };
        let mut db = open(&dir.join(file))?;
        if request["op"] == "select" && request["mode"] == "account" {
            let account = app.state::<crate::account::AccountHttp>();
            let origin = text(&request["origin"])?;
            let user = text(&request["user"])?;
            let generation = account
                .verified_session(origin, user)
                .ok_or(Error::Denied)?;
            let owner = json!([origin, user]).to_string();
            return account
                .with_current_session(generation, Some((origin, user)), || {
                    execute(&mut db, &request, Some(&owner))
                })
                .ok_or(Error::Changed)?;
        }
        execute(&mut db, &request, None)
    })
    .await
    .map_err(|_| Error::Unavailable)?
}
