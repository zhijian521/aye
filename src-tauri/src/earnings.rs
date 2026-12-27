pub mod activity;
pub mod backup;
mod links;
#[cfg(windows)]
pub mod online;

use std::{collections::HashSet, fs, path::Path, time::Duration};

use rusqlite::{params, Connection, OptionalExtension, Row, TransactionBehavior};
use serde::{Deserialize, Serialize};
use tauri::{async_runtime::spawn_blocking, AppHandle, Manager};

const FILE_NAME: &str = "earnings.sqlite3";
const SCHEMA_VERSION: i64 = 8;

pub(crate) fn attach_ledger(db: &Connection, directory: &Path) -> Result<()> {
    let path = directory.join(FILE_NAME);
    // 旧库先走正常升级，无法读取的库不能被当成「无关联」。
    drop(open(&path)?);
    db.execute(
        "ATTACH DATABASE ?1 AS ledger",
        [path.to_str().ok_or(LedgerError::StorageUnavailable)?],
    )?;
    Ok(())
}
const MAX_SPLIT_ROLES: usize = 20;
const MAX_COINS: i64 = 9_007_199_254_740_991;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Entry {
    id: String,
    occurred_on: String,
    direction: Direction,
    amount_coins: i64,
    note: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    recorded_at: Option<i64>,
    #[serde(default, skip_serializing_if = "is_initial_revision")]
    revision: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    quick: Option<QuickEntry>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct QuickEntry {
    name: String,
    unit_coins: i64,
    quantity: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    role_id: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    split_role_ids: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Direction {
    Income,
    Expense,
}

impl Direction {
    fn as_str(&self) -> &'static str {
        match self {
            Self::Income => "income",
            Self::Expense => "expense",
        }
    }
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum LedgerError {
    InvalidInput,
    StorageUnavailable,
    UnsupportedSchema,
    EntryConflict,
    NameTaken,
    PriceConflict,
    RoleActive,
    LinkConflict,
    ProfileUnavailable,
    ClockError,
    InvalidBackup,
    BackupTooLarge,
}

impl From<rusqlite::Error> for LedgerError {
    fn from(_: rusqlite::Error) -> Self {
        Self::StorageUnavailable
    }
}

type Result<T> = std::result::Result<T, LedgerError>;

fn digits(value: &str) -> Option<u16> {
    if !value.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    value.parse().ok()
}

pub(super) fn month_parts(value: &str) -> Option<(u16, u16)> {
    if value.len() != 7 || value.as_bytes()[4] != b'-' {
        return None;
    }
    let year = digits(value.get(..4)?)?;
    let month = digits(value.get(5..)?)?;
    (year != 0 && (1..=12).contains(&month)).then_some((year, month))
}

pub(super) fn valid_day(value: &str) -> bool {
    if value.len() != 10 || value.as_bytes()[7] != b'-' {
        return false;
    }
    let Some((year, month)) = value.get(..7).and_then(month_parts) else {
        return false;
    };
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let days = match month {
        2 if leap => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    };
    value
        .get(8..)
        .and_then(digits)
        .is_some_and(|day| (1..=days).contains(&day))
}

pub(super) fn valid_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn valid_name(name: &str) -> bool {
    !name.is_empty() && name.trim() == name && name.chars().count() <= 60 && !name.contains('\0')
}

fn is_initial_revision(value: &u32) -> bool {
    *value == 0
}

fn validate(entry: &Entry) -> Result<()> {
    if entry
        .recorded_at
        .is_some_and(|time| !(0..=253402300799999).contains(&time))
    {
        return Err(LedgerError::InvalidInput);
    }
    if !valid_id(&entry.id)
        || !valid_day(&entry.occurred_on)
        || !(1..=MAX_COINS).contains(&entry.amount_coins)
        || entry.note.chars().count() > 500
        || entry.note.contains('\0')
    {
        return Err(LedgerError::InvalidInput);
    }
    if let Some(quick) = &entry.quick {
        if !valid_name(&quick.name)
            || quick.role_id.as_deref().is_some_and(|id| !valid_id(id))
            || (!quick.split_role_ids.is_empty()
                && (quick.role_id.is_some()
                    || !(2..=MAX_SPLIT_ROLES).contains(&quick.split_role_ids.len())
                    || entry.amount_coins < quick.split_role_ids.len() as i64
                    || quick.split_role_ids.iter().any(|id| !valid_id(id))
                    || quick.split_role_ids.iter().collect::<HashSet<_>>().len()
                        != quick.split_role_ids.len()))
            || quick.quantity <= 0
            || quick.unit_coins <= 0
            || quick.quantity.checked_mul(quick.unit_coins) != Some(entry.amount_coins)
        {
            return Err(LedgerError::InvalidInput);
        }
    }
    Ok(())
}

fn open(path: &Path) -> Result<Connection> {
    let mut db = Connection::open(path)?;
    db.busy_timeout(Duration::from_secs(2))?;
    db.pragma_update(None, "foreign_keys", true)?;
    let version = db.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))?;
    match version {
        SCHEMA_VERSION => return Ok(db),
        0..SCHEMA_VERSION => {}
        _ => return Err(LedgerError::UnsupportedSchema),
    }

    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    // 两个进程可能同时首次打开；持有写锁后确认是否已初始化。
    let locked_version = tx.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))?;
    if locked_version == 0 {
        tx.execute_batch(
            "CREATE TABLE earnings_entries (
                id TEXT PRIMARY KEY NOT NULL,
                occurred_on TEXT NOT NULL,
                direction TEXT NOT NULL CHECK (direction IN ('income', 'expense')),
                amount_coins INTEGER NOT NULL CHECK (amount_coins BETWEEN 1 AND 9007199254740991),
                note TEXT NOT NULL
            ) STRICT;
            CREATE INDEX earnings_by_day ON earnings_entries(occurred_on DESC, id DESC);",
        )?;
    }
    match locked_version {
        0 | 1 => {
            tx.execute_batch(
                "ALTER TABLE earnings_entries ADD COLUMN quick_name TEXT;
                 ALTER TABLE earnings_entries ADD COLUMN quick_unit_coins INTEGER;
                 ALTER TABLE earnings_entries ADD COLUMN quick_quantity INTEGER;",
            )?;
            activity::create_tables(&tx)?;
        }
        2..=SCHEMA_VERSION => {}
        _ => return Err(LedgerError::UnsupportedSchema),
    }
    if locked_version < 3 {
        tx.execute_batch("ALTER TABLE earnings_entries ADD COLUMN quick_role_id TEXT REFERENCES point_card_roles(id);")?;
    }
    if locked_version < 4 {
        tx.execute_batch("ALTER TABLE earnings_entries ADD COLUMN quick_preset_id TEXT;")?;
    }
    if locked_version < 5 {
        tx.execute_batch(
            "ALTER TABLE earnings_entries ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE earnings_entries ADD COLUMN split_role_ids TEXT NOT NULL DEFAULT '[]';",
        )?;
    }
    if locked_version < 6 {
        tx.execute_batch(
            "CREATE TABLE point_card_role_links (
            role_id TEXT PRIMARY KEY NOT NULL REFERENCES point_card_roles(id) ON DELETE CASCADE,
            character_id TEXT NOT NULL UNIQUE
        ) STRICT;",
        )?;
    }
    if locked_version < 7 {
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS ledger_timing (
                id INTEGER PRIMARY KEY CHECK(id=1),
                automatic INTEGER NOT NULL DEFAULT 0, billing INTEGER NOT NULL DEFAULT 1
             ) STRICT;
             INSERT OR IGNORE INTO ledger_timing(id) VALUES(1);
             CREATE TABLE IF NOT EXISTS session_modes (
                id TEXT PRIMARY KEY NOT NULL REFERENCES point_card_sessions(id) ON DELETE CASCADE,
                automatic INTEGER NOT NULL, billing INTEGER NOT NULL, last_seen INTEGER
             ) STRICT;
             CREATE TABLE IF NOT EXISTS timer_pauses (
                role_id TEXT PRIMARY KEY NOT NULL REFERENCES point_card_roles(id) ON DELETE CASCADE,
                last_seen INTEGER NOT NULL
             ) STRICT;
             CREATE TABLE IF NOT EXISTS ledger_times (
                id TEXT PRIMARY KEY NOT NULL REFERENCES earnings_entries(id) ON DELETE CASCADE,
                recorded_at INTEGER NOT NULL
             ) STRICT;",
        )?;
    }
    // 早期 v7 只记暂停角色，后期 v7 已有时间戳。保留已有暂停及其原始时间。
    if locked_version < 8 {
        let has_last_seen: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info('timer_pauses') WHERE name='last_seen')",
            [],
            |row| row.get(0),
        )?;
        if !has_last_seen {
            tx.execute_batch(
                "ALTER TABLE timer_pauses ADD COLUMN last_seen INTEGER NOT NULL DEFAULT 0;
                 UPDATE timer_pauses SET last_seen=unixepoch('now')*1000;",
            )?;
        }
        tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
    }
    tx.commit()?;
    Ok(db)
}

