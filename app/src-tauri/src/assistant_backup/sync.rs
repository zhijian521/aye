//! 每个空间独立的增量队列。网络请求不占用 SQLite 事务。
use super::*;
use rusqlite::OptionalExtension;
use serde_json::{json, Value};
mod merge;
mod records;
mod review;
mod timers;
use records::{find, TABLES};
#[cfg(test)]
mod tests;

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
struct Change {
    kind: String,
    id: String,
    base: u32,
    value: Value,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Batch {
    device: String,
    operation: String,
    since: u32,
    changes: Vec<Change>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Group {
    seq: u32,
    operation: String,
    changes: Vec<Change>,
}
#[derive(Deserialize)]
#[serde(tag = "status", rename_all = "camelCase", deny_unknown_fields)]
enum Reply {
    Start,
    Review { request: review::Request },
    Takeover { role: String, expected: String },
    Ready { through: u32, groups: Vec<Group> },
    Saved { seq: u32, operation: String },
    Conflict { latest: u32 },
    Reset { latest: u32 },
    Rejected { operation: String },
}

fn install(db: &Connection) -> Result<()> {
    let new_device = timers::install(db)?;
    if db.query_row(
        "SELECT EXISTS(SELECT 1 FROM main.sqlite_schema WHERE name='fantasy_cursor')",
        [],
        |r| r.get::<_, bool>(0),
    )? {
        if new_device {
            track(db, find("timer")?)?;
        }
        return Ok(());
    }
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS character_order(id TEXT PRIMARY KEY, payload TEXT NOT NULL) STRICT;
 CREATE TABLE fantasy_cursor(singleton INTEGER PRIMARY KEY CHECK(singleton=1),seq INTEGER NOT NULL,pending TEXT);
 INSERT INTO fantasy_cursor VALUES(1,0,NULL);
 CREATE TABLE fantasy_base(kind TEXT,id TEXT,seq INTEGER NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(kind,id));
",
    )?;
    for schema in ["main", "ledger", "economy"] {
        db.execute_batch(&format!(
            "CREATE TABLE {schema}.fantasy_queue(kind TEXT,id TEXT,PRIMARY KEY(kind,id));"
        ))?;
    }
    for t in TABLES {
        track(db, t)?;
    }
    Ok(())
}
fn track(db: &Connection, t: &records::Table) -> Result<()> {
    let records = t.key.replace('@', "");
    let (schema, table, kind) = (t.schema, t.table, t.kind);
    db.execute_batch(&format!(
            "INSERT INTO {schema}.fantasy_queue(kind,id) SELECT '{kind}',{records} FROM {schema}.{table} ORDER BY rowid;"
        ))?;
    for (event, prefix) in [("INSERT", "NEW."), ("UPDATE", "NEW."), ("DELETE", "OLD.")] {
        let key = t.key.replace('@', prefix);
        db.execute_batch(&format!(
                "CREATE TRIGGER {schema}.sync_{table}_{event} AFTER {event} ON {table}
 BEGIN INSERT INTO fantasy_queue(kind,id) VALUES('{kind}',{key}) ON CONFLICT(kind,id) DO NOTHING; END;"
            ))?;
    }
    Ok(())
}
fn base(db: &Connection, kind: &str, id: &str) -> Result<(u32, Value)> {
    let row = db
        .prepare_cached("SELECT seq,payload FROM fantasy_base WHERE kind=? AND id=?")?
        .query_row([kind, id], |r| Ok((r.get(0)?, r.get::<_, String>(1)?)))
        .optional()?;
    match row {
        Some((seq, raw)) => Ok((
            seq,
            serde_json::from_str(&raw).map_err(|_| BackupError::InvalidBackup)?,
        )),
        None => Ok((0, Value::Null)),
    }
}
fn clean(db: &Connection, kind: &str, id: &str) -> Result<()> {
    db.prepare_cached(&format!(
        "DELETE FROM {}.fantasy_queue WHERE kind=? AND id=?",
        find(kind)?.schema
    ))?
    .execute([kind, id])?;
    Ok(())
}
fn confirm(db: &Connection, seq: u32, c: &Change) -> Result<()> {
    db.prepare_cached("INSERT INTO fantasy_base VALUES(?1,?2,?3,?4) ON CONFLICT(kind,id) DO UPDATE SET seq=excluded.seq,payload=excluded.payload")?
        .execute(params![c.kind, c.id, seq, c.value.to_string()])?;
    if find(&c.kind)?.current(db, &c.id)? == c.value {
        clean(db, &c.kind, &c.id)?
    }
    Ok(())
}

// 把可独立补齐的历史版本和新增收益放在关联交易之后。已上送记录由回执逐项出队。
fn pack(mut changes: Vec<Change>) -> Result<Vec<Change>> {
    const CAP: usize = 4 * 1024 * 1024 - 512;
    let size = |row: &Change| {
        serde_json::to_vec(row)
            .map(|bytes| bytes.len() + 1)
            .map_err(|_| BackupError::InvalidBackup)
    };
    let sizes = changes.iter().map(size).collect::<Result<Vec<_>>>()?;
    if changes.len() <= 10000 && sizes.iter().sum::<usize>() <= CAP {
        return Ok(changes);
    }
    let latest = changes
        .iter()
        .filter(|c| c.kind == "profile" && !c.value.is_null())
        .map(|c| format!("{}:{}", c.id, c.value["revision"]))
        .collect::<HashSet<_>>();
    let timer_roles = changes
        .iter()
        .filter(|c| c.kind == "timer")
        .map(|c| c.id.clone())
        .collect::<HashSet<_>>();
    let mut core = Vec::new();
    let mut tail = Vec::new();
    let mut used = 0;
    for (c, n) in changes.drain(..).zip(sizes) {
        let independent = c.base == 0
            && !c.value.is_null()
            && (c.kind == "earning"
                || (c.kind == "session"
                    && !timer_roles.contains(c.value["roleId"].as_str().unwrap_or("")))
                || (c.kind == "history" && !latest.contains(&c.id)));
        if independent {
            tail.push((c, n))
        } else {
            core.push(c);
            used += n;
        }
    }
    if core.len() > 10000 || used > CAP {
        return Err(BackupError::BackupTooLarge);
    }
    for (c, n) in tail {
        if core.len() == 10000 || used + n > CAP {
            break;
        }
        core.push(c);
        used += n;
    }
    if core.is_empty() {
        return Err(BackupError::BackupTooLarge);
    }
    Ok(core)
}
fn stage(db: &Connection, since: u32) -> Result<Value> {
    let mut changes = Vec::new();
    for t in TABLES {
        let keys = rows(
            db,
            &format!(
                "SELECT id FROM {}.fantasy_queue WHERE kind='{}' ORDER BY rowid",
                t.schema, t.kind
            ),
            |r| r.get::<_, String>(0),
        )?;
        for id in keys {
            let (seq, prior) = base(db, t.kind, &id)?;
            let value = t.current(db, &id)?;
            if value == prior || default_card(t.kind, seq, &value) {
                clean(db, t.kind, &id)?;
                continue;
            }
            changes.push(Change {
                kind: t.kind.to_owned(),
                id,
                base: seq,
                value,
            });
        }
    }
    if changes.is_empty() {
        return Ok(json!({"status":"done","since":since}));
    }
    let batch = Batch {
        device: timers::device(db)?,
        operation: uuid::Uuid::new_v4().to_string(),
        since,
        changes: pack(changes)?,
    };
    let send = json!({"send":batch});
    db.execute(
        "UPDATE fantasy_cursor SET pending=?1",
        [send["send"].to_string()],
    )?;
    Ok(send)
}
fn default_card(kind: &str, seq: u32, value: &Value) -> bool {
    kind == "card" && seq == 0 && value["unitCoins"] == earnings::activity::DEFAULT_CARD_PRICE
}
fn validate_applied(db: &Connection) -> Result<()> {
    linked_snapshot(db)?;
    // 已售保留入仓编号，其他设备可撤销。
    db.execute_batch(
        "INSERT INTO warehouse_assets(id) SELECT payload ->> '$.warehouse.id' FROM economy.account_entries
 WHERE json_type(payload,'$.warehouse')='object' AND coalesce(payload ->> 'voided',0)=0
 AND NOT EXISTS(SELECT 1 FROM warehouse_assets w WHERE w.id=account_entries.payload ->> '$.warehouse.id');",
    )?;
    Ok(())
}

fn receive(db: &Connection, mut since: u32, through: u32, groups: Vec<Group>) -> Result<Value> {
    if through < since || groups.len() > 64 || (groups.is_empty() && since != through) {
        return Err(BackupError::InvalidBackup);
    }
    let mut updated = HashSet::new();
    if since == 0 && !groups.is_empty() && !local::empty(db)? {
        review::protect(db)?;
    }
    for group in groups {
        if since.checked_add(1) != Some(group.seq)
            || group.seq > through
            || group.changes.is_empty()
            || group.changes.len() > 10000
            || uuid::Uuid::parse_str(&group.operation).is_err()
        {
            return Err(BackupError::InvalidBackup);
        }
        let rebased = merge::profiles(db, &group.changes)?;
        // 删除父项时不能靠外键级联吃掉另一台机器刚增加的明细。
        for c in group.changes.iter().filter(|c| c.value.is_null()) {
            let children = match c.kind.as_str() {
                "goal" => Some((
                    "adjustment",
                    "SELECT goal_id||':'||id FROM goal_adjustments WHERE goal_id=?1",
                )),
                "role" => Some((
                    "link",
                    "SELECT role_id FROM ledger.point_card_role_links WHERE role_id=?1",
                )),
                _ => None,
            };
            if let Some((kind, sql)) = children {
                let mut query = db.prepare(sql)?;
                let ids = query.query_map([&c.id], |r| r.get::<_, String>(0))?;
                for id in ids {
                    let id = id?;
                    if !group
                        .changes
                        .iter()
                        .any(|d| d.kind == kind && d.id == id && d.value.is_null())
                    {
                        return Err(BackupError::DataChanged);
                    }
                }
            }
        }
        let mut keys = HashSet::new();
        let mut apply = Vec::new();
        for c in &group.changes {
            let t = find(&c.kind)?;
            let (seq, prior) = base(db, &c.kind, &c.id)?;
            if c.base != seq || !keys.insert((&c.kind, &c.id)) {
                return Err(BackupError::DataChanged);
            }
            let local = t.current(db, &c.id)?;
            if local == c.value {
                continue;
            }
            let merging = match t.kind {
                "profile" => rebased.contains_key(&c.id),
                "history" => c.id.split_once(':').is_some_and(|(key, revision)| {
                    rebased.contains_key(key)
                        && revision == local["revision"].to_string()
                        && c.base == 0
                }),
                _ => false,
            };
            if !merging && local != prior && !default_card(t.kind, seq, &local) {
                return Err(BackupError::DataChanged);
            }
            if c.kind == "profile" && seq == 0 && !c.value.is_null() {
                let draft = &c.value["draft"];
                let duplicate: bool = db.query_row(
                    "SELECT EXISTS (SELECT 1 FROM character_profiles WHERE id<>?
                     AND draft ->> 'name'=? AND draft ->> 'server'=? AND NOT EXISTS
                     (SELECT 1 FROM fantasy_base b WHERE b.kind='profile' AND b.id=character_profiles.id))",
                    params![c.id, draft["name"].as_str(), draft["server"].as_str()],
                    |r| r.get(0),
                )?;
                if duplicate {
                    return Err(BackupError::DataChanged);
                }
            }
            apply.push(c)
        }
        timers::release(db, &apply)?;
        // 子表先删，父表先写。关联变更和游标只在同一个事务一起提交。
        for table in TABLES.iter().rev() {
            for c in apply
                .iter()
                .filter(|c| c.kind == table.kind && c.value.is_null())
            {
                table.write(db, &c.id, &c.value)?;
            }
        }
        for table in TABLES {
            for c in apply
                .iter()
                .filter(|c| c.kind == table.kind && !c.value.is_null())
            {
                table.write(db, &c.id, &c.value)?;
            }
        }
        for c in apply {
            updated.insert(c.kind.clone());
        }
        for c in group.changes {
            if find(&c.kind)?.current(db, &c.id)? != c.value {
                return Err(BackupError::InvalidBackup);
            }
            confirm(db, group.seq, &c)?;
        }
        merge::reapply(db, rebased)?;
        since = group.seq;
    }
    if !updated.is_empty() {
        validate_applied(db)?;
    }
    db.execute("UPDATE fantasy_cursor SET seq=?1", [since])?;
    let mut result = if since < through {
        json!({"pull":{"since":since,"through":through}})
    } else {
        stage(db, since)?
    };
    if updated.contains("order") {
        result["order"] = db
            .query_row(
                "SELECT payload FROM character_order WHERE id='roster'",
                [],
                |r| r.get::<_, String>(0),
            )
            .optional()?
            .map(|raw| serde_json::from_str::<Value>(&raw).map_err(|_| BackupError::InvalidBackup))
            .transpose()?
            .map(|row| row["ids"].clone())
            .unwrap_or(json!([]));
    }
    result["updated"] = json!(updated);
    Ok(result)
}

