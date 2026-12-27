use std::collections::{HashMap, HashSet};

use rusqlite::{Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use super::{
    activity, insert_entry, links, list_range, use_ledger, valid_id, validate, Entry, LedgerError,
    Result,
};

const BACKUP_FORMAT: &str = "aye-earnings";
const BACKUP_VERSION: u32 = 4;
const MAX_BACKUP_BYTES: usize = 16 * 1024 * 1024;
const FIRST_DAY: &str = "0001-01-01";
const LAST_DAY: &str = "9999-12-31";

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Backup {
    format: String,
    version: u32,
    pub(crate) entries: Vec<Entry>,
    quick_presets: HashMap<String, String>,
    pub(crate) quick_items: Vec<activity::QuickItem>,
    pub(crate) point_cards: activity::CardMonth,
    role_links: Vec<links::RoleLink>,
}

impl Backup {
    fn validate(&self) -> Result<()> {
        if self.format != BACKUP_FORMAT || self.version != BACKUP_VERSION {
            return Err(LedgerError::InvalidBackup);
        }
        let roles = self.point_cards.validate()?;
        if self
            .role_links
            .iter()
            .any(|link| !roles.contains(link.role_id.as_str()) || !valid_id(&link.character_id))
        {
            return Err(LedgerError::InvalidBackup);
        }
        let mut items = HashSet::new();
        if self
            .quick_items
            .iter()
            .any(|item| !item.valid() || !items.insert(item.id()))
        {
            return Err(LedgerError::InvalidBackup);
        }
        let mut receipts = 0;
        for entry in &self.entries {
            validate(entry).map_err(as_backup_error)?;
            if let Some(preset) = self.quick_presets.get(&entry.id) {
                if entry.quick.is_none() || !valid_id(preset) {
                    return Err(LedgerError::InvalidBackup);
                }
                receipts += 1;
            }
            if let Some(quick) = &entry.quick {
                if quick
                    .role_id
                    .iter()
                    .chain(&quick.split_role_ids)
                    .any(|id| !roles.contains(id.as_str()))
                {
                    return Err(LedgerError::InvalidBackup);
                }
            }
        }
        if receipts != self.quick_presets.len() {
            return Err(LedgerError::InvalidBackup);
        }
        Ok(())
    }
}

fn export(db: &mut Connection) -> Result<String> {
    let tx = db.transaction()?;
    let backup = snapshot(&tx)?;
    let text = serde_json::to_string(&backup).map_err(|_| LedgerError::StorageUnavailable)?;
    if text.len() > MAX_BACKUP_BYTES {
        return Err(LedgerError::BackupTooLarge);
    }
    Ok(text)
}

pub(crate) fn snapshot(tx: &Connection) -> Result<Backup> {
    let mut presets = tx.prepare(
        "SELECT id, quick_preset_id FROM earnings_entries WHERE quick_preset_id IS NOT NULL",
    )?;
    let quick_presets = presets
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    let mut entries = list_range(tx, FIRST_DAY, LAST_DAY, false)?;
    // 恢复时按从早到晚插入，保留同一天流水的展示次序。
    entries.reverse();
    let point_cards = activity::read_cards(tx, FIRST_DAY, LAST_DAY)?;
    // 日期索引查询不得让范围外的损坏行从备份和清空预览里静默消失。
    let complete: bool = tx.query_row(
        "SELECT (SELECT COUNT(*) FROM earnings_entries)=?1 AND (SELECT COUNT(*) FROM point_card_sessions)=?2",
        [entries.len(), point_cards.session_count()], |r| r.get(0))?;
    if !complete {
        return Err(LedgerError::InvalidBackup);
    }
    let backup = Backup {
        format: BACKUP_FORMAT.into(),
        version: BACKUP_VERSION,
        entries,
        quick_presets,
        quick_items: activity::list_items(tx)?,
        point_cards,
        role_links: links::list(tx)?,
    };
    backup.validate()?;
    Ok(backup)
}

fn restore(db: &mut Connection, text: &str) -> Result<()> {
    if text.len() > MAX_BACKUP_BYTES {
        return Err(LedgerError::BackupTooLarge);
    }
    let backup: Backup = serde_json::from_str(text).map_err(|_| LedgerError::InvalidBackup)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    replace(&tx, backup)?;
    tx.commit()?;
    Ok(())
}

pub(crate) fn clear_records(tx: &rusqlite::Transaction<'_>) -> rusqlite::Result<()> {
    tx.execute_batch(
        "DELETE FROM earnings_entries; DELETE FROM point_card_sessions;
        DELETE FROM point_card_roles; DELETE FROM quick_items; UPDATE ledger_timing SET automatic=0;",
    )
}

pub(crate) fn replace(tx: &rusqlite::Transaction<'_>, backup: Backup) -> Result<()> {
    backup.validate()?;
    clear_records(tx)?;
    activity::restore_cards(tx, backup.point_cards)?;
    for link in backup.role_links {
        tx.execute(
            "INSERT INTO point_card_role_links(role_id,character_id) VALUES (?1,?2)",
            [&link.role_id, &link.character_id],
        )
        .map_err(|e| {
            if e.sqlite_error_code() == Some(rusqlite::ErrorCode::ConstraintViolation) {
                LedgerError::InvalidBackup
            } else {
                e.into()
            }
        })?;
    }
    for item in &backup.quick_items {
        activity::upsert_item(tx, item).map_err(as_backup_error)?;
    }
    for entry in &backup.entries {
        let preset = backup.quick_presets.get(&entry.id).map(String::as_str);
        if !insert_entry(tx, entry, preset).map_err(as_backup_error)? {
            return Err(LedgerError::InvalidBackup);
        }
    }
    Ok(())
}

fn as_backup_error(error: LedgerError) -> LedgerError {
    match error {
        LedgerError::InvalidInput | LedgerError::EntryConflict | LedgerError::NameTaken => {
            LedgerError::InvalidBackup
        }
        other => other,
    }
}

#[tauri::command]
pub async fn export_earnings_backup(app: AppHandle, lease: String) -> Result<String> {
    use_ledger(app, lease, export).await
}

#[tauri::command]
pub async fn restore_earnings_backup(app: AppHandle, lease: String, backup: String) -> Result<()> {
    use_ledger(app, lease, move |db| restore(db, &backup)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};
    use std::path::Path;

    fn fixture() -> Value {
        json!({
            "format": "aye-earnings", "version": 4, "roleLinks": [],
            "entries": [
                { "id": "manual", "occurredOn": "2024-02-29", "direction": "expense", "amountCoins": 15, "note": "demo" },
                { "id": "quick", "occurredOn": "2024-02-29", "direction": "income", "amountCoins": 100, "note": "",
                    "quick": { "name": "Gem", "quantity": 2, "unitCoins": 50, "roleId": "role" } }
            ],
            "quickPresets": { "quick": "preset" },
            "quickItems": [{ "id": "preset", "name": "Gem", "unitCoins": 80 }],
            "pointCards": {
                "unitCoins": 15000,
                "roles": [{ "id": "role", "name": "Synthetic" }],
                "sessions": [
                    { "id": "active", "roleId": "role", "occurredOn": "2024-03-01", "startedAt": 1709251200000i64,
                      "seconds": null, "unitCoins": 15000, "costCoins": null },
                    { "id": "backfill", "roleId": "role", "occurredOn": "2024-02-29", "startedAt": null,
                      "seconds": 600, "unitCoins": 15000, "costCoins": 15000 }
                ]
            }
        })
    }

    #[test]
    fn backup_v4_keeps_times_and_closes_automatic_sessions_at_last_seen() {
        let mut db = super::super::open(Path::new(":memory:")).unwrap();
        let mut data = fixture();
        data["entries"][0]["recordedAt"] = json!(1709251200000i64);
        data["pointCards"]["billingPaused"] = json!(true);
        let active = &mut data["pointCards"]["sessions"][0];
        active["automatic"] = json!(true);
        active["unbilled"] = json!(true);
        active["lastSeen"] = json!(1709251800000i64);
        data["version"] = json!(3);
        assert_eq!(
            restore(&mut db, &data.to_string()),
            Err(LedgerError::InvalidBackup)
        );
        data["version"] = json!(4);
        restore(&mut db, &data.to_string()).unwrap();
        let exported: Value = serde_json::from_str(&export(&mut db).unwrap()).unwrap();
        assert_eq!(exported["version"], 4);
        assert_eq!(exported["pointCards"]["sessions"][0]["seconds"], 600);
        assert_eq!(exported["pointCards"]["sessions"][0]["costCoins"], 0);
        assert_eq!(exported["entries"][0]["recordedAt"], 1709251200000i64);
        assert!(!activity::automatic(&db).unwrap());
    }

    #[test]
    fn export_rejects_missing_days_invalid_amounts_and_unknown_split_roles() {
        let mut db = super::super::open(Path::new(":memory:")).unwrap();
        for update in [
            "UPDATE earnings_entries SET occurred_on='' WHERE id='manual'",
            "UPDATE point_card_sessions SET occurred_on='wrong' WHERE id='backfill'",
            "UPDATE earnings_entries SET amount_coins=10 WHERE id='quick'",
            r#"UPDATE earnings_entries SET quick_role_id=NULL,split_role_ids='["role","missing"]' WHERE id='quick'"#,
        ] {
            restore(&mut db, &fixture().to_string()).unwrap();
            db.execute(update, []).unwrap();
            assert_eq!(export(&mut db), Err(LedgerError::InvalidBackup));
        }
    }

    #[test]
    fn missing_or_null_links_are_rejected() {
        let mut db = super::super::open(Path::new(":memory:")).unwrap();
        let mut data = fixture();
        data.as_object_mut().unwrap().remove("roleLinks");
        assert_eq!(
            restore(&mut db, &data.to_string()),
            Err(LedgerError::InvalidBackup)
        );
        data["roleLinks"] = Value::Null;
        assert_eq!(
            restore(&mut db, &data.to_string()),
            Err(LedgerError::InvalidBackup)
        );
    }

    #[test]
    fn link_backup_preserves_external_profiles_and_rejects_invalid_links_or_versions() {
        let mut db = super::super::open(Path::new(":memory:")).unwrap();
        let mut data = fixture();
        data["roleLinks"] = json!([{"roleId":"role","characterId":"external"}]);
        restore(&mut db, &data.to_string()).unwrap();
        let before = export(&mut db).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&before).unwrap(), data);
        for invalid in [
            Value::Null,
            json!([{"roleId":"missing","characterId":"external"}]),
            json!([{"roleId":"role","characterId":"external"},{"roleId":"role","characterId":"other"}]),
        ] {
            let mut bad = data.clone();
            bad["roleLinks"] = invalid;
            assert_eq!(
                restore(&mut db, &bad.to_string()),
                Err(LedgerError::InvalidBackup)
            );
            assert_eq!(export(&mut db).unwrap(), before);
        }
        for version in [1, 2, 3] {
            let mut old = fixture();
            old["version"] = json!(version);
            assert_eq!(
                restore(&mut db, &old.to_string()),
                Err(LedgerError::InvalidBackup)
            );
            assert_eq!(export(&mut db).unwrap(), before);
        }
        restore(&mut db, &fixture().to_string()).unwrap();
        assert!(links::list(&db).unwrap().is_empty());
    }

    #[test]
    fn round_trips_revised_split_receipt_without_losing_roles() {
        let mut db = super::super::open(Path::new(":memory:")).unwrap();
        let mut snapshot = fixture();
        snapshot["entries"][1]["revision"] = json!(1);
        snapshot["entries"][1]["quick"]
            .as_object_mut()
            .unwrap()
            .remove("roleId");
        snapshot["entries"][1]["quick"]["splitRoleIds"] = json!(["role", "other"]);
        snapshot["pointCards"]["roles"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id":"other","name":"Other"}));
        restore(&mut db, &snapshot.to_string()).unwrap();
        let payload: Value = serde_json::from_str(&export(&mut db).unwrap()).unwrap();
        assert_eq!(payload["version"], BACKUP_VERSION);
        assert_eq!(
            payload["entries"][1]["quick"]["splitRoleIds"],
            json!(["role", "other"])
        );
        assert_eq!(payload["entries"][1]["revision"], 1);
    }

    #[test]
    fn round_trip_keeps_snapshots_active_timer_and_write_receipt() {
        let mut source = super::super::open(Path::new(":memory:")).unwrap();
        let mut target = super::super::open(Path::new(":memory:")).unwrap();
        restore(&mut source, &fixture().to_string()).unwrap();
        let backup = export(&mut source).unwrap();
        restore(&mut target, &backup).unwrap();
        let copy: Value = serde_json::from_str(&export(&mut target).unwrap()).unwrap();
        assert_eq!(copy, fixture());
        let combined: Entry = serde_json::from_value(copy["entries"][1].clone()).unwrap();
        let preset = activity::QuickItem {
            id: "preset".into(),
            name: "Gem".into(),
            unit_coins: 50,
        };
        super::super::save_with_preset(&mut target, &combined, Some(&preset)).unwrap();
        assert_eq!(activity::list_items(&target).unwrap()[0].unit_coins, 80);
    }

    #[test]
    fn damaged_foreign_and_oversized_backups_leave_current_data_unchanged() {
        let mut db = super::super::open(Path::new(":memory:")).unwrap();
        restore(&mut db, &fixture().to_string()).unwrap();
        for (path, value) in [
            ("/version", json!(999)),
            ("/entries/1/quick/roleId", json!("missing")),
            ("/entries/1/amountCoins", json!(987)),
            ("/pointCards/sessions/1/costCoins", json!(2)),
            ("/quickPresets", json!({ "unmatched": "preset" })),
        ] {
            let mut invalid = fixture();
            *invalid.pointer_mut(path).unwrap() = value;
            assert_eq!(
                restore(&mut db, &invalid.to_string()),
                Err(LedgerError::InvalidBackup)
            );
            assert_eq!(
                serde_json::from_str::<Value>(&export(&mut db).unwrap()).unwrap(),
                fixture()
            );
        }
        assert_eq!(
            restore(&mut db, &"x".repeat(MAX_BACKUP_BYTES + 1)),
            Err(LedgerError::BackupTooLarge)
        );
        assert_eq!(restore(&mut db, "{}"), Err(LedgerError::InvalidBackup));
    }
}