fn list_month(db: &Connection, month: &str) -> Result<Vec<Entry>> {
    if month_parts(month).is_none() {
        return Err(LedgerError::InvalidInput);
    }
    list_range(db, &format!("{month}-01"), &format!("{month}-31"), false)
}

const ENTRY_COLUMNS: &str = "id, occurred_on, direction, amount_coins, note, quick_name, quick_unit_coins, quick_quantity, quick_role_id, revision, split_role_ids, (SELECT recorded_at FROM ledger_times t WHERE t.id=earnings_entries.id)";

fn read_entry(row: &Row<'_>) -> rusqlite::Result<Entry> {
    let direction = match row.get::<_, String>(2)?.as_str() {
        "income" => Direction::Income,
        "expense" => Direction::Expense,
        _ => return Err(rusqlite::Error::InvalidQuery),
    };
    let quick = if let Some(name) = row.get::<_, Option<String>>(5)? {
        let split_role_ids = serde_json::from_str(&row.get::<_, String>(10)?).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                10,
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?;
        Some(QuickEntry {
            name,
            unit_coins: row.get(6)?,
            quantity: row.get(7)?,
            role_id: row.get(8)?,
            split_role_ids,
        })
    } else {
        None
    };
    Ok(Entry {
        id: row.get(0)?,
        occurred_on: row.get(1)?,
        direction,
        amount_coins: row.get(3)?,
        note: row.get(4)?,
        revision: row.get(9)?,
        recorded_at: row.get(11)?,
        quick,
    })
}

