use std::{fs, path::Path, time::Duration};

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use tauri::{async_runtime::spawn_blocking, AppHandle, Manager};

const MAX_MONEY: i64 = 9_007_199_254_740_991;
const MAX_STOCK: i64 = 999_999_999;
const SCHEMA: i64 = 1;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum EconomyError {
    InvalidInput,
    Conflict,
    InsufficientStock,
    StorageUnavailable,
    UnsupportedSchema,
}

impl From<rusqlite::Error> for EconomyError {
    fn from(_: rusqlite::Error) -> Self {
        Self::StorageUnavailable
    }
}

type Result<T> = std::result::Result<T, EconomyError>;

#[derive(PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Currency {
    Coin,
    Cny,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Direction {
    Income,
    Expense,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AccountEntry {
    id: String,
    day: String,
    name: String,
    category: String,
    currency: Currency,
    direction: Direction,
    amount: i64,
    fee: i64,
    channel: String,
    note: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    stock: Option<Trade>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Trade {
    id: String,
    quantity: i64,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PricePoint {
    id: String,
    day: String,
    name: String,
    category: String,
    currency: Currency,
    amount: i64,
    server: String,
    note: String,
}

#[derive(Serialize)]
pub struct StockItem {
    id: String,
    name: String,
    category: String,
    quantity: i64,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StockChange {
    id: String,
    item_id: String,
    name: String,
    category: String,
    delta: i64,
}

fn label(value: &str, required: bool, max: usize) -> bool {
    (!required || !value.is_empty())
        && value.trim() == value
        && value.chars().count() <= max
        && !value.contains('\0')
}

fn fact(id: &str, day: &str, name: &str, category: &str) -> bool {
    super::earnings::valid_id(id)
        && super::earnings::valid_day(day)
        && label(name, true, 80)
        && label(category, true, 40)
}

pub(crate) fn open(path: &Path) -> Result<Connection> {
    let mut db = Connection::open(path)?;
    db.busy_timeout(Duration::from_secs(3))?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    match tx.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))? {
        0 => {
            tx.execute_batch("CREATE TABLE account_entries (id TEXT PRIMARY KEY NOT NULL, day TEXT NOT NULL, payload TEXT NOT NULL) STRICT;
                CREATE INDEX account_day ON account_entries(day DESC);
                CREATE TABLE price_points (id TEXT PRIMARY KEY NOT NULL, day TEXT NOT NULL, payload TEXT NOT NULL) STRICT;
                CREATE INDEX prices_day ON price_points(day DESC);
                CREATE TABLE stock (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL,
                    quantity INTEGER NOT NULL CHECK(quantity BETWEEN 0 AND 999999999), UNIQUE (name, category)) STRICT;
                CREATE TABLE stock_changes (id TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL) STRICT;")?;
            tx.pragma_update(None, "user_version", SCHEMA)?;
        }
        SCHEMA => {}
        _ => return Err(EconomyError::UnsupportedSchema),
    }
    tx.commit()?;
    Ok(db)
}

fn encode(value: &impl Serialize) -> Result<String> {
    serde_json::to_string(value).map_err(|_| EconomyError::InvalidInput)
}

fn payloads<T: DeserializeOwned>(
    db: &Connection,
    sql: &str,
    values: impl rusqlite::Params,
) -> Result<Vec<T>> {
    let mut stmt = db.prepare(sql)?;
    let rows = stmt.query_map(values, |r| r.get::<_, String>(0))?;
    rows.map(|r| serde_json::from_str(&r?).map_err(|_| EconomyError::StorageUnavailable))
        .collect()
}

fn duplicate(db: &Connection, select: &str, id: &str, payload: &str) -> Result<bool> {
    match db
        .query_row(select, [id], |r| r.get::<_, String>(0))
        .optional()?
    {
        Some(stored) if stored == payload => Ok(true),
        Some(_) => Err(EconomyError::Conflict),
        None => Ok(false),
    }
}

fn update_stock(db: &Connection, id: &str, name: &str, category: &str, delta: i64) -> Result<()> {
    if !super::earnings::valid_id(id)
        || !label(name, true, 80)
        || !label(category, true, 40)
        || delta == 0
        || !(-MAX_STOCK..=MAX_STOCK).contains(&delta)
    {
        return Err(EconomyError::InvalidInput);
    }
    let before = db
        .query_row(
            "SELECT name, category, quantity FROM stock WHERE id = ?1",
            [id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                ))
            },
        )
        .optional()?;
    if let Some((old_name, old_category, quantity)) = before {
        if old_name != name || old_category != category {
            return Err(EconomyError::Conflict);
        }
        let next = quantity + delta;
        if next < 0 {
            return Err(EconomyError::InsufficientStock);
        }
        if next > MAX_STOCK {
            return Err(EconomyError::InvalidInput);
        }
        db.execute(
            "UPDATE stock SET quantity = ?2 WHERE id = ?1",
            params![id, next],
        )?;
    } else {
        if delta < 0 {
            return Err(EconomyError::InsufficientStock);
        }
        let rows = db.execute(
            "INSERT INTO stock (id, name, category, quantity) VALUES (?1, ?2, ?3, ?4)
            ON CONFLICT(name, category) DO NOTHING",
            params![id, name, category, delta],
        )?;
        if rows == 0 {
            return Err(EconomyError::Conflict);
        }
    }
    Ok(())
}

fn validate_entry(entry: &AccountEntry) -> Result<()> {
    if !fact(&entry.id, &entry.day, &entry.name, &entry.category)
        || !label(&entry.channel, false, 60)
        || !label(&entry.note, false, 500)
        || !(1..=MAX_MONEY).contains(&entry.amount)
        || !(0..entry.amount).contains(&entry.fee)
        || (entry.fee != 0
            && !matches!(
                (&entry.direction, &entry.currency),
                (Direction::Income, Currency::Cny)
            ))
        || entry.stock.as_ref().is_some_and(|trade| {
            !super::earnings::valid_id(&trade.id) || !(1..=MAX_STOCK).contains(&trade.quantity)
        })
    {
        return Err(EconomyError::InvalidInput);
    }
    Ok(())
}

fn record(db: &mut Connection, entry: &AccountEntry) -> Result<()> {
    validate_entry(entry)?;
    let payload = encode(entry)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if duplicate(
        &tx,
        "SELECT payload FROM account_entries WHERE id = ?1",
        &entry.id,
        &payload,
    )? {
        return Ok(());
    }
    if let Some(trade) = &entry.stock {
        let delta = match entry.direction {
            Direction::Income => -trade.quantity,
            Direction::Expense => trade.quantity,
        };
        update_stock(&tx, &trade.id, &entry.name, &entry.category, delta)?;
    }
    tx.execute(
        "INSERT INTO account_entries (id, day, payload) VALUES (?1, ?2, ?3)",
        params![entry.id, entry.day, payload],
    )?;
    tx.commit()?;
    Ok(())
}

fn validate_price(point: &PricePoint) -> Result<()> {
    if !fact(&point.id, &point.day, &point.name, &point.category)
        || !label(&point.server, true, 60)
        || !label(&point.note, false, 500)
        || !(1..=MAX_MONEY).contains(&point.amount)
    {
        return Err(EconomyError::InvalidInput);
    }
    Ok(())
}

pub(crate) fn validate_backup_entry(id: &str, day: &str, payload: &str) -> bool {
    serde_json::from_str::<AccountEntry>(payload)
        .is_ok_and(|entry| entry.id == id && entry.day == day && validate_entry(&entry).is_ok())
}

pub(crate) fn validate_backup_price(id: &str, day: &str, payload: &str) -> bool {
    serde_json::from_str::<PricePoint>(payload)
        .is_ok_and(|point| point.id == id && point.day == day && validate_price(&point).is_ok())
}

pub(crate) fn validate_backup_stock(id: &str, name: &str, category: &str, quantity: i64) -> bool {
    super::earnings::valid_id(id)
        && label(name, true, 80)
        && label(category, true, 40)
        && (0..=MAX_STOCK).contains(&quantity)
}

pub(crate) fn validate_backup_stock_change(id: &str, payload: &str) -> bool {
    serde_json::from_str::<StockChange>(payload).is_ok_and(|change| {
        change.id == id
            && super::earnings::valid_id(id)
            && validate_backup_stock(&change.item_id, &change.name, &change.category, 0)
            && change.delta != 0
            && (-MAX_STOCK..=MAX_STOCK).contains(&change.delta)
    })
}

fn record_price(db: &mut Connection, point: &PricePoint) -> Result<()> {
    validate_price(point)?;
    let payload = encode(point)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if duplicate(
        &tx,
        "SELECT payload FROM price_points WHERE id = ?1",
        &point.id,
        &payload,
    )? {
        return Ok(());
    }
    tx.execute(
        "INSERT INTO price_points (id, day, payload) VALUES (?1, ?2, ?3)",
        params![point.id, point.day, payload],
    )?;
    tx.commit()?;
    Ok(())
}

fn correct_price(db: &mut Connection, previous: &PricePoint, point: &PricePoint) -> Result<()> {
    validate_price(point)?;
    if previous.id != point.id
        || previous.name != point.name
        || previous.category != point.category
        || previous.server != point.server
        || previous.currency != point.currency
    {
        return Err(EconomyError::InvalidInput);
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let stored: Option<String> = tx
        .query_row(
            "SELECT payload FROM price_points WHERE id = ?1",
            [&point.id],
            |row| row.get(0),
        )
        .optional()?;
    let payload = encode(point)?;
    if stored.as_deref() == Some(payload.as_str()) {
        return Ok(());
    }
    if stored.as_deref() != Some(encode(previous)?.as_str()) {
        return Err(EconomyError::Conflict);
    }
    tx.execute(
        "UPDATE price_points SET day = ?2, payload = ?3 WHERE id = ?1",
        params![point.id, point.day, payload],
    )?;
    tx.commit()?;
    Ok(())
}

fn change_stock(db: &mut Connection, change: &StockChange) -> Result<()> {
    if !super::earnings::valid_id(&change.id) {
        return Err(EconomyError::InvalidInput);
    }
    let payload = encode(change)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if duplicate(
        &tx,
        "SELECT payload FROM stock_changes WHERE id = ?1",
        &change.id,
        &payload,
    )? {
        return Ok(());
    }
    update_stock(
        &tx,
        &change.item_id,
        &change.name,
        &change.category,
        change.delta,
    )?;
    tx.execute(
        "INSERT INTO stock_changes (id, payload) VALUES (?1, ?2)",
        params![change.id, payload],
    )?;
    tx.commit()?;
    Ok(())
}

async fn with_db<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&mut Connection) -> Result<T> + Send + 'static,
) -> Result<T> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|_| EconomyError::StorageUnavailable)?;
    spawn_blocking(move || {
        fs::create_dir_all(&dir).map_err(|_| EconomyError::StorageUnavailable)?;
        work(&mut open(&dir.join("economy.sqlite3"))?)
    })
    .await
    .map_err(|_| EconomyError::StorageUnavailable)?
}

