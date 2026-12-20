use std::{collections::HashMap, fs, path::Path};

use rusqlite::{params, Connection, Row, TransactionBehavior};
use serde::{Deserialize, Serialize};
use tauri::{async_runtime::spawn_blocking, AppHandle, Manager};

use crate::{characters, economy};

const MAX_BYTES: usize = 16 * 1024 * 1024;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum BackupError {
    InvalidBackup,
    StorageUnavailable,
    BackupTooLarge,
}

impl From<rusqlite::Error> for BackupError {
    fn from(_: rusqlite::Error) -> Self {
        Self::StorageUnavailable
    }
}

type Result<T> = std::result::Result<T, BackupError>;
type ProfileRow = (String, i64, String, String);
type PayloadRow = (String, String);
type DatedRow = (String, String, String);
type StockRow = (String, String, String, i64);

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Snapshot {
    version: u8,
    profiles: Vec<ProfileRow>,
    history: Vec<ProfileRow>,
    goals: Vec<PayloadRow>,
    adjustments: Vec<DatedRow>,
    entries: Vec<DatedRow>,
    prices: Vec<DatedRow>,
    #[serde(default)]
    market_items: Option<Vec<economy::MarketItem>>,
    stock: Vec<StockRow>,
    stock_changes: Vec<PayloadRow>,
}