fn list_range(db: &Connection, start: &str, end: &str, quick_only: bool) -> Result<Vec<Entry>> {
    let where_clause = if quick_only {
        "WHERE occurred_on = ?1 AND quick_name IS NOT NULL ORDER BY rowid DESC"
    } else {
        "WHERE occurred_on BETWEEN ?1 AND ?2 ORDER BY occurred_on DESC, rowid DESC"
    };
    let mut statement = db.prepare(&format!(
        "SELECT {ENTRY_COLUMNS} FROM earnings_entries {where_clause}"
    ))?;
    let bounds = [start, end];
    let rows = statement.query_map(
        rusqlite::params_from_iter(&bounds[..if quick_only { 1 } else { 2 }]),
        read_entry,
    )?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

#[cfg(test)]
fn save(db: &mut Connection, entry: &Entry) -> Result<()> {
    save_with_preset(db, entry, None)
}

#[cfg(test)]
fn save_with_preset(
    db: &mut Connection,
    entry: &Entry,
    preset: Option<&activity::QuickItem>,
) -> Result<()> {
    save_checked(db, entry, preset, None)
}

fn save_checked(
    db: &mut Connection,
    entry: &Entry,
    preset: Option<&activity::QuickItem>,
    expected: Option<i64>,
) -> Result<()> {
    validate(entry)?;
    if entry.revision != 0 {
        return Err(LedgerError::InvalidInput);
    }
    if let Some(preset) = preset {
        if !entry
            .quick
            .as_ref()
            .is_some_and(|quick| preset.matches(&quick.name, quick.unit_coins))
        {
            return Err(LedgerError::InvalidInput);
        }
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if entry.quick.is_some()
        && !tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM earnings_entries WHERE id=?1)",
            [&entry.id],
            |r| r.get::<_, bool>(0),
        )?
    {
        links::check_new_roles(&tx, entry.quick.as_ref(), None)?;
    }
    if insert_entry(&tx, entry, preset.map(activity::QuickItem::id))? {
        if let Some(preset) = preset {
            activity::check_price(&tx, preset, expected)?;
            activity::upsert_item(&tx, preset)?;
        }
    }
    tx.commit()?;
    Ok(())
}

// 返回是否首次写入；重试确认原结果，不重新应用单价。
fn insert_entry(db: &Connection, entry: &Entry, preset_id: Option<&str>) -> Result<bool> {
    let quick = entry.quick.as_ref();
    let name = quick.map(|item| item.name.as_str());
    let unit_coins = quick.map(|item| item.unit_coins);
    let quantity = quick.map(|item| item.quantity);
    let role_id = quick.and_then(|item| item.role_id.as_deref());
    let split = checked_split(db, quick)?;
    let values = params![
        entry.id,
        entry.occurred_on,
        entry.direction.as_str(),
        entry.amount_coins,
        entry.note,
        name,
        unit_coins,
        quantity,
        role_id,
        preset_id,
        entry.revision,
        split,
    ];
    let inserted = db.execute(
        "INSERT INTO earnings_entries(id, occurred_on, direction, amount_coins, note, quick_name, quick_unit_coins, quick_quantity, quick_role_id, quick_preset_id, revision, split_role_ids)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12) ON CONFLICT(id) DO NOTHING",
        values,
    )?;
    if inserted == 0 {
        let matches: bool = db.query_row(
            "SELECT occurred_on = ?2 AND direction = ?3 AND amount_coins = ?4 AND note = ?5
                 AND quick_name IS ?6 AND quick_unit_coins IS ?7 AND quick_quantity IS ?8 AND quick_role_id IS ?9 AND quick_preset_id IS ?10 AND revision = ?11 AND split_role_ids = ?12
             FROM earnings_entries WHERE id = ?1",
            values,
            |row| row.get(0),
        )?;
        let recorded_at = db
            .query_row(
                "SELECT recorded_at FROM ledger_times WHERE id=?1",
                [&entry.id],
                |row| row.get::<_, i64>(0),
            )
            .optional()?;
        if !matches || recorded_at != entry.recorded_at {
            return Err(LedgerError::EntryConflict);
        }
    }
    if inserted != 0 {
        if let Some(time) = entry.recorded_at {
            db.execute(
                "INSERT INTO ledger_times VALUES(?1,?2)",
                params![entry.id, time],
            )?;
        }
    }
    Ok(inserted != 0)
}

fn checked_split(db: &Connection, quick: Option<&QuickEntry>) -> Result<String> {
    let Some(quick) = quick else {
        return Ok("[]".into());
    };
    for id in quick.role_id.iter().chain(&quick.split_role_ids) {
        let exists = db.query_row(
            "SELECT EXISTS(SELECT 1 FROM point_card_roles WHERE id = ?1)",
            [id],
            |row| row.get::<_, bool>(0),
        )?;
        if !exists {
            return Err(LedgerError::InvalidInput);
        }
    }
    serde_json::to_string(&quick.split_role_ids).map_err(|_| LedgerError::InvalidInput)
}

fn correct(db: &mut Connection, mut replacement: Entry) -> Result<Entry> {
    validate(&replacement)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let original = tx
        .query_row(
            &format!("SELECT {ENTRY_COLUMNS} FROM earnings_entries WHERE id = ?1"),
            [&replacement.id],
            read_entry,
        )
        .optional()?
        .ok_or(LedgerError::EntryConflict)?;
    replacement.recorded_at = original.recorded_at;
    if original.quick.is_some() != replacement.quick.is_some() {
        return Err(LedgerError::InvalidInput);
    }
    if original == replacement {
        return Ok(original);
    }
    let expected = replacement.revision;
    replacement.revision = expected.checked_add(1).ok_or(LedgerError::InvalidInput)?;
    if original == replacement {
        return Ok(original);
    }
    if original.revision != expected {
        return Err(LedgerError::EntryConflict);
    }
    let quick = replacement.quick.as_ref();
    links::check_new_roles(&tx, quick, original.quick.as_ref())?;
    let split = checked_split(&tx, quick)?;
    tx.execute("UPDATE earnings_entries SET occurred_on = ?2, direction = ?3, amount_coins = ?4, note = ?5,
        quick_name = ?6, quick_unit_coins = ?7, quick_quantity = ?8, quick_role_id = ?9, revision = ?10, split_role_ids = ?11 WHERE id = ?1",
        params![replacement.id, replacement.occurred_on, replacement.direction.as_str(), replacement.amount_coins,
            replacement.note, quick.map(|item| item.name.as_str()), quick.map(|item| item.unit_coins),
            quick.map(|item| item.quantity), quick.and_then(|item| item.role_id.as_deref()), replacement.revision, split])?;
    tx.commit()?;
    Ok(replacement)
}

