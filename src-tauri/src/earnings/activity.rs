use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use super::{
    links, month_parts, use_ledger, valid_day, valid_id, valid_name, LedgerError, Result, MAX_COINS,
};

const DEFAULT_CARD_PRICE: i64 = 15_000;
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
struct Session {
    id: String,
    role_id: String,
    occurred_on: String,
    started_at: Option<i64>,
    seconds: Option<i64>,
    unit_coins: i64,
    cost_coins: Option<i64>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CardMonth {
    roles: Vec<Role>,
    unit_coins: i64,
    sessions: Vec<Session>,
}

#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum CardChange {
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

fn save_item(db: &mut Connection, item: &QuickItem) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    upsert_item(&tx, item)?;
    tx.commit()?;
    Ok(())
}

pub(super) fn upsert_item(db: &Connection, item: &QuickItem) -> Result<()> {
    if !valid_id(&item.id) || !valid_name(&item.name) || !(1..=MAX_COINS).contains(&item.unit_coins)
    {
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

fn card_price(db: &Connection) -> Result<i64> {
    Ok(db.query_row(
        "SELECT unit_coins FROM point_card_settings WHERE id = 1",
        [],
        |row| row.get(0),
    )?)
}

fn list_cards(db: &Connection, month: &str) -> Result<CardMonth> {
    read_cards(db, &format!("{month}-01"), &format!("{month}-31"))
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
        "SELECT id, role_id, occurred_on, started_at, seconds, unit_coins, cost_coins
        FROM point_card_sessions WHERE occurred_on BETWEEN ?1 AND ?2
        UNION ALL SELECT id, role_id, occurred_on, started_at, seconds, unit_coins, cost_coins
        FROM point_card_sessions WHERE seconds IS NULL AND occurred_on NOT BETWEEN ?1 AND ?2
        ORDER BY occurred_on DESC, id DESC",
    )?;
    let sessions = sessions
        .query_map(params![start, end], |row| {
            Ok(Session {
                id: row.get(0)?,
                role_id: row.get(1)?,
                occurred_on: row.get(2)?,
                started_at: row.get(3)?,
                seconds: row.get(4)?,
                unit_coins: row.get(5)?,
                cost_coins: row.get(6)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    Ok(CardMonth {
        roles,
        unit_coins,
        sessions,
    })
}

pub(super) fn restore_cards(db: &Connection, cards: CardMonth) -> Result<()> {
    if !(1..=MAX_CARD_PRICE).contains(&cards.unit_coins) {
        return Err(LedgerError::InvalidBackup);
    }
    db.execute(
        "UPDATE point_card_settings SET unit_coins = ?1 WHERE id = 1",
        [cards.unit_coins],
    )?;
    for role in cards.roles {
        if !valid_id(&role.id) || !valid_name(&role.name) {
            return Err(LedgerError::InvalidBackup);
        }
        db.execute(
            "INSERT INTO point_card_roles VALUES (?1, ?2)",
            params![role.id, role.name],
        )?;
    }
    for session in cards.sessions {
        let valid_time = match (session.started_at, session.seconds, session.cost_coins) {
            (Some(started), None, None) => (0..=MAX_COINS).contains(&started),
            (started, Some(seconds), Some(coins)) => {
                let limits = if let Some(started) = started {
                    (0..=MAX_COINS).contains(&started) && (0..=MAX_COINS).contains(&seconds)
                } else {
                    (60..=MAX_BACKFILL_MINUTES * 60).contains(&seconds) && seconds % 60 == 0
                };
                limits && cost(seconds, session.unit_coins).ok() == Some(coins)
            }
            _ => false,
        };
        if !valid_time
            || !valid_id(&session.id)
            || !valid_id(&session.role_id)
            || !valid_day(&session.occurred_on)
            || !(1..=MAX_CARD_PRICE).contains(&session.unit_coins)
        {
            return Err(LedgerError::InvalidBackup);
        }
        db.execute(
            "INSERT INTO point_card_sessions(id, role_id, occurred_on, started_at, seconds, unit_coins, cost_coins)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![session.id, session.role_id, session.occurred_on, session.started_at, session.seconds, session.unit_coins, session.cost_coins],
        )?;
    }
    Ok(())
}

fn cost(seconds: i64, unit_coins: i64) -> Result<i64> {
    let rounded = (i128::from(seconds) * i128::from(unit_coins) * POINTS_PER_HOUR + 1800) / 3600;
    i64::try_from(rounded)
        .ok()
        .filter(|value| *value <= MAX_COINS)
        .ok_or(LedgerError::InvalidInput)
}

pub(super) fn change_cards(db: &mut Connection, change: &CardChange, now: i64) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    match change {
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
            let (started_at, unit_coins, seconds): (Option<i64>, i64, Option<i64>) = tx
                .query_row(
                    "SELECT started_at, unit_coins, seconds FROM point_card_sessions WHERE id = ?1",
                    [id],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )
                .optional()?
                .ok_or(LedgerError::InvalidInput)?;
            let started_at = started_at.ok_or(LedgerError::InvalidInput)?;
            if seconds.is_none() {
                if now < started_at {
                    return Err(LedgerError::ClockError);
                }
                let seconds = (now - started_at) / 1000;
                tx.execute(
                    "UPDATE point_card_sessions SET seconds = ?2, cost_coins = ?3 WHERE id = ?1",
                    params![id, seconds, cost(seconds, unit_coins)?],
                )?;
            }
        }
        _ => return Err(LedgerError::InvalidInput),
    }
    tx.commit()?;
    Ok(())
}

fn insert_session(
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
    let cost_coins = seconds.map(|value| cost(value, unit_coins)).transpose()?;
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
    Ok(())
}

#[tauri::command]
pub async fn list_quick_items(app: AppHandle) -> Result<Vec<QuickItem>> {
    use_ledger(app, |db| list_items(db)).await
}

#[tauri::command]
pub async fn save_quick_item(app: AppHandle, item: QuickItem) -> Result<()> {
    use_ledger(app, move |db| save_item(db, &item)).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CardView {
    #[serde(flatten)]
    month: CardMonth,
    role_links: Vec<links::RoleLink>,
    profiles: Option<Vec<links::Profile>>,
    usage: Option<std::collections::HashMap<String, i64>>,
}

#[tauri::command]
pub async fn list_point_cards(
    app: AppHandle,
    month: String,
    include_usage: Option<bool>,
) -> Result<CardView> {
    if month_parts(&month).is_none() {
        return Err(LedgerError::InvalidInput);
    }
    use_ledger(app, move |db| {
        let attached = links::attach(db).is_ok();
        let tx = db.transaction()?;
        Ok(CardView {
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
pub async fn change_point_cards(app: AppHandle, change: CardChange) -> Result<()> {
    use_ledger(app, move |db| {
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