fn rows<T>(
    db: &Connection,
    sql: &str,
    map: impl FnMut(&Row<'_>) -> rusqlite::Result<T>,
) -> rusqlite::Result<Vec<T>> {
    let mut query = db.prepare(sql)?;
    let rows = query.query_map([], map)?.collect();
    rows
}

fn snapshot(db: &Connection) -> Result<Snapshot> {
    let profile = |r: &Row<'_>| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?));
    let paired = |r: &Row<'_>| Ok((r.get(0)?, r.get(1)?));
    let triple = |r: &Row<'_>| Ok((r.get(0)?, r.get(1)?, r.get(2)?));
    Ok(Snapshot {
        version: 3,
        profiles: rows(
            db,
            "SELECT id, revision, saved_at, draft FROM character_profiles ORDER BY id",
            profile,
        )?,
        history: rows(
            db,
            "SELECT id, revision, saved_at, draft FROM character_history ORDER BY id, revision",
            profile,
        )?,
        goals: rows(db, "SELECT id, draft FROM goals ORDER BY rowid", paired)?,
        adjustments: rows(
            db,
            "SELECT goal_id, id, payload FROM goal_adjustments ORDER BY sequence",
            triple,
        )?,
        entries: rows(
            db,
            "SELECT id, day, payload FROM economy.account_entries ORDER BY rowid",
            triple,
        )?,
        prices: rows(
            db,
            "SELECT id, day, payload FROM economy.price_points ORDER BY rowid",
            triple,
        )?,
        market_items: Some(rows(
            db,
            "SELECT payload FROM economy.market_items ORDER BY rowid",
            |r| {
                let json: String = r.get(0)?;
                serde_json::from_str(&json).map_err(|e| {
                    rusqlite::Error::FromSqlConversionFailure(
                        0,
                        rusqlite::types::Type::Text,
                        Box::new(e),
                    )
                })
            },
        )?),
        stock: rows(
            db,
            "SELECT id, name, category, quantity FROM economy.stock ORDER BY id",
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )?,
        stock_changes: rows(
            db,
            "SELECT id, payload FROM economy.stock_changes ORDER BY rowid",
            paired,
        )?,
    })
}

fn validate(data: &Snapshot) -> Result<()> {
    use characters::goals::{validate_backup_adjustment, validate_backup_goal};

    let revisions: HashMap<_, _> = data
        .profiles
        .iter()
        .map(|(id, revision, _, _)| (id, revision))
        .collect();
    if !matches!(data.version, 1..=3)
        || (data.version == 3) != data.market_items.is_some()
        || data.profiles.len() > 100
        || data.goals.len() > 100
        || data
            .profiles
            .iter()
            .chain(&data.history)
            .any(|(id, rev, time, draft)| {
                !characters::validate_backup_profile(id, *rev, time, draft)
            })
        || data
            .history
            .iter()
            .any(|(id, rev, _, _)| revisions.get(id).is_none_or(|latest| rev > *latest))
        || data
            .entries
            .iter()
            .any(|(id, day, payload)| !economy::validate_backup_entry(id, day, payload))
        || data
            .prices
            .iter()
            .any(|(id, day, payload)| !economy::validate_backup_price(id, day, payload))
        || data.stock.iter().any(|(id, name, category, quantity)| {
            !economy::validate_backup_stock(id, name, category, *quantity)
        })
        || data
            .stock_changes
            .iter()
            .any(|(id, payload)| !economy::validate_backup_stock_change(id, payload))
    {
        return Err(BackupError::InvalidBackup);
    }
    let mut manual_goals = HashMap::new();
    for (id, draft) in &data.goals {
        match validate_backup_goal(id, draft) {
            Some(true) => {
                manual_goals.insert(id, 0);
            }
            Some(false) => {}
            None => return Err(BackupError::InvalidBackup),
        }
    }
    for (goal, id, payload) in &data.adjustments {
        let count = manual_goals
            .get_mut(goal)
            .ok_or(BackupError::InvalidBackup)?;
        *count += 1;
        if *count > 200 || !validate_backup_adjustment(id, payload) {
            return Err(BackupError::InvalidBackup);
        }
    }
    Ok(())
}

fn insert(db: &Connection, sql: &str, values: impl rusqlite::Params) -> Result<()> {
    db.execute(sql, values)
        .map_err(|error| match error.sqlite_error_code() {
            Some(rusqlite::ErrorCode::ConstraintViolation) => BackupError::InvalidBackup,
            _ => BackupError::StorageUnavailable,
        })?;
    Ok(())
}

fn restore(db: &mut Connection, data: Snapshot) -> Result<()> {
    validate(&data)?;
    // Both on-disk databases use rollback journals, so replacement commits together.
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    tx.execute_batch(
        "DELETE FROM goal_adjustments; DELETE FROM goals;
        DELETE FROM character_history; DELETE FROM character_profiles;
        DELETE FROM economy.account_entries; DELETE FROM economy.price_points; DELETE FROM economy.market_items;
        DELETE FROM economy.stock_changes; DELETE FROM economy.stock;",
    )?;
    for (sql, rows) in [
        ("INSERT INTO character_profiles (id, revision, saved_at, draft) VALUES (?1, ?2, ?3, ?4)", data.profiles),
        ("INSERT INTO character_history (id, revision, saved_at, draft) VALUES (?1, ?2, ?3, ?4)", data.history),
    ] {
        for (id, revision, saved, draft) in rows {
            insert(&tx, sql, params![id, revision, saved, draft])?;
        }
    }
    for (id, draft) in data.goals {
        insert(
            &tx,
            "INSERT INTO goals (id, draft) VALUES (?1, ?2)",
            params![id, draft],
        )?;
    }
    for (sql, rows) in [
        (
            "INSERT INTO goal_adjustments (goal_id, id, payload) VALUES (?1, ?2, ?3)",
            data.adjustments,
        ),
        (
            "INSERT INTO economy.account_entries (id, day, payload) VALUES (?1, ?2, ?3)",
            data.entries,
        ),
        (
            "INSERT INTO economy.price_points (id, day, payload) VALUES (?1, ?2, ?3)",
            data.prices,
        ),
    ] {
        for (first, second, payload) in rows {
            insert(&tx, sql, params![first, second, payload])?;
        }
    }
    for item in data.market_items.unwrap_or_default() {
        let key = item.key().ok_or(BackupError::InvalidBackup)?;
        let payload = serde_json::to_string(&item).map_err(|_| BackupError::InvalidBackup)?;
        insert(
            &tx,
            "INSERT INTO economy.market_items(id,payload) VALUES(?1,?2)",
            params![key, payload],
        )?;
    }
    for (id, name, category, quantity) in data.stock {
        insert(
            &tx,
            "INSERT INTO economy.stock (id, name, category, quantity) VALUES (?1, ?2, ?3, ?4)",
            params![id, name, category, quantity],
        )?;
    }
    for (id, payload) in data.stock_changes {
        insert(
            &tx,
            "INSERT INTO economy.stock_changes (id, payload) VALUES (?1, ?2)",
            params![id, payload],
        )?;
    }
    tx.commit()?;
    Ok(())
}

fn open(dir: &Path) -> Result<Connection> {
    fs::create_dir_all(dir).map_err(|_| BackupError::StorageUnavailable)?;
    let db = characters::open(&dir.join("characters.sqlite3"))
        .map_err(|_| BackupError::StorageUnavailable)?;
    let economy_path = dir.join("economy.sqlite3");
    economy::open(&economy_path).map_err(|_| BackupError::StorageUnavailable)?;
    db.execute(
        "ATTACH DATABASE ?1 AS economy",
        [economy_path
            .to_str()
            .ok_or(BackupError::StorageUnavailable)?],
    )?;
    for schema in ["main", "economy"] {
        let mode: String = db.pragma_query_value(Some(schema), "journal_mode", |row| row.get(0))?;
        if mode != "delete" {
            return Err(BackupError::StorageUnavailable);
        }
    }
    Ok(db)
}

#[tauri::command]
pub async fn export_assistant_backup(app: AppHandle) -> Result<String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|_| BackupError::StorageUnavailable)?;
    spawn_blocking(move || {
        let mut db = open(&dir)?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let data = snapshot(&tx)?;
        tx.commit()?;
        let encoded = serde_json::to_string(&data).map_err(|_| BackupError::StorageUnavailable)?;
        if encoded.len() > MAX_BYTES {
            return Err(BackupError::BackupTooLarge);
        }
        Ok(encoded)
    })
    .await
    .map_err(|_| BackupError::StorageUnavailable)?
}

