use std::collections::HashSet;

use rusqlite::{Connection, TransactionBehavior};
use serde::Deserialize;
use tauri::AppHandle;

use super::{find, GoalDraft, GoalMetric};
use crate::characters::{
    find_profile, metrics::accepts_skill, save_in_transaction, with_db, CharacterDraft,
    CharacterError, Metric, MetricGroup, Profile, Result,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GrowthUpdate {
    character_id: String,
    expected_revision: u32,
    changes: Vec<Change>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Change {
    metric: Option<GoalMetric>,
    value: u32,
}

fn tracks(goal: &GoalDraft, id: &str, field: &Option<GoalMetric>) -> bool {
    match goal {
        GoalDraft::Character {
            member_ids, metric, ..
        } => metric == field && member_ids.iter().any(|member| member == id),
        GoalDraft::Combo { items, .. } => items
            .iter()
            .any(|item| item.character_id == id && &item.metric == field),
        GoalDraft::Manual { .. } => false,
    }
}

fn apply_change(draft: &mut CharacterDraft, change: &Change) -> Result<()> {
    let value = change.value;
    let Some(field) = &change.metric else {
        if !(1..=200).contains(&value) {
            return Err(CharacterError::InvalidInput);
        }
        draft.level = Some(value as u16);
        return Ok(());
    };
    let row = draft
        .metrics
        .iter_mut()
        .find(|row| row.group == field.group && row.name == field.name);
    if field.group == MetricGroup::SchoolSkills
        && !accepts_skill(&draft.school, &field.name, row.is_some())
    {
        return Err(CharacterError::InvalidInput);
    }
    if let Some(row) = row {
        row.value = value;
    } else {
        draft.metrics.push(Metric {
            group: field.group.clone(),
            name: field.name.clone(),
            value,
        });
    }
    Ok(())
}

fn update(db: &mut Connection, goal_id: &str, updates: Vec<GrowthUpdate>) -> Result<Vec<Profile>> {
    if !(1..=100).contains(&updates.len()) {
        return Err(CharacterError::InvalidInput);
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let goal = find(&tx, goal_id)?;
    let mut members = HashSet::new();
    let mut saved = Vec::with_capacity(updates.len());
    for update in &updates {
        let id = &update.character_id;
        if !members.insert(id)
            || update.expected_revision == 0
            || !(1..=150).contains(&update.changes.len())
        {
            return Err(CharacterError::InvalidInput);
        }
        let current = find_profile(&tx, id)?.ok_or(CharacterError::RevisionConflict)?;
        let mut draft = current.draft.clone();
        let mut fields = HashSet::new();
        for change in &update.changes {
            if !fields.insert(&change.metric) || !tracks(&goal, id, &change.metric) {
                return Err(CharacterError::InvalidInput);
            }
            apply_change(&mut draft, change)?;
        }
        saved.push(save_in_transaction(
            &tx,
            draft,
            update.expected_revision,
            Some(current),
            None,
        )?);
    }
    tx.commit()?;
    Ok(saved)
}

#[tauri::command]
pub async fn update_goal_progress(
    app: AppHandle,
    lease: String,
    goal_id: String,
    updates: Vec<GrowthUpdate>,
) -> Result<Vec<Profile>> {
    with_db(app, lease, move |db| update(db, &goal_id, updates)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::characters::{history, open, save};
    use serde_json::{from_value, json};
    use std::path::Path;

    fn fixture() -> Connection {
        let mut db = open(Path::new(":memory:")).unwrap();
        for id in ["a", "b"] {
            let draft = from_value(
                json!({"id":id,"name":"清溪","server":id,"school":"方寸山","level":109,
                "metrics":[],"pets":[],"equipment":[]}),
            )
            .unwrap();
            save(&mut db, draft, 0).unwrap();
        }
        let combo = from_value(
            json!({"kind":"combo","id":"team","name":"队伍","memberIds":["a","b"],"items":[
            {"characterId":"a","metric":null,"target":110},
            {"characterId":"a","metric":{"group":"training","name":"攻击修炼"},"target":10},
            {"characterId":"b","metric":null,"target":115}]}),
        )
        .unwrap();
        super::super::create(&mut db, combo).unwrap();
        db
    }
    fn level(id: &str, value: u32) -> GrowthUpdate {
        GrowthUpdate {
            character_id: id.into(),
            expected_revision: 1,
            changes: vec![Change {
                metric: None,
                value,
            }],
        }
    }

    #[test]
    fn saves_each_member_once_and_replays_without_an_extra_version() {
        let mut db = fixture();
        for _ in 0..2 {
            let mut a = level("a", 120);
            a.changes.push(Change {
                metric: Some(GoalMetric {
                    group: MetricGroup::Training,
                    name: "攻击修炼".into(),
                }),
                value: 0,
            });
            let saved = update(&mut db, "team", vec![a, level("b", 114)]).unwrap();
            assert_eq!(saved[0].draft.metrics[0].value, 0);
            assert_eq!(saved[0].draft.level, Some(120));
            assert_eq!(saved[1].draft.level, Some(114));
            assert_eq!(history(&db, "a").unwrap().len(), 2);
            assert_eq!(history(&db, "b").unwrap().len(), 2);
        }
    }

    #[test]
    fn creation_edits_and_imports_enforce_the_same_target_limits() {
        let mut db = fixture();
        let metric = json!({"group":"training", "name":"攻击修炼"});
        for value in [
            json!({"kind":"character","id":"solo","name":"修炼","target":26,"metric":metric,"memberIds":["a"]}),
            json!({"kind":"combo","id":"combo","name":"组合","memberIds":["a"],"items":[
                {"characterId":"a","metric":null,"target":120},
                {"characterId":"a","metric":metric,"target":26}]}),
        ] {
            let draft: GoalDraft = from_value(value).unwrap();
            let id = draft.identity().0;
            assert!(matches!(
                super::super::create(&mut db, draft.clone()),
                Err(CharacterError::InvalidInput)
            ));
            let payload = serde_json::to_string(&draft).unwrap();
            assert_eq!(super::super::validate_backup_goal(id, &payload), None);
            let mut allowed = draft.clone();
            match &mut allowed {
                GoalDraft::Character { target, .. } => *target = 25,
                GoalDraft::Combo { items, .. } => items[1].target = 25,
                _ => unreachable!(),
            }
            super::super::create(&mut db, allowed.clone()).unwrap();
            assert!(matches!(
                super::super::edit(&mut db, draft, allowed),
                Err(CharacterError::InvalidInput)
            ));
        }
    }

    #[test]
    fn over_limit_change_rolls_back_the_whole_team() {
        let mut db = fixture();
        let mut a = level("a", 26);
        a.changes[0].metric = Some(GoalMetric {
            group: MetricGroup::Training,
            name: "攻击修炼".into(),
        });
        assert_eq!(
            update(&mut db, "team", vec![level("b", 115), a]),
            Err(CharacterError::InvalidInput)
        );
        assert_eq!(find_profile(&db, "b").unwrap().unwrap().revision, 1);
        assert_eq!(history(&db, "b").unwrap().len(), 1);
    }

    #[test]
    fn late_conflicts_and_invalid_changes_roll_back_profiles_and_history() {
        let mut db = fixture();
        update(&mut db, "team", vec![level("b", 113)]).unwrap();
        assert_eq!(
            update(&mut db, "team", vec![level("a", 120), level("b", 114)]),
            Err(CharacterError::RevisionConflict)
        );
        let mut duplicate = level("a", 120);
        duplicate.changes.push(Change {
            metric: None,
            value: 110,
        });
        let mut unrelated = level("b", 115);
        unrelated.changes[0].metric = Some(GoalMetric {
            group: MetricGroup::Training,
            name: "攻击修炼".into(),
        });
        for invalid in [
            vec![duplicate],
            vec![level("a", 110), level("a", 110)],
            vec![level("a", 110), unrelated],
            vec![level("a", 201)],
        ] {
            assert_eq!(
                update(&mut db, "team", invalid),
                Err(CharacterError::InvalidInput)
            );
        }
        assert_eq!(history(&db, "a").unwrap().len(), 1);
        assert_eq!(
            find_profile(&db, "a").unwrap().unwrap().draft.level,
            Some(109)
        );
    }

    #[test]
    fn single_goal_rejects_unrelated_members_stale_revisions_and_inapplicable_skills() {
        let mut db = fixture();
        let goal = from_value(json!({"kind":"character","id":"solo","name":"等级","target":115,"metric":null,"memberIds":["a"]})).unwrap();
        super::super::create(&mut db, goal).unwrap();
        assert_eq!(
            update(&mut db, "solo", vec![level("b", 115)]),
            Err(CharacterError::InvalidInput)
        );
        update(&mut db, "solo", vec![level("a", 115)]).unwrap();
        assert_eq!(
            update(&mut db, "solo", vec![level("a", 116)]),
            Err(CharacterError::RevisionConflict)
        );
        assert!(!accepts_skill("方寸山", "无双一击", true));
        assert!(accepts_skill("大唐官府", "无双一击", false));
        assert!(!accepts_skill("", "无双一击", false));
    }
}
