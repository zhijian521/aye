use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use super::{
    links, month_parts, use_ledger, valid_day, valid_id, valid_name, LedgerError, Result, MAX_COINS,
};

pub(crate) const DEFAULT_CARD_PRICE: i64 = 15_000;
const MAX_CARD_PRICE: i64 = 1_000_000_000;
const POINTS_PER_HOUR: i128 = 6;
const MAX_BACKFILL_MINUTES: i64 = 1440;

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QuickItem {
    pub(super) id: String,
    pub(super) name: String,
    pub(super) unit_coins: i64,
}

impl QuickItem {
    pub(super) fn id(&self) -> &str {
        &self.id
    }

    pub(super) fn valid(&self) -> bool {
        valid_id(&self.id) && valid_name(&self.name) && (1..=MAX_COINS).contains(&self.unit_coins)
    }

    pub(super) fn matches(&self, name: &str, unit_coins: i64) -> bool {
        valid_id(&self.id) && self.name == name && self.unit_coins == unit_coins
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Role {
    id: String,
    name: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Session {
    id: String,
    role_id: String,
    occurred_on: String,
    started_at: Option<i64>,
    seconds: Option<i64>,
    unit_coins: i64,
    cost_coins: Option<i64>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    automatic: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    unbilled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    last_seen: Option<i64>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CardMonth {
    roles: Vec<Role>,
    unit_coins: i64,
    sessions: Vec<Session>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    billing_paused: bool,
}

#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum CardChange {
    Automatic {
        enabled: bool,
    },
    Billing {
        enabled: bool,
        occurred_on: String,
    },
    UnlinkRole {
        role_id: String,
        previous: String,
    },
    LinkRole {
        request: links::LinkRequest,
    },
    SetPrice {
        unit_coins: i64,
    },
    Start {
        id: String,
        role_id: String,
        occurred_on: String,
    },
    Stop {
        id: String,
    },
    Backfill {
        id: String,
        role_id: String,
        occurred_on: String,
        minutes: i64,
        unit_coins: i64,
    },
}

pub(super) fn create_tables(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE quick_items (
            id TEXT PRIMARY KEY NOT NULL,
            name TEXT NOT NULL UNIQUE,
            unit_coins INTEGER NOT NULL CHECK (unit_coins > 0)
         ) STRICT;
         CREATE TABLE point_card_roles (
            id TEXT PRIMARY KEY NOT NULL,
            name TEXT NOT NULL UNIQUE
         ) STRICT;
         CREATE TABLE point_card_settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            unit_coins INTEGER NOT NULL CHECK (unit_coins > 0)
         ) STRICT;
         CREATE TABLE point_card_sessions (
            id TEXT PRIMARY KEY NOT NULL,
            role_id TEXT NOT NULL REFERENCES point_card_roles(id),
            occurred_on TEXT NOT NULL,
            started_at INTEGER,
            seconds INTEGER CHECK (seconds >= 0),
            unit_coins INTEGER NOT NULL CHECK (unit_coins > 0),
            cost_coins INTEGER CHECK (cost_coins >= 0),
            CHECK ((seconds IS NULL AND cost_coins IS NULL AND started_at IS NOT NULL)
                OR (seconds IS NOT NULL AND cost_coins IS NOT NULL))
         ) STRICT;
         CREATE INDEX point_card_by_day ON point_card_sessions(occurred_on DESC, id DESC);
         CREATE UNIQUE INDEX point_card_active_role ON point_card_sessions(role_id) WHERE seconds IS NULL;",
    )?;
    db.execute(
        "INSERT INTO point_card_settings VALUES (1, ?1)",
        [DEFAULT_CARD_PRICE],
    )?;
    Ok(())
}

pub(super) fn list_items(db: &Connection) -> Result<Vec<QuickItem>> {
    let mut statement =
        db.prepare("SELECT id, name, unit_coins FROM quick_items ORDER BY name, id")?;
    let rows = statement.query_map([], |row| {
        Ok(QuickItem {
            id: row.get(0)?,
            name: row.get(1)?,
            unit_coins: row.get(2)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub(super) fn check_price(db: &Connection, item: &QuickItem, expected: Option<i64>) -> Result<()> {
    let Some(previous) = expected else {
        return Ok(());
    };
    let stored: Option<(String, String, i64)> = db
        .query_row(
            "SELECT id,name,unit_coins FROM quick_items WHERE id=?1 OR name=?2",
            params![item.id, item.name],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    match stored {
        None if previous == 0 => Ok(()),
        Some((id, name, value))
            if id == item.id
                && name == item.name
                && (value == previous || value == item.unit_coins) =>
        {
            Ok(())
        }
        _ => Err(LedgerError::PriceConflict),
    }
}

#[cfg(test)]
fn save_item(db: &mut Connection, item: &QuickItem) -> Result<()> {
    save_checked_item(db, item, None)
}
fn save_checked_item(db: &mut Connection, item: &QuickItem, expected: Option<i64>) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    check_price(&tx, item, expected)?;
    upsert_item(&tx, item)?;
    tx.commit()?;
    Ok(())
}

pub(super) fn upsert_item(db: &Connection, item: &QuickItem) -> Result<()> {
    if !item.valid() {
        return Err(LedgerError::InvalidInput);
    }
    let taken: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM quick_items WHERE name = ?1 AND id != ?2)",
        params![item.name, item.id],
        |row| row.get(0),
    )?;
    if taken {
        return Err(LedgerError::NameTaken);
    }
    db.execute(
        "INSERT INTO quick_items(id, name, unit_coins) VALUES (?1, ?2, ?3)
        ON CONFLICT(id) DO UPDATE SET name = excluded.name, unit_coins = excluded.unit_coins",
        params![item.id, item.name, item.unit_coins],
    )?;
    Ok(())
}

pub(super) fn card_price(db: &Connection) -> Result<i64> {
    Ok(db.query_row(
        "SELECT unit_coins FROM point_card_settings WHERE id = 1",
        [],
        |row| row.get(0),
    )?)
}

fn list_cards(db: &Connection, month: &str) -> Result<CardMonth> {
    read_cards(db, &format!("{month}-01"), &format!("{month}-31"))
}

pub(super) fn read_session(row: &rusqlite::Row<'_>) -> rusqlite::Result<Session> {
    Ok(Session {
        id: row.get(0)?,
        role_id: row.get(1)?,
        occurred_on: row.get(2)?,
        started_at: row.get(3)?,
        seconds: row.get(4)?,
        unit_coins: row.get(5)?,
        cost_coins: row.get(6)?,
        automatic: row.get(7)?,
        unbilled: !row.get::<_, bool>(8)?,
        last_seen: row.get(9)?,
    })
}
pub(super) fn read_cards(db: &Connection, start: &str, end: &str) -> Result<CardMonth> {
    let unit_coins = card_price(db)?;
    let mut roles = db.prepare("SELECT id, name FROM point_card_roles ORDER BY name, id")?;
    let roles = roles
        .query_map([], |row| {
            Ok(Role {
                id: row.get(0)?,
                name: row.get(1)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    let mut sessions = db.prepare(
        "SELECT s.id, role_id, occurred_on, started_at, seconds, unit_coins, cost_coins,
         coalesce(m.automatic,0),coalesce(m.billing,1),m.last_seen
         FROM point_card_sessions s LEFT JOIN session_modes m USING(id)
         WHERE occurred_on BETWEEN ?1 AND ?2 OR seconds IS NULL OR
         (occurred_on < ?1 AND started_at IS NOT NULL AND started_at + seconds * 1000 >= unixepoch(?1, 'utc')*1000)
         ORDER BY occurred_on DESC, s.id DESC",
    )?;
    let sessions = sessions
        .query_map(params![start, end], read_session)?
        .collect::<rusqlite::Result<_>>()?;
    Ok(CardMonth {
        roles,
        unit_coins,
        sessions,
        billing_paused: !billing(db)?,
    })
}

pub(super) fn restore_cards(db: &Connection, cards: CardMonth) -> Result<()> {
    db.execute(
        "UPDATE point_card_settings SET unit_coins = ?1 WHERE id = 1",
        [cards.unit_coins],
    )?;
    db.execute(
        "UPDATE ledger_timing SET billing=?1,automatic=0",
        [!cards.billing_paused],
    )?;
    for role in cards.roles {
        db.execute(
            "INSERT INTO point_card_roles VALUES (?1, ?2)",
            params![role.id, role.name],
        )?;
    }
    for session in cards.sessions {
        insert_stored_session(db, &session)?;
        if session.automatic && session.seconds.is_none() {
            finish(
                db,
                &session.id,
                session
                    .last_seen
                    .or(session.started_at)
                    .ok_or(LedgerError::InvalidBackup)?,
            )?;
        }
    }
    Ok(())
}

impl CardMonth {
    #[cfg(windows)]
    pub(crate) fn role_count(&self) -> usize {
        self.roles.len()
    }

    pub(crate) fn session_count(&self) -> usize {
        self.sessions.len()
    }

    #[cfg(windows)]
    pub(crate) fn running(&self) -> bool {
        self.sessions.iter().any(|s| s.seconds.is_none())
    }

    pub(super) fn validate(&self) -> Result<std::collections::HashSet<&str>> {
        if !(1..=MAX_CARD_PRICE).contains(&self.unit_coins) {
            return Err(LedgerError::InvalidBackup);
        }
        let mut ids = std::collections::HashSet::new();
        for role in &self.roles {
            if !valid_id(&role.id) || !valid_name(&role.name) || !ids.insert(role.id.as_str()) {
                return Err(LedgerError::InvalidBackup);
            }
        }
        for session in &self.sessions {
            if !ids.contains(session.role_id.as_str()) {
                return Err(LedgerError::InvalidBackup);
            }
            validate_session(session, self.billing_paused)?;
        }
        Ok(ids)
    }
}

pub(super) fn validate_session(session: &Session, paused: bool) -> Result<()> {
    let valid_time = match (session.started_at, session.seconds, session.cost_coins) {
        (Some(started), None, None) => (0..=MAX_COINS).contains(&started),
        (started, Some(seconds), Some(coins)) => {
            let limits = if let Some(started) = started {
                (0..=MAX_COINS).contains(&started) && (0..=MAX_COINS).contains(&seconds)
            } else {
                (60..=MAX_BACKFILL_MINUTES * 60).contains(&seconds) && seconds % 60 == 0
            };
            limits && cost(seconds, session.unit_coins, !session.unbilled).ok() == Some(coins)
        }
        _ => false,
    };
    if !valid_time
        || (session.automatic && (session.started_at.is_none() || session.last_seen.is_none()))
        || (session.seconds.is_none() && session.unbilled != paused)
        || session.last_seen.is_some_and(|seen| {
            !session.automatic || seen < session.started_at.unwrap_or(0) || seen > MAX_COINS
        })
        || !valid_id(&session.id)
        || !valid_id(&session.role_id)
        || !valid_day(&session.occurred_on)
        || !(1..=MAX_CARD_PRICE).contains(&session.unit_coins)
    {
        return Err(LedgerError::InvalidBackup);
    }
    Ok(())
}

pub(super) fn insert_stored_session(db: &Connection, session: &Session) -> Result<()> {
    db.execute(
            "INSERT INTO point_card_sessions(id, role_id, occurred_on, started_at, seconds, unit_coins, cost_coins)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![session.id, session.role_id, session.occurred_on, session.started_at, session.seconds, session.unit_coins, session.cost_coins],
        )?;
    set_mode(
        db,
        &session.id,
        session.automatic,
        !session.unbilled,
        session.last_seen,
    )?;

    Ok(())
}
pub(crate) fn cost(seconds: i64, unit_coins: i64, bill: bool) -> Result<i64> {
    if !(0..=MAX_COINS).contains(&seconds) || !(1..=MAX_CARD_PRICE).contains(&unit_coins) {
        return Err(LedgerError::InvalidInput);
    }
    if !bill {
        return Ok(0);
    }
    let rounded = (i128::from(seconds) * i128::from(unit_coins) * POINTS_PER_HOUR + 1800) / 3600;
    i64::try_from(rounded)
        .ok()
        .filter(|value| *value <= MAX_COINS)
        .ok_or(LedgerError::InvalidInput)
}

pub(super) fn billing(db: &Connection) -> Result<bool> {
    Ok(db.query_row("SELECT billing FROM ledger_timing", [], |r| r.get(0))?)
}
pub(super) fn automatic(db: &Connection) -> Result<bool> {
    Ok(db.query_row("SELECT automatic FROM ledger_timing", [], |r| r.get(0))?)
}
pub(super) fn set_mode(
    db: &Connection,
    id: &str,
    auto: bool,
    enabled: bool,
    seen: Option<i64>,
) -> Result<()> {
    db.execute(
        "INSERT OR REPLACE INTO session_modes VALUES(?1,?2,?3,?4)",
        params![id, auto, enabled, seen],
    )?;
    Ok(())
}
pub(super) fn finish(db: &Connection, id: &str, now: i64) -> Result<()> {
    let (start, price, closed, bill, last): (Option<i64>, i64, bool, bool, Option<i64>) = db.query_row(
        "SELECT started_at,unit_coins,seconds IS NOT NULL,coalesce(billing,1),last_seen FROM point_card_sessions LEFT JOIN session_modes USING(id) WHERE id=?1",
        [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))).optional()?.ok_or(LedgerError::InvalidInput)?;
    let start = start.ok_or(LedgerError::InvalidInput)?;
    if closed {
        return Ok(());
    }
    if now < start {
        return Err(LedgerError::ClockError);
    }
    let seconds = (last.unwrap_or(now).min(now) - start) / 1000;
    let amount = cost(seconds, price, bill)?;
    db.execute(
        "UPDATE point_card_sessions SET seconds=?2,cost_coins=?3 WHERE id=?1",
        params![id, seconds, amount],
    )?;
    Ok(())
}

fn switch_billing(db: &Connection, enabled: bool, day: &str, now: i64) -> Result<()> {
    if !valid_day(day) {
        return Err(LedgerError::InvalidInput);
    }
    if billing(db)? == enabled {
        return Ok(());
    }
    let mut stmt = db.prepare(
        "SELECT id, role_id, last_seen, unit_coins FROM point_card_sessions
         LEFT JOIN session_modes USING(id) WHERE seconds IS NULL",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<i64>>(2)?,
                r.get::<_, i64>(3)?,
            ))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    db.execute("UPDATE ledger_timing SET billing=?1", [enabled])?;
    for (id, role, seen, price) in rows {
        finish(db, &id, now)?;
        // 自动段只按确认时间切分，未检测到的空档在下轮扫描中处理。
        let boundary = seen.unwrap_or(now);
        let start_day: String = if seen.is_some() {
            db.query_row(
                "SELECT date(?1/1000,'unixepoch','localtime')",
                [boundary],
                |r| r.get(0),
            )?
        } else {
            day.to_owned()
        };
        let next: String = db.query_row("SELECT lower(hex(randomblob(16)))", [], |r| r.get(0))?;
        db.execute(
            "INSERT INTO point_card_sessions VALUES(?1,?2,?3,?4,NULL,?5,NULL)",
            params![next, role, start_day, boundary, price],
        )?;
        set_mode(db, &next, seen.is_some(), enabled, seen)?;
    }
    Ok(())
}

pub(super) fn change_cards(db: &mut Connection, change: &CardChange, now: i64) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    match change {
        CardChange::Billing {
            enabled,
            occurred_on,
        } => switch_billing(&tx, *enabled, occurred_on, now)?,
        CardChange::Automatic { enabled } => {
            if *enabled && !cfg!(windows) {
                return Err(LedgerError::InvalidInput);
            }
            tx.execute("UPDATE ledger_timing SET automatic=?1", [enabled])?;
            if !enabled {
                let mut stmt=tx.prepare("SELECT id FROM point_card_sessions JOIN session_modes USING(id) WHERE seconds IS NULL AND automatic=1")?;
                let ids = stmt
                    .query_map([], |r| r.get::<_, String>(0))?
                    .collect::<rusqlite::Result<Vec<_>>>()?;
                for id in ids {
                    finish(&tx, &id, now)?;
                }
                tx.execute("DELETE FROM timer_pauses", [])?;
            }
        }
        CardChange::LinkRole { request } => links::link(&tx, request)?,
        CardChange::UnlinkRole { role_id, previous } => links::unlink(&tx, role_id, previous)?,
        CardChange::SetPrice { unit_coins } if (1..=MAX_CARD_PRICE).contains(unit_coins) => {
            tx.execute(
                "UPDATE point_card_settings SET unit_coins = ?1 WHERE id = 1",
                [unit_coins],
            )?;
        }
        CardChange::Start {
            id,
            role_id,
            occurred_on,
        } => {
            let unit_coins = card_price(&tx)?;
            insert_session(&tx, id, role_id, occurred_on, unit_coins, Some(now), None)?;
        }
        CardChange::Backfill {
            id,
            role_id,
            occurred_on,
            minutes,
            unit_coins,
        } if (1..=MAX_BACKFILL_MINUTES).contains(minutes)
            && (1..=MAX_CARD_PRICE).contains(unit_coins) =>
        {
            insert_session(
                &tx,
                id,
                role_id,
                occurred_on,
                *unit_coins,
                None,
                Some(minutes * 60),
            )?;
        }
        CardChange::Stop { id } if valid_id(id) => {
            tx.execute(
                "INSERT OR REPLACE INTO timer_pauses(role_id,last_seen)
                SELECT role_id, ?2 FROM point_card_sessions
                WHERE id=?1 AND seconds IS NULL AND (SELECT automatic FROM ledger_timing)=1",
                params![id, now],
            )?;
            finish(&tx, id, now)?;
        }
        _ => return Err(LedgerError::InvalidInput),
    }
    tx.commit()?;
    Ok(())
}

pub(super) fn insert_session(
    db: &Connection,
    id: &str,
    role_id: &str,
    day: &str,
    unit_coins: i64,
    started_at: Option<i64>,
    seconds: Option<i64>,
) -> Result<()> {
    if !valid_id(id) || !valid_id(role_id) || !valid_day(day) {
        return Err(LedgerError::InvalidInput);
    }
    let bill = billing(db)?;
    let cost_coins = seconds
        .map(|value| cost(value, unit_coins, bill))
        .transpose()?;
    // 上线重试不改变首次开始时间/单价，已结束的同一记录也不会再次上线。
    let existing: Option<bool> = db
        .query_row(
            "SELECT role_id = ?2 AND occurred_on = ?3 AND
            CASE WHEN ?4 THEN started_at IS NOT NULL
                 ELSE started_at IS NULL AND seconds IS ?5 AND unit_coins = ?6 END
         FROM point_card_sessions WHERE id = ?1",
            params![id, role_id, day, started_at.is_some(), seconds, unit_coins],
            |row| row.get(0),
        )
        .optional()?;
    if let Some(matches) = existing {
        return if matches {
            Ok(())
        } else {
            Err(LedgerError::EntryConflict)
        };
    }
    if started_at.is_some()
        && db.query_row(
            "SELECT EXISTS(SELECT 1 FROM fantasy_timers WHERE role_id=? AND payload IS NOT NULL)",
            [role_id],
            |r| r.get::<_, bool>(0),
        )?
    {
        return Err(LedgerError::RoleActive);
    }
    links::ensure_role(db, role_id)?;
    let known_role: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM point_card_roles WHERE id = ?1)",
        [role_id],
        |row| row.get(0),
    )?;
    if !known_role {
        return Err(LedgerError::InvalidInput);
    }
    links::check_role(db, role_id)?;
    let inserted = db.execute("INSERT INTO point_card_sessions(id, role_id, occurred_on, started_at, seconds, unit_coins, cost_coins)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) ON CONFLICT(role_id) WHERE seconds IS NULL DO NOTHING",
        params![id, role_id, day, started_at, seconds, unit_coins, cost_coins])?;
    if inserted == 0 {
        return Err(LedgerError::RoleActive);
    }
    set_mode(db, id, false, bill, None)?;
    Ok(())
}

#[tauri::command]
pub async fn list_quick_items(app: AppHandle, lease: String) -> Result<Vec<QuickItem>> {
    use_ledger(app, lease, |db| list_items(db)).await
}

#[tauri::command]
pub async fn save_quick_item(
    app: AppHandle,
    lease: String,
    item: QuickItem,
    expected: Option<i64>,
) -> Result<()> {
    use_ledger(app, lease, move |db| save_checked_item(db, &item, expected)).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CardView {
    remote_timers: Vec<serde_json::Value>,
    automatic: bool,
    watch_failed: bool,
    #[serde(flatten)]
    month: CardMonth,
    role_links: Vec<links::RoleLink>,
    profiles: Option<Vec<links::Profile>>,
    usage: Option<std::collections::HashMap<String, i64>>,
}

#[tauri::command]
pub async fn list_point_cards(
    app: AppHandle,
    lease: String,
    month: String,
    include_usage: Option<bool>,
) -> Result<CardView> {
    if month_parts(&month).is_none() {
        return Err(LedgerError::InvalidInput);
    }
    use_ledger(app, lease, move |db| {
        let attached = links::attach(db).is_ok();
        let tx = db.transaction()?;
        let remote_timers = tx
            .prepare("SELECT payload FROM fantasy_timers WHERE payload IS NOT NULL")?
            .query_map([], |r| r.get::<_, String>(0))?
            .map(|raw| serde_json::from_str(&raw?).map_err(|_| LedgerError::InvalidBackup))
            .collect::<Result<Vec<_>>>()?;
        Ok(CardView {
            remote_timers,
            automatic: automatic(&tx)?,
            #[cfg(windows)]
            watch_failed: super::online::failed(),
            #[cfg(not(windows))]
            watch_failed: false,
            month: list_cards(&tx, &month)?,
            role_links: links::list(&tx)?,
            profiles: if attached {
                links::profiles(&tx).ok()
            } else {
                None
            },
            usage: if include_usage == Some(true) {
                Some(links::usage(&tx)?)
            } else {
                None
            },
        })
    })
    .await
}

#[tauri::command]
pub async fn change_point_cards(app: AppHandle, lease: String, change: CardChange) -> Result<()> {
    use_ledger(app, lease, move |db| {
        if matches!(
            change,
            CardChange::LinkRole { .. } | CardChange::Start { .. } | CardChange::Backfill { .. }
        ) {
            links::attach(db)?;
        }
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| LedgerError::ClockError)?;
        let now = i64::try_from(now.as_millis()).map_err(|_| LedgerError::ClockError)?;
        change_cards(db, &change, now)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::earnings::open;
    use std::path::Path;

    #[test]
    fn all_sessions_use_the_same_integer_cost_and_rounding() {
        let mut row = Session {
            id: format!("legacy-session-{}", "a".repeat(32)),
            role_id: format!("legacy-role-{}", "b".repeat(32)),
            started_at: Some(1000),
            seconds: Some(60),
            occurred_on: "2026-11-12".into(),
            unit_coins: 15_000,
            cost_coins: Some(1525),
            automatic: false,
            unbilled: false,
            last_seen: None,
        };
        for amount in [1499, 1501, 1525] {
            row.cost_coins = Some(amount);
            assert_eq!(
                validate_session(&row, false),
                Err(LedgerError::InvalidBackup)
            );
        }
        row.cost_coins = Some(1500);
        validate_session(&row, false).unwrap();
        row.started_at = None;
        validate_session(&row, false).unwrap();
        row.unbilled = true;
        assert!(validate_session(&row, false).is_err());
        row.cost_coins = Some(0);
        validate_session(&row, false).unwrap();
        assert_eq!(cost(1, 299, true), Ok(0));
        assert_eq!(cost(1, 300, true), Ok(1));
        assert!(cost(MAX_COINS, MAX_CARD_PRICE, true).is_err());
    }

    #[test]
    fn stores_quick_item_changes_and_rejects_duplicate_names() {
        let mut db = open(Path::new(":memory:")).unwrap();
        let mut item = QuickItem {
            id: "item".into(),
            name: "金刚石".into(),
            unit_coins: 32_000,
        };
        save_item(&mut db, &item).unwrap();
        item.unit_coins = 35_000;
        save_item(&mut db, &item).unwrap();
        let duplicate = QuickItem {
            id: "another".into(),
            name: item.name.clone(),
            unit_coins: 8,
        };
        assert_eq!(save_item(&mut db, &duplicate), Err(LedgerError::NameTaken));
        assert_eq!(list_items(&db), Ok(vec![item]));
    }

    #[test]
    fn times_each_role_independently_and_replays_without_changing_snapshots() {
        let mut db = open(Path::new(":memory:")).unwrap();
        db.execute(
            "INSERT INTO point_card_roles VALUES ('one','one'),('two','two')",
            [],
        )
        .unwrap();
        let start = |id: &str, role: &str| CardChange::Start {
            id: id.into(),
            role_id: role.into(),
            occurred_on: "2024-02-29".into(),
        };
        let first = start("first", "one");
        change_cards(&mut db, &first, 3_000).unwrap();
        assert_eq!(
            change_cards(&mut db, &start("duplicate", "one"), 4_000),
            Err(LedgerError::RoleActive)
        );
        change_cards(&mut db, &CardChange::SetPrice { unit_coins: 20_000 }, 4_000).unwrap();
        change_cards(&mut db, &start("second", "two"), 5_000).unwrap();
        change_cards(&mut db, &first, 6_000).unwrap();
        let stop = CardChange::Stop { id: "first".into() };
        assert_eq!(
            change_cards(&mut db, &stop, 2_999),
            Err(LedgerError::ClockError)
        );
        change_cards(&mut db, &stop, 603_000).unwrap();
        change_cards(&mut db, &stop, 900_000).unwrap();
        change_cards(&mut db, &first, 1_000_000).unwrap();
        let cards = list_cards(&mut db, "2024-02").unwrap();
        assert_eq!(cards.roles.len(), 2);
        assert_eq!(cards.unit_coins, 20_000);
        assert_eq!(cards.sessions.len(), 2);
        let closed = cards.sessions.iter().find(|row| row.id == "first").unwrap();
        assert_eq!(
            (
                closed.started_at,
                closed.seconds,
                closed.unit_coins,
                closed.cost_coins
            ),
            (Some(3_000), Some(600), 15_000, Some(15_000))
        );
        let next_month = list_cards(&mut db, "2024-03").unwrap();
        assert_eq!(next_month.sessions.len(), 1);
        assert_eq!(next_month.sessions[0].id, "second");
        assert_eq!(next_month.sessions[0].seconds, None);
        assert_eq!(next_month.sessions[0].unit_coins, 20_000);
    }

    #[test]
    fn billing_switch_keeps_the_timer_and_does_not_reprice_past_segments() {
        let mut db = open(Path::new(":memory:")).unwrap();
        db.execute("INSERT INTO point_card_roles VALUES ('a','A')", [])
            .unwrap();
        let day = "2026-12-20";
        let price = card_price(&db).unwrap();
        change_cards(
            &mut db,
            &CardChange::Start {
                id: "t".into(),
                role_id: "a".into(),
                occurred_on: day.into(),
            },
            1000,
        )
        .unwrap();
        let switch = |enabled| CardChange::Billing {
            enabled,
            occurred_on: day.into(),
        };
        change_cards(&mut db, &switch(false), 601000).unwrap();
        change_cards(&mut db, &switch(false), 605000).unwrap();
        change_cards(
            &mut db,
            &CardChange::Backfill {
                id: "b".into(),
                role_id: "a".into(),
                occurred_on: day.into(),
                minutes: 10,
                unit_coins: price,
            },
            606000,
        )
        .unwrap();
        change_cards(&mut db, &CardChange::SetPrice { unit_coins: 123 }, 607000).unwrap();
        change_cards(&mut db, &switch(true), 1201000).unwrap();
        let rows = list_cards(&db, "2026-12").unwrap().sessions;
        assert_eq!(rows.len(), 4);
        assert_eq!(
            rows.iter()
                .filter(|s| s.unbilled && s.cost_coins == Some(0))
                .count(),
            2
        );
        assert_eq!(
            rows.iter()
                .find(|s| s.seconds.is_none())
                .unwrap()
                .unit_coins,
            price
        );
        assert_eq!(rows.iter().filter_map(|s| s.cost_coins).sum::<i64>(), price);
        assert!(super::super::list_month(&db, "2026-12").unwrap().is_empty());
    }

    #[test]
    fn validates_backfill_and_uses_integer_cost_without_writing_income() {
        let mut db = open(Path::new(":memory:")).unwrap();
        let backfill =
            |day: &str, role: &str, minutes: i64, unit_coins: i64| CardChange::Backfill {
                id: "backfill".into(),
                role_id: role.into(),
                occurred_on: day.into(),
                minutes,
                unit_coins,
            };
        db.execute("INSERT INTO point_card_roles VALUES ('role','角色')", [])
            .unwrap();
        for invalid in [
            backfill("2026-02-29", "role", 1, 5),
            backfill("2024-02-29", "unknown", 1, 5),
            backfill("2024-02-29", "role", MAX_BACKFILL_MINUTES + 1, 5),
            backfill("2024-02-29", "role", 1, MAX_CARD_PRICE + 1),
        ] {
            assert_eq!(
                change_cards(&mut db, &invalid, 0),
                Err(LedgerError::InvalidInput)
            );
        }
        let request = backfill("2024-02-29", "role", 1, 5);
        change_cards(&mut db, &request, 0).unwrap();
        change_cards(&mut db, &request, 1).unwrap();
        assert_eq!(
            change_cards(&mut db, &backfill("2024-02-29", "role", 2, 5), 1),
            Err(LedgerError::EntryConflict)
        );
        let cards = list_cards(&mut db, "2024-02").unwrap();
        assert_eq!(cards.sessions.len(), 1);
        assert_eq!(cards.sessions[0].cost_coins, Some(1));
        assert!(super::super::list_month(&db, "2024-02").unwrap().is_empty());
    }
}
