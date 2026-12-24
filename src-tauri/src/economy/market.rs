// 行情与库存：物品和报价的写入、更正、移除，以及盘点变动。
use super::store::*;
use super::*;

pub(super) fn validate_price(point: &PricePoint) -> Result<()> {
    if !fact(&point.id, &point.day, &point.name, &point.category)
        || point.time.as_ref().is_some_and(|time| {
            !matches!(
                time.as_bytes(),
                [b'0'..=b'1', b'0'..=b'9', b':', b'0'..=b'5', b'0'..=b'9']
                    | [b'2', b'0'..=b'3', b':', b'0'..=b'5', b'0'..=b'9']
            )
        })
        || !label(&point.server, true, 60)
        || !label(&point.note, false, 500)
        || !(1..=MAX_MONEY).contains(&point.amount)
    {
        return Err(EconomyError::InvalidInput);
    }
    Ok(())
}
pub(crate) fn validate_backup_price(id: &str, day: &str, payload: &str) -> bool {
    serde_json::from_str::<PricePoint>(payload)
        .is_ok_and(|point| point.id == id && point.day == day && validate_price(&point).is_ok())
}

pub(crate) fn validate_backup_stock(id: &str, name: &str, category: &str, quantity: i64) -> bool {
    crate::earnings::valid_id(id)
        && label(name, true, 80)
        && label(category, true, 40)
        && (0..=MAX_STOCK).contains(&quantity)
}

