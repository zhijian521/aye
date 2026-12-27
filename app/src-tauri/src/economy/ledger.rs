// 账目：校验记账与更正凭据，写入交易，按期间读取分录。
use super::store::*;
use super::*;

pub(super) fn validate_entry(entry: &AccountEntry) -> Result<()> {
    if !fact(&entry.id, &entry.day, &entry.name, &entry.category)
        || entry
            .character_id
            .as_ref()
            .is_some_and(|id| !crate::earnings::valid_id(id))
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
            !crate::earnings::valid_id(&trade.id) || !(1..=MAX_STOCK).contains(&trade.quantity)
        })
        || entry.warehouse.as_ref().is_some_and(|item| {
            entry.stock.is_some()
                || entry.direction != Direction::Income
                || !item.matches_sale(&entry.name, &entry.category)
        })
    {
        return Err(EconomyError::InvalidInput);
    }
    Ok(())
}

pub(super) fn record(
    db: &mut Connection,
    entry: &AccountEntry,
    previous: Option<AccountEntry>,
) -> Result<()> {
    validate_entry(entry)?;
    let payload = encode(entry)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let stored: Option<String> = tx
        .query_row(
            "SELECT payload FROM account_entries WHERE id = ?1",
            [&entry.id],
            |row| row.get(0),
        )
        .optional()?;
    let current = stored
        .as_deref()
        .map(serde_json::from_str::<AccountEntry>)
        .transpose()
        .map_err(|_| EconomyError::StorageUnavailable)?;
    if current.as_ref() == Some(entry) {
        return Ok(());
    }
    if current != previous {
        return Err(EconomyError::Conflict);
    }
    if entry.voided || (previous.is_none() && entry.revision != 0) {
        return Err(EconomyError::InvalidInput);
    }
    if let Some(character) = &entry.character_id {
        if !tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM roster.character_profiles WHERE id=?1)",
            [character],
            |row| row.get::<_, bool>(0),
        )? {
            return Err(EconomyError::CharacterUnavailable);
        }
    }
    if let Some(mut old) = previous {
        // 只可修改角色归属。已成交的金额、手续费及库存都不重放。
        old.character_id.clone_from(&entry.character_id);
        if old != *entry {
            return Err(EconomyError::InvalidInput);
        }
        tx.execute(
            "UPDATE account_entries SET payload=?2 WHERE id=?1",
            params![entry.id, payload],
        )?;
        tx.commit()?;
        return Ok(());
    }
    if let Some(item) = &entry.warehouse {
        if tx.execute(
            "UPDATE roster.warehouse_assets SET payload=NULL WHERE id=?1 AND payload=?2",
            params![item.id, encode(item)?],
        )? != 1
        {
            return Err(EconomyError::Conflict);
        }
    }
    if let Some(trade) = &entry.stock {
        let delta = match entry.direction {
            Direction::Income => -trade.quantity,
            Direction::Expense => trade.quantity,
        };
        update_stock(
            &tx,
            &trade.id,
            &entry.name,
            &entry.category,
            delta,
            entry.character_id.as_deref(),
        )?;
    }
    tx.execute(
        "INSERT INTO account_entries (id, day, payload) VALUES (?1, ?2, ?3)",
        params![entry.id, entry.day, payload],
    )?;
    tx.commit()?;
    Ok(())
}
pub(crate) fn validate_backup_entry(
    id: &str,
    day: &str,
    payload: &str,
    has_profile: impl Fn(&String) -> bool,
    register_sale: impl FnOnce(&crate::characters::warehouse::Item) -> bool,
) -> bool {
    serde_json::from_str::<AccountEntry>(payload).is_ok_and(|entry| {
        entry.id == id
            && entry.day == day
            && validate_entry(&entry).is_ok()
            && (entry.voided
                || (entry.character_id.as_ref().is_none_or(has_profile)
                    && entry.warehouse.as_ref().is_none_or(register_sale)))
    })
}
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum AccountPeriod {
    #[default]
    Month,
    ThreeMonths,
    All,
}

