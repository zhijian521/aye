//! 根据不可变增量重建预览。预览独立于业务表，确认时复核游标和本机内容。
use super::*;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

type Key = (String, String);
type Image = BTreeMap<Key, Value>;

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub(super) enum Request {
    List,
    Begin {
        latest: u32,
        point: Option<u32>,
        local: Option<i64>,
    },
    Append {
        token: String,
        through: u32,
        groups: Vec<Group>,
    },
    Page {
        token: String,
        offset: usize,
    },
    Apply {
        token: String,
        latest: u32,
        choice: Choice,
    },
}
#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(super) enum Choice {
    Local,
    Cloud,
    Restore,
    ReplaceCloud,
    ReplaceLocal,
}

pub(super) fn setup(db: &Connection) -> Result<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS fantasy_points(id INTEGER PRIMARY KEY AUTOINCREMENT,stamp INTEGER,document TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS fantasy_read(token TEXT PRIMARY KEY,latest INTEGER,point INTEGER,local INTEGER,received INTEGER);
    CREATE TABLE IF NOT EXISTS fantasy_view(kind TEXT,id TEXT,seq INTEGER,payload TEXT,target TEXT,PRIMARY KEY(kind,id));")?;
    Ok(())
}
fn image(db: &Connection) -> Result<Image> {
    let mut result = Image::new();
    for t in TABLES {
        let ids = rows(
            db,
            &format!(
                "SELECT {} FROM {}.{}",
                t.key.replace('@', ""),
                t.schema,
                t.table
            ),
            |r| r.get::<_, String>(0),
        )?;
        for id in ids {
            let value = t.current(db, &id)?;
            if !value.is_null() {
                result.insert((t.kind.into(), id), value);
            }
        }
    }
    Ok(result)
}
fn serialize(data: &Image) -> Result<String> {
    serde_json::to_string(&data.iter().collect::<Vec<_>>()).map_err(|_| BackupError::InvalidBackup)
}
pub(super) fn protect(db: &Connection) -> Result<()> {
    setup(db)?;
    save(db, &image(db)?)
}
fn save(db: &Connection, data: &Image) -> Result<()> {
    db.execute(
        "INSERT INTO fantasy_points(stamp,document) VALUES(unixepoch()*1000,?)",
        [serde_json::to_string(
            &data
                .iter()
                .filter(|((kind, _), _)| kind != "timer")
                .collect::<Vec<_>>(),
        )
        .map_err(|_| BackupError::InvalidBackup)?],
    )?;
    db.execute("DELETE FROM fantasy_points WHERE id NOT IN (SELECT id FROM fantasy_points ORDER BY id DESC LIMIT 10)",[])?;
    Ok(())
}

