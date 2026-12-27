pub mod goals;
mod metrics;
pub mod warehouse;

use std::{collections::HashSet, fs, path::Path, time::Duration};

use rusqlite::{params, Connection, OptionalExtension, Row, TransactionBehavior};
use serde::{Deserialize, Serialize};
use tauri::{async_runtime::spawn_blocking, AppHandle, Manager};

const SCHEMA_VERSION: i64 = 4;
const MAX_CHARACTERS: i64 = 100;

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum CharacterError {
    InvalidInput,
    StorageUnavailable,
    UnsupportedSchema,
    RevisionConflict,
    CharacterReferenced,
    LimitReached,
}

impl From<rusqlite::Error> for CharacterError {
    fn from(_: rusqlite::Error) -> Self {
        Self::StorageUnavailable
    }
}

type Result<T> = std::result::Result<T, CharacterError>;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CharacterDraft {
    id: String,
    name: String,
    server: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    game_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    guild: Option<String>,
    school: String,
    level: Option<u16>,
    metrics: Vec<Metric>,
    equipment: Vec<Asset>,
    pets: Vec<Asset>,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum MetricGroup {
    Attributes,
    Training,
    PetTraining,
    SchoolSkills,
    LifeSkills,
    StorySkills,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Metric {
    group: MetricGroup,
    name: String,
    value: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Asset {
    name: String,
    details: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    slot: Option<EquipmentSlot>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    level: Option<u16>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    skills: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    portrait: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum EquipmentSlot {
    Weapon,
    Helmet,
    Armor,
    Necklace,
    Belt,
    Shoes,
    Ring,
    Earring,
    Bracelet,
    Pendant,
    JadeYin,
    JadeYang,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    draft: CharacterDraft,
    revision: u32,
    saved_at: String,
}

fn valid_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

fn label(text: &str, required: bool) -> bool {
    (!required || !text.is_empty())
        && text.trim() == text
        && text.chars().count() <= 60
        && !text.chars().any(char::is_control)
}

fn valid_asset(asset: &Asset) -> bool {
    label(&asset.name, true)
        && asset.details.chars().count() <= 1000
        && !asset.details.contains('\0')
        && asset.level.is_none_or(|level| level <= 200)
        && asset.portrait.as_ref().is_none_or(|id| valid_id(id))
        && asset.skills.len() <= 40
        && asset.skills.iter().all(|name| label(name, true))
        && asset.skills.iter().collect::<HashSet<_>>().len() == asset.skills.len()
}

fn validate(draft: &CharacterDraft) -> Result<()> {
    if !valid_id(&draft.id)
        || !label(&draft.name, true)
        || !label(&draft.server, false)
        || draft
            .guild
            .as_deref()
            .is_some_and(|guild| !label(guild, true))
        || draft.game_id.as_deref().is_some_and(|id| {
            !(1..=20).contains(&id.len())
                || id.starts_with('0')
                || !id.bytes().all(|c| c.is_ascii_digit())
        })
        || !label(&draft.school, false)
        || draft.level.is_some_and(|n| !(1..=200).contains(&n))
        || draft.metrics.len() > 150
        || draft.equipment.len() > 30
        || draft.pets.len() > 30
    {
        return Err(CharacterError::InvalidInput);
    }
    let mut metrics = HashSet::with_capacity(draft.metrics.len());
    if draft.metrics.iter().any(|metric| {
        !label(&metric.name, true)
            || metric.value > 999_999_999
            || !metrics.insert((&metric.group, metric.name.as_str()))
    }) || draft
        .equipment
        .iter()
        .chain(&draft.pets)
        .any(|asset| !valid_asset(asset))
        || draft
            .equipment
            .iter()
            .any(|asset| !asset.skills.is_empty() || asset.portrait.is_some())
        || draft.pets.iter().any(|asset| asset.slot.is_some())
    {
        return Err(CharacterError::InvalidInput);
    }
    Ok(())
}

pub(crate) fn open(path: &Path) -> Result<Connection> {
    let mut db = Connection::open(path)?;
    db.pragma_update(None, "foreign_keys", true)?;
    db.busy_timeout(Duration::from_secs(3))?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let schema: i64 = tx.pragma_query_value(None, "user_version", |row| row.get(0))?;
    match schema {
        0 => {
            tx.execute_batch(
                "CREATE TABLE character_profiles (
                id TEXT NOT NULL PRIMARY KEY,
                revision INTEGER NOT NULL CHECK (revision > 0),
                saved_at TEXT NOT NULL,
                draft TEXT NOT NULL
            );
            CREATE TABLE character_history (
                id TEXT NOT NULL,
                revision INTEGER NOT NULL CHECK (revision > 0),
                saved_at TEXT NOT NULL,
                draft TEXT NOT NULL,
                PRIMARY KEY (id, revision)
            );",
            )?;
        }
        1 | 2 | 3 | SCHEMA_VERSION => {}
        _ => return Err(CharacterError::UnsupportedSchema),
    }
    if schema < 2 {
        tx.execute_batch(
            "CREATE TABLE goals (
            id TEXT NOT NULL PRIMARY KEY,
            draft TEXT NOT NULL
        );
        CREATE TABLE goal_adjustments (
            sequence INTEGER PRIMARY KEY,
            goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
            id TEXT NOT NULL,
            payload TEXT NOT NULL,
            UNIQUE (goal_id, id)
        );",
        )?;
    }
    if schema < 3 {
        tx.execute_batch(
            "CREATE TABLE warehouse_assets (id TEXT PRIMARY KEY NOT NULL, payload TEXT) STRICT;",
        )?;
    }
    if schema < 4 {
        tx.execute_batch("ALTER TABLE character_profiles ADD COLUMN last_transfer TEXT;")?;
        tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
    }
    tx.commit()?;
    Ok(db)
}

pub(crate) fn validate_backup_profile(
    id: &str,
    revision: i64,
    saved_at: &str,
    draft: &str,
) -> bool {
    let Ok(draft) = serde_json::from_str::<CharacterDraft>(draft) else {
        return false;
    };
    draft.id == id
        && (1..=i64::from(u32::MAX)).contains(&revision)
        && !saved_at.is_empty()
        && saved_at.len() <= 40
        && validate(&draft).is_ok()
}

fn profile(row: &Row<'_>) -> rusqlite::Result<Profile> {
    let draft = serde_json::from_str(&row.get::<_, String>(2)?).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(2, rusqlite::types::Type::Text, Box::new(e))
    })?;
    Ok(Profile {
        revision: row.get(0)?,
        saved_at: row.get(1)?,
        draft,
    })
}