fn remove_entry(db: &mut Connection, entry: &Entry) -> Result<()> {
    validate(entry)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let stored = tx
        .query_row(
            &format!("SELECT {ENTRY_COLUMNS} FROM earnings_entries WHERE id = ?1"),
            [&entry.id],
            read_entry,
        )
        .optional()?;
    if let Some(current) = stored {
        if &current != entry {
            return Err(LedgerError::EntryConflict);
        }
        tx.execute("DELETE FROM earnings_entries WHERE id=?1", [&entry.id])?;
    }
    tx.commit()?;
    Ok(())
}

#[tauri::command]
pub async fn remove_earnings_entry(app: AppHandle, entry: Entry) -> Result<()> {
    use_ledger(app, move |db| remove_entry(db, &entry)).await
}

#[tauri::command]
pub async fn correct_earnings_entry(app: AppHandle, replacement: Entry) -> Result<Entry> {
    use_ledger(app, move |db| {
        if replacement.quick.is_some() {
            links::attach(db)?;
        }
        correct(db, replacement)
    })
    .await
}

async fn use_ledger<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&mut Connection) -> Result<T> + Send + 'static,
) -> Result<T> {
    let directory = app
        .path()
        .app_local_data_dir()
        .map_err(|_| LedgerError::StorageUnavailable)?;
    spawn_blocking(move || {
        fs::create_dir_all(&directory).map_err(|_| LedgerError::StorageUnavailable)?;
        work(&mut open(&directory.join(FILE_NAME))?)
    })
    .await
    .map_err(|_| LedgerError::StorageUnavailable)?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountSources {
    entries: Vec<Entry>,
    cards: activity::CardMonth,
    links: Vec<links::RoleLink>,
}

#[tauri::command]
pub async fn list_account_sources(
    app: AppHandle,
    from: String,
    to: String,
) -> Result<AccountSources> {
    if !valid_day(&from) || !valid_day(&to) || from > to {
        return Err(LedgerError::InvalidInput);
    }
    use_ledger(app, move |db| {
        let tx = db.transaction()?;
        Ok(AccountSources {
            entries: list_range(&tx, &from, &to, false)?,
            cards: activity::read_cards(&tx, &from, &to)?,
            links: links::list(&tx)?,
        })
    })
    .await
}

#[tauri::command]
pub async fn list_earnings_month(app: AppHandle, month: String) -> Result<Vec<Entry>> {
    if month_parts(&month).is_none() {
        return Err(LedgerError::InvalidInput);
    }
    use_ledger(app, move |db| list_month(db, &month)).await
}

#[tauri::command]
pub async fn list_quick_entries_for_day(
    app: AppHandle,
    day: String,
    include_manual: Option<bool>,
) -> Result<Vec<Entry>> {
    if !valid_day(&day) {
        return Err(LedgerError::InvalidInput);
    }
    use_ledger(app, move |db| {
        list_range(db, &day, &day, !include_manual.unwrap_or(false))
    })
    .await
}

#[tauri::command]
pub async fn save_earnings_entry(
    app: AppHandle,
    entry: Entry,
    preset: Option<activity::QuickItem>,
    expected: Option<i64>,
) -> Result<()> {
    use_ledger(app, move |db| {
        if entry.quick.is_some() {
            links::attach(db)?;
        }
        save_checked(db, &entry, preset.as_ref(), expected)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        path::PathBuf,
        sync::atomic::{AtomicUsize, Ordering},
        time::{SystemTime, UNIX_EPOCH},
    };

    struct TestDb(PathBuf);

    impl TestDb {
        fn new() -> Self {
            static NEXT_ID: AtomicUsize = AtomicUsize::new(0);
            let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
            let stamp = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let dir = std::env::temp_dir()
                .join(format!("aye-earnings-{}-{stamp}-{id}", std::process::id()));
            fs::create_dir(&dir).unwrap();
            Self(dir.join(FILE_NAME))
        }
    }

    impl Drop for TestDb {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.0);
            let _ = fs::remove_dir(self.0.parent().unwrap());
        }
    }

    #[test]
    fn upgrades_both_v7_pause_layouts_and_can_stop_then_restart() {
        use activity::{change_cards, CardChange};

        for missing_timestamp in [true, false] {
            let file = TestDb::new();
            let mut db = open(&file.0).unwrap();
            db.execute_batch(
                "INSERT INTO point_card_roles VALUES ('one','A'),('two','B');
                 INSERT INTO timer_pauses (role_id,last_seen) VALUES ('two',1234);
                 PRAGMA user_version=7;",
            )
            .unwrap();
            let start = |id: &str| CardChange::Start {
                id: id.into(),
                role_id: "one".into(),
                occurred_on: "2026-12-21".into(),
            };
            change_cards(&mut db, &start("old"), 1000).unwrap();
            if missing_timestamp {
                db.execute_batch("ALTER TABLE timer_pauses DROP COLUMN last_seen;")
                    .unwrap();
            }
            drop(db);

            let mut db = open(&file.0).unwrap();
            let paused_at = |db: &Connection| {
                db.query_row(
                    "SELECT last_seen FROM timer_pauses WHERE role_id='two'",
                    [],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap()
            };
            let timestamp = paused_at(&db);
            assert!(timestamp > 0);
            if !missing_timestamp {
                assert_eq!(timestamp, 1234);
            }
            // 关闭自动计时时也要能下线，重试不能改写已结算的时段。
            let stop = CardChange::Stop { id: "old".into() };
            change_cards(&mut db, &stop, 601_000).unwrap();
            change_cards(&mut db, &stop, 602_000).unwrap();
            change_cards(&mut db, &start("new"), 603_000).unwrap();
            db.execute("UPDATE ledger_timing SET automatic=1", [])
                .unwrap();
            change_cards(&mut db, &CardChange::Stop { id: "new".into() }, 604_000).unwrap();
            drop(db);

            let db = open(&file.0).unwrap();
            assert_eq!(paused_at(&db), timestamp);
            let read = |sql| db.query_row(sql, [], |row| row.get::<_, i64>(0)).unwrap();
            assert_eq!(read("PRAGMA user_version"), SCHEMA_VERSION);
            assert_eq!(
                read("SELECT seconds FROM point_card_sessions WHERE id='old'"),
                600
            );
            assert_eq!(
                read("SELECT last_seen FROM timer_pauses WHERE role_id='one'"),
                604_000
            );
            assert_eq!(read("SELECT count(*) FROM point_card_sessions"), 2);
        }
    }

    fn entry(id: &str, date: &str, amount: i64) -> Entry {
        Entry {
            id: id.into(),
            occurred_on: date.into(),
            direction: Direction::Income,
            amount_coins: amount,
            note: "Synthetic".into(),
            recorded_at: None,
            revision: 0,
            quick: None,
        }
    }

    fn quick_entry(id: &str, date: &str, name: &str, unit_coins: i64) -> Entry {
        Entry {
            quick: Some(QuickEntry {
                name: name.into(),
                unit_coins,
                quantity: 1,
                role_id: None,
                split_role_ids: vec![],
            }),
            ..entry(id, date, unit_coins)
        }
    }

    #[test]
    fn roster_roles_are_created_only_with_the_first_successful_receipt_or_timer() {
        use activity::{change_cards, CardChange};
        let path = TestDb::new();
        let mut db = open(&path.0).unwrap();
        links::attach(&db).unwrap();
        for id in ["p1", "p2", "p3"] {
            let draft = serde_json::json!({"id":id,"name":"青禾","server":id});
            db.execute(
                "INSERT INTO roster.character_profiles(id,revision,saved_at,draft) VALUES (?1,1,'2026-12-14',?2)",
                params![id, draft.to_string()],
            )
            .unwrap();
        }
        let ids: Vec<_> = links::profiles(&db)
            .unwrap()
            .into_iter()
            .map(|p| p.role_id)
            .collect();
        assert!(links::list(&db).unwrap().is_empty());
        let mut split = quick_entry("split", "2026-12-14", "Gem", 101);
        split.quick.as_mut().unwrap().split_role_ids = vec![ids[0].clone(), "auto_missing".into()];
        assert_eq!(save(&mut db, &split), Err(LedgerError::ProfileUnavailable));
        assert!(links::list(&db).unwrap().is_empty());
        split.quick.as_mut().unwrap().split_role_ids = ids[..2].to_vec();
        save(&mut db, &split).unwrap();
        save(&mut db, &split).unwrap();
        assert_eq!(links::list(&db).unwrap().len(), 2);
        let timer = CardChange::Start {
            id: "start".into(),
            role_id: ids[2].clone(),
            occurred_on: "2026-12-14".into(),
        };
        change_cards(&mut db, &timer, 1000).unwrap();
        change_cards(&mut db, &timer, 2000).unwrap();
        assert_eq!(links::list(&db).unwrap().len(), 3);
        assert_eq!(
            links::profiles(&db)
                .unwrap()
                .into_iter()
                .map(|p| p.role_id)
                .collect::<Vec<_>>(),
            ids
        );
        links::unlink(&db, &ids[0], "p1").unwrap();
        assert_ne!(links::profiles(&db).unwrap()[0].role_id, ids[0]);
        let mut stale = split.clone();
        stale.id = "stale".into();
        assert_eq!(save(&mut db, &stale), Err(LedgerError::ProfileUnavailable));
        assert_eq!(list_month(&db, "2026-12"), Ok(vec![split]));
        drop(db);
        fs::remove_file(path.0.with_file_name("characters.sqlite3")).unwrap();
    }

    #[test]
    fn upgrades_v5_links_by_id_and_keeps_old_sessions_and_receipts() {
        use activity::{change_cards, CardChange};
        let path = TestDb::new();
        let db = open(&path.0).unwrap();
        db.execute_batch("DROP TABLE point_card_role_links; PRAGMA user_version=5;
            INSERT INTO point_card_roles VALUES ('r1','青禾'),('r2','旧号');
            INSERT INTO point_card_sessions VALUES ('timer','r1','2026-12-14',1000,NULL,15000,NULL);").unwrap();
        let mut old = quick_entry("split", "2026-12-14", "Gem", 101);
        old.quick.as_mut().unwrap().split_role_ids = vec!["r2".into(), "r1".into()];
        insert_entry(&db, &old, None).unwrap();
        drop(db);
        let mut db = open(&path.0).unwrap();
        assert!(links::list(&db).unwrap().is_empty());
        links::attach(&db).unwrap();
        for (id, server) in [("p1", "甲区"), ("p2", "乙区"), ("p3", "乙区")] {
            let draft = serde_json::json!({"id":id,"name":"青禾","server":server,"school":"","level":100,"metrics":[],"equipment":[],"pets":[]});
            db.execute(
                "INSERT INTO roster.character_profiles(id,revision,saved_at,draft) VALUES (?1,1,'2026-12-14',?2)",
                params![id, draft.to_string()],
            )
            .unwrap();
        }
        let link = |role: &str, profile: &str, create: bool, previous: Option<&str>, rev: u32| {
            CardChange::LinkRole {
                request: links::LinkRequest {
                    role_id: role.into(),
                    character_id: profile.into(),
                    revision: rev,
                    previous: previous.map(String::from),
                    create,
                },
            }
        };
        let first = link("r1", "p1", false, None, 1);
        change_cards(&mut db, &first, 0).unwrap();
        change_cards(&mut db, &first, 0).unwrap();
        assert_eq!(links::usage(&db).unwrap()["r1"], 2);
        let unlink = CardChange::UnlinkRole {
            role_id: "r1".into(),
            previous: "p1".into(),
        };
        assert_eq!(
            change_cards(&mut db, &unlink, 0),
            Err(LedgerError::RoleActive)
        );
        assert_eq!(
            change_cards(&mut db, &link("r2", "p1", false, None, 1), 0),
            Err(LedgerError::LinkConflict)
        );
        assert_eq!(
            change_cards(&mut db, &link("r1", "p2", false, None, 1), 0),
            Err(LedgerError::LinkConflict)
        );
        assert_eq!(
            change_cards(&mut db, &link("r1", "p2", false, Some("p1"), 1), 0),
            Err(LedgerError::RoleActive)
        );
        assert_eq!(
            change_cards(&mut db, &link("r3", "p2", true, None, 2), 0),
            Err(LedgerError::ProfileUnavailable)
        );
        db.execute_batch("CREATE TRIGGER fail_link BEFORE INSERT ON point_card_role_links BEGIN SELECT RAISE(ABORT,'test'); END;").unwrap();
        let add = link("r3", "p2", true, None, 1);
        assert!(change_cards(&mut db, &add, 0).is_err());
        db.execute_batch("DROP TRIGGER fail_link;").unwrap();
        change_cards(&mut db, &add, 0).unwrap();
        change_cards(&mut db, &add, 0).unwrap();
        change_cards(&mut db, &link("r4", "p3", true, None, 1), 0).unwrap();
        for (role, expected) in [("r3", "青禾 #2"), ("r4", "青禾 #3")] {
            let alias: String = db
                .query_row(
                    "SELECT name FROM point_card_roles WHERE id=?1",
                    [role],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(alias, expected);
        }
        // 模拟恢复不完整的档案库：保留旧计时，禁止新开计时和分账。
        db.execute_batch("DELETE FROM roster.character_profiles WHERE id='p1';")
            .unwrap();
        change_cards(&mut db, &CardChange::Stop { id: "timer".into() }, 61_000).unwrap();
        assert_eq!(
            change_cards(
                &mut db,
                &CardChange::Start {
                    id: "new".into(),
                    role_id: "r1".into(),
                    occurred_on: "2026-12-14".into()
                },
                62000
            ),
            Err(LedgerError::ProfileUnavailable)
        );
        let mut new = old.clone();
        new.id = "blocked".into();
        assert_eq!(save(&mut db, &new), Err(LedgerError::ProfileUnavailable));
        save(&mut db, &old).unwrap();
        drop(db);
        let mut db = open(&path.0).unwrap();
        links::attach(&db).unwrap();
        assert_eq!(links::list(&db).unwrap().len(), 3);
        change_cards(&mut db, &unlink, 0).unwrap();
        change_cards(&mut db, &unlink, 0).unwrap();
        assert_eq!(links::list(&db).unwrap().len(), 2);
        assert_eq!(list_month(&db, "2026-12"), Ok(vec![old]));
        assert_eq!(
            db.query_row(
                "SELECT seconds FROM point_card_sessions WHERE id='timer'",
                [],
                |row| row.get::<_, i64>(0)
            )
            .unwrap(),
            60
        );
        drop(db);
        fs::remove_file(path.0.with_file_name("characters.sqlite3")).unwrap();
    }

    #[test]
    fn corrects_one_whole_split_receipt_with_revision_and_does_not_reprice_catalog() {
        let mut db = open(Path::new(":memory:")).unwrap();
        db.execute(
            "INSERT INTO point_card_roles (id, name) VALUES ('a', 'A'), ('b', 'B')",
            [],
        )
        .unwrap();
        let item = activity::QuickItem {
            id: "preset".into(),
            name: "Gem".into(),
            unit_coins: 5,
        };
        let mut row = quick_entry("receipt", "2024-02-29", "Gem", 5);
        row.quick.as_mut().unwrap().split_role_ids = vec!["a".into(), "b".into()];
        save_with_preset(&mut db, &row, Some(&item)).unwrap();
        let mut update = row.clone();
        update.occurred_on = "2024-03-01".into();
        update.amount_coins = 7;
        update.quick.as_mut().unwrap().unit_coins = 7;
        let corrected = correct(&mut db, update.clone()).unwrap();
        assert_eq!(corrected.revision, 1);
        assert_eq!(correct(&mut db, update).unwrap(), corrected);
        assert_eq!(correct(&mut db, row), Err(LedgerError::EntryConflict));
        assert!(list_month(&db, "2024-02").unwrap().is_empty());
        assert_eq!(list_month(&db, "2024-03").unwrap(), vec![corrected.clone()]);
        assert_eq!(activity::list_items(&db).unwrap(), vec![item]);
        let mut invalid = corrected.clone();
        invalid.quick.as_mut().unwrap().split_role_ids[1] = "missing".into();
        assert_eq!(correct(&mut db, invalid), Err(LedgerError::InvalidInput));
        assert_eq!(list_month(&db, "2024-03").unwrap(), vec![corrected]);
    }

    #[test]
    fn combined_write_rolls_back_and_a_retry_does_not_reapply_a_price() {
        let mut db = open(Path::new(":memory:")).unwrap();
        let item = activity::QuickItem {
            id: "preset".into(),
            name: "Gem".into(),
            unit_coins: 40,
        };
        let row = quick_entry("new-entry", "2024-02-29", "Gem", 40);
        let mut conflict = activity::QuickItem {
            id: "other-id".into(),
            name: "Gem".into(),
            unit_coins: 80,
        };
        activity::upsert_item(&db, &conflict).unwrap();
        assert_eq!(
            save_with_preset(&mut db, &row, Some(&item)),
            Err(LedgerError::NameTaken)
        );
        assert!(list_month(&db, "2024-02").unwrap().is_empty());
        assert_eq!(activity::list_items(&db).unwrap(), vec![conflict]);
        db.execute("DELETE FROM quick_items", []).unwrap();
        save_with_preset(&mut db, &row, Some(&item)).unwrap();
        conflict = activity::QuickItem {
            id: "preset".into(),
            name: "Gem".into(),
            unit_coins: 90,
        };
        activity::upsert_item(&db, &conflict).unwrap();
        save_with_preset(&mut db, &row, Some(&item)).unwrap();
        assert_eq!(
            save_with_preset(&mut db, &row, None),
            Err(LedgerError::EntryConflict)
        );
        assert_eq!(activity::list_items(&db).unwrap(), vec![conflict]);
        assert_eq!(list_month(&db, "2024-02"), Ok(vec![row]));
    }

    #[test]
    fn stale_price_rolls_back_and_removal_checks_the_whole_receipt() {
        let mut db = open(Path::new(":memory:")).unwrap();
        let mut row = quick_entry("new-entry", "2024-02-29", "Gem", 40);
        row.recorded_at = Some(1709251200000);
        let mut item = activity::QuickItem {
            id: "preset".into(),
            name: "Gem".into(),
            unit_coins: 30,
        };
        activity::upsert_item(&db, &item).unwrap();
        item.unit_coins = 40;
        assert_eq!(
            save_checked(&mut db, &row, Some(&item), Some(15)),
            Err(LedgerError::PriceConflict)
        );
        assert!(list_month(&db, "2024-02").unwrap().is_empty());
        save_checked(&mut db, &row, Some(&item), Some(30)).unwrap();
        save_checked(&mut db, &row, Some(&item), Some(30)).unwrap();
        let mut stored = list_month(&db, "2024-02").unwrap().pop().unwrap();
        assert_eq!(stored, row);
        stored.note = "changed".into();
        assert_eq!(
            remove_entry(&mut db, &stored),
            Err(LedgerError::EntryConflict)
        );
        remove_entry(&mut db, &row).unwrap();
        remove_entry(&mut db, &row).unwrap();
        assert!(list_month(&db, "2024-02").unwrap().is_empty());
        assert_eq!(activity::list_items(&db).unwrap(), vec![item]);
    }

    #[test]
    fn quick_expense_preserves_direction_and_snapshot() {
        let path = TestDb::new();
        let mut db = open(&path.0).unwrap();
        let mut purchase = quick_entry("buy", "2026-12-20", "Gem", 42);
        purchase.direction = Direction::Expense;
        save(&mut db, &purchase).unwrap();
        save(&mut db, &purchase).unwrap();
        assert_eq!(
            list_range(&db, "2026-12-20", "2026-12-20", true).unwrap(),
            vec![purchase]
        );
    }

    #[test]
    fn daily_quick_read_excludes_other_days_and_manual_rows_even_in_large_month() {
        let mut db = open(Path::new(":memory:")).unwrap();
        let tx = db.transaction().unwrap();
        for i in 0..2500 {
            let row = quick_entry(&format!("older-{i}"), "2024-02-28", "Gem", 3);
            insert_entry(&tx, &row, None).unwrap();
        }
        let first = quick_entry("first", "2024-02-29", "Gem", 40);
        let latest = quick_entry("latest", "2024-02-29", "Stone", 50);
        insert_entry(&tx, &first, None).unwrap();
        insert_entry(&tx, &latest, None).unwrap();
        insert_entry(&tx, &entry("manual", "2024-02-29", 1), None).unwrap();
        tx.commit().unwrap();
        assert_eq!(
            list_range(&db, "2024-02-29", "2024-02-29", true),
            Ok(vec![latest, first])
        );
        assert_eq!(list_month(&db, "2024-02").unwrap().len(), 2503);
    }

    #[test]
    fn persists_reopened_records_and_selects_only_the_requested_month() {
        let path = TestDb::new();
        let mut db = open(&path.0).unwrap();
        let first = entry("first", "2024-02-01", 30);
        let latest = entry("last", "2024-02-29", 70);
        save(&mut db, &first).unwrap();
        save(&mut db, &latest).unwrap();
        save(&mut db, &entry("adjacent", "2024-03-01", 20)).unwrap();
        drop(db);
        let db = open(&path.0).unwrap();
        assert_eq!(list_month(&db, "2024-02"), Ok(vec![latest, first]));
        assert!(list_month(&db, "2024-01").unwrap().is_empty());
        assert_eq!(list_month(&db, "2024-13"), Err(LedgerError::InvalidInput));
    }

    #[test]
    fn retries_the_same_record_and_rejects_conflicting_reuse_of_id() {
        let mut db = open(Path::new(":memory:")).unwrap();
        let original = entry("test-id", "2024-02-29", MAX_COINS);
        save(&mut db, &original).unwrap();
        save(&mut db, &original).unwrap();
        let mut changed = entry("test-id", "2024-02-29", MAX_COINS);
        changed.direction = Direction::Expense;
        assert_eq!(save(&mut db, &changed), Err(LedgerError::EntryConflict));
        assert_eq!(list_month(&db, "2024-02"), Ok(vec![original]));
    }

    #[test]
    fn rejects_untrusted_invalid_fields_without_writing_a_record() {
        let mut db = open(Path::new(":memory:")).unwrap();
        let mut long_note = entry("valid-id", "2024-02-29", 1);
        long_note.note = "梦".repeat(501);
        for invalid in [
            entry("bad id", "2024-02-29", 10),
            entry("valid-id", "1900-02-29", 10),
            entry("valid-id", "2026-04-31", 10),
            entry("valid-id", "2026-04-01", 0),
            entry("valid-id", "2026-04-01", MAX_COINS + 1),
            long_note,
        ] {
            assert_eq!(save(&mut db, &invalid), Err(LedgerError::InvalidInput));
        }
        assert!(list_month(&db, "2024-02").unwrap().is_empty());
    }

    #[test]
    fn refuses_future_database_versions_without_resetting_them() {
        let path = TestDb::new();
        let db = Connection::open(&path.0).unwrap();
        db.pragma_update(None, "user_version", SCHEMA_VERSION + 1)
            .unwrap();
        assert!(matches!(open(&path.0), Err(LedgerError::UnsupportedSchema)));
        let version = db
            .pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))
            .unwrap();
        assert_eq!(version, SCHEMA_VERSION + 1);
    }

    #[test]
    fn upgrades_v1_without_rewriting_the_existing_ledger() {
        let path = TestDb::new();
        let db = Connection::open(&path.0).unwrap();
        db.execute_batch(
            "CREATE TABLE earnings_entries (id TEXT PRIMARY KEY NOT NULL, occurred_on TEXT NOT NULL,
                direction TEXT NOT NULL, amount_coins INTEGER NOT NULL, note TEXT NOT NULL) STRICT;
             CREATE INDEX earnings_by_day ON earnings_entries(occurred_on DESC, id DESC);
             INSERT INTO earnings_entries VALUES ('original', '2024-02-29', 'income', 100, 'Synthetic');
             PRAGMA user_version = 1;",
        ).unwrap();
        drop(db);
        let mut db = open(&path.0).unwrap();
        assert_eq!(
            db.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))
                .unwrap(),
            SCHEMA_VERSION
        );
        let mut quick = entry("quick", "2024-02-29", 120);
        quick.quick = Some(QuickEntry {
            name: "金刚石".into(),
            unit_coins: 40,
            quantity: 3,
            role_id: None,
            split_role_ids: vec![],
        });
        save(&mut db, &quick).unwrap();
        save(&mut db, &quick).unwrap();
        assert_eq!(
            list_month(&db, "2024-02"),
            Ok(vec![quick, entry("original", "2024-02-29", 100)])
        );
        let mut invalid = entry("quick", "2024-02-29", 120);
        invalid.quick = Some(QuickEntry {
            name: "金刚石".into(),
            unit_coins: 40,
            quantity: 4,
            role_id: None,
            split_role_ids: vec![],
        });
        assert_eq!(save(&mut db, &invalid), Err(LedgerError::InvalidInput));
        invalid.quick.as_mut().unwrap().unit_coins = 30;
        assert_eq!(save(&mut db, &invalid), Err(LedgerError::EntryConflict));
    }

    #[test]
    fn upgrades_v3_with_an_existing_quick_entry() {
        let path = TestDb::new();
        let mut db = open(&path.0).unwrap();
        let existing = quick_entry("from-v3", "2024-02-29", "Gem", 40);
        save(&mut db, &existing).unwrap();
        db.execute_batch(
            "DROP TABLE point_card_role_links;
             ALTER TABLE earnings_entries DROP COLUMN quick_preset_id;
             ALTER TABLE earnings_entries DROP COLUMN split_role_ids;
             ALTER TABLE earnings_entries DROP COLUMN revision; PRAGMA user_version = 3;",
        )
        .unwrap();
        drop(db);
        let mut upgraded = open(&path.0).unwrap();
        save(&mut upgraded, &existing).unwrap();
        assert_eq!(list_month(&upgraded, "2024-02"), Ok(vec![existing]));
    }

    #[test]
    fn upgrades_v2_quick_records_and_persists_new_role_attribution() {
        let path = TestDb::new();
        let db = Connection::open(&path.0).unwrap();
        db.execute_batch(
            "CREATE TABLE earnings_entries (id TEXT PRIMARY KEY NOT NULL, occurred_on TEXT NOT NULL,
                direction TEXT NOT NULL, amount_coins INTEGER NOT NULL, note TEXT NOT NULL,
                quick_name TEXT, quick_unit_coins INTEGER, quick_quantity INTEGER) STRICT;
             CREATE INDEX earnings_by_day ON earnings_entries(occurred_on DESC, id DESC);
             INSERT INTO earnings_entries VALUES ('z-original', '2024-02-29', 'income', 40, '', '金刚石', 40, 1);
             PRAGMA user_version = 2;",
        ).unwrap();
        activity::create_tables(&db).unwrap();
        db.execute(
            "INSERT INTO point_card_roles VALUES ('one', '角色一'), ('two', '角色二')",
            [],
        )
        .unwrap();
        drop(db);

        let mut db = open(&path.0).unwrap();
        let mut recent = entry("a-new", "2024-02-29", 120);
        recent.quick = Some(QuickEntry {
            name: "金刚石".into(),
            unit_coins: 40,
            quantity: 3,
            role_id: Some("missing".into()),
            split_role_ids: vec![],
        });
        assert_eq!(save(&mut db, &recent), Err(LedgerError::InvalidInput));
        recent.quick.as_mut().unwrap().role_id = Some("one".into());
        save(&mut db, &recent).unwrap();
        save(&mut db, &recent).unwrap();
        let rows = list_month(&db, "2024-02").unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0], recent);
        assert_eq!(rows[1].id, "z-original");
        assert_eq!(rows[1].quick.as_ref().unwrap().role_id, None);
        recent.quick.as_mut().unwrap().role_id = Some("two".into());
        assert_eq!(save(&mut db, &recent), Err(LedgerError::EntryConflict));
    }
}
