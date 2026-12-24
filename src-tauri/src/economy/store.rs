// 经营库的打开、挂载、JSON 读写与库存联动。
use super::*;

pub(crate) fn open(path: &Path) -> Result<Connection> {
    let mut db = Connection::open(path)?;
    db.busy_timeout(Duration::from_secs(3))?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let version = tx.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))?;
    match version {
        0 => {
            tx.execute_batch("CREATE TABLE account_entries (id TEXT PRIMARY KEY NOT NULL, day TEXT NOT NULL, payload TEXT NOT NULL) STRICT;
                CREATE INDEX account_day ON account_entries(day DESC);
                CREATE TABLE price_points (id TEXT PRIMARY KEY NOT NULL, day TEXT NOT NULL, payload TEXT NOT NULL) STRICT;
                CREATE INDEX prices_day ON price_points(day DESC);
                CREATE TABLE stock (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL,
                    quantity INTEGER NOT NULL CHECK(quantity BETWEEN 0 AND 999999999), UNIQUE (name, category)) STRICT;
                CREATE TABLE stock_changes (id TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL) STRICT;")?;
        }
        1 | 2 | SCHEMA => {}
        _ => return Err(EconomyError::UnsupportedSchema),
    }
    if version < 2 {
        tx.execute_batch("CREATE TABLE market_items (id TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL) STRICT;")?;
    }
    if version < 3 {
        tx.execute_batch("ALTER TABLE stock RENAME TO stock_v2;
            CREATE TABLE stock (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL,
                quantity INTEGER NOT NULL CHECK(quantity BETWEEN 0 AND 999999999),
                owner TEXT NOT NULL DEFAULT '', UNIQUE (name, category, owner)) STRICT;
            INSERT INTO stock(id,name,category,quantity) SELECT id,name,category,quantity FROM stock_v2;
            DROP TABLE stock_v2;")?;
        tx.pragma_update(None, "user_version", SCHEMA)?;
    }
    tx.commit()?;
    Ok(db)
}

pub(crate) fn attach(db: &Connection, directory: &Path) -> Result<()> {
    let path = directory.join("economy.sqlite3");
    drop(open(&path)?);
    db.execute(
        "ATTACH DATABASE ?1 AS economy",
        [path.to_str().ok_or(EconomyError::StorageUnavailable)?],
    )?;
    Ok(())
}

pub(super) fn encode(value: &impl Serialize) -> Result<String> {
    serde_json::to_string(value).map_err(|_| EconomyError::InvalidInput)
}

pub(super) fn payloads<T: DeserializeOwned>(
    db: &Connection,
    sql: &str,
    values: impl rusqlite::Params,
) -> Result<Vec<T>> {
    let mut stmt = db.prepare(sql)?;
    let rows = stmt.query_map(values, |r| r.get::<_, String>(0))?;
    rows.map(|r| serde_json::from_str(&r?).map_err(|_| EconomyError::StorageUnavailable))
        .collect()
}

pub(super) fn duplicate(db: &Connection, select: &str, id: &str, payload: &str) -> Result<bool> {
    match db
        .query_row(select, [id], |r| r.get::<_, String>(0))
        .optional()?
    {
        Some(stored) if stored == payload => Ok(true),
        Some(_) => Err(EconomyError::Conflict),
        None => Ok(false),
    }
}
pub(super) fn update_stock(
    db: &Connection,
    id: &str,
    name: &str,
    category: &str,
    delta: i64,
    owner: Option<&str>,
) -> Result<()> {
    if !crate::earnings::valid_id(id)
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
            "INSERT INTO stock (id, name, category, quantity, owner) VALUES (?1, ?2, ?3, ?4, ?5)
            ON CONFLICT(name, category, owner) DO NOTHING",
            params![id, name, category, delta, owner.unwrap_or_default()],
        )?;
        if rows == 0 {
            return Err(EconomyError::Conflict);
        }
    }
    Ok(())
}
// 在提交恢复事务前按全部盘点和有效交易复算每件库存，拒绝缺失或错配的物品。
pub(crate) fn inventory_matches(db: &Connection) -> Result<bool> {
    let mut inventory = std::collections::HashMap::new();
    let mut stmt = db.prepare("SELECT id,name,category,quantity FROM economy.stock")?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, i64>(3)?,
        ))
    })?;
    for row in rows {
        let (id, name, category, count) = row?;
        inventory.insert((id, name, category), count);
    }
    for change in payloads::<StockChange>(db, "SELECT payload FROM economy.stock_changes", [])? {
        let Some(balance) = inventory.get_mut(&(change.item_id, change.name, change.category))
        else {
            return Ok(false);
        };
        *balance -= change.delta;
    }
    for entry in payloads::<AccountEntry>(db, "SELECT payload FROM economy.account_entries", [])? {
        if let Some(trade) = entry.stock {
            let Some(balance) = inventory.get_mut(&(trade.id, entry.name, entry.category)) else {
                return Ok(false);
            };
            if !entry.voided {
                *balance += if entry.direction == Direction::Income {
                    trade.quantity
                } else {
                    -trade.quantity
                };
            }
        }
    }
    Ok(inventory.values().all(|balance| *balance == 0))
}