fn list(db: &Connection) -> Result<Vec<Profile>> {
    let mut statement = db.prepare(
        "SELECT revision, saved_at, draft FROM character_profiles ORDER BY saved_at DESC, id",
    )?;
    let rows = statement
        .query_map([], profile)?
        .collect::<rusqlite::Result<_>>()?;
    Ok(rows)
}

fn history(db: &Connection, id: &str) -> Result<Vec<Profile>> {
    let mut statement = db.prepare("SELECT revision, saved_at, draft FROM character_history WHERE id = ?1 ORDER BY revision DESC LIMIT 30")?;
    let rows = statement
        .query_map([id], profile)?
        .collect::<rusqlite::Result<_>>()?;
    Ok(rows)
}

#[cfg(test)]
fn save(db: &mut Connection, draft: CharacterDraft, expected_revision: u32) -> Result<Profile> {
    save_with_warehouse(db, draft, expected_revision, None)
}

fn save_with_warehouse(
    db: &mut Connection,
    draft: CharacterDraft,
    expected_revision: u32,
    transfers: Option<warehouse::Transfers>,
) -> Result<Profile> {
    let mut draft = draft;
    draft.guild = draft
        .guild
        .map(|guild| guild.trim().to_owned())
        .filter(|guild| !guild.is_empty());
    if let Some(raw) = draft.game_id.take() {
        let raw = raw.trim();
        if !raw.is_empty() {
            draft.game_id = Some(raw.trim_start_matches('0').to_owned());
        }
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let existing = find_profile(&tx, &draft.id)?;
    let saved = save_in_transaction(&tx, draft, expected_revision, existing, transfers)?;
    tx.commit()?;
    Ok(saved)
}

fn find_profile(db: &Connection, id: &str) -> Result<Option<Profile>> {
    Ok(db
        .query_row(
            "SELECT revision, saved_at, draft FROM character_profiles WHERE id = ?1",
            [id],
            profile,
        )
        .optional()?)
}

fn save_in_transaction(
    tx: &rusqlite::Transaction<'_>,
    draft: CharacterDraft,
    expected_revision: u32,
    existing: Option<Profile>,
    transfers: Option<warehouse::Transfers>,
) -> Result<Profile> {
    validate(&draft)?;
    let revision = expected_revision
        .checked_add(1)
        .ok_or(CharacterError::InvalidInput)?;
    let transfer = transfers
        .as_ref()
        .map(serde_json::to_string)
        .transpose()
        .map_err(|_| CharacterError::InvalidInput)?;
    match &existing {
        Some(current) => {
            if current.revision == expected_revision
                && transfers.is_none()
                && current.draft == draft
            {
                return Ok(current.clone());
            }
            if current.revision != expected_revision {
                // 两件同属性装备可生成完全相同的草稿。只有移交编号和位置也一致才是重试。
                if current.revision == revision
                    && current.draft == draft
                    && tx.query_row(
                        "SELECT last_transfer IS ?2 FROM character_profiles WHERE id=?1",
                        params![draft.id, transfer],
                        |row| row.get::<_, bool>(0),
                    )?
                {
                    return Ok(current.clone());
                }
                return Err(CharacterError::RevisionConflict);
            }
        }
        None => {
            if expected_revision != 0 {
                return Err(CharacterError::RevisionConflict);
            }
            let count = tx.query_row("SELECT COUNT(*) FROM character_profiles", [], |row| {
                row.get::<_, i64>(0)
            })?;
            if count >= MAX_CHARACTERS {
                return Err(CharacterError::LimitReached);
            }
        }
    }
    // 旧档案可原样保留超限读数，新增或改动的指标受当前目录约束。
    for row in &draft.metrics {
        if row.value > metrics::limit(&row.group, &row.name)
            && !existing
                .as_ref()
                .is_some_and(|p| p.draft.metrics.contains(row))
        {
            return Err(CharacterError::InvalidInput);
        }
    }
    if let Some(moves) = transfers {
        warehouse::transfer(tx, existing.as_ref().map(|p| &p.draft), &draft, moves)?;
    }
    let saved_at: String =
        tx.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", [], |r| {
            r.get(0)
        })?;
    let encoded = serde_json::to_string(&draft).map_err(|_| CharacterError::InvalidInput)?;
    tx.execute(
        "INSERT INTO character_profiles (id, revision, saved_at, draft, last_transfer)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (id) DO UPDATE SET revision=excluded.revision, saved_at=excluded.saved_at,
            draft=excluded.draft, last_transfer=excluded.last_transfer",
        params![draft.id, revision, saved_at, encoded, transfer],
    )?;
    tx.execute(
        "INSERT INTO character_history (id, revision, saved_at, draft) VALUES (?1, ?2, ?3, ?4)",
        params![draft.id, revision, saved_at, encoded],
    )?;
    Ok(Profile {
        draft,
        revision,
        saved_at,
    })
}

