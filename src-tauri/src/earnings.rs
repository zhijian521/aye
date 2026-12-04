pub mod activity;
pub mod backup;

use std::{fs, path::Path, time::Duration};

use rusqlite::{params, Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use tauri::{async_runtime::spawn_blocking, AppHandle, Manager};

const FILE_NAME: &str = "earnings.sqlite3";
const SCHEMA_VERSION: i64 = 4;
const MAX_COINS: i64 = 9_007_199_254_740_991;

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Entry {
    id: String,
    occurred_on: String,
    direction: Direction,
    amount_coins: i64,
    note: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    quick: Option<QuickEntry>,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct QuickEntry {
    name: String,
    unit_coins: i64,
    quantity: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    role_id: Option<String>,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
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
    RoleActive,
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

fn month_parts(value: &str) -> Option<(u16, u16)> {
    if value.len() != 7 || value.as_bytes()[4] != b'-' {
        return None;
    }
    let year = digits(value.get(..4)?)?;
    let month = digits(value.get(5..)?)?;
    (year != 0 && (1..=12).contains(&month)).then_some((year, month))
}

fn valid_day(value: &str) -> bool {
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

fn valid_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn valid_name(name: &str) -> bool {
    !name.is_empty() && name.trim() == name && name.chars().count() <= 60 && !name.contains('\0')
}

fn validate(entry: &Entry) -> Result<()> {
    if !valid_id(&entry.id)
        || !valid_day(&entry.occurred_on)
        || !(1..=MAX_COINS).contains(&entry.amount_coins)
        || entry.note.chars().count() > 500
        || entry.note.contains('\0')
    {
        return Err(LedgerError::InvalidInput);
    }
    if let Some(quick) = &entry.quick {
        if entry.direction != Direction::Income
            || !valid_name(&quick.name)
            || quick.role_id.as_deref().is_some_and(|id| !valid_id(id))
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
        0..=3 => {}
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
    if locked_version < SCHEMA_VERSION {
        tx.execute_batch("ALTER TABLE earnings_entries ADD COLUMN quick_preset_id TEXT;")?;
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

fn list_range(db: &Connection, start: &str, end: &str, quick_only: bool) -> Result<Vec<Entry>> {
    let sql = if quick_only {
        "SELECT id, occurred_on, direction, amount_coins, note, quick_name, quick_unit_coins, quick_quantity, quick_role_id
         FROM earnings_entries
         WHERE occurred_on = ?1 AND quick_name IS NOT NULL ORDER BY rowid DESC"
    } else {
        "SELECT id, occurred_on, direction, amount_coins, note, quick_name, quick_unit_coins, quick_quantity, quick_role_id
         FROM earnings_entries
         WHERE occurred_on BETWEEN ?1 AND ?2 ORDER BY occurred_on DESC, rowid DESC"
    };
    let mut statement = db.prepare(sql)?;
    let bounds = [start, end];
    let rows = statement.query_map(
        rusqlite::params_from_iter(&bounds[..if quick_only { 1 } else { 2 }]),
        |row| {
            let direction = match row.get::<_, String>(2)?.as_str() {
                "income" => Direction::Income,
                "expense" => Direction::Expense,
                _ => return Err(rusqlite::Error::InvalidQuery),
            };
            let quick = if let Some(name) = row.get::<_, Option<String>>(5)? {
                Some(QuickEntry {
                    name,
                    unit_coins: row.get(6)?,
                    quantity: row.get(7)?,
                    role_id: row.get(8)?,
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
                quick,
            })
        },
    )?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

#[cfg(test)]
fn save(db: &mut Connection, entry: &Entry) -> Result<()> {
    save_with_preset(db, entry, None)
}

fn save_with_preset(
    db: &mut Connection,
    entry: &Entry,
    preset: Option<&activity::QuickItem>,
) -> Result<()> {
    validate(entry)?;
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
    if insert_entry(&tx, entry, preset.map(activity::QuickItem::id))? {
        if let Some(preset) = preset {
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
    if let Some(role_id) = role_id {
        let exists = db.query_row(
            "SELECT EXISTS(SELECT 1 FROM point_card_roles WHERE id = ?1)",
            [role_id],
            |row| row.get::<_, bool>(0),
        )?;
        if !exists {
            return Err(LedgerError::InvalidInput);
        }
    }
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
    ];
    let inserted = db.execute(
        "INSERT INTO earnings_entries(id, occurred_on, direction, amount_coins, note, quick_name, quick_unit_coins, quick_quantity, quick_role_id, quick_preset_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) ON CONFLICT(id) DO NOTHING",
        values,
    )?;
    if inserted == 0 {
        let matches: bool = db.query_row(
            "SELECT occurred_on = ?2 AND direction = ?3 AND amount_coins = ?4 AND note = ?5
                 AND quick_name IS ?6 AND quick_unit_coins IS ?7 AND quick_quantity IS ?8 AND quick_role_id IS ?9 AND quick_preset_id IS ?10
             FROM earnings_entries WHERE id = ?1",
            values,
            |row| row.get(0),
        )?;
        if !matches {
            return Err(LedgerError::EntryConflict);
        }
    }
    Ok(inserted != 0)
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

#[tauri::command]
pub async fn list_earnings_month(app: AppHandle, month: String) -> Result<Vec<Entry>> {
    if month_parts(&month).is_none() {
        return Err(LedgerError::InvalidInput);
    }
    use_ledger(app, move |db| list_month(db, &month)).await
}

#[tauri::command]
pub async fn list_quick_entries_for_day(app: AppHandle, day: String) -> Result<Vec<Entry>> {
    if !valid_day(&day) {
        return Err(LedgerError::InvalidInput);
    }
    use_ledger(app, move |db| list_range(db, &day, &day, true)).await
}

#[tauri::command]
pub async fn save_earnings_entry(
    app: AppHandle,
    entry: Entry,
    preset: Option<activity::QuickItem>,
) -> Result<()> {
    use_ledger(app, move |db| save_with_preset(db, &entry, preset.as_ref())).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        path::PathBuf,
        time::{SystemTime, UNIX_EPOCH},
    };

    struct TestDb(PathBuf);

    impl TestDb {
        fn new() -> Self {
            let stamp = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let dir =
                std::env::temp_dir().join(format!("aye-earnings-{}-{stamp}", std::process::id()));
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

    fn entry(id: &str, date: &str, amount: i64) -> Entry {
        Entry {
            id: id.into(),
            occurred_on: date.into(),
            direction: Direction::Income,
            amount_coins: amount,
            note: "Synthetic".into(),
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
            }),
            ..entry(id, date, unit_coins)
        }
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
            "ALTER TABLE earnings_entries DROP COLUMN quick_preset_id; PRAGMA user_version = 3;",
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