fn step(db: &mut Connection, reply: Reply) -> Result<Value> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    install(&tx)?;
    let (since, pending): (u32, Option<String>) =
        tx.query_row("SELECT seq,pending FROM fantasy_cursor", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?;
    let pending = pending
        .map(|raw| serde_json::from_str::<Batch>(&raw))
        .transpose()
        .map_err(|_| BackupError::InvalidBackup)?;
    let result = match (reply, pending) {
        (Reply::Review { request }, None) => review::handle(&tx, request)?,
        (Reply::Takeover { role, expected }, None) => {
            timers::takeover(&tx, &role, &expected)?;
            let mut action = stage(&tx, since)?;
            action["updated"] = json!(["session", "timer"]);
            action
        }
        (Reply::Start, Some(batch)) => json!({"send":batch}),
        (Reply::Start, None) => json!({"pull":{"since":since}}),
        (Reply::Ready { through, groups }, None) => receive(&tx, since, through, groups)?,
        (Reply::Saved { seq, operation }, Some(batch))
            if operation == batch.operation
                && batch.since == since
                && since.checked_add(1) == Some(seq) =>
        {
            for c in batch.changes {
                confirm(&tx, seq, &c)?;
            }
            tx.execute("UPDATE fantasy_cursor SET seq=?,pending=NULL", [seq])?;
            json!({"pull":{"since":seq}})
        }
        (Reply::Conflict { latest }, Some(_)) => {
            tx.execute("UPDATE fantasy_cursor SET pending=NULL", [])?;
            if latest > since {
                json!({"pull":{"since":since,"through":latest}})
            } else {
                json!({"status":"reset","latest":latest})
            }
        }
        (Reply::Rejected { operation }, Some(batch)) if batch.operation == operation => {
            // 仅明确拒绝的操作可以重建，断网或未知结果必须用原编号确认。
            tx.execute("UPDATE fantasy_cursor SET pending=NULL", [])?;
            json!({"status":"rejected"})
        }
        (Reply::Reset { latest }, _) => return Ok(json!({"status":"reset","latest":latest})),
        _ => return Err(BackupError::DataChanged),
    };
    tx.commit()?;
    Ok(result)
}

