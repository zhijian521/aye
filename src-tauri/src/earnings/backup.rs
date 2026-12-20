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
struct Backup {
    format: String,
    version: u32,
    entries: Vec<Entry>,
    quick_presets: HashMap<String, String>,
    quick_items: Vec<activity::QuickItem>,
    point_cards: activity::CardMonth,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    role_links: Option<Vec<links::RoleLink>>,
}

fn export(db: &mut Connection) -> Result<String> {
    let tx = db.transaction()?;
    let mut presets = tx.prepare(
        "SELECT id, quick_preset_id FROM earnings_entries WHERE quick_preset_id IS NOT NULL",
    )?;
    let quick_presets = presets
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    let mut entries = list_range(&tx, FIRST_DAY, LAST_DAY, false)?;
    // 恢复时按从早到晚插入，保留同一天流水的展示次序。
    entries.reverse();
    let role_links = links::list(&tx)?;
    let point_cards = activity::read_cards(&tx, FIRST_DAY, LAST_DAY)?;
    let backup = Backup {
        format: BACKUP_FORMAT.into(),
        version: if point_cards.needs_v4() || entries.iter().any(|e| e.recorded_at.is_some()) {
            BACKUP_VERSION
        } else if !role_links.is_empty() {
            3
        } else if entries.iter().any(|entry| {
            entry.revision > 0
                || entry
                    .quick
                    .as_ref()
                    .is_some_and(|quick| !quick.split_role_ids.is_empty())
        }) {
            2
        } else {
            1
        },
        entries,
        quick_presets,
        quick_items: activity::list_items(&tx)?,
        point_cards,
        role_links: (!role_links.is_empty()).then_some(role_links),
    };
    let text = serde_json::to_string(&backup).map_err(|_| LedgerError::StorageUnavailable)?;
    if text.len() > MAX_BACKUP_BYTES {
        return Err(LedgerError::BackupTooLarge);
    }
    Ok(text)
}

fn restore(db: &mut Connection, text: &str) -> Result<()> {
    if text.len() > MAX_BACKUP_BYTES {
        return Err(LedgerError::BackupTooLarge);
    }
    let mut backup: Backup = serde_json::from_str(text).map_err(|_| LedgerError::InvalidBackup)?;
    if backup.format != BACKUP_FORMAT
        || !(1..=BACKUP_VERSION).contains(&backup.version)
        || (backup.version < 4
            && ((backup.version == 3) != backup.role_links.is_some()
                || backup.point_cards.needs_v4()
                || backup.entries.iter().any(|e| e.recorded_at.is_some())))
    {
        return Err(LedgerError::InvalidBackup);
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    tx.execute_batch(
        "DELETE FROM earnings_entries; DELETE FROM point_card_sessions;
        DELETE FROM point_card_roles; DELETE FROM quick_items;",
    )?;
    activity::restore_cards(&tx, backup.point_cards)?;
    for link in backup.role_links.unwrap_or_default() {
        if !valid_id(&link.role_id) || !valid_id(&link.character_id) {
            return Err(LedgerError::InvalidBackup);
        }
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
    let mut item_ids = HashSet::new();
    for item in &backup.quick_items {
        if !item_ids.insert(item.id()) {
            return Err(LedgerError::InvalidBackup);
        }
        activity::upsert_item(&tx, item).map_err(as_backup_error)?;
    }
    for entry in &backup.entries {
        validate(entry).map_err(as_backup_error)?;
        let preset = backup.quick_presets.remove(&entry.id);
        if preset
            .as_deref()
            .is_some_and(|id| !valid_id(id) || entry.quick.is_none())
            || !insert_entry(&tx, entry, preset.as_deref()).map_err(as_backup_error)?
        {
            return Err(LedgerError::InvalidBackup);
        }
    }
    if !backup.quick_presets.is_empty() {
        return Err(LedgerError::InvalidBackup);
    }
    tx.commit()?;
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
pub async fn export_earnings_backup(app: AppHandle) -> Result<String> {
    use_ledger(app, export).await
}

#[tauri::command]
pub async fn restore_earnings_backup(app: AppHandle, backup: String) -> Result<()> {
    use_ledger(app, move |db| restore(db, &backup)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};
    use std::path::Path;

    fn fixture() -> Value {
        json!({
            "format": "aye-earnings", "version": 1,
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
    fn link_backup_preserves_missing_external_profiles_rejects_invalid_links_and_resets_on_v1() {
        let mut db = super::super::open(Path::new(":memory:")).unwrap();
        let mut data = fixture();
        data["version"] = json!(3);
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
        restore(&mut db, &fixture().to_string()).unwrap();
        assert!(links::list(&db).unwrap().is_empty());
    }

    #[test]
    fn round_trips_revised_split_receipt_without_losing_roles() {
        let mut db = super::super::open(Path::new(":memory:")).unwrap();
        let mut snapshot = fixture();
        snapshot["version"] = json!(2);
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
        assert_eq!(payload["version"], 2);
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
