use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use tauri::AppHandle;

const MAX_MONEY: i64 = 9_007_199_254_740_991;
const MAX_STOCK: i64 = 999_999_999;
const SCHEMA: i64 = 3;

mod ledger;
mod market;
mod store;
#[cfg(test)]
mod tests;
pub(crate) use ledger::validate_backup_entry;
use ledger::*;
use market::*;
pub(crate) use market::{backup_price_key, validate_backup_stock, validate_backup_stock_change};
use store::*;
pub(crate) use store::{attach, inventory_matches, open};

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum EconomyError {
    InvalidInput,
    Conflict,
    InsufficientStock,
    CharacterUnavailable,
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

#[derive(PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Direction {
    Income,
    Expense,
}

#[derive(PartialEq, Serialize, Deserialize)]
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    warehouse: Option<crate::characters::warehouse::Item>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    voided: bool,
    #[serde(default, skip_serializing_if = "is_zero")]
    revision: u32,
    #[serde(
        rename = "characterId",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    character_id: Option<String>,
}

#[derive(PartialEq, Serialize, Deserialize)]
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    time: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct MarketItem {
    name: String,
    category: String,
    server: String,
    currency: Currency,
    icon_id: String,
}

fn market_key(name: &str, category: &str, server: &str, currency: &Currency) -> Option<String> {
    encode(&(name, category, server, currency)).ok()
}

impl PricePoint {
    fn item_key(&self) -> Option<String> {
        market_key(&self.name, &self.category, &self.server, &self.currency)
    }
}

impl MarketItem {
    // 只允许资源索引键。空字符串表示随名称匹配，不接受文件路径或网络地址。
    pub(crate) fn key(&self) -> Option<String> {
        if !label(&self.name, true, 80)
            || !label(&self.category, true, 40)
            || !label(&self.server, true, 60)
            || !(self.icon_id.is_empty() || super::earnings::valid_id(&self.icon_id))
        {
            return None;
        }
        market_key(&self.name, &self.category, &self.server, &self.currency)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StockItem {
    #[serde(skip_serializing_if = "String::is_empty")]
    character_id: String,
    changes: Vec<StockChange>,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    previous_owner: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    character_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    day: Option<String>,
    name: String,
    category: String,
    delta: i64,
}

fn is_zero(value: &u32) -> bool {
    *value == 0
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
async fn with_db<T: Send + 'static>(
    app: AppHandle,
    lease: String,
    work: impl FnOnce(&mut Connection) -> Result<T> + Send + 'static,
) -> Result<T> {
    crate::fantasy_store::run(app, lease, move |dir| {
        work(&mut open(&dir.join("economy.sqlite3"))?)
    })
    .await
}
#[tauri::command]
pub async fn list_account_entries(
    app: AppHandle,
    lease: String,
    month: String,
    period: Option<AccountPeriod>,
    stock_history: Option<bool>,
) -> Result<Vec<AccountEntry>> {
    with_db(app, lease, move |db| {
        if stock_history == Some(true) {
            return payloads(db, "SELECT payload FROM account_entries WHERE json_type(payload,'$.stock')='object' OR json_type(payload,'$.warehouse')='object' ORDER BY day DESC, rowid DESC", []);
        }
        account_entries(db, &month, period.unwrap_or_default())
    })
    .await
}
#[tauri::command]
pub async fn correct_account_entry(
    app: AppHandle,
    lease: String,
    previous: AccountEntry,
    entry: AccountEntry,
) -> Result<()> {
    with_db(app, lease, move |db| {
        if previous.warehouse.is_some() && entry.voided {
            attach_roster(db)?;
        }
        correct_account(db, previous, entry)
    })
    .await
}

#[tauri::command]
pub async fn record_account_entry(
    app: AppHandle,
    lease: String,
    entry: AccountEntry,
    previous: Option<AccountEntry>,
) -> Result<()> {
    with_db(app, lease, move |db| {
        if entry.character_id.is_some() || entry.warehouse.is_some() {
            attach_roster(db)?;
        }
        record(db, &entry, previous)
    })
    .await
}

#[tauri::command]
pub async fn list_market_prices(app: AppHandle, lease: String) -> Result<Vec<PricePoint>> {
    with_db(app, lease, |db| {
        payloads(
            db,
            "SELECT payload FROM price_points ORDER BY day DESC, rowid DESC",
            [],
        )
    })
    .await
}

#[tauri::command]
pub async fn list_market_items(app: AppHandle, lease: String) -> Result<Vec<MarketItem>> {
    with_db(app, lease, |db| {
        payloads(
            db,
            "SELECT payload FROM market_items ORDER BY rowid DESC",
            [],
        )
    })
    .await
}

#[tauri::command]
pub async fn save_market_item(
    app: AppHandle,
    lease: String,
    item: MarketItem,
    previous: Option<MarketItem>,
    remove: bool,
) -> Result<()> {
    with_db(app, lease, move |db| {
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        save_item(&tx, &item, previous.as_ref(), remove)?;
        tx.commit()?;
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn record_market_price(
    app: AppHandle,
    lease: String,
    point: PricePoint,
    item: Option<MarketItem>,
    fixed: Option<FixedPrice>,
) -> Result<()> {
    with_db(app, lease, move |db| {
        record_price(db, &point, item.as_ref(), fixed.as_ref())
    })
    .await
}

#[tauri::command]
pub async fn correct_market_price(
    app: AppHandle,
    lease: String,
    previous: PricePoint,
    point: PricePoint,
) -> Result<()> {
    with_db(app, lease, move |db| correct_price(db, &previous, &point)).await
}
#[tauri::command]
pub async fn remove_market_price(
    app: AppHandle,
    lease: String,
    id: String,
    previous: Option<PricePoint>,
) -> Result<()> {
    with_db(app, lease, move |db| {
        remove_price(db, &id, previous.as_ref())
    })
    .await
}

#[tauri::command]
pub async fn list_stock_items(app: AppHandle, lease: String) -> Result<Vec<StockItem>> {
    with_db(app, lease, |db| {
        let tx = db.transaction()?;
        let mut changes = std::collections::HashMap::<String, Vec<StockChange>>::new();
        for row in payloads::<StockChange>(
            &tx,
            "SELECT payload FROM stock_changes ORDER BY rowid DESC",
            [],
        )? {
            changes.entry(row.item_id.clone()).or_default().push(row);
        }
        let mut stmt = tx.prepare(
            "SELECT id, name, category, quantity, owner FROM stock ORDER BY category, name, id",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(StockItem {
                character_id: r.get(4)?,
                changes: changes.remove(&r.get::<_, String>(0)?).unwrap_or_default(),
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
pub async fn change_stock_item(app: AppHandle, lease: String, change: StockChange) -> Result<()> {
    with_db(app, lease, move |db| {
        if change.character_id.is_some() {
            attach_roster(db)?;
        }
        change_stock(db, &change)
    })
    .await
}