#[tauri::command]
pub async fn fantasy_sync(
    app: AppHandle,
    lease: String,
    origin: String,
    user: String,
    reply: Value,
) -> Result<Value> {
    spawn_blocking(move || {
        let root = app.path().app_local_data_dir().map_err(|_| BackupError::StorageUnavailable)?;
        let account = app.state::<crate::account::AccountHttp>();
        let generation = account.verified_session(&origin, &user).ok_or(BackupError::DataChanged)?;
        let owner = json!([origin, user]).to_string();
        let reply = serde_json::from_value(reply).map_err(|_| BackupError::InvalidBackup)?;
        account
            .with_current_session(generation, Some((&origin, &user)), || {
                crate::fantasy_store::in_space(&root, Some(&lease), |dir, id, spaces| {
                    let enabled: bool = spaces.query_row(
                        "SELECT EXISTS(SELECT 1 FROM spaces WHERE id=? AND owner=?
                     AND json_extract(settings,'$.fantasy')=1 AND coalesce(json_extract(settings,'$.paused'),0)=0)",
                        params![id, owner],
                        |r| r.get(0),
                    )?;
                    if id == "guest" || !enabled {
                        return Err(BackupError::DataChanged);
                    }
                    step(&mut open(dir, true)?, reply)
                })
            })
            .ok_or(BackupError::DataChanged)?
    })
    .await
    .map_err(|_| BackupError::StorageUnavailable)?
}
