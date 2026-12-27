use std::{
    collections::{HashMap, HashSet},
    fs,
    path::Path,
};

use rusqlite::{params, Connection, Row, TransactionBehavior};
use serde::{Deserialize, Serialize};
use tauri::{async_runtime::spawn_blocking, AppHandle, Manager};

use crate::{characters, earnings, economy};
#[cfg(windows)]
pub mod local;
#[cfg(windows)]
pub mod sync;

const SNAPSHOT_VERSION: u8 = 5;
const MAX_BYTES: usize = 16 * 1024 * 1024;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum BackupError {
    InvalidBackup,
    DataChanged,
    StorageUnavailable,
    BackupTooLarge,
    UnsupportedSchema,
    #[cfg(windows)]
    SessionChanged,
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
    ledger: earnings::backup::Backup,
    profiles: Vec<ProfileRow>,
    history: Vec<ProfileRow>,
    goals: Vec<PayloadRow>,
    adjustments: Vec<DatedRow>,
    entries: Vec<DatedRow>,
    prices: Vec<DatedRow>,
    market_items: Vec<economy::MarketItem>,
    stock: Vec<StockRow>,
    stock_owners: HashMap<String, String>,
    stock_changes: Vec<PayloadRow>,
    warehouse: Vec<PayloadRow>,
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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BackupScope {
    Market,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct MarketSnapshot {
    format: String,
    version: u8,
    prices: Vec<DatedRow>,
    market_items: Vec<economy::MarketItem>,
}

fn market_snapshot(db: &Connection) -> Result<MarketSnapshot> {
    let data = MarketSnapshot {
        format: "aye-market".into(),
        version: 1,
        prices: rows(
            db,
            "SELECT id, day, payload FROM economy.price_points ORDER BY rowid",
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?,
        market_items: rows(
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
        )?,
    };
    validate_market(&data.prices, &data.market_items)?;
    Ok(data)
}

fn snapshot(db: &Connection) -> Result<Snapshot> {
    let market = market_snapshot(db)?;
    let profile = |r: &Row<'_>| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?));
    let paired = |r: &Row<'_>| Ok((r.get(0)?, r.get(1)?));
    let triple = |r: &Row<'_>| Ok((r.get(0)?, r.get(1)?, r.get(2)?));
    let data = Snapshot {
        version: SNAPSHOT_VERSION,
        ledger: earnings::backup::snapshot(db).map_err(|error| match error {
            earnings::LedgerError::InvalidBackup => BackupError::InvalidBackup,
            _ => BackupError::StorageUnavailable,
        })?,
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
        prices: market.prices,
        market_items: market.market_items,
        stock_owners: rows(
            db,
            "SELECT id,owner FROM economy.stock WHERE owner != ''",
            paired,
        )?
        .into_iter()
        .collect(),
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
        warehouse: rows(
            db,
            "SELECT id,payload FROM warehouse_assets WHERE payload IS NOT NULL ORDER BY rowid",
            paired,
        )?,
    };
    // 清空前的快照也必须符合恢复规则。
    validate(&data)?;
    if !economy::inventory_matches(db).map_err(|_| BackupError::InvalidBackup)? {
        return Err(BackupError::InvalidBackup);
    }
    Ok(data)
}

// 复制和跨端交换要求所有关联可用。单独恢复的离线账本仍可保留待核对的角色。
#[cfg(windows)]
fn linked_snapshot(db: &Connection) -> Result<Snapshot> {
    let data = snapshot(db)?;
    // 远端删除角色时，本机可能离线新增了目标或点卡关联，跨库引用没有外键保护。
    let orphan: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM goals g,json_each(g.draft,'$.memberIds') m
            WHERE NOT EXISTS(SELECT 1 FROM character_profiles p WHERE p.id=m.value))
         OR EXISTS(SELECT 1 FROM ledger.point_card_role_links l
            WHERE NOT EXISTS(SELECT 1 FROM character_profiles p WHERE p.id=l.character_id))",
        [],
        |r| r.get(0),
    )?;
    if orphan {
        return Err(BackupError::DataChanged);
    }
    // 离线结算重叠时，不能在本机先显示双重扣费再等待云端拒绝。
    let overlap: bool = db.query_row(
        "WITH timed AS (
            SELECT started_at,MAX(started_at+seconds*1000) OVER (
                PARTITION BY role_id ORDER BY started_at,id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
            ) AS previous_end FROM ledger.point_card_sessions WHERE started_at IS NOT NULL AND seconds>0
        ) SELECT EXISTS(SELECT 1 FROM timed WHERE previous_end>started_at)",
        [], |r| r.get(0),
    )?;
    if overlap {
        return Err(BackupError::DataChanged);
    }
    Ok(data)
}