fn fingerprint(db: &Connection, data: &Image) -> Result<String> {
    let seq: u32 = db.query_row("SELECT seq FROM fantasy_cursor", [], |r| r.get(0))?;
    Ok(format!(
        "{:x}",
        Sha256::digest(format!("{seq}:{}", serialize(data)?))
    ))
}
fn check(db: &Connection, token: &str) -> Result<(u32, u32, Option<i64>, u32)> {
    db.query_row(
        "SELECT latest,point,local,received FROM fantasy_read WHERE token=?",
        [token],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )
    .optional()?
    .ok_or(BackupError::DataChanged)
}
fn pull(token: &str, since: u32, through: u32) -> Value {
    json!({"token":token,"pull":{"since":since,"through":through}})
}
pub(super) fn handle(db: &Connection, request: Request) -> Result<Value> {
    setup(db)?;
    match request {
        Request::List => {
            let points = rows(
                db,
                "SELECT id,stamp FROM fantasy_points ORDER BY id DESC",
                |r| Ok(json!({"id":r.get::<_,i64>(0)?,"at":r.get::<_,i64>(1)?})),
            )?;
            Ok(json!({"device":timers::device(db)?,"local":points}))
        }
        Request::Begin {
            latest,
            point,
            local,
        } => {
            if point.is_some() && local.is_some() || point.is_some_and(|p| p == 0 || p >= latest) {
                return Err(BackupError::DataChanged);
            }
            let token = format!("{}:{}", uuid::Uuid::new_v4(), fingerprint(db, &image(db)?)?);
            db.execute_batch("DELETE FROM fantasy_view; DELETE FROM fantasy_read;")?;
            let target = point.unwrap_or(latest);
            let since: u32 = db.query_row("SELECT seq FROM fantasy_cursor", [], |r| r.get(0))?;
            let start = if since <= target { since } else { 0 };
            if start > 0 {
                db.execute(
                    "INSERT INTO fantasy_view SELECT kind,id,seq,payload,payload FROM fantasy_base",
                    [],
                )?;
            }
            db.execute(
                "INSERT INTO fantasy_read VALUES(?,?,?,?,?)",
                params![token, latest, target, local, start],
            )?;
            if start == latest {
                return compare(db, &token, 0, None);
            }
            Ok(pull(&token, start, latest))
        }
        Request::Append {
            token,
            through,
            groups,
        } => {
            let (latest, point, _, mut since) = check(db, &token)?;
            if through != latest || groups.is_empty() || groups.len() > 64 {
                return Err(BackupError::InvalidBackup);
            }
            for g in groups {
                if since.checked_add(1) != Some(g.seq)
                    || g.seq > latest
                    || g.changes.is_empty()
                    || g.changes.len() > 10000
                    || uuid::Uuid::parse_str(&g.operation).is_err()
                {
                    return Err(BackupError::InvalidBackup);
                }
                for c in g.changes {
                    find(&c.kind)?;
                    let n=db.prepare_cached("INSERT INTO fantasy_view(kind,id,seq,payload,target)
                    SELECT ?1,?2,?3,?4,iif(?3<=?5,?4,NULL)
                    WHERE coalesce((SELECT seq FROM fantasy_view WHERE kind=?1 AND id=?2),0)=?6
                    ON CONFLICT(kind,id) DO UPDATE SET seq=?3,payload=?4,target=iif(?3<=?5,?4,target)")?
                    .execute(params![c.kind,c.id,g.seq,c.value.to_string(),point,c.base])?;
                    if n != 1 {
                        return Err(BackupError::DataChanged);
                    }
                }
                since = g.seq;
            }
            db.execute("UPDATE fantasy_read SET received=?", [since])?;
            if since < latest {
                return Ok(pull(&token, since, latest));
            }
            compare(db, &token, 0, None)
        }
        Request::Page { token, offset } => compare(db, &token, offset, None),
        Request::Apply {
            token,
            latest,
            choice,
        } => {
            if check(db, &token)?.0 != latest {
                return Err(BackupError::DataChanged);
            }
            compare(db, &token, 0, Some(choice))
        }
    }
}
fn compare(db: &Connection, token: &str, offset: usize, choice: Option<Choice>) -> Result<Value> {
    let (latest, point, local_point, received) = check(db, token)?;
    let local = image(db)?;
    if received != latest
        || token.split_once(':').map(|p| p.1) != Some(fingerprint(db, &local)?.as_str())
    {
        return Err(BackupError::DataChanged);
    }
    let restore = point != latest || local_point.is_some();
    let mut target = Image::new();
    let mut cloud = Image::new();
    for (kind, id, payload, wanted) in
        rows(db, "SELECT kind,id,payload,target FROM fantasy_view", |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, Option<String>>(3)?,
            ))
        })?
    {
        let key = (kind, id);
        cloud.insert(
            key.clone(),
            serde_json::from_str(&payload).map_err(|_| BackupError::InvalidBackup)?,
        );
        if let Some(v) = wanted {
            target.insert(
                key,
                serde_json::from_str(&v).map_err(|_| BackupError::InvalidBackup)?,
            );
        }
    }
    if let Some(id) = local_point {
        let doc: String = db
            .query_row(
                "SELECT document FROM fantasy_points WHERE id=?",
                [id],
                |r| r.get(0),
            )
            .optional()?
            .ok_or(BackupError::DataChanged)?;
        target = serde_json::from_str::<Vec<(Key, Value)>>(&doc)
            .map_err(|_| BackupError::InvalidBackup)?
            .into_iter()
            .collect();
    }
    // 恢复资料不恢复历史时钟。当前仍在计时的角色必须先正常结束。
    let running = |data: &Image| data.iter().any(|((k, _), v)| k == "timer" && !v.is_null());
    let mut blocked = restore && (running(&local) || running(&cloud));
    if restore {
        target.retain(|(k, _), _| k != "timer");
    }
    let default = json!({"unitCoins":earnings::activity::DEFAULT_CARD_PRICE});
    let mut branches = HashSet::new();
    if !restore {
        for (kind, id) in local
            .keys()
            .chain(cloud.keys())
            .filter(|(kind, _)| kind == "profile")
        {
            let key = (kind.clone(), id.clone());
            let left = local.get(&key).unwrap_or(&Value::Null);
            let right = cloud.get(&key).unwrap_or(&Value::Null);
            let (_, prior) = base(db, kind, id)?;
            if left != right && left != &prior && right != &prior {
                branches.insert(id.clone());
            }
        }
    }
    let mut diff = Vec::new();
    let mut conflicts = 0;
    let mut total = 0;
    let mut writes = Vec::new();
    let mut send = Vec::new();
    let keys = local
        .keys()
        .chain(target.keys())
        .chain(cloud.keys())
        .collect::<BTreeSet<_>>();
    for key in keys {
        let (kind, id) = key;
        let fallback = if kind == "card" {
            &default
        } else {
            &Value::Null
        };
        let left = local.get(key).unwrap_or(fallback);
        let right = target.get(key).filter(|v| !v.is_null()).unwrap_or(fallback);
        let remote = cloud.get(key).unwrap_or(&Value::Null);
        let (_, prior) = base(db, kind, id)?;
        let prior = if prior.is_null() { fallback } else { &prior };
        // 同一角色连续编辑多版时，成长历史随所选分支整体处理。
        let branch = kind == "history"
            && id
                .split_once(':')
                .is_some_and(|(id, _)| branches.contains(id));
        let clash = !restore && left != right && (branch || left != prior && right != prior);
        if left != right {
            if clash {
                conflicts += 1;
            }
            if kind == "timer" && left["device"] == timers::device(db)? {
                blocked = true
            }
            if total >= offset && diff.len() < 25 {
                diff.push(
                    json!({"kind":kind,"id":id,"local":left,"target":right,"conflict":clash}),
                );
            }
            total += 1;
        }
        let Some(ref decision) = choice else { continue };
        let selected = match decision {
            Choice::Restore | Choice::ReplaceLocal => right,
            Choice::ReplaceCloud => left,
            Choice::Cloud | Choice::Local if !branch && left == prior => right,
            Choice::Cloud | Choice::Local if !branch && right == prior => left,
            Choice::Cloud => right,
            Choice::Local => left,
        };
        if kind == "timer" && selected != remote {
            return Err(BackupError::DataChanged);
        }
        if selected != left {
            writes.push(Change {
                kind: kind.clone(),
                id: id.clone(),
                base: 0,
                value: selected.clone(),
            })
        }
        if selected != remote && !(remote.is_null() && selected == &default && kind == "card") {
            send.push(key.clone())
        }
    }
    let Some(decision) = choice else {
        return Ok(
            json!({"preview":{"token":token,"latest":latest,"blocked":blocked,"rows":diff,"total":total,"conflicts":conflicts,"restore":restore}}),
        );
    };
    if blocked || restore != (decision == Choice::Restore) {
        return Err(BackupError::DataChanged);
    }
    save(db, &local)?;
    for t in TABLES.iter().rev() {
        for c in writes
            .iter()
            .filter(|c| c.kind == t.kind && c.value.is_null())
        {
            t.write(db, &c.id, &c.value)?;
        }
    }
    for t in TABLES {
        for c in writes
            .iter()
            .filter(|c| c.kind == t.kind && !c.value.is_null())
        {
            t.write(db, &c.id, &c.value)?;
        }
    }
    // 整组复核，避免删除父记录时级联清掉另一端新增的子记录。
    let mut expected = local;
    for c in &writes {
        let key = (c.kind.clone(), c.id.clone());
        if c.value.is_null() {
            expected.remove(&key);
        } else {
            expected.insert(key, c.value.clone());
        }
    }
    if image(db)? != expected {
        return Err(BackupError::DataChanged);
    }
    validate_applied(db)?;
    db.execute_batch("DELETE FROM fantasy_base;
    INSERT INTO fantasy_base SELECT kind,id,seq,payload FROM fantasy_view;
    DELETE FROM main.fantasy_queue; DELETE FROM economy.fantasy_queue; DELETE FROM ledger.fantasy_queue;
    DELETE FROM fantasy_view; DELETE FROM fantasy_read;")?;
    for (kind, id) in send {
        db.prepare_cached(&format!(
            "INSERT INTO {}.fantasy_queue VALUES(?,?)",
            find(&kind)?.schema
        ))?
        .execute([kind, id])?;
    }
    db.execute("UPDATE fantasy_cursor SET seq=?", [latest])?;
    let mut action = stage(db, latest)?;
    let kinds = writes.into_iter().map(|c| c.kind).collect::<BTreeSet<_>>();
    if kinds.contains("order") {
        let order = find("order")?.current(db, "roster")?;
        action["order"] = order.get("ids").cloned().unwrap_or(json!([]));
    }
    action["updated"] = json!(kinds);
    Ok(action)
}
