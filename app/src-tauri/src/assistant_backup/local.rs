//! 将访客资料复制到已验证的空账号空间。只返回数量和预览校验值。
use super::*;
use sha2::{Digest, Sha256};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    characters: usize,
    history: usize,
    items: usize,
    roles: usize,
    stock: usize,
    goals: usize,
    earnings: usize,
    sessions: usize,
    presets: usize,
    prices: usize,
    warehouse: usize,
    accounts: usize,
    active: bool,
    token: String,
}

pub(super) fn empty(db: &Connection) -> Result<bool> {
    Ok(db.query_row(
        "SELECT NOT EXISTS (
            SELECT 1 FROM character_profiles UNION ALL SELECT 1 FROM character_history
            UNION ALL SELECT 1 FROM goals UNION ALL SELECT 1 FROM goal_adjustments
            UNION ALL SELECT 1 FROM warehouse_assets UNION ALL SELECT 1 FROM economy.stock
            UNION ALL SELECT 1 FROM economy.stock_changes UNION ALL SELECT 1 FROM economy.account_entries
            UNION ALL SELECT 1 FROM economy.market_items UNION ALL SELECT 1 FROM economy.price_points
            UNION ALL SELECT 1 FROM ledger.earnings_entries UNION ALL SELECT 1 FROM ledger.quick_items
            UNION ALL SELECT 1 FROM ledger.point_card_roles UNION ALL SELECT 1 FROM ledger.point_card_sessions
            UNION ALL SELECT 1 FROM ledger.ledger_timing WHERE billing != 1 OR automatic != 0
            UNION ALL SELECT 1 FROM ledger.point_card_settings WHERE unit_coins != ?1
        )", [earnings::activity::DEFAULT_CARD_PRICE], |row|row.get(0)
    )?)
}

fn transfer(root: &Path, target: &Path, expected: Option<&str>) -> Result<Option<Preview>> {
    if !["characters.sqlite3", "earnings.sqlite3", "economy.sqlite3"]
        .iter()
        .any(|file| root.join(file).is_file())
    {
        return if expected.is_some() {
            Err(BackupError::DataChanged)
        } else {
            Ok(None)
        };
    }
    let mut destination = open(target, true)?;
    if !empty(&destination)? {
        return if expected.is_some() {
            Err(BackupError::DataChanged)
        } else {
            Ok(None)
        };
    }
    let mut source = open(root, true)?;
    let tx = source.transaction()?;
    if empty(&tx)? {
        return if expected.is_some() {
            Err(BackupError::DataChanged)
        } else {
            Ok(None)
        };
    }
    let data = linked_snapshot(&tx).map_err(|error| match error {
        BackupError::DataChanged => BackupError::InvalidBackup,
        other => other,
    })?;
    // 预览与确认可能跨越多次修改。把映射键排序，避免 HashMap 遍历次序造成误报。
    let mut document = serde_json::to_value(&data).map_err(|_| BackupError::InvalidBackup)?;
    document.sort_all_objects();
    let token = format!("{:x}", Sha256::digest(document.to_string().as_bytes()));
    let active = data.ledger.point_cards.running();
    if let Some(previous) = expected {
        if active || previous != token {
            return Err(BackupError::DataChanged);
        }
        write_snapshot(&mut destination, data, true)?;
        return Ok(None);
    }
    Ok(Some(Preview {
        characters: data.profiles.len(),
        history: data.history.len(),
        items: data.market_items.len(),
        roles: data.ledger.point_cards.role_count(),
        stock: data.stock.len(),
        sessions: data.ledger.point_cards.session_count(),
        presets: data.ledger.quick_items.len(),
        goals: data.goals.len(),
        earnings: data.ledger.entries.len(),
        prices: data.prices.len(),
        warehouse: data.warehouse.len(),
        accounts: data.entries.len(),
        active,
        token,
    }))
}