#[tauri::command]
pub async fn restore_assistant_backup(app: AppHandle, backup: String) -> Result<()> {
    if backup.len() > MAX_BYTES {
        return Err(BackupError::BackupTooLarge);
    }
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|_| BackupError::StorageUnavailable)?;
    spawn_blocking(move || {
        let data = serde_json::from_str(&backup).map_err(|_| BackupError::InvalidBackup)?;
        restore(&mut open(&dir)?, data)
    })
    .await
    .map_err(|_| BackupError::StorageUnavailable)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample(db: &Connection) -> Snapshot {
        let mut data = snapshot(db).unwrap();
        let id = "role";
        let draft = json!({
            "id": id, "name": "Role", "server": "", "school": "", "level": 100,
            "guild": "Test Guild", "gameId": "12345678901234567890",
            "metrics": [], "equipment": [], "pets": [], "archived": false
        });
        let profile = (
            id.into(),
            1,
            "2027-05-01T04:00:00.000Z".into(),
            draft.to_string(),
        );
        data.profiles.push(profile.clone());
        data.history.push(profile);
        data.goals.push((
            "goal".into(),
            json!({
                "kind": "manual", "id": "goal", "name": "Goal", "memberIds": [id],
                "unit": "points", "targetHundredths": 1000
            })
            .to_string(),
        ));
        data.adjustments.push((
            "goal".into(),
            "adjustment".into(),
            json!({
                "id": "adjustment", "deltaHundredths": 200, "note": ""
            })
            .to_string(),
        ));
        let day = "2027-05-01";
        data.entries.push((
            "entry".into(),
            day.into(),
            json!({
                "id": "entry", "day": day, "name": "Item", "category": "Goods", "currency": "coin",
                "direction": "expense", "amount": 100, "fee": 0, "channel": "", "note": "",
                "stock": {"id": "item", "quantity": 1}
            })
            .to_string(),
        ));
        data.prices.push((
            "price".into(),
            day.into(),
            json!({
                "id": "price", "day": day, "name": "Item", "category": "Goods",
                "currency": "coin", "amount": 100, "server": "Server", "note": ""
            })
            .to_string(),
        ));
        data.market_items.as_mut().unwrap().push(serde_json::from_value(json!({
            "name":"Item","category":"Goods","currency":"coin","server":"Server","iconId":"pet-2242"
        })).unwrap());
        data.stock
            .push(("item".into(), "Item".into(), "Goods".into(), 2));
        data.stock_changes.push((
            "change".into(),
            json!({
                "id": "change", "itemId": "item", "name": "Item", "category": "Goods", "delta": 1
            })
            .to_string(),
        ));
        data
    }

    #[test]
    fn round_trip_and_conflict_rollback_across_both_databases() {
        let dir = std::env::temp_dir().join(format!("aye-assistant-backup-{}", std::process::id()));
        let mut db = open(&dir).unwrap();
        let empty = serde_json::to_string(&snapshot(&db).unwrap()).unwrap();
        let exported = serde_json::to_string(&sample(&db)).unwrap();
        restore(&mut db, serde_json::from_str(&exported).unwrap()).unwrap();
        assert_eq!(
            serde_json::to_string(&snapshot(&db).unwrap()).unwrap(),
            exported
        );

        let mut corrupt: Snapshot = serde_json::from_str(&exported).unwrap();
        corrupt.profiles.clear();
        corrupt.history.clear();
        corrupt.stock.push(corrupt.stock[0].clone());
        assert_eq!(restore(&mut db, corrupt), Err(BackupError::InvalidBackup));
        assert_eq!(
            serde_json::to_string(&snapshot(&db).unwrap()).unwrap(),
            exported
        );

        let mut old: Snapshot = serde_json::from_str(&exported).unwrap();
        old.version = 2;
        old.market_items = None;
        restore(&mut db, old).unwrap();
        assert!(snapshot(&db).unwrap().market_items.unwrap().is_empty());
        assert_eq!(snapshot(&db).unwrap().prices.len(), 1);
        restore(&mut db, serde_json::from_str(&empty).unwrap()).unwrap();
        assert_eq!(
            serde_json::to_string(&snapshot(&db).unwrap()).unwrap(),
            empty
        );
        drop(db);
        for file in ["characters.sqlite3", "economy.sqlite3"] {
            fs::remove_file(dir.join(file)).unwrap();
        }
        fs::remove_dir(dir).unwrap();
    }
}
