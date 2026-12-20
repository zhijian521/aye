pub mod growth;

use std::collections::HashSet;

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use tauri::AppHandle;

use super::{label, valid_id, with_db, CharacterError, MetricGroup, Result};

const MAX_HUNDREDTHS: i64 = 99_999_999_999;
const MAX_GOALS: i64 = 100;
const MAX_ADJUSTMENTS: usize = 200;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ManualCategory {
    Money,
    Gear,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum GoalDraft {
    Manual {
        id: String,
        name: String,
        member_ids: Vec<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        category: Option<ManualCategory>,
        unit: String,
        target_hundredths: i64,
    },
    Character {
        id: String,
        name: String,
        member_ids: Vec<String>,
        target: u32,
        metric: Option<GoalMetric>,
    },
    Combo {
        id: String,
        name: String,
        member_ids: Vec<String>,
        items: Vec<ComboGoalItem>,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ComboGoalItem {
    character_id: String,
    target: u32,
    metric: Option<GoalMetric>,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GoalMetric {
    group: MetricGroup,
    name: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Adjustment {
    id: String,
    delta_hundredths: i64,
    note: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    occurred_on: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoalRecord {
    draft: GoalDraft,
    progress_hundredths: i64,
    adjustments: Vec<Adjustment>,
}

impl GoalDraft {
    fn identity(&self) -> (&str, &str, &[String]) {
        match self {
            Self::Manual {
                id,
                name,
                member_ids,
                ..
            }
            | Self::Character {
                id,
                name,
                member_ids,
                ..
            }
            | Self::Combo {
                id,
                name,
                member_ids,
                ..
            } => (id, name, member_ids),
        }
    }

    fn validate(&self) -> Result<()> {
        let (id, name, members) = self.identity();
        if !valid_id(id)
            || !label(name, true)
            || members.len() > 100
            || members.iter().any(|id| !valid_id(id))
            || members.iter().collect::<HashSet<_>>().len() != members.len()
        {
            return Err(CharacterError::InvalidInput);
        }
        let valid = match self {
            Self::Manual {
                category,
                unit,
                target_hundredths,
                ..
            } => {
                let unit_valid = match category {
                    Some(ManualCategory::Gear) => unit == "件",
                    Some(ManualCategory::Money) => matches!(unit.as_str(), "元" | "万"),
                    None => label(unit, true),
                };
                unit_valid && (1..=MAX_HUNDREDTHS).contains(target_hundredths)
            }
            Self::Character { target, metric, .. } => {
                !members.is_empty() && valid_target(*target, metric.as_ref())
            }
            Self::Combo { items, .. } => {
                let mut keys = HashSet::new();
                (2..=150).contains(&items.len())
                    && items.iter().all(|item| {
                        members.contains(&item.character_id)
                            && valid_target(item.target, item.metric.as_ref())
                            && keys.insert((&item.character_id, item.metric.as_ref()))
                    })
                    && members
                        .iter()
                        .all(|id| items.iter().any(|item| &item.character_id == id))
            }
        };
        if !valid {
            return Err(CharacterError::InvalidInput);
        }
        Ok(())
    }
}

pub(super) fn references(db: &Connection, id: &str) -> Result<bool> {
    let mut statement = db.prepare("SELECT draft FROM goals")?;
    let mut rows = statement.query([])?;
    while let Some(row) = rows.next()? {
        let goal: GoalDraft = serde_json::from_str(&row.get::<_, String>(0)?)
            .map_err(|_| CharacterError::StorageUnavailable)?;
        goal.validate()
            .map_err(|_| CharacterError::StorageUnavailable)?;
        if goal.identity().2.iter().any(|member| member == id) {
            return Ok(true);
        }
    }
    Ok(false)
}

fn valid_target(target: u32, metric: Option<&GoalMetric>) -> bool {
    match metric {
        Some(metric) => label(&metric.name, true) && (1..=999_999_999).contains(&target),
        None => (1..=200).contains(&target),
    }
}

pub(crate) fn validate_backup_goal(id: &str, draft: &str) -> Option<bool> {
    let draft: GoalDraft = serde_json::from_str(draft).ok()?;
    (draft.identity().0 == id && draft.validate().is_ok())
        .then_some(matches!(draft, GoalDraft::Manual { .. }))
}

pub(crate) fn validate_backup_adjustment(id: &str, payload: &str) -> bool {
    let Ok(adjustment) = serde_json::from_str::<Adjustment>(payload) else {
        return false;
    };
    adjustment.id == id && valid_adjustment(&adjustment)
}

fn valid_adjustment(adjustment: &Adjustment) -> bool {
    valid_id(&adjustment.id)
        && adjustment.delta_hundredths != 0
        && (-MAX_HUNDREDTHS..=MAX_HUNDREDTHS).contains(&adjustment.delta_hundredths)
        && adjustment
            .occurred_on
            .as_deref()
            .is_none_or(crate::earnings::valid_day)
        && adjustment.note.chars().count() <= 250
        && !adjustment.note.contains('\0')
}

fn encode(value: &impl Serialize) -> Result<String> {
    serde_json::to_string(value).map_err(|_| CharacterError::InvalidInput)
}

fn decode<T: DeserializeOwned>(value: String) -> Result<T> {
    serde_json::from_str(&value).map_err(|_| CharacterError::StorageUnavailable)
}

fn load(db: &Connection, draft: GoalDraft) -> Result<GoalRecord> {
    let mut query = db.prepare(
        "SELECT payload FROM goal_adjustments WHERE goal_id = ?1 ORDER BY sequence DESC",
    )?;
    let adjustments = query
        .query_map([draft.identity().0], |row| row.get(0))?
        .map(|row| decode(row?))
        .collect::<Result<Vec<Adjustment>>>()?;
    let progress_hundredths = adjustments.iter().map(|row| row.delta_hundredths).sum();
    Ok(GoalRecord {
        draft,
        adjustments,
        progress_hundredths,
    })
}

fn find(db: &Connection, id: &str) -> Result<GoalDraft> {
    let encoded = db
        .query_row("SELECT draft FROM goals WHERE id = ?1", [id], |row| {
            row.get(0)
        })
        .optional()?;
    decode(encoded.ok_or(CharacterError::InvalidInput)?)
}

fn list(db: &Connection) -> Result<Vec<GoalRecord>> {
    let mut query = db.prepare("SELECT draft FROM goals ORDER BY rowid DESC")?;
    let rows = query.query_map([], |row| row.get(0))?;
    rows.map(|row| load(db, decode(row?)?)).collect()
}

fn create(db: &mut Connection, draft: GoalDraft) -> Result<GoalRecord> {
    draft.validate()?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let (id, _, members) = draft.identity();
    let previous: Option<String> = tx
        .query_row("SELECT draft FROM goals WHERE id = ?1", [id], |row| {
            row.get(0)
        })
        .optional()?;
    let payload = encode(&draft)?;
    if let Some(previous) = previous {
        return if previous == payload {
            load(&tx, draft)
        } else {
            Err(CharacterError::RevisionConflict)
        };
    }
    validate_targets(&draft, None)?;
    let count = tx.query_row("SELECT COUNT(*) FROM goals", [], |row| row.get::<_, i64>(0))?;
    if count >= MAX_GOALS {
        return Err(CharacterError::LimitReached);
    }
    validate_new_members(&tx, members, &[])?;
    tx.execute(
        "INSERT INTO goals (id, draft) VALUES (?1, ?2)",
        params![id, payload],
    )?;
    tx.commit()?;
    Ok(GoalRecord {
        draft,
        progress_hundredths: 0,
        adjustments: Vec::new(),
    })
}

fn validate_targets(draft: &GoalDraft, previous: Option<&GoalDraft>) -> Result<()> {
    let exceeds = |metric: &Option<GoalMetric>, target: u32| {
        metric
            .as_ref()
            .is_some_and(|m| target > super::metrics::limit(&m.group, &m.name))
    };
    if match &draft {
        GoalDraft::Character { metric, target, .. } => {
            exceeds(metric, *target)
                && !matches!(previous, Some(GoalDraft::Character { metric: old, target: old_target, .. }) if old == metric && old_target == target)
        }
        GoalDraft::Combo { items, .. } => {
            items.iter().any(|item| exceeds(&item.metric, item.target)
                && !matches!(previous, Some(GoalDraft::Combo { items: old, .. }) if old.contains(item)))
        }
        GoalDraft::Manual { .. } => false,
    } {
        return Err(CharacterError::InvalidInput);
    }
    Ok(())
}

fn validate_new_members(db: &Connection, members: &[String], previous: &[String]) -> Result<()> {
    for member in members.iter().filter(|member| !previous.contains(member)) {
        if super::find_profile(db, member)?.is_none() {
            return Err(CharacterError::InvalidInput);
        }
    }
    Ok(())
}

fn edit(db: &mut Connection, draft: GoalDraft, previous: GoalDraft) -> Result<GoalRecord> {
    draft.validate()?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let (id, _, members) = draft.identity();
    let current = find(&tx, id)?;
    if current == draft {
        return load(&tx, current);
    }
    if current != previous {
        return Err(CharacterError::RevisionConflict);
    }
    let compatible = match (&current, &draft) {
        (
            GoalDraft::Manual { unit, category, .. },
            GoalDraft::Manual {
                unit: next,
                category: next_category,
                ..
            },
        ) => unit == next && category == next_category,
        (GoalDraft::Combo { .. }, GoalDraft::Combo { .. })
        | (GoalDraft::Character { .. }, GoalDraft::Character { .. }) => true,
        _ => false,
    };
    if !compatible {
        return Err(CharacterError::InvalidInput);
    }
    validate_targets(&draft, Some(&current))?;
    validate_new_members(&tx, members, current.identity().2)?;
    tx.execute(
        "UPDATE goals SET draft = ?2 WHERE id = ?1",
        params![id, encode(&draft)?],
    )?;
    let record = load(&tx, draft)?;
    tx.commit()?;
    Ok(record)
}

fn adjust(db: &mut Connection, goal_id: &str, adjustment: Adjustment) -> Result<GoalRecord> {
    if !valid_id(goal_id) || !valid_adjustment(&adjustment) {
        return Err(CharacterError::InvalidInput);
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let mut record = load(&tx, find(&tx, goal_id)?)?;
    if !matches!(record.draft, GoalDraft::Manual { .. }) {
        return Err(CharacterError::InvalidInput);
    }
    if let Some(previous) = record
        .adjustments
        .iter()
        .find(|row| row.id == adjustment.id)
    {
        return if previous == &adjustment {
            Ok(record)
        } else {
            Err(CharacterError::RevisionConflict)
        };
    }
    if record.adjustments.len() >= MAX_ADJUSTMENTS {
        return Err(CharacterError::LimitReached);
    }
    tx.execute(
        "INSERT INTO goal_adjustments (goal_id, id, payload) VALUES (?1, ?2, ?3)",
        params![goal_id, adjustment.id, encode(&adjustment)?],
    )?;
    tx.commit()?;
    record.progress_hundredths += adjustment.delta_hundredths;
    record.adjustments.insert(0, adjustment);
    Ok(record)
}

fn remove_adjustment(
    db: &mut Connection,
    goal_id: &str,
    adjustment_id: &str,
) -> Result<GoalRecord> {
    if !valid_id(goal_id) || !valid_id(adjustment_id) {
        return Err(CharacterError::InvalidInput);
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let draft = find(&tx, goal_id)?;
    if !matches!(draft, GoalDraft::Manual { .. }) {
        return Err(CharacterError::InvalidInput);
    }
    tx.execute(
        "DELETE FROM goal_adjustments WHERE goal_id = ?1 AND id = ?2",
        params![goal_id, adjustment_id],
    )?;
    let record = load(&tx, draft)?;
    tx.commit()?;
    Ok(record)
}

#[tauri::command]
pub async fn list_goals(app: AppHandle) -> Result<Vec<GoalRecord>> {
    with_db(app, |db| list(db)).await
}

#[tauri::command]
pub async fn create_goal(app: AppHandle, draft: GoalDraft) -> Result<GoalRecord> {
    with_db(app, move |db| create(db, draft)).await
}

#[tauri::command]
pub async fn edit_goal(
    app: AppHandle,
    draft: GoalDraft,
    previous: GoalDraft,
) -> Result<GoalRecord> {
    with_db(app, move |db| edit(db, draft, previous)).await
}

#[tauri::command]
pub async fn adjust_goal(
    app: AppHandle,
    goal_id: String,
    adjustment: Adjustment,
) -> Result<GoalRecord> {
    with_db(app, move |db| adjust(db, &goal_id, adjustment)).await
}

#[tauri::command]
pub async fn remove_goal_adjustment(
    app: AppHandle,
    goal_id: String,
    adjustment_id: String,
) -> Result<GoalRecord> {
    with_db(app, move |db| {
        remove_adjustment(db, &goal_id, &adjustment_id)
    })
    .await
}

#[tauri::command]
pub async fn remove_goal(app: AppHandle, id: String) -> Result<()> {
    if !valid_id(&id) {
        return Err(CharacterError::InvalidInput);
    }
    with_db(app, move |db| {
        db.execute("DELETE FROM goals WHERE id = ?1", [&id])?;
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn editing_preserves_adjustments_and_rejects_stale_requests() {
        let mut db = super::super::open(Path::new(":memory:")).unwrap();
        let goal = |name: &str, unit: &str, target_hundredths| GoalDraft::Manual {
            id: "fund".into(),
            name: name.into(),
            member_ids: vec![],
            category: Some(ManualCategory::Money),
            unit: unit.into(),
            target_hundredths,
        };
        let before = goal("存钱", "万", 1000);
        create(&mut db, before.clone()).unwrap();
        let row = Adjustment {
            id: "first".into(),
            delta_hundredths: 450,
            note: "记录".into(),
            occurred_on: None,
        };
        adjust(&mut db, "fund", row.clone()).unwrap();
        let after = goal("坐骑基金", "万", 900);
        for _ in 0..2 {
            let record = edit(&mut db, after.clone(), before.clone()).unwrap();
            assert_eq!(record.progress_hundredths, 450);
            assert_eq!(record.adjustments, vec![row.clone()]);
            assert_eq!(record.draft, after);
        }
        assert!(matches!(
            edit(&mut db, goal("旧编辑", "万", 700), before),
            Err(CharacterError::RevisionConflict)
        ));
        assert!(matches!(
            edit(&mut db, goal("坐骑基金", "元", 900), after.clone()),
            Err(CharacterError::InvalidInput)
        ));
        assert_eq!(find(&db, "fund").unwrap(), after);
    }

    #[test]
    fn adjustment_retries_are_idempotent_and_removal_recomputes_signed_totals() {
        let mut db = super::super::open(Path::new(":memory:")).unwrap();
        let draft = GoalDraft::Manual {
            id: "goal".into(),
            name: "目标".into(),
            member_ids: vec![],
            category: Some(ManualCategory::Gear),
            unit: "件".into(),
            target_hundredths: 300,
        };
        assert_eq!(
            create(&mut db, draft.clone()).unwrap().progress_hundredths,
            0
        );
        let first = Adjustment {
            id: "a".into(),
            delta_hundredths: 105,
            occurred_on: Some("2026-12-14".into()),
            note: "".into(),
        };
        let second = Adjustment {
            id: "b".into(),
            delta_hundredths: -220,
            occurred_on: Some("2026-12-14".into()),
            note: "".into(),
        };
        assert_eq!(
            adjust(&mut db, "goal", first.clone())
                .unwrap()
                .progress_hundredths,
            105
        );
        assert_eq!(
            adjust(&mut db, "goal", second).unwrap().progress_hundredths,
            -115
        );
        assert_eq!(
            adjust(&mut db, "goal", first).unwrap().progress_hundredths,
            -115
        );
        assert_eq!(create(&mut db, draft).unwrap().progress_hundredths, -115);
        assert_eq!(
            remove_adjustment(&mut db, "goal", "a")
                .unwrap()
                .progress_hundredths,
            -220
        );
        db.execute("DELETE FROM goals WHERE id = 'goal'", [])
            .unwrap();
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM goal_adjustments", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }

    #[test]
    fn money_goals_preserve_dated_logs_and_read_legacy_payloads() {
        let mut db = super::super::open(Path::new(":memory:")).unwrap();
        let legacy = r#"{"kind":"manual","id":"old","name":"旧目标","memberIds":[],"unit":"件","targetHundredths":100}"#;
        assert_eq!(validate_backup_goal("old", legacy), Some(true));
        assert!(validate_backup_adjustment(
            "a",
            r#"{"id":"a","deltaHundredths":100,"note":""}"#
        ));
        let mut draft = serde_json::json!({"kind":"manual", "category":"money", "id":"save", "name":"存钱", "memberIds":[], "unit":"件", "targetHundredths":300});
        assert_eq!(validate_backup_goal("save", &draft.to_string()), None);
        draft["unit"] = "万".into();
        create(&mut db, serde_json::from_value(draft).unwrap()).unwrap();
        let mut row = Adjustment {
            id: "a".into(),
            occurred_on: Some("2026-02-29".into()),
            note: "入账".into(),
            delta_hundredths: 320,
        };
        assert!(!validate_backup_adjustment("a", &encode(&row).unwrap()));
        assert!(adjust(&mut db, "save", row.clone()).is_err());
        row.occurred_on = Some("2026-02-28".into());
        adjust(&mut db, "save", row.clone()).unwrap();
        assert_eq!(list(&db).unwrap()[0].adjustments, vec![row]);
    }

    #[test]
    fn combo_persists_distinct_items_and_rejects_duplicate_tracking() {
        let mut db = super::super::open(Path::new(":memory:")).unwrap();
        let character = serde_json::from_value(serde_json::json!({
            "id": "member", "name": "角色", "server": "", "school": "", "level": 100,
            "metrics": [], "equipment": [], "pets": [],
        }))
        .unwrap();
        super::super::save(&mut db, character, 0).unwrap();
        let level = ComboGoalItem {
            character_id: "member".into(),
            target: 110,
            metric: None,
        };
        let make = |items| GoalDraft::Combo {
            id: "combo".into(),
            name: "组合目标".into(),
            member_ids: vec!["member".into()],
            items,
        };
        assert!(matches!(
            create(&mut db, make(vec![level.clone(), level.clone()])),
            Err(CharacterError::InvalidInput)
        ));
        let distinct = make(vec![
            level,
            ComboGoalItem {
                character_id: "member".into(),
                target: 10,
                metric: Some(GoalMetric {
                    group: MetricGroup::SchoolSkills,
                    name: "技能".into(),
                }),
            },
        ]);
        assert_eq!(create(&mut db, distinct.clone()).unwrap().draft, distinct);
        assert_eq!(list(&db).unwrap()[0].draft, distinct);
    }

    #[test]
    fn invalid_or_missing_character_members_are_rejected() {
        let mut db = super::super::open(Path::new(":memory:")).unwrap();
        let invalid = GoalDraft::Character {
            id: "goal".into(),
            name: "等级".into(),
            member_ids: vec!["missing".into()],
            target: 100,
            metric: None,
        };
        assert!(matches!(
            create(&mut db, invalid),
            Err(CharacterError::InvalidInput)
        ));
        assert!(list(&db).unwrap().is_empty());
    }
}