#[tauri::command]
pub async fn copy_fantasy_local(
    app: AppHandle,
    lease: String,
    origin: String,
    user: String,
    expected: Option<String>,
) -> Result<Option<Preview>> {
    spawn_blocking(move || {
        let root = app
            .path()
            .app_local_data_dir()
            .map_err(|_| BackupError::StorageUnavailable)?;
        let account = app.state::<crate::account::AccountHttp>();
        let generation = account
            .verified_session(&origin, &user)
            .ok_or(BackupError::SessionChanged)?;
        let owner = serde_json::json!([origin, user]).to_string();
        account
            .with_current_session(generation, Some((&origin, &user)), || {
                crate::fantasy_store::in_space(&root, Some(&lease), |dir, id, db| {
                    let matched: bool = db.query_row(
                        "SELECT EXISTS (SELECT 1 FROM spaces WHERE id=?1 AND owner=?2)",
                        params![id, owner],
                        |row| row.get(0),
                    )?;
                    if !matched || id == "guest" {
                        return Err(BackupError::SessionChanged);
                    }
                    transfer(&root, dir, expected.as_deref())
                })
            })
            .ok_or(BackupError::SessionChanged)?
    })
    .await
    .map_err(|_| BackupError::StorageUnavailable)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copy_preserves_growth_and_settled_charges_without_editing_source() {
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("account");
        let db = open(root.path(), true).unwrap();
        db.execute_batch(r#"
            INSERT INTO character_profiles VALUES('role',2,'2026-12-01',
              '{"id":"role","name":"Alice","server":"","school":"","level":100,"metrics":[],"equipment":[],"pets":[]}',NULL);
            INSERT INTO character_history SELECT id,1,'2026-11-01',
              json_set(draft,'$.level',99) FROM character_profiles;
            INSERT INTO character_history SELECT id,revision,saved_at,draft FROM character_profiles;
            INSERT INTO ledger.point_card_roles VALUES('r','Alice');
            INSERT INTO ledger.point_card_sessions SELECT
              's',id,'2026-11-10',1000,60,15000,1500
              FROM ledger.point_card_roles;
            INSERT INTO economy.market_items VALUES('["A","B","C","coin"]',
              '{"name":"A","category":"B","server":"C","currency":"coin","iconId":""}');
        "#).unwrap();
        let copy = |token: Option<&str>| transfer(root.path(), &target, token);
        let preview = copy(None).unwrap().unwrap();
        assert_eq!(
            (
                preview.characters,
                preview.history,
                preview.sessions,
                preview.items
            ),
            (1, 2, 1, 1)
        );
        assert!(empty(&open(&target, true).unwrap()).unwrap());
        copy(Some(&preview.token)).unwrap();
        let dest = open(&target, true).unwrap();
        let records = |conn: &Connection| serde_json::to_value(snapshot(conn).unwrap()).unwrap();
        assert_eq!(records(&db), records(&dest));
        assert_eq!(
            records(&dest)["ledger"]["pointCards"]["sessions"][0]["costCoins"],
            1500
        );
        assert!(copy(None).unwrap().is_none());
    }

    #[test]
    fn invalid_history_or_unverifiable_charge_stops_before_confirmation() {
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("account");
        let db = open(root.path(), true).unwrap();
        db.execute_batch(r#"
            INSERT INTO character_profiles VALUES('role',1,'2026-12-01',
              '{"id":"role","name":"Alice","server":"","school":"","level":100,"metrics":[],"equipment":[],"pets":[]}',NULL);
            INSERT INTO character_history SELECT id,revision,saved_at,draft FROM character_profiles;
        "#).unwrap();
        for value in ["false", "true", "0", r#""false""#] {
            db.execute(
                "UPDATE character_history SET draft=json_set(draft,'$.archived',json(?1))",
                [value],
            )
            .unwrap();
            assert!(matches!(
                transfer(root.path(), &target, None),
                Err(BackupError::InvalidBackup)
            ));
        }
        db.execute_batch("UPDATE character_history SET draft=json_set(json_remove(draft,'$.archived'),'$.unexpected',1);").unwrap();
        assert!(matches!(
            transfer(root.path(), &target, None),
            Err(BackupError::InvalidBackup)
        ));
        db.execute_batch("UPDATE character_history SET draft=json_remove(draft,'$.unexpected');
            INSERT INTO ledger.point_card_roles VALUES('r','Alice');
            INSERT INTO ledger.point_card_sessions VALUES('s','r','2026-11-10',1000,60,15000,1501);").unwrap();
        assert!(matches!(
            transfer(root.path(), &target, None),
            Err(BackupError::InvalidBackup)
        ));
        assert!(empty(&open(&target, true).unwrap()).unwrap());
    }

    #[test]
    fn prices_can_be_copied_without_any_earnings_or_roles() {
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("account");
        let db = open(root.path(), true).unwrap();
        db.execute_batch(r#"
            INSERT INTO ledger.quick_items VALUES('q','Gem',120);
            INSERT INTO economy.market_items VALUES('["Gem","A","B","coin"]',
              '{"name":"Gem","category":"A","server":"B","currency":"coin","iconId":""}');
            INSERT INTO economy.price_points VALUES('p','2026-12-01',
              '{"id":"p","day":"2026-12-01","name":"Gem","category":"A","server":"B","currency":"coin","amount":80,"note":""}');
        "#).unwrap();
        let preview = transfer(root.path(), &target, None).unwrap().unwrap();
        assert_eq!(
            (preview.roles, preview.earnings, preview.sessions),
            (0, 0, 0)
        );
        assert_eq!((preview.presets, preview.items, preview.prices), (1, 1, 1));
        transfer(root.path(), &target, Some(&preview.token)).unwrap();
        let saved = open(&target, true).unwrap();
        assert_eq!(
            serde_json::to_value(snapshot(&db).unwrap()).unwrap(),
            serde_json::to_value(snapshot(&saved).unwrap()).unwrap()
        );
    }

    #[test]
    fn copy_previews_reject_unlinked_references_and_overlapping_charges() {
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("account");
        let db = open(root.path(), true).unwrap();
        db.execute_batch("INSERT INTO ledger.point_card_roles VALUES('r','Test');
            INSERT INTO ledger.point_card_sessions VALUES('a','r','2026-12-01',1000,60,15000,1500);").unwrap();
        for sql in [
            "INSERT INTO ledger.point_card_role_links VALUES('r','missing')",
            r#"INSERT INTO goals VALUES('g','{"kind":"character","id":"g","name":"Goal","memberIds":["missing"],"target":100}')"#,
            "INSERT INTO ledger.point_card_sessions VALUES('b','r','2026-12-01',60999,60,15000,1500)",
            "INSERT INTO economy.stock VALUES('s','item','goods',2,'')",
        ] {
            db.execute(sql,[]).unwrap();
            assert!(matches!(transfer(root.path(),&target,None),Err(BackupError::InvalidBackup)));
            assert!(empty(&open(&target,true).unwrap()).unwrap());
            db.execute_batch("DELETE FROM ledger.point_card_role_links; DELETE FROM goals;
                DELETE FROM ledger.point_card_sessions WHERE id='b'; DELETE FROM economy.stock;").unwrap();
        }
        db.execute("INSERT INTO ledger.point_card_sessions VALUES('b','r','2026-12-01',61000,60,15000,1500)",[]).unwrap();
        assert_eq!(
            transfer(root.path(), &target, None)
                .unwrap()
                .unwrap()
                .sessions,
            2
        );
    }

    #[test]
    fn incompatible_source_is_not_replaced_with_an_empty_database() {
        let root = tempfile::tempdir().unwrap();
        let db = open(root.path(), true).unwrap();
        db.execute_batch(
            "INSERT INTO ledger.quick_items VALUES('id','Item',12); PRAGMA ledger.user_version=99;",
        )
        .unwrap();
        assert!(matches!(
            transfer(root.path(), &root.path().join("account"), None),
            Err(BackupError::UnsupportedSchema)
        ));
        assert_eq!(
            db.query_row("SELECT count(*) FROM ledger.quick_items", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
    }

    #[test]
    fn copy_only_after_unchanged_preview_into_an_empty_account() {
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("account");
        let copy = |token: Option<&str>| transfer(root.path(), &target, token);
        assert!(copy(None).unwrap().is_none());
        let db = open(root.path(), true).unwrap();
        db.execute(
            "INSERT INTO ledger.quick_items VALUES ('item','stone',5000)",
            [],
        )
        .unwrap();
        let token = copy(None).unwrap().unwrap().token;
        db.execute("UPDATE ledger.quick_items SET unit_coins=6000", [])
            .unwrap();
        assert!(matches!(copy(Some(&token)), Err(BackupError::DataChanged)));
        let token = copy(None).unwrap().unwrap().token;
        let dest = open(&target, true).unwrap();
        dest.execute("UPDATE ledger.ledger_timing SET billing=0", [])
            .unwrap();
        assert!(matches!(copy(Some(&token)), Err(BackupError::DataChanged)));
        dest.execute("UPDATE ledger.ledger_timing SET billing=1", [])
            .unwrap();
        copy(Some(&token)).unwrap();
        for check in [&db, &dest] {
            assert_eq!(
                check
                    .query_row("SELECT unit_coins FROM ledger.quick_items", [], |r| r
                        .get::<_, i64>(0))
                    .unwrap(),
                6000
            );
        }
        assert!(matches!(copy(Some(&token)), Err(BackupError::DataChanged)));
        assert!(copy(None).unwrap().is_none());
    }

    #[test]
    fn running_timers_are_never_duplicated() {
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("account");
        let db = open(root.path(), true).unwrap();
        db.execute_batch("INSERT INTO ledger.point_card_roles VALUES('role','test');
            INSERT INTO ledger.point_card_sessions VALUES('timer','role','2026-11-10',123,NULL,15000,NULL);").unwrap();
        let preview = transfer(root.path(), &target, None).unwrap().unwrap();
        assert!(preview.active);
        assert!(matches!(
            transfer(root.path(), &target, Some(&preview.token)),
            Err(BackupError::DataChanged)
        ));
        assert!(empty(&open(&target, true).unwrap()).unwrap());
    }
}