#[tauri::command]
pub async fn list_account_entries(app: AppHandle, month: String) -> Result<Vec<AccountEntry>> {
    if super::earnings::month_parts(&month).is_none() {
        return Err(EconomyError::InvalidInput);
    }
    with_db(app, move |db| payloads(db, "SELECT payload FROM account_entries WHERE day BETWEEN ?1 AND ?2 ORDER BY day DESC, rowid DESC",
        params![format!("{month}-01"), format!("{month}-31")])).await
}

#[tauri::command]
pub async fn record_account_entry(app: AppHandle, entry: AccountEntry) -> Result<()> {
    with_db(app, move |db| record(db, &entry)).await
}

#[tauri::command]
pub async fn list_market_prices(app: AppHandle) -> Result<Vec<PricePoint>> {
    with_db(app, |db| {
        payloads(
            db,
            "SELECT payload FROM price_points ORDER BY day DESC, rowid DESC LIMIT 1000",
            [],
        )
    })
    .await
}

#[tauri::command]
pub async fn record_market_price(app: AppHandle, point: PricePoint) -> Result<()> {
    with_db(app, move |db| record_price(db, &point)).await
}

#[tauri::command]
pub async fn correct_market_price(
    app: AppHandle,
    previous: PricePoint,
    point: PricePoint,
) -> Result<()> {
    with_db(app, move |db| correct_price(db, &previous, &point)).await
}