fn remove_profile(db: &mut Connection, id: &str, expected_revision: u32) -> Result<()> {
    if !valid_id(id) || expected_revision == 0 {
        return Err(CharacterError::InvalidInput);
    }
    let directory = db
        .path()
        .and_then(|p| Path::new(p).parent())
        .ok_or(CharacterError::StorageUnavailable)?;
    crate::earnings::attach_ledger(db, directory)
        .map_err(|_| CharacterError::StorageUnavailable)?;
    crate::economy::attach(db, directory).map_err(|_| CharacterError::StorageUnavailable)?;
    // 与点卡、经营归属和目标写入互斥。
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let current = find_profile(&tx, id)?.ok_or(CharacterError::RevisionConflict)?;
    if current.draft.id != id || current.revision != expected_revision {
        return Err(CharacterError::RevisionConflict);
    }
    if goals::references(&tx, id)?
        || tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM economy.account_entries WHERE payload ->> 'characterId'=?1 AND coalesce(payload ->> 'voided',0)=0) OR EXISTS(SELECT 1 FROM economy.stock WHERE owner=?1)",
            [id], |row| row.get::<_, bool>(0),
        )?
        || tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM ledger.point_card_role_links WHERE character_id=?1)",
            [id],
            |row| row.get::<_, bool>(0),
        )?
    {
        return Err(CharacterError::CharacterReferenced);
    }
    warehouse::return_all(&tx, &current.draft)?;
    tx.execute("DELETE FROM character_history WHERE id=?1", [id])?;
    tx.execute("DELETE FROM character_profiles WHERE id=?1", [id])?;
    tx.commit()?;
    Ok(())
}

