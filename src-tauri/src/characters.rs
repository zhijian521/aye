pub mod goals;

use std::{collections::HashSet, fs, path::Path, time::Duration};

use rusqlite::{params, Connection, OptionalExtension, Row, TransactionBehavior};
use serde::{Deserialize, Serialize};
use tauri::{async_runtime::spawn_blocking, AppHandle, Manager};

const SCHEMA_VERSION: i64 = 2;
const MAX_CHARACTERS: i64 = 100;

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum CharacterError {
    InvalidInput,
    StorageUnavailable,
    UnsupportedSchema,
    RevisionConflict,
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
    school: String,
    level: Option<u16>,
    metrics: Vec<Metric>,
    equipment: Vec<Asset>,
    pets: Vec<Asset>,
    archived: bool,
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

fn validate(draft: &CharacterDraft) -> Result<()> {
    if !valid_id(&draft.id)
        || !label(&draft.name, true)
        || !label(&draft.server, false)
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
    }) || draft.equipment.iter().chain(&draft.pets).any(|asset| {
        !label(&asset.name, true)
            || asset.details.chars().count() > 1000
            || asset.details.contains('\0')
            || asset.level.is_some_and(|level| level > 200)
            || asset.portrait.as_ref().is_some_and(|id| !valid_id(id))
            || asset.skills.len() > 40
            || asset.skills.iter().any(|name| !label(name, true))
            || asset.skills.iter().collect::<HashSet<_>>().len() != asset.skills.len()
    }) || draft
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
        1 | SCHEMA_VERSION => {}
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

fn save(db: &mut Connection, draft: CharacterDraft, expected_revision: u32) -> Result<Profile> {
    validate(&draft)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let existing = tx
        .query_row(
            "SELECT revision, saved_at, draft FROM character_profiles WHERE id = ?1",
            [&draft.id],
            profile,
        )
        .optional()?;
    let revision = expected_revision
        .checked_add(1)
        .ok_or(CharacterError::InvalidInput)?;
    match existing {
        Some(current) => {
            if (current.revision == expected_revision || current.revision == revision)
                && current.draft == draft
            {
                return Ok(current);
            }
            if current.revision != expected_revision {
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
    let saved_at: String =
        tx.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", [], |r| {
            r.get(0)
        })?;
    let encoded = serde_json::to_string(&draft).map_err(|_| CharacterError::InvalidInput)?;
    tx.execute("INSERT INTO character_profiles (id, revision, saved_at, draft) VALUES (?1, ?2, ?3, ?4)
        ON CONFLICT (id) DO UPDATE SET revision = excluded.revision, saved_at = excluded.saved_at, draft = excluded.draft",
        params![draft.id, revision, saved_at, encoded])?;
    tx.execute(
        "INSERT INTO character_history (id, revision, saved_at, draft) VALUES (?1, ?2, ?3, ?4)",
        params![draft.id, revision, saved_at, encoded],
    )?;
    tx.commit()?;
    Ok(Profile {
        draft,
        revision,
        saved_at,
    })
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
) -> Result<Profile> {
    with_db(app, move |db| save(db, draft, expected_revision)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn draft(level: Option<u16>) -> CharacterDraft {
        CharacterDraft {
            id: "one".into(),
            name: "少侠".into(),
            server: "".into(),
            school: "".into(),
            level,
            metrics: Vec::new(),
            equipment: Vec::new(),
            pets: Vec::new(),
            archived: false,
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