#[tauri::command]
pub async fn remove_market_price(app: AppHandle, id: String) -> Result<()> {
    if !super::earnings::valid_id(&id) {
        return Err(EconomyError::InvalidInput);
    }
    with_db(app, move |db| {
        db.execute("DELETE FROM price_points WHERE id = ?1", [&id])?;
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn list_stock_items(app: AppHandle) -> Result<Vec<StockItem>> {
    with_db(app, |db| {
        let mut stmt = db.prepare(
            "SELECT id, name, category, quantity FROM stock ORDER BY category, name, id",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(StockItem {
                id: r.get(0)?,
                name: r.get(1)?,
                category: r.get(2)?,
                quantity: r.get(3)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    })
    .await
}

#[tauri::command]
pub async fn change_stock_item(app: AppHandle, change: StockChange) -> Result<()> {
    with_db(app, move |db| change_stock(db, &change)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn price_corrections_update_one_quote_without_losing_a_concurrent_change() {
        let mut db = open(Path::new(":memory:")).unwrap();
        let original = PricePoint {
            id: "quote".into(),
            day: "2024-02-28".into(),
            name: "宝石".into(),
            category: "材料".into(),
            currency: Currency::Coin,
            amount: 10,
            server: "未标注服务器".into(),
            note: "".into(),
        };
        record_price(&mut db, &original).unwrap();
        let mut corrected: PricePoint = serde_json::from_str(&encode(&original).unwrap()).unwrap();
        corrected.day = "2024-02-29".into();
        corrected.amount = 11;
        correct_price(&mut db, &original, &corrected).unwrap();
        correct_price(&mut db, &original, &corrected).unwrap();
        corrected.amount = 15;
        assert_eq!(
            correct_price(&mut db, &original, &corrected),
            Err(EconomyError::Conflict)
        );
        corrected.category = "另一类".into();
        assert_eq!(
            correct_price(&mut db, &original, &corrected),
            Err(EconomyError::InvalidInput)
        );
        let rows: Vec<PricePoint> = payloads(
            &db,
            "SELECT payload FROM price_points WHERE day = '2024-02-29'",
            [],
        )
        .unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].amount, 11);
    }

    #[test]
    fn stock_trade_is_atomic_snapshots_do_not_follow_inventory_and_retries_do_not_double_count() {
        let mut db = open(Path::new(":memory:")).unwrap();
        let purchase = AccountEntry {
            id: "buy".into(),
            day: "2026-12-01".into(),
            name: "剑".into(),
            category: "装备".into(),
            currency: Currency::Coin,
            direction: Direction::Expense,
            amount: 100,
            fee: 0,
            channel: "".into(),
            note: "".into(),
            stock: Some(Trade {
                id: "sword".into(),
                quantity: 2,
            }),
        };
        record(&mut db, &purchase).unwrap();
        record(&mut db, &purchase).unwrap();
        let mut sale = AccountEntry {
            id: "sell".into(),
            direction: Direction::Income,
            currency: Currency::Cny,
            fee: 10,
            stock: Some(Trade {
                id: "sword".into(),
                quantity: 3,
            }),
            ..purchase
        };
        assert_eq!(record(&mut db, &sale), Err(EconomyError::InsufficientStock));
        sale.stock.as_mut().unwrap().quantity = 1;
        db.execute_batch("CREATE TRIGGER fail_sale BEFORE INSERT ON account_entries BEGIN SELECT RAISE(ABORT, 'test'); END;").unwrap();
        assert_eq!(
            record(&mut db, &sale),
            Err(EconomyError::StorageUnavailable)
        );
        let quantity = |db: &Connection| {
            db.query_row("SELECT quantity FROM stock WHERE id = 'sword'", [], |row| {
                row.get::<_, i64>(0)
            })
            .unwrap()
        };
        assert_eq!(quantity(&db), 2);
        db.execute_batch("DROP TRIGGER fail_sale;").unwrap();
        record(&mut db, &sale).unwrap();
        record(&mut db, &sale).unwrap();
        assert_eq!(quantity(&db), 1);
        let rows: Vec<AccountEntry> = payloads(
            &db,
            "SELECT payload FROM account_entries ORDER BY rowid",
            [],
        )
        .unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].stock.as_ref().unwrap().quantity, 2);
        assert_eq!(rows[1].fee, 10);
    }
}