async fn with_db<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&mut Connection) -> Result<T> + Send + 'static,
) -> Result<T> {
    let directory = app
        .path()
        .app_local_data_dir()
        .map_err(|_| CharacterError::StorageUnavailable)?;
    spawn_blocking(move || {
        fs::create_dir_all(&directory).map_err(|_| CharacterError::StorageUnavailable)?;
        work(&mut open(&directory.join("characters.sqlite3"))?)
    })
    .await
    .map_err(|_| CharacterError::StorageUnavailable)?
}

#[tauri::command]
pub async fn list_characters(app: AppHandle) -> Result<Vec<Profile>> {
    with_db(app, |db| list(db)).await
}

#[tauri::command]
pub async fn list_character_history(app: AppHandle, id: String) -> Result<Vec<Profile>> {
    if !valid_id(&id) {
        return Err(CharacterError::InvalidInput);
    }
    with_db(app, move |db| history(db, &id)).await
}

#[tauri::command]
pub async fn save_character(
    app: AppHandle,
    draft: CharacterDraft,
    expected_revision: u32,
    transfers: Option<warehouse::Transfers>,
) -> Result<Profile> {
    with_db(app, move |db| {
        save_with_warehouse(db, draft, expected_revision, transfers)
    })
    .await
}

#[tauri::command]
pub async fn remove_character(app: AppHandle, id: String, expected_revision: u32) -> Result<()> {
    with_db(app, move |db| remove_profile(db, &id, expected_revision)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn draft(level: Option<u16>) -> CharacterDraft {
        CharacterDraft {
            id: "one".into(),
            name: "少侠".into(),
            server: "".into(),
            game_id: None,
            guild: None,
            school: "".into(),
            level,
            metrics: Vec::new(),
            equipment: Vec::new(),
            pets: Vec::new(),
        }
    }

    #[test]
    fn legacy_readings_can_be_preserved_or_corrected_but_not_increased() {
        let mut db = open(Path::new(":memory:")).unwrap();
        let mut d = draft(None);
        d.metrics.push(Metric {
            group: MetricGroup::Training,
            name: "攻击修炼".into(),
            value: 26,
        });
        assert_eq!(
            save(&mut db, d.clone(), 0),
            Err(CharacterError::InvalidInput)
        );
        db.execute("INSERT INTO character_profiles (id, revision, saved_at, draft) VALUES ('one', 1, '2026-01-01', ?1)",[serde_json::to_string(&d).unwrap()]).unwrap();
        d.name = "新名称".into();
        save(&mut db, d.clone(), 1).unwrap();
        d.metrics[0].value = 27;
        assert_eq!(
            save(&mut db, d.clone(), 2),
            Err(CharacterError::InvalidInput)
        );
        d.metrics[0].value = 25;
        save(&mut db, d, 2).unwrap();
    }

    #[test]
    fn removed_archive_flag_is_not_a_profile_field() {
        let mut raw = serde_json::to_value(draft(Some(99))).unwrap();
        assert!(raw.get("archived").is_none());
        raw["archived"] = serde_json::json!(true);
        assert!(serde_json::from_value::<CharacterDraft>(raw).is_err());
    }

    #[test]
    fn direct_removal_checks_references_and_revision_after_reopen() {
        let dir = std::env::temp_dir().join(format!("aye-roster-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("characters.sqlite3");
        let remove = |rev| remove_profile(&mut open(&path).unwrap(), "one", rev);
        let mut db = open(&path).unwrap();
        let mut role = save(&mut db, draft(None), 0).unwrap().draft;
        assert_eq!(remove(0), Err(CharacterError::InvalidInput));
        role.guild = Some("帮".repeat(61));
        assert_eq!(
            save(&mut db, role.clone(), 1),
            Err(CharacterError::InvalidInput)
        );
        role.guild = Some(" 云间 ".into());
        role.pets
            .push(serde_json::from_str(r#"{"name":"归岚","details":"成长：1.202"}"#).unwrap());
        save(&mut db, role, 1).unwrap();
        drop(db);
        let db = open(&path).unwrap();
        let versions = history(&db, "one").unwrap();
        assert_eq!(versions[1].draft.guild, None);
        assert_eq!(versions[0].draft.guild.as_deref(), Some("云间"));
        assert_eq!(remove(1), Err(CharacterError::RevisionConflict));
        db.execute("INSERT INTO goals VALUES ('g', ?1)", [r#"{"kind":"manual","id":"g","name":"Goal","memberIds":["one"],"unit":"a","targetHundredths":100}"#]).unwrap();
        assert_eq!(remove(2), Err(CharacterError::CharacterReferenced));
        db.execute("DELETE FROM goals", []).unwrap();
        let economy_path = dir.join("economy.sqlite3");
        let economy = crate::economy::open(&economy_path).unwrap();
        economy
            .execute(
                "INSERT INTO account_entries VALUES('one','2026-12-01',?1)",
                [r#"{"characterId":"one"}"#],
            )
            .unwrap();
        assert_eq!(remove(2), Err(CharacterError::CharacterReferenced));
        economy.execute("DELETE FROM account_entries", []).unwrap();
        drop(economy);
        let ledger_path = dir.join("earnings.sqlite3");
        let ledger = Connection::open(&ledger_path).unwrap();
        ledger.execute_batch("INSERT INTO point_card_roles VALUES ('r','R'); INSERT INTO point_card_role_links VALUES ('r','one');").unwrap();
        assert_eq!(remove(2), Err(CharacterError::CharacterReferenced));
        ledger
            .execute("DELETE FROM point_card_role_links", [])
            .unwrap();
        ledger.pragma_update(None, "user_version", 999).unwrap();
        assert_eq!(remove(2), Err(CharacterError::StorageUnavailable));
        ledger.pragma_update(None, "user_version", 6).unwrap();
        db.execute_batch("CREATE TRIGGER fail_delete BEFORE DELETE ON character_profiles BEGIN SELECT RAISE(ABORT, 'test'); END;").unwrap();
        assert_eq!(remove(2), Err(CharacterError::StorageUnavailable));
        assert_eq!(history(&db, "one").unwrap(), versions);
        let stock_count = || {
            db.query_row("SELECT count(*) FROM warehouse_assets", [], |r| {
                r.get::<_, i64>(0)
            })
            .unwrap()
        };
        assert_eq!(stock_count(), 0);
        db.execute_batch("DROP TRIGGER fail_delete").unwrap();
        remove(2).unwrap();
        assert_eq!(stock_count(), 1);
        assert!(list(&db).unwrap().is_empty());
        assert!(history(&db, "one").unwrap().is_empty());
        drop(db);
        drop(ledger);
        fs::remove_file(path).unwrap();
        fs::remove_file(ledger_path).unwrap();
        fs::remove_file(economy_path).unwrap();
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn game_id_is_optional_and_stays_a_decimal_string() {
        let mut db = open(Path::new(":memory:")).unwrap();
        let mut role = draft(Some(100));
        role.game_id = Some(" 0012345678901234567890 ".into());
        let saved = save(&mut db, role, 0).unwrap();
        assert_eq!(saved.draft.game_id.as_deref(), Some("12345678901234567890"));
        for invalid in ["000", "1e8", "123456789012345678901"] {
            let mut role = saved.draft.clone();
            role.game_id = Some(invalid.into());
            assert_eq!(save(&mut db, role, 1), Err(CharacterError::InvalidInput));
        }
    }

    #[test]
    fn edits_write_history_atomically_and_retry_or_conflict_at_the_correct_revision() {
        let mut db = open(Path::new(":memory:")).unwrap();
        let first = save(&mut db, draft(None), 0).unwrap();
        let second = save(&mut db, draft(Some(175)), 1).unwrap();
        assert_eq!(save(&mut db, draft(Some(175)), 1).unwrap(), second);
        assert_eq!(
            save(&mut db, draft(Some(174)), 1),
            Err(CharacterError::RevisionConflict)
        );
        assert_eq!(
            save(&mut db, draft(Some(0)), 2),
            Err(CharacterError::InvalidInput)
        );
        db.execute_batch("CREATE TRIGGER fail_history BEFORE INSERT ON character_history BEGIN SELECT RAISE(ABORT, 'test'); END;").unwrap();
        assert_eq!(
            save(&mut db, draft(Some(176)), 2),
            Err(CharacterError::StorageUnavailable)
        );
        assert_eq!(list(&db).unwrap(), [second.clone()]);
        assert_eq!(history(&db, "one").unwrap(), [second, first]);
    }

    #[test]
    fn structured_assets_are_versioned_without_rewriting_untyped_history() {
        let mut db = open(Path::new(":memory:")).unwrap();
        let mut initial = draft(Some(175));
        initial
            .equipment
            .push(serde_json::from_str(r#"{"name":"旧装备","details":"旧备注"}"#).unwrap());
        save(&mut db, initial.clone(), 0).unwrap();
        let mut upgraded = initial.clone();
        upgraded.equipment[0].slot = Some(EquipmentSlot::Ring);
        upgraded.equipment[0].level = Some(100);
        let mut pet: Asset = serde_json::from_str(
            r#"{"name":"召唤兽","details":"","level":180,"skills":["连击"],"portrait":"pet-2001"}"#,
        )
        .unwrap();
        upgraded.pets.push(pet.clone());
        save(&mut db, upgraded.clone(), 1).unwrap();
        let versions = history(&db, "one").unwrap();
        assert_eq!(versions[0].draft, upgraded);
        assert_eq!(versions[1].draft, initial);
        pet.skills.push("连击".into());
        upgraded.pets[0] = pet;
        assert_eq!(
            save(&mut db, upgraded, 2),
            Err(CharacterError::InvalidInput)
        );
    }

    #[test]
    fn empty_level_does_not_become_zero_and_duplicate_metrics_are_rejected() {
        let mut db = open(Path::new(":memory:")).unwrap();
        let mut form = draft(None);
        for _ in 0..2 {
            form.metrics.push(Metric {
                group: MetricGroup::Training,
                name: "抗法".into(),
                value: 0,
            });
        }
        assert_eq!(save(&mut db, form, 0), Err(CharacterError::InvalidInput));
        assert!(list(&db).unwrap().is_empty());
        let stored = save(&mut db, draft(None), 0).unwrap();
        assert_eq!(stored.draft.level, None);
    }
}