fn validate(data: &Snapshot) -> Result<()> {
    use characters::goals::{validate_backup_adjustment, validate_backup_goal};

    if data.version != SNAPSHOT_VERSION || data.profiles.len() > 100 || data.goals.len() > 100 {
        return Err(BackupError::InvalidBackup);
    }
    let mut profiles = HashMap::new();
    let mut assets = HashSet::new();
    for (id, rev, time, draft) in &data.profiles {
        let current = characters::parse_backup_profile(id, *rev, time, draft)
            .ok_or(BackupError::InvalidBackup)?;
        if current
            .asset_ids()
            .any(|key| !assets.insert(key.to_owned()))
            || profiles.insert(id, (*rev, time, current)).is_some()
        {
            return Err(BackupError::InvalidBackup);
        }
    }
    // 历史可以分页到达。已有的同版记录必须与当前档案一致，JSON 键顺序不影响比较。
    for (id, rev, time, draft) in &data.history {
        let (latest, saved, current) = profiles.get(id).ok_or(BackupError::InvalidBackup)?;
        let past = characters::parse_backup_profile(id, *rev, time, draft)
            .ok_or(BackupError::InvalidBackup)?;
        if rev > latest || (rev == latest && (time != *saved || past != *current)) {
            return Err(BackupError::InvalidBackup);
        }
    }
    // 只登记当前穿戴、可用库存和有效成交。历史与撤销快照不占用实物。
    let mut warehouse_ids = HashSet::new();
    let mut register = |item: &characters::warehouse::Item| {
        warehouse_ids.insert(item.id.clone()) && assets.insert(item.identity().to_owned())
    };
    let stock_ids: HashSet<_> = data.stock.iter().map(|row| &row.0).collect();
    if data.entries.iter().any(|(id, day, payload)| {
        !economy::validate_backup_entry(
            id,
            day,
            payload,
            |key| profiles.contains_key(key),
            &mut register,
        )
    }) || data
        .stock_owners
        .iter()
        .any(|(id, owner)| !profiles.contains_key(owner) || !stock_ids.contains(id))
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
    for (id, payload) in &data.warehouse {
        let item: characters::warehouse::Item =
            serde_json::from_str(payload).map_err(|_| BackupError::InvalidBackup)?;
        if !item.valid() || &item.id != id || !register(&item) {
            return Err(BackupError::InvalidBackup);
        }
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

fn validate_market(prices: &[DatedRow], items: &[economy::MarketItem]) -> Result<()> {
    let item_keys = items
        .iter()
        .map(economy::MarketItem::key)
        .collect::<Option<HashSet<_>>>()
        .ok_or(BackupError::InvalidBackup)?;
    if item_keys.len() != items.len()
        || prices.iter().any(|(id, day, payload)| {
            economy::backup_price_key(id, day, payload).is_none_or(|key| !item_keys.contains(&key))
        })
    {
        return Err(BackupError::InvalidBackup);
    }
    Ok(())
}

fn replace_market(
    tx: &rusqlite::Transaction<'_>,
    prices: Vec<DatedRow>,
    items: Vec<economy::MarketItem>,
) -> Result<()> {
    validate_market(&prices, &items)?;
    tx.execute_batch("DELETE FROM economy.price_points; DELETE FROM economy.market_items;")?;
    for (id, day, payload) in prices {
        insert(
            tx,
            "INSERT INTO economy.price_points (id, day, payload) VALUES (?1, ?2, ?3)",
            params![id, day, payload],
        )?;
    }
    for item in items {
        let key = item.key().ok_or(BackupError::InvalidBackup)?;
        let payload = serde_json::to_string(&item).map_err(|_| BackupError::InvalidBackup)?;
        insert(
            tx,
            "INSERT INTO economy.market_items(id,payload) VALUES(?1,?2)",
            params![key, payload],
        )?;
    }
    Ok(())
}

fn restore_market(db: &mut Connection, data: MarketSnapshot) -> Result<()> {
    if data.format != "aye-market" || data.version != 1 {
        return Err(BackupError::InvalidBackup);
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    replace_market(&tx, data.prices, data.market_items)?;
    tx.commit()?;
    Ok(())
}

fn clear_records(tx: &rusqlite::Transaction<'_>) -> Result<()> {
    tx.execute_batch(
        "DELETE FROM goal_adjustments; DELETE FROM goals; DELETE FROM warehouse_assets;
        DELETE FROM character_history; DELETE FROM character_profiles;
        DELETE FROM economy.account_entries;
        DELETE FROM economy.stock_changes; DELETE FROM economy.stock;",
    )?;
    Ok(())
}

fn restore(db: &mut Connection, data: Snapshot) -> Result<()> {
    write_snapshot(db, data, false)
}

fn write_snapshot(db: &mut Connection, data: Snapshot, only_empty: bool) -> Result<()> {
    validate(&data)?;
    // 角色、经营和账本使用同一事务与回滚日志，任一校验失败一起撤销。
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    #[cfg(windows)]
    if only_empty && !local::empty(&tx)? {
        return Err(BackupError::DataChanged);
    }
    clear_records(&tx)?;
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
    ] {
        for (first, second, payload) in rows {
            insert(&tx, sql, params![first, second, payload])?;
        }
    }
    for (id, payload) in data.warehouse {
        let item: characters::warehouse::Item =
            serde_json::from_str(&payload).map_err(|_| BackupError::InvalidBackup)?;
        insert(
            &tx,
            "INSERT INTO warehouse_assets(id,payload) VALUES(?1,?2)",
            params![
                id,
                serde_json::to_string(&item).map_err(|_| BackupError::InvalidBackup)?
            ],
        )?;
    }
    // 已售物品只存成交快照。重建其保留编号，拒绝重复出售或同一件仍在仓的备份。
    insert(&tx, "INSERT INTO warehouse_assets(id) SELECT payload ->> '$.warehouse.id' FROM economy.account_entries
        WHERE json_type(payload,'$.warehouse')='object' AND coalesce(payload ->> 'voided',0)=0", [])?;
    replace_market(&tx, data.prices, data.market_items)?;
    for (id, name, category, quantity) in data.stock {
        insert(
            &tx,
            "INSERT INTO economy.stock (id, name, category, quantity, owner) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id, name, category, quantity,data.stock_owners.get(&id).map(String::as_str).unwrap_or_default()],
        )?;
    }
    for (id, payload) in data.stock_changes {
        insert(
            &tx,
            "INSERT INTO economy.stock_changes (id, payload) VALUES (?1, ?2)",
            params![id, payload],
        )?;
    }
    if !economy::inventory_matches(&tx).map_err(|_| BackupError::InvalidBackup)? {
        return Err(BackupError::InvalidBackup);
    }
    earnings::backup::replace(&tx, data.ledger).map_err(|error| match error {
        earnings::LedgerError::StorageUnavailable => BackupError::StorageUnavailable,
        _ => BackupError::InvalidBackup,
    })?;
    tx.commit()?;
    Ok(())
}

fn open(dir: &Path, with_ledger: bool) -> Result<Connection> {
    fs::create_dir_all(dir).map_err(|_| BackupError::StorageUnavailable)?;
    let db = characters::open(&dir.join("characters.sqlite3")).map_err(|error| match error {
        characters::CharacterError::UnsupportedSchema => BackupError::UnsupportedSchema,
        _ => BackupError::StorageUnavailable,
    })?;
    economy::attach(&db, dir).map_err(|error| match error {
        economy::EconomyError::UnsupportedSchema => BackupError::UnsupportedSchema,
        _ => BackupError::StorageUnavailable,
    })?;
    if with_ledger {
        earnings::attach_ledger(&db, dir).map_err(|error| match error {
            earnings::LedgerError::UnsupportedSchema => BackupError::UnsupportedSchema,
            _ => BackupError::StorageUnavailable,
        })?;
    }
    for schema in ["main", "economy"]
        .into_iter()
        .chain(with_ledger.then_some("ledger"))
    {
        let mode: String = db.pragma_query_value(Some(schema), "journal_mode", |row| row.get(0))?;
        if mode != "delete" {
            return Err(BackupError::StorageUnavailable);
        }
    }
    Ok(db)
}

#[tauri::command]
pub async fn export_assistant_backup(
    app: AppHandle,
    lease: String,
    scope: Option<BackupScope>,
) -> Result<String> {
    crate::fantasy_store::run(app, lease, move |dir| {
        let mut db = open(dir, scope.is_none())?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let encoded = match scope {
            Some(BackupScope::Market) => serde_json::to_string(&market_snapshot(&tx)?),
            None => serde_json::to_string(&snapshot(&tx)?),
        }
        .map_err(|_| BackupError::StorageUnavailable)?;
        tx.commit()?;
        if encoded.len() > MAX_BYTES {
            return Err(BackupError::BackupTooLarge);
        }
        Ok(encoded)
    })
    .await
}

#[tauri::command]
pub async fn restore_assistant_backup(
    app: AppHandle,
    lease: String,
    backup: String,
    scope: Option<BackupScope>,
) -> Result<()> {
    if backup.len() > MAX_BYTES {
        return Err(BackupError::BackupTooLarge);
    }
    crate::fantasy_store::run(app, lease, move |dir| match scope {
        Some(BackupScope::Market) => {
            let data = serde_json::from_str(&backup).map_err(|_| BackupError::InvalidBackup)?;
            restore_market(&mut open(dir, false)?, data)
        }
        None => {
            let data = serde_json::from_str(&backup).map_err(|_| BackupError::InvalidBackup)?;
            restore(&mut open(dir, true)?, data)
        }
    })
    .await
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum ClearScope {
    All,
    Market,
}

fn clear(db: &mut Connection, scope: ClearScope, before: &str) -> Result<()> {
    let expected: serde_json::Value =
        serde_json::from_str(before).map_err(|_| BackupError::InvalidBackup)?;
    // 在写事务内核对已保存的快照，避免清掉备份之后新增的记录。
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let current = match scope {
        ClearScope::All => serde_json::to_value(snapshot(&tx)?),
        ClearScope::Market => serde_json::to_value(market_snapshot(&tx)?),
    }
    .map_err(|_| BackupError::StorageUnavailable)?;
    if current != expected {
        return Err(BackupError::DataChanged);
    }
    replace_market(&tx, Vec::new(), Vec::new())?;
    if matches!(scope, ClearScope::All) {
        clear_records(&tx)?;
        earnings::backup::clear_records(&tx)?;
    }
    tx.commit()?;
    Ok(())
}

#[tauri::command]
pub async fn clear_assistant_data(
    app: AppHandle,
    lease: String,
    scope: ClearScope,
    before: String,
) -> Result<()> {
    if before.len() > MAX_BYTES {
        return Err(BackupError::BackupTooLarge);
    }
    crate::fantasy_store::run(app, lease, move |dir| {
        let mut db = open(dir, matches!(scope, ClearScope::All))?;
        clear(&mut db, scope, &before)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn warehouse_backup_preserves_available_and_sold_and_rejects_double_ownership() {
        let dir = std::env::temp_dir().join(format!("aye-warehouse-backup-{}", std::process::id()));
        let mut db = open(&dir, true).unwrap();
        let mut data = sample(&db);
        let piece = |id: &str| json!({"id":id,"revision":1,"group":"equipment","server":"大雁塔","asset":{"name":"芙蓉戒","slot":"ring","details":"精炼：3"}});
        data.warehouse
            .push(("idle".into(), piece("idle").to_string()));
        data.entries.push(("sale".into(),"2026-12-27".into(),json!({
            "id":"sale","day":"2026-12-27","name":"芙蓉戒","category":"装备交易","currency":"cny","direction":"income",
            "amount":10000,"fee":500,"channel":"藏宝阁","note":"","warehouse":piece("sold")
        }).to_string()));
        restore(&mut db, data).unwrap();
        let mut next = snapshot(&db).unwrap();
        assert_eq!(next.warehouse.len(), 1);
        let full = serde_json::to_string(&next).unwrap();
        next.warehouse
            .push(("sold".into(), piece("sold").to_string()));
        assert_eq!(restore(&mut db, next), Err(BackupError::InvalidBackup));
        assert_eq!(
            full,
            serde_json::to_string(&snapshot(&db).unwrap()).unwrap()
        );
        clear(&mut db, ClearScope::All, &full).unwrap();
        assert!(snapshot(&db).unwrap().warehouse.is_empty());
        restore(&mut db, serde_json::from_str(&full).unwrap()).unwrap();
        assert_eq!(
            db.query_row(
                "SELECT count(*) FROM warehouse_assets WHERE payload IS NULL AND id='sold'",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            1
        );
        drop(db);
        for file in ["characters.sqlite3", "economy.sqlite3", "earnings.sqlite3"] {
            fs::remove_file(dir.join(file)).unwrap();
        }
        fs::remove_dir(dir).unwrap();
    }

    fn sample(db: &Connection) -> Snapshot {
        let mut data = snapshot(db).unwrap();
        let id = "role";
        let draft = json!({
            "id": id, "name": "Role", "server": "", "school": "", "level": 100,
            "guild": "Test Guild", "gameId": "12345678901234567890",
            "metrics": [], "equipment": [], "pets": []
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
                "id": "adjustment", "deltaHundredths": 200, "note": "", "occurredOn": "2026-12-14"
            })
            .to_string(),
        ));
        let day = "2027-05-01";
        data.entries.push((
            "entry".into(),
            day.into(),
            json!({
                "id": "entry", "characterId": id, "day": day, "name": "Item", "category": "Goods", "currency": "coin",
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
        data.market_items.push(serde_json::from_value(json!({
            "name":"Item","category":"Goods","currency":"coin","server":"Server","iconId":"pet-2242"
        })).unwrap());
        data.stock
            .push(("item".into(), "Item".into(), "Goods".into(), 2));
        data.stock_owners.insert("item".into(), id.into());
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
    fn same_revision_matches_the_profile_and_only_live_assets_claim_identity() {
        let root = tempfile::tempdir().unwrap();
        let mut db = open(root.path(), true).unwrap();
        let mut data = sample(&db);
        let mut draft: serde_json::Value = serde_json::from_str(&data.profiles[0].3).unwrap();
        draft["equipment"] = json!([{"slot":"ring","name":"Ring","details":""}]);
        data.profiles[0].3 = draft.to_string();
        data.history[0] = data.profiles[0].clone();
        assert_eq!(validate(&data), Err(BackupError::InvalidBackup));
        draft["equipment"][0]["assetId"] = json!("physical");
        data.profiles[0].3 = draft.to_string();
        data.history[0].3 = serde_json::to_string_pretty(&draft).unwrap();
        restore(&mut db, data).unwrap();
        let mut altered = snapshot(&db).unwrap();
        draft["level"] = json!(111);
        altered.history[0].3 = draft.to_string();
        assert_eq!(restore(&mut db, altered), Err(BackupError::InvalidBackup));
        let mut duplicate = snapshot(&db).unwrap();
        let item = json!({"id":"stock","revision":1,"server":"","group":"equipment","asset":draft["equipment"][0]});
        duplicate.warehouse.push(("stock".into(), item.to_string()));
        assert_eq!(restore(&mut db, duplicate), Err(BackupError::InvalidBackup));
        assert!(snapshot(&db).unwrap().warehouse.is_empty());
    }

    #[test]
    fn invalid_local_records_block_snapshots_and_clear() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = open(dir.path(), true).unwrap();
        let data = sample(&db);
        restore(&mut db, data).unwrap();
        let before = serde_json::to_string(&snapshot(&db).unwrap()).unwrap();
        db.execute(
            "UPDATE goal_adjustments SET payload=json_remove(payload, '$.occurredOn')",
            [],
        )
        .unwrap();
        assert!(matches!(snapshot(&db), Err(BackupError::InvalidBackup)));
        assert_eq!(
            clear(&mut db, ClearScope::All, &before),
            Err(BackupError::InvalidBackup)
        );
        assert_eq!(
            db.query_row("SELECT count(*) FROM goals", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            1
        );
        db.execute("DELETE FROM economy.market_items", []).unwrap();
        assert!(matches!(
            market_snapshot(&db),
            Err(BackupError::InvalidBackup)
        ));
        assert_eq!(
            db.query_row("SELECT count(*) FROM economy.price_points", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
    }

    #[test]
    fn clear_only_saved_data_and_restore_after_restart() {
        let dir = std::env::temp_dir().join(format!("aye-clear-{}", std::process::id()));
        let mut db = open(&dir, true).unwrap();
        let empty = serde_json::to_value(snapshot(&db).unwrap()).unwrap();
        let data = sample(&db);
        restore(&mut db, data).unwrap();
        let stale = serde_json::to_string(&snapshot(&db).unwrap()).unwrap();
        db.execute_batch(
            "INSERT INTO ledger.point_card_roles VALUES ('r','Hero');
            INSERT INTO ledger.point_card_role_links VALUES ('r','role');
            INSERT INTO ledger.quick_items VALUES ('q','Gem',123);
            UPDATE ledger.ledger_timing SET automatic=1;",
        )
        .unwrap();
        let full = serde_json::to_value(snapshot(&db).unwrap()).unwrap();
        let market = serde_json::to_string(&market_snapshot(&db).unwrap()).unwrap();
        assert_eq!(
            clear(&mut db, ClearScope::All, &stale),
            Err(BackupError::DataChanged)
        );
        assert_eq!(
            clear(&mut db, ClearScope::All, &market),
            Err(BackupError::DataChanged)
        );
        assert_eq!(serde_json::to_value(snapshot(&db).unwrap()).unwrap(), full);

        let mut prices = open(&dir, false).unwrap();
        clear(&mut prices, ClearScope::Market, &market).unwrap();
        let mut without_prices = full.clone();
        without_prices["prices"] = json!([]);
        without_prices["marketItems"] = json!([]);
        assert_eq!(
            serde_json::to_value(snapshot(&db).unwrap()).unwrap(),
            without_prices
        );
        restore_market(&mut prices, serde_json::from_str(&market).unwrap()).unwrap();
        drop(prices);

        db.execute_batch(
            "CREATE TEMP TRIGGER block_clear BEFORE DELETE ON ledger.quick_items
            BEGIN SELECT RAISE(ABORT, 'busy'); END;",
        )
        .unwrap();
        assert_eq!(
            clear(&mut db, ClearScope::All, &full.to_string()),
            Err(BackupError::StorageUnavailable)
        );
        assert_eq!(serde_json::to_value(snapshot(&db).unwrap()).unwrap(), full);
        db.execute_batch("DROP TRIGGER block_clear").unwrap();
        clear(&mut db, ClearScope::All, &full.to_string()).unwrap();
        drop(db);
        let mut db = open(&dir, true).unwrap();
        assert_eq!(serde_json::to_value(snapshot(&db).unwrap()).unwrap(), empty);
        assert!(!db
            .query_row("SELECT automatic FROM ledger.ledger_timing", [], |row| row
                .get::<_, bool>(
                0
            ))
            .unwrap());
        restore(&mut db, serde_json::from_value(full.clone()).unwrap()).unwrap();
        assert_eq!(serde_json::to_value(snapshot(&db).unwrap()).unwrap(), full);
        drop(db);
        for file in ["characters.sqlite3", "economy.sqlite3", "earnings.sqlite3"] {
            fs::remove_file(dir.join(file)).unwrap();
        }
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn market_restore_is_isolated_and_rolls_back_invalid_rows() {
        let dir = std::env::temp_dir().join(format!("aye-market-backup-{}", std::process::id()));
        let mut db = open(&dir, true).unwrap();
        let empty = market_snapshot(&db).unwrap();
        let full = sample(&db);
        let original = serde_json::to_value(&full).unwrap();
        restore(&mut db, full).unwrap();
        let market = serde_json::to_value(market_snapshot(&db).unwrap()).unwrap();
        assert!(serde_json::from_value::<Snapshot>(market.clone()).is_err());
        assert!(serde_json::from_value::<MarketSnapshot>(original.clone()).is_err());

        restore_market(&mut db, empty).unwrap();
        let mut expected = original.clone();
        expected["prices"] = json!([]);
        expected["marketItems"] = json!([]);
        assert_eq!(
            serde_json::to_value(snapshot(&db).unwrap()).unwrap(),
            expected
        );
        restore_market(&mut db, serde_json::from_value(market).unwrap()).unwrap();

        for kind in ["version", "format", "price", "duplicate", "orphan", "icon"] {
            let mut bad = market_snapshot(&db).unwrap();
            match kind {
                "version" => bad.version = 2,
                "format" => bad.format = "aye-assistant".into(),
                "orphan" => bad.market_items.clear(),
                "price" => bad.prices[0].2 = "{}".into(),
                "duplicate" => bad.prices.push(bad.prices[0].clone()),
                _ => {
                    bad.prices.clear();
                    bad.market_items
                        .extend(market_snapshot(&db).unwrap().market_items);
                }
            }
            assert_eq!(
                restore_market(&mut db, bad),
                Err(BackupError::InvalidBackup)
            );
            assert_eq!(
                serde_json::to_value(snapshot(&db).unwrap()).unwrap(),
                original
            );
        }
        drop(db);
        for file in ["characters.sqlite3", "economy.sqlite3", "earnings.sqlite3"] {
            fs::remove_file(dir.join(file)).unwrap();
        }
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn round_trip_and_conflict_rollback_across_three_databases() {
        let dir = std::env::temp_dir().join(format!("aye-assistant-backup-{}", std::process::id()));
        let mut db = open(&dir, true).unwrap();
        let empty = serde_json::to_string(&snapshot(&db).unwrap()).unwrap();
        db.execute_batch(
            "INSERT INTO ledger.point_card_roles VALUES ('r', 'Role');
            INSERT INTO ledger.point_card_role_links VALUES ('r', 'role');
            INSERT INTO ledger.quick_items VALUES ('q','Gem',80);",
        )
        .unwrap();
        let exported = serde_json::to_string(&sample(&db)).unwrap();
        restore(&mut db, serde_json::from_str(&exported).unwrap()).unwrap();
        assert_eq!(
            serde_json::to_string(&snapshot(&db).unwrap()).unwrap(),
            exported
        );

        let mut corrupt: Snapshot = serde_json::from_str(&exported).unwrap();
        corrupt.profiles.clear();
        corrupt.history.clear();
        assert_eq!(restore(&mut db, corrupt), Err(BackupError::InvalidBackup));
        let mut corrupt: Snapshot = serde_json::from_str(&exported).unwrap();
        corrupt.stock[0].3 += 1;
        assert_eq!(restore(&mut db, corrupt), Err(BackupError::InvalidBackup));
        let mut corrupt: Snapshot = serde_json::from_str(&exported).unwrap();
        corrupt.stock.push(corrupt.stock[0].clone());
        assert_eq!(restore(&mut db, corrupt), Err(BackupError::InvalidBackup));
        assert_eq!(
            serde_json::to_string(&snapshot(&db).unwrap()).unwrap(),
            exported
        );

        let mut invalid: serde_json::Value = serde_json::from_str(&empty).unwrap();
        invalid["ledger"]["pointCards"]["unitCoins"] = json!(0);
        assert_eq!(
            restore(&mut db, serde_json::from_value(invalid).unwrap()),
            Err(BackupError::InvalidBackup)
        );
        drop(db);
        let mut db = open(&dir, true).unwrap();
        assert_eq!(
            serde_json::to_string(&snapshot(&db).unwrap()).unwrap(),
            exported
        );

        for version in [1, 2, 3, 4, 6] {
            let mut old: Snapshot = serde_json::from_str(&exported).unwrap();
            old.version = version;
            assert_eq!(restore(&mut db, old), Err(BackupError::InvalidBackup));
            assert_eq!(
                serde_json::to_string(&snapshot(&db).unwrap()).unwrap(),
                exported
            );
        }
        for field in ["ledger", "warehouse", "stockOwners"] {
            let mut incomplete: serde_json::Value = serde_json::from_str(&empty).unwrap();
            incomplete.as_object_mut().unwrap().remove(field);
            assert!(serde_json::from_value::<Snapshot>(incomplete).is_err());
        }
        assert_eq!(
            serde_json::to_string(&snapshot(&db).unwrap()).unwrap(),
            exported
        );
        restore(&mut db, serde_json::from_str(&empty).unwrap()).unwrap();
        assert_eq!(
            serde_json::to_string(&snapshot(&db).unwrap()).unwrap(),
            empty
        );
        drop(db);
        for file in ["characters.sqlite3", "economy.sqlite3", "earnings.sqlite3"] {
            fs::remove_file(dir.join(file)).unwrap();
        }
        fs::remove_dir(dir).unwrap();
    }
}