pub(super) fn account_entries(
    db: &Connection,
    month: &str,
    period: AccountPeriod,
) -> Result<Vec<AccountEntry>> {
    if matches!(period, AccountPeriod::All) {
        return payloads(
            db,
            "SELECT payload FROM account_entries WHERE coalesce(payload ->> 'voided',0)=0 ORDER BY day DESC, rowid DESC",
            [],
        );
    }
    let (year, number) = crate::earnings::month_parts(month).ok_or(EconomyError::InvalidInput)?;
    let end_index = (u32::from(year) - 1) * 12 + u32::from(number) - 1;
    let start = match period {
        AccountPeriod::ThreeMonths => end_index.saturating_sub(2),
        _ => end_index,
    };
    let from = format!("{:04}-{:02}-01", start / 12 + 1, start % 12 + 1);
    payloads(
        db,
        "SELECT payload FROM account_entries WHERE coalesce(payload ->> 'voided',0)=0 AND day BETWEEN ?1 AND ?2 ORDER BY day DESC, rowid DESC",
        params![from, format!("{month}-31")],
    )
}
pub(super) fn attach_roster(db: &Connection) -> Result<()> {
    let dir = db
        .path()
        .and_then(|p| Path::new(p).parent())
        .ok_or(EconomyError::StorageUnavailable)?;
    let path = dir.join("characters.sqlite3");
    if !path.is_file() {
        return Err(EconomyError::CharacterUnavailable);
    }
    db.execute(
        "ATTACH DATABASE ?1 AS roster",
        [path.to_str().ok_or(EconomyError::StorageUnavailable)?],
    )?;
    Ok(())
}
// 原单保留，撤销后不再计入余额。库存只应用新旧数量差，已消耗的买入不能撤销。
pub(super) fn correct_account(
    db: &mut Connection,
    previous: AccountEntry,
    entry: AccountEntry,
) -> Result<()> {
    validate_entry(&entry)?;
    if previous.voided
        || entry.id != previous.id
        || entry.character_id != previous.character_id
        || previous.revision.checked_add(1) != Some(entry.revision)
        || entry.direction != previous.direction
        || entry.warehouse != previous.warehouse
        || entry.stock.as_ref().map(|s| &s.id) != previous.stock.as_ref().map(|s| &s.id)
        || (entry.stock.is_some()
            && (entry.name != previous.name || entry.category != previous.category))
    {
        return Err(EconomyError::InvalidInput);
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let current = payloads::<AccountEntry>(
        &tx,
        "SELECT payload FROM account_entries WHERE id=?1",
        [&entry.id],
    )?
    .pop()
    .ok_or(EconomyError::Conflict)?;
    if current == entry {
        return Ok(());
    }
    if current != previous {
        return Err(EconomyError::Conflict);
    }
    if entry.voided {
        let mut snapshot = previous;
        snapshot.voided = true;
        snapshot.revision = entry.revision;
        if entry != snapshot {
            return Err(EconomyError::InvalidInput);
        }
        if let Some(item) = &entry.warehouse {
            let restored = item.next_revision().ok_or(EconomyError::InvalidInput)?;
            if tx.execute(
                "UPDATE roster.warehouse_assets SET payload=?2 WHERE id=?1 AND payload IS NULL",
                params![item.id, encode(&restored)?],
            )? != 1
            {
                return Err(EconomyError::Conflict);
            }
        }
    }
    if let (Some(old), Some(new)) = (&current.stock, &entry.stock) {
        let quantity = if entry.voided { 0 } else { new.quantity };
        let delta = (quantity - old.quantity)
            * if entry.direction == Direction::Income {
                -1
            } else {
                1
            };
        if delta != 0 {
            if !tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM stock WHERE id=?1)",
                [&new.id],
                |r| r.get::<_, bool>(0),
            )? {
                return Err(EconomyError::Conflict);
            }
            update_stock(&tx, &new.id, &entry.name, &entry.category, delta, None)?;
        }
    }
    tx.execute(
        "UPDATE account_entries SET payload=?1, day=?2 WHERE id=?3",
        params![encode(&entry)?, entry.day, entry.id],
    )?;
    tx.commit()?;
    Ok(())
}