pub(crate) fn validate_backup_stock_change(id: &str, payload: &str) -> bool {
    serde_json::from_str::<StockChange>(payload).is_ok_and(|change| {
        change.id == id
            && crate::earnings::valid_id(id)
            && validate_backup_stock(&change.item_id, &change.name, &change.category, 0)
            && change
                .day
                .as_ref()
                .is_none_or(|d| crate::earnings::valid_day(d))
            && change
                .character_id
                .as_ref()
                .is_none_or(|id| crate::earnings::valid_id(id))
            && match &change.previous_owner {
                None => change.delta != 0,
                Some(previous) => {
                    change.delta == 0
                        && (previous.is_empty() || crate::earnings::valid_id(previous))
                }
            }
            && (-MAX_STOCK..=MAX_STOCK).contains(&change.delta)
    })
}
pub(super) fn save_item(
    db: &Connection,
    item: &MarketItem,
    previous: Option<&MarketItem>,
    remove: bool,
) -> Result<()> {
    let key = item.key().ok_or(EconomyError::InvalidInput)?;
    if previous.is_some_and(|p| p.key().as_ref() != Some(&key)) {
        return Err(EconomyError::InvalidInput);
    }
    let stored: Option<String> = db
        .query_row(
            "SELECT payload FROM market_items WHERE id = ?1",
            [&key],
            |r| r.get(0),
        )
        .optional()?;
    let payload = encode(item)?;
    if (remove && stored.is_none()) || (!remove && stored.as_ref() == Some(&payload)) {
        return Ok(());
    }
    if stored != previous.map(encode).transpose()? {
        return Err(EconomyError::Conflict);
    }
    if remove {
        // 仅移除没有报价的空物品，历史记录永远不能随此操作删除。
        let exists: bool = db.query_row(
            "SELECT EXISTS(SELECT 1 FROM price_points WHERE json_extract(payload, '$.name')=?1
             AND json_extract(payload, '$.category')=?2 AND json_extract(payload, '$.server')=?3
             AND json_extract(payload, '$.currency')=?4)",
            params![
                item.name,
                item.category,
                item.server,
                if item.currency == Currency::Coin {
                    "coin"
                } else {
                    "cny"
                }
            ],
            |r| r.get(0),
        )?;
        if exists {
            return Err(EconomyError::Conflict);
        }
        db.execute("DELETE FROM market_items WHERE id=?1", [key])?;
    } else {
        db.execute("INSERT INTO market_items(id,payload) VALUES (?1,?2) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload", params![key,payload])?;
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct FixedPrice {
    pub(super) id: String,
    pub(super) previous: Option<i64>,
}

pub(super) fn record_price(
    db: &mut Connection,
    point: &PricePoint,
    item: Option<&MarketItem>,
    fixed: Option<&FixedPrice>,
) -> Result<()> {
    validate_price(point)?;
    if fixed.is_some() {
        let dir = db
            .path()
            .and_then(|s| Path::new(s).parent())
            .ok_or(EconomyError::StorageUnavailable)?;
        crate::earnings::attach_ledger(db, dir).map_err(|_| EconomyError::StorageUnavailable)?;
    }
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
    if let Some(item) = item {
        if item.name != point.name
            || item.category != point.category
            || item.server != point.server
            || item.currency != point.currency
        {
            return Err(EconomyError::InvalidInput);
        }
        save_item(&tx, item, None, false)?;
    }
    // 固定价是整个收益账本按名称共用的。校验用户看到的原价，和报价在同一事务落账。
    if let Some(fixed) = fixed {
        if point.currency != Currency::Coin
            || !crate::earnings::valid_id(&fixed.id)
            || !label(&point.name, true, 60)
        {
            return Err(EconomyError::InvalidInput);
        }
        let changed = if let Some(previous) = fixed.previous {
            tx.execute("UPDATE ledger.quick_items SET unit_coins=?3 WHERE id=?1 AND name=?2 AND unit_coins=?4",
                params![fixed.id,point.name,point.amount,previous])?
        } else {
            tx.execute(
                "INSERT OR IGNORE INTO ledger.quick_items(id,name,unit_coins) VALUES(?1,?2,?3)",
                params![fixed.id, point.name, point.amount],
            )?
        };
        if changed != 1 {
            return Err(EconomyError::Conflict);
        }
    }
    tx.execute(
        "INSERT INTO price_points (id, day, payload) VALUES (?1, ?2, ?3)",
        params![point.id, point.day, payload],
    )?;
    tx.commit()?;
    Ok(())
}

pub(super) fn correct_price(
    db: &mut Connection,
    previous: &PricePoint,
    point: &PricePoint,
) -> Result<()> {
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

pub(super) fn change_stock(db: &mut Connection, change: &StockChange) -> Result<()> {
    if !crate::earnings::valid_id(&change.id)
        || change
            .day
            .as_ref()
            .is_some_and(|day| !crate::earnings::valid_day(day))
    {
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
    if let Some(owner) = &change.character_id {
        if !crate::earnings::valid_id(owner)
            || !tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM roster.character_profiles WHERE id=?1)",
                [owner],
                |r| r.get::<_, bool>(0),
            )?
        {
            return Err(EconomyError::CharacterUnavailable);
        }
    }
    let existing = tx
        .query_row(
            "SELECT owner FROM stock WHERE id=?1",
            [&change.item_id],
            |r| r.get::<_, String>(0),
        )
        .optional()?;
    let next = change.character_id.as_deref().unwrap_or_default();
    if let Some(previous) = &change.previous_owner {
        if change.delta != 0
            || previous == next
            || !validate_backup_stock(&change.item_id, &change.name, &change.category, 0)
        {
            return Err(EconomyError::InvalidInput);
        }
        if tx.execute("UPDATE OR IGNORE stock SET owner=?1 WHERE id=?2 AND owner=?3 AND name=?4 AND category=?5",
            params![next, change.item_id, previous, change.name, change.category])? != 1 {
            return Err(EconomyError::Conflict);
        }
    } else {
        if existing.is_some_and(|owner| owner != next) {
            return Err(EconomyError::Conflict);
        }
        update_stock(
            &tx,
            &change.item_id,
            &change.name,
            &change.category,
            change.delta,
            change.character_id.as_deref(),
        )?;
    }
    tx.execute(
        "INSERT INTO stock_changes (id, payload) VALUES (?1, ?2)",
        params![change.id, payload],
    )?;
    tx.commit()?;
    Ok(())
}
pub(super) fn remove_price(
    db: &mut Connection,
    id: &str,
    previous: Option<&PricePoint>,
) -> Result<()> {
    if !crate::earnings::valid_id(id) || previous.is_some_and(|point| point.id != id) {
        return Err(EconomyError::InvalidInput);
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let stored: Option<String> = tx
        .query_row(
            "SELECT payload FROM price_points WHERE id=?1",
            [id],
            |row| row.get(0),
        )
        .optional()?;
    let Some(payload) = stored else { return Ok(()) };
    if let Some(point) = previous {
        if encode(point)? != payload {
            return Err(EconomyError::Conflict);
        }
    }
    // 老版只有报价，没有单独的物品行。删掉最后一笔也要保留物品，已有的选图不能被覆盖。
    let point: PricePoint =
        serde_json::from_str(&payload).map_err(|_| EconomyError::StorageUnavailable)?;
    let item = MarketItem {
        name: point.name,
        category: point.category,
        server: point.server,
        currency: point.currency,
        icon_id: String::new(),
    };
    tx.execute(
        "INSERT INTO market_items(id,payload) VALUES(?1,?2) ON CONFLICT(id) DO NOTHING",
        params![
            item.key().ok_or(EconomyError::InvalidInput)?,
            encode(&item)?
        ],
    )?;
    tx.execute("DELETE FROM price_points WHERE id = ?1", [id])?;
    tx.commit()?;
    Ok(())
}
