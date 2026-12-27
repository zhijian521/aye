use super::*;
fn ready(db: &mut Connection, through: u32, groups: Value) -> Result<Value> {
    step(
        db,
        serde_json::from_value(json!({"status":"ready","through":through,"groups":groups}))
            .unwrap(),
    )
}
fn group(batch: &Value, seq: u32) -> Value {
    json!({"seq":seq,"operation":batch["send"]["operation"],"changes":batch["send"]["changes"]})
}
fn saved(db: &mut Connection, batch: &Value, seq: u32) -> Value {
    step(
        db,
        Reply::Saved {
            seq,
            operation: batch["send"]["operation"].as_str().unwrap().to_string(),
        },
    )
    .unwrap()
}
fn fixtures(db: &Connection) {
    db.execute_batch(r#"
 INSERT INTO character_profiles VALUES('alice',1,'2026-12-01','{"id":"alice","name":"小雨","server":"一服","school":"龙宫","level":100,"metrics":[],"equipment":[],"pets":[]}',NULL);
 INSERT INTO character_history SELECT id,revision,saved_at,draft FROM character_profiles;
 INSERT INTO goals VALUES('g','{"kind":"manual","id":"g","name":"金币","unit":"万","memberIds":["alice"],"targetHundredths":10000}');
 INSERT INTO goal_adjustments VALUES(1,'g','a','{"id":"a","deltaHundredths":500,"note":"","occurredOn":"2026-12-01"}');
 INSERT INTO economy.market_items VALUES('["珍珠","宝石","一服","coin"]','{"name":"珍珠","category":"宝石","server":"一服","currency":"coin","iconId":""}');
 INSERT INTO economy.price_points VALUES('quote','2026-12-01','{"id":"quote","day":"2026-12-01","name":"珍珠","category":"宝石","server":"一服","currency":"coin","amount":20000,"note":""}');
 INSERT INTO ledger.point_card_roles VALUES('role','小雨');
 INSERT INTO ledger.point_card_role_links VALUES('role','alice');
 INSERT INTO ledger.earnings_entries(id,occurred_on,direction,amount_coins,note,quick_name,quick_unit_coins,quick_quantity,quick_role_id,quick_preset_id) VALUES('e','2026-12-01','income',1200,'','花',600,2,'role','q');
 INSERT INTO ledger.ledger_times VALUES('e',1234);
 INSERT INTO ledger.quick_items VALUES('q','花',600);
 INSERT INTO ledger.point_card_sessions VALUES('active','role','2026-12-01',1234567,NULL,15000,NULL);
 INSERT INTO ledger.point_card_sessions VALUES('past','role','2026-12-01',1000,600,15000,15000);
 "#).unwrap()
}
#[test]
fn two_devices_recover_receipts_and_keep_offline_edits() {
    let a = tempfile::tempdir().unwrap();
    let b = tempfile::tempdir().unwrap();
    let mut source = open(a.path(), true).unwrap();
    fixtures(&source);
    characters::store_order(&source, &["alice".to_owned()]).unwrap();
    let first = ready(&mut source, 0, json!([])).unwrap();
    assert_eq!(first["send"]["changes"].as_array().unwrap().len(), 13);
    assert!(first.to_string().contains("active"));
    source
        .execute("UPDATE ledger.quick_items SET unit_coins=990", [])
        .unwrap();
    drop(source);
    let mut source = open(a.path(), true).unwrap();
    assert_eq!(
        step(&mut source, Reply::Start).unwrap(),
        json!({"send":first["send"]})
    );
    assert!(step(
        &mut source,
        Reply::Saved {
            seq: 1,
            operation: "wrong".into()
        }
    )
    .is_err());
    saved(&mut source, &first, 1);
    let second = ready(&mut source, 1, json!([])).unwrap();
    assert_eq!(second["send"]["changes"].as_array().unwrap().len(), 1);
    assert_eq!(second["send"]["changes"][0]["base"], 1);
    let mut target = open(b.path(), true).unwrap();
    let more = ready(&mut target, 2, json!([group(&first, 1)])).unwrap();
    assert_eq!(more["order"], json!(["alice"]));
    assert_eq!(more["pull"], json!({"since":1,"through":2}));
    assert_eq!(
        ready(&mut target, 2, json!([group(&second, 2)])).unwrap()["status"],
        "done"
    );
    assert_eq!(
        find("preset").unwrap().current(&target, "q").unwrap()["unitCoins"],
        990
    );
    assert_eq!(
        find("earning").unwrap().current(&target, "e").unwrap()["recordedAt"],
        1234
    );
    assert_eq!(
        find("session").unwrap().current(&target, "past").unwrap()["seconds"],
        600
    );
    assert_eq!(
        target
            .query_row("SELECT COUNT(*) FROM ledger.point_card_sessions", [], |r| r
                .get::<_, u32>(0))
            .unwrap(),
        1
    );
    assert_eq!(
        source
            .query_row("SELECT COUNT(*) FROM ledger.point_card_sessions", [], |r| r
                .get::<_, u32>(0))
            .unwrap(),
        2
    );
    saved(&mut source, &second, 2);
    source.execute("DELETE FROM goals", []).unwrap();
    let deleted = ready(&mut source, 2, json!([])).unwrap();
    assert_eq!(deleted["send"]["changes"].as_array().unwrap().len(), 2);
    assert_eq!(
        ready(&mut target, 3, json!([group(&deleted, 3)])).unwrap()["status"],
        "done"
    );
    assert_eq!(snapshot(&target).unwrap().adjustments.len(), 0);
}
#[test]
fn conflict_or_invalid_group_rolls_back_without_discarding_local_changes() {
    let dir = tempfile::tempdir().unwrap();
    let mut db = open(dir.path(), true).unwrap();
    step(&mut db, Reply::Start).unwrap();
    db.execute("INSERT INTO ledger.quick_items VALUES('p','珍珠',100)", [])
        .unwrap();
    let batch = ready(&mut db, 0, json!([])).unwrap();
    assert!(batch["send"].is_object());
    let pull = step(&mut db, Reply::Conflict { latest: 1 }).unwrap();
    assert_eq!(pull["pull"]["through"], 1);
    let mut incoming = group(&batch, 1);
    incoming["changes"][0]["value"]["unitCoins"] = json!(200);
    assert!(matches!(
        ready(&mut db, 1, json!([incoming])),
        Err(BackupError::DataChanged)
    ));
    assert_eq!(
        find("preset").unwrap().current(&db, "p").unwrap()["unitCoins"],
        100
    );
    let bad = json!({"seq":1,"operation":uuid::Uuid::new_v4().to_string(),"changes":[
 {"kind":"role","id":"r","base":0,"value":{"id":"r","name":"测试"}},
 {"kind":"stock","id":"s","base":0,"value":{"id":"s","owner":"","name":"A","category":"B","quantity":5}}]});
    assert!(ready(&mut db, 1, json!([bad])).is_err());
    assert_eq!(step(&mut db, Reply::Start).unwrap()["pull"]["since"], 0);
    assert_eq!(
        find("role").unwrap().current(&db, "r").unwrap(),
        Value::Null
    );
    assert_eq!(
        ready(&mut db, 0, json!([])).unwrap()["send"]["changes"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
}
#[test]
fn resolving_consecutive_profile_edits_keeps_only_the_selected_history_branch() {
    let a = tempfile::tempdir().unwrap();
    let b = tempfile::tempdir().unwrap();
    let mut source = open(a.path(), true).unwrap();
    let mut target = open(b.path(), true).unwrap();
    fixtures(&source);
    let first = ready(&mut source, 0, json!([])).unwrap();
    saved(&mut source, &first, 1);
    ready(&mut target, 1, json!([group(&first, 1)])).unwrap();
    let edit = |db: &Connection, rev: u32, level: u32| {
        let mut p = find("profile").unwrap().current(db, "alice").unwrap();
        p["draft"]["level"] = json!(level);
        p["revision"] = json!(rev);
        find("profile").unwrap().write(db, "alice", &p).unwrap();
        find("history")
            .unwrap()
            .write(db, &format!("alice:{rev}"), &p)
            .unwrap();
    };
    edit(&source, 2, 105);
    edit(&source, 3, 106);
    edit(&target, 2, 109);
    let second = ready(&mut source, 1, json!([])).unwrap();
    let groups = json!([group(&second, 2)]);
    assert!(ready(&mut target, 2, groups.clone()).is_err());
    let token = review(&mut target, json!({"action":"begin","latest":2})).unwrap()["token"].clone();
    let view = review(
        &mut target,
        json!({"action":"append","token":token,"groups":groups,"through":2}),
    )
    .unwrap();
    assert_eq!(view["preview"]["conflicts"], 3);
    let third = review(
        &mut target,
        json!({"action":"apply","token":token,"choice":"local","latest":2}),
    )
    .unwrap();
    assert_eq!(third["send"]["changes"].as_array().unwrap().len(), 3);
    saved(&mut source, &second, 2);
    ready(&mut source, 3, json!([group(&third, 3)])).unwrap();
    for db in [&source, &target] {
        let doc = snapshot(db).unwrap();
        assert_eq!(doc.history.len(), 2);
        assert_eq!(
            find("profile").unwrap().current(db, "alice").unwrap()["draft"]["level"],
            109
        );
    }
}

#[test]
fn invalid_settlement_cannot_enter_a_pending_upload() {
    let dir = tempfile::tempdir().unwrap();
    let mut db = open(dir.path(), true).unwrap();
    step(&mut db, Reply::Start).unwrap();
    db.execute_batch(
        "INSERT INTO ledger.point_card_roles VALUES('r','Test');
        INSERT INTO ledger.point_card_sessions VALUES('s','r','2026-12-01',1000,60,15000,1525);",
    )
    .unwrap();
    assert!(matches!(
        ready(&mut db, 0, json!([])),
        Err(BackupError::InvalidBackup)
    ));
    assert_eq!(step(&mut db, Reply::Start).unwrap()["pull"]["since"], 0);
    db.execute("UPDATE ledger.point_card_sessions SET cost_coins=1500", [])
        .unwrap();
    let pending = ready(&mut db, 0, json!([])).unwrap();
    assert_eq!(pending["send"]["changes"].as_array().unwrap().len(), 2);
}

#[test]
fn offline_overlapping_sessions_are_isolated_before_recomputing_costs() {
    let a = tempfile::tempdir().unwrap();
    let mut db = open(a.path(), true).unwrap();
    db.execute_batch("INSERT INTO ledger.point_card_roles VALUES('r','小雨')")
        .unwrap();
    let first = ready(&mut db, 0, json!([])).unwrap();
    saved(&mut db, &first, 1);
    db.execute_batch(
        "INSERT INTO ledger.point_card_sessions VALUES('l','r','2026-01-01',1000,100,15000,2500)",
    )
    .unwrap();
    let incoming = json!({"seq":2,"operation":uuid::Uuid::new_v4().to_string(),"changes":[{"kind":"session","id":"r1","base":0,
        "value":{"id":"r1","roleId":"r","occurredOn":"2026-01-01","startedAt":2000,"seconds":100,"unitCoins":15000,"costCoins":2500}}]});
    assert!(matches!(
        ready(&mut db, 2, json!([incoming])),
        Err(BackupError::DataChanged)
    ));
    assert!(find("session")
        .unwrap()
        .current(&db, "r1")
        .unwrap()
        .is_null());
    assert_eq!(
        find("session").unwrap().current(&db, "l").unwrap()["seconds"],
        100
    );
}
fn review(db: &mut Connection, request: Value) -> Result<Value> {
    step(
        db,
        serde_json::from_value(json!({"status":"review","request":request})).unwrap(),
    )
}
#[test]
fn preview_pages_preserve_unrelated_edits_and_restore_with_a_new_revision() {
    let dir = tempfile::tempdir().unwrap();
    let mut db = open(dir.path(), true).unwrap();
    db.execute("INSERT INTO ledger.quick_items VALUES('p','珍珠',100)", [])
        .unwrap();
    let first = ready(&mut db, 0, json!([])).unwrap();
    saved(&mut db, &first, 1);
    db.execute_batch("UPDATE ledger.quick_items SET unit_coins=101; INSERT INTO ledger.quick_items VALUES('q','花',50);").unwrap();
    let cloud = json!({"seq":2,"operation":uuid::Uuid::new_v4().to_string(),"changes":[{"kind":"preset","id":"p","base":1,"value":{"id":"p","name":"珍珠","unitCoins":120}}]});
    assert!(ready(&mut db, 2, json!([cloud])).is_err());
    let compare = |db: &mut Connection| {
        let v = review(db, json!({"action":"begin","latest":2})).unwrap();
        assert_eq!(v["pull"]["since"], 1);
        let data = review(
            db,
            json!({"action":"append","token":v["token"],"through":2,"groups":[cloud]}),
        )
        .unwrap();
        assert_eq!(data["preview"]["conflicts"], 1);
        assert_eq!(data["preview"]["total"], 2);
        v["token"].clone()
    };
    let apply = |token: Value, latest: u32, choice: &str| json!({"action":"apply","token":token,"latest":latest,"choice":choice});
    let old = compare(&mut db);
    assert!(review(&mut db, apply(old.clone(), 3, "cloud")).is_err());
    db.execute(
        "UPDATE ledger.quick_items SET unit_coins=102 WHERE id='p'",
        [],
    )
    .unwrap();
    assert!(review(&mut db, apply(old, 2, "cloud")).is_err());
    let token = compare(&mut db);
    let third = review(&mut db, apply(token.clone(), 2, "cloud")).unwrap();
    assert_eq!(third["send"]["changes"][0]["id"], "q");
    saved(&mut db, &third, 3);
    assert!(review(&mut db, apply(token, 2, "local")).is_err());
    let price =
        |db: &Connection| find("preset").unwrap().current(db, "p").unwrap()["unitCoins"].clone();
    assert_eq!(price(&db), 120);
    let list = review(&mut db, json!({"action":"list"})).unwrap();
    let local = review(
        &mut db,
        json!({"action":"begin","latest":3,"local":list["local"][0]["id"]}),
    )
    .unwrap();
    let fourth = review(
        &mut db,
        apply(local["preview"]["token"].clone(), 3, "restore"),
    )
    .unwrap();
    assert_eq!(price(&db), 102);
    assert_eq!(fourth["send"]["changes"][0]["base"], 2);
    saved(&mut db, &fourth, 4);
    let v = review(&mut db, json!({"action":"begin","latest":4,"point":1})).unwrap();
    let more = review(
        &mut db,
        json!({"action":"append","token":v["token"],"through":4,"groups":[group(&first,1),cloud]}),
    )
    .unwrap();
    assert_eq!(more["pull"]["since"], 2);
    let done=review(&mut db,json!({"action":"append","token":v["token"],"through":4,"groups":[group(&third,3),group(&fourth,4)]})).unwrap();
    assert_eq!(done["preview"]["total"], 2);
    let fifth = review(&mut db, apply(v["token"].clone(), 4, "restore")).unwrap();
    assert_eq!(fifth["send"]["since"], 4);
    assert_eq!(price(&db), 100);
    assert!(find("preset").unwrap().current(&db, "q").unwrap().is_null());
}

#[test]
fn remote_timer_never_starts_a_second_counter_and_takeover_settles_once() {
    let a = tempfile::tempdir().unwrap();
    let b = tempfile::tempdir().unwrap();
    let mut source = open(a.path(), true).unwrap();
    let mut target = open(b.path(), true).unwrap();
    step(&mut source, Reply::Start).unwrap();
    source.execute_batch("INSERT INTO ledger.point_card_roles VALUES('role','小雨');
        INSERT INTO ledger.point_card_sessions VALUES('active','role',date('now'),unixepoch()*1000-600000,NULL,15000,NULL);").unwrap();
    let first = ready(&mut source, 0, json!([])).unwrap();
    saved(&mut source, &first, 1);
    ready(&mut target, 1, json!([group(&first, 1)])).unwrap();
    let timer = |db: &Connection| find("timer").unwrap().current(db, "role").unwrap();
    assert_eq!(timer(&target), timer(&source));
    let takeover = |expected: &str| Reply::Takeover {
        role: "role".into(),
        expected: expected.into(),
    };
    assert!(step(&mut target, takeover("stale")).is_err());
    let next = step(&mut target, takeover("active")).unwrap();
    assert_eq!(next["send"]["changes"].as_array().unwrap().len(), 2);
    assert_eq!(
        step(&mut target, Reply::Start).unwrap()["send"],
        next["send"]
    );
    saved(&mut target, &next, 2);
    assert!(step(&mut target, takeover("active")).is_err());
    let incoming = ready(&mut source, 2, json!([group(&next, 2)])).unwrap();
    assert_eq!(incoming["status"], "done");
    assert_eq!(timer(&target), timer(&source));
    let live = |db: &Connection| {
        db.query_row(
            "SELECT COUNT(*) FROM ledger.point_card_sessions WHERE seconds IS NULL",
            [],
            |r| r.get::<_, u32>(0),
        )
        .unwrap()
    };
    assert_eq!(live(&source), 0);
    assert_eq!(live(&target), 1);
    for db in [&source, &target] {
        let old = find("session").unwrap().current(db, "active").unwrap();
        assert!(old["seconds"].as_u64().unwrap() >= 600);
        assert_eq!(old["costCoins"], old["seconds"].as_u64().unwrap() * 25);
    }
    target
        .execute(
            "UPDATE ledger.point_card_sessions SET seconds=0,cost_coins=0 WHERE seconds IS NULL",
            [],
        )
        .unwrap();
    let end = ready(&mut target, 2, json!([])).unwrap();
    assert_eq!(end["send"]["changes"].as_array().unwrap().len(), 2);
    ready(&mut source, 3, json!([group(&end, 3)])).unwrap();
    assert!(timer(&source).is_null());
}

// 只由本机空库集成用例启动，两个会话均由临时服务创建。
#[test]
#[ignore = "server/tests/accounts-mysql.test.mjs with AYE_TEST_FANTASY_DESKTOP=1"]
fn fantasy_mysql_roundtrip() {
    let port: u16 = std::env::var("AYE_LOCAL_DB_TEST_PORT")
        .unwrap()
        .parse()
        .unwrap();
    let left = std::env::var("AYE_LOCAL_LEFT").unwrap();
    let right = std::env::var("AYE_LOCAL_RIGHT").unwrap();
    let url = format!("http://127.0.0.1:{port}/api/v1/fantasy");
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(async {
        let http = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(std::time::Duration::from_secs(15))
            .build()
            .unwrap();
        let exchange = async |token: &str, action: Value| {
            // 与页面调度器一致，updated 和 order 只用于本机视图。
            let body = if let Some(batch) = action.get("send") {
                json!({"send":batch})
            } else {
                json!({"pull":action.get("pull").unwrap()})
            };
            let response = http
                .post(format!("{url}/changes"))
                .bearer_auth(token)
                .header("content-type", "application/json")
                .body(body.to_string())
                .send()
                .await
                .unwrap();
            let status = response.status();
            let bytes = response.bytes().await.unwrap();
            assert!(
                status.is_success(),
                "{status}: {}",
                String::from_utf8_lossy(&bytes)
            );
            serde_json::from_slice::<Reply>(&bytes).unwrap()
        };
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let mut source = open(a.path(), true).unwrap();
        let mut target = open(b.path(), true).unwrap();
        fixtures(&source);
        characters::store_order(&source, &["alice".into()]).unwrap();
        let pull = step(&mut source, Reply::Start).unwrap();
        let first = step(&mut source, exchange(&left, pull).await).unwrap();
        assert_eq!(first["send"]["changes"].as_array().unwrap().len(), 13);
        // 丢弃第一次成功回执，重启本机再确认，另一端只能收到一组。
        assert!(matches!(
            exchange(&left, first.clone()).await,
            Reply::Saved { seq: 1, .. }
        ));
        drop(source);
        let mut source = open(a.path(), true).unwrap();
        assert_eq!(
            step(&mut source, Reply::Start).unwrap()["send"],
            first["send"]
        );
        let next = step(&mut source, exchange(&left, first).await).unwrap();
        assert_eq!(
            step(&mut source, exchange(&left, next).await).unwrap()["status"],
            "done"
        );
        let download = step(&mut target, Reply::Start).unwrap();
        let response = step(&mut target, exchange(&right, download).await).unwrap();
        assert_eq!(response["since"], 1);
        assert_eq!(response["order"], json!(["alice"]));
        assert_eq!(
            find("earning").unwrap().current(&target, "e").unwrap()["amountCoins"],
            1200
        );
        assert_eq!(
            find("session").unwrap().current(&target, "active").unwrap(),
            Value::Null
        );
        assert_eq!(snapshot(&target).unwrap().adjustments.len(), 1);
        target
            .execute("UPDATE ledger.quick_items SET unit_coins=780", [])
            .unwrap();
        let check = step(&mut target, Reply::Start).unwrap();
        let second = step(&mut target, exchange(&right, check).await).unwrap();
        assert_eq!(second["send"]["changes"].as_array().unwrap().len(), 1);
        let next = step(&mut target, exchange(&right, second).await).unwrap();
        assert_eq!(
            step(&mut target, exchange(&right, next).await).unwrap()["since"],
            2
        );
        let event = http
            .get(format!("{url}/events?since=1"))
            .bearer_auth(&left)
            .send()
            .await
            .unwrap();
        assert_eq!(event.bytes().await.unwrap().as_ref(), b"data: 1\n\n");
        let pull = step(&mut source, Reply::Start).unwrap();
        assert_eq!(
            step(&mut source, exchange(&left, pull).await).unwrap()["status"],
            "done"
        );
        assert_eq!(
            find("preset").unwrap().current(&source, "q").unwrap()["unitCoins"],
            780
        );
        let handover = step(
            &mut target,
            Reply::Takeover {
                role: "role".into(),
                expected: "active".into(),
            },
        )
        .unwrap();
        let next = step(&mut target, exchange(&right, handover).await).unwrap();
        assert_eq!(next["pull"]["since"], 3);
        let pull = step(&mut source, Reply::Start).unwrap();
        let next = step(&mut source, exchange(&left, pull).await).unwrap();
        assert_eq!(next["since"], 3);
        assert_eq!(
            find("timer").unwrap().current(&source, "role").unwrap()["device"],
            timers::device(&target).unwrap()
        );
        let history = http
            .post(format!("{url}/timeline"))
            .bearer_auth(&left)
            .header("content-type", "application/json")
            .body("{}")
            .send()
            .await
            .unwrap();
        assert!(history.status().is_success());
        let timeline: Value = serde_json::from_slice(&history.bytes().await.unwrap()).unwrap();
        assert_eq!(timeline["latest"], 3);
        assert_eq!(timeline["devices"].as_array().unwrap().len(), 2);
        assert_eq!(timeline["points"].as_array().unwrap().len(), 2);
        // 仅计入两份 SQLite、HTTP 与 MySQL，不把编译和界面调度算作同步时延。
        let mut writes = Vec::new();
        let mut exchanges = Vec::new();
        for n in 0..20 {
            let begin = std::time::Instant::now();
            let price = 900 + n;
            target
                .execute(
                    "UPDATE ledger.quick_items SET unit_coins=? WHERE id='q'",
                    [price],
                )
                .unwrap();
            writes.push(begin.elapsed().as_micros());
            let read = step(&mut target, Reply::Start).unwrap();
            let push = step(&mut target, exchange(&right, read).await).unwrap();
            let next = step(&mut target, exchange(&right, push).await).unwrap();
            assert_eq!(next["pull"]["since"], n + 4);
            let read = step(&mut source, Reply::Start).unwrap();
            let result = step(&mut source, exchange(&left, read).await).unwrap();
            assert_eq!(result["status"], "done");
            assert_eq!(
                find("preset").unwrap().current(&source, "q").unwrap()["unitCoins"],
                price
            );
            exchanges.push(begin.elapsed().as_micros());
        }
        writes.sort();
        exchanges.sort();
        println!(
            "fantasy timing n=20 us write p50={} p95={} exchange p50={} p95={}",
            writes[9], writes[18], exchanges[9], exchanges[18]
        );
    });
}
#[test]
fn offline_references_prevent_remote_character_deletion_until_unlinked() {
    let root = tempfile::tempdir().unwrap();
    let mut db = open(root.path(), true).unwrap();
    fixtures(&db);
    db.execute_batch("DELETE FROM goals; DELETE FROM ledger.point_card_role_links;")
        .unwrap();
    let first = ready(&mut db, 0, json!([])).unwrap();
    saved(&mut db, &first, 1);
    let deleted = json!({"seq":2,"operation":uuid::Uuid::new_v4().to_string(),"changes":[
        {"kind":"history","id":"alice:1","base":1,"value":null},
        {"kind":"profile","id":"alice","base":1,"value":null}
    ]});
    for (kind, id, value) in [
        (
            "goal",
            "g",
            json!({"kind":"character","id":"g","name":"升级","target":109,"memberIds":["alice"],"metric":null}),
        ),
        (
            "link",
            "role",
            json!({"roleId":"role","characterId":"alice"}),
        ),
    ] {
        let table = find(kind).unwrap();
        table.write(&db, id, &value).unwrap();
        assert!(matches!(
            ready(&mut db, 2, json!([deleted])),
            Err(BackupError::DataChanged)
        ));
        assert_eq!(step(&mut db, Reply::Start).unwrap()["pull"]["since"], 1);
        assert_eq!(table.current(&db, id).unwrap(), value);
        assert_eq!(snapshot(&db).unwrap().profiles.len(), 1);
        table.write(&db, id, &Value::Null).unwrap();
    }
    assert_eq!(
        ready(&mut db, 2, json!([deleted])).unwrap()["status"],
        "done"
    );
    assert!(snapshot(&db).unwrap().profiles.is_empty());
}

#[test]
fn parallel_profile_changes_keep_history_and_same_field_conflicts_are_atomic() {
    let a = tempfile::tempdir().unwrap();
    let b = tempfile::tempdir().unwrap();
    let mut left = open(a.path(), true).unwrap();
    let mut right = open(b.path(), true).unwrap();
    fixtures(&left);
    let first = ready(&mut left, 0, json!([])).unwrap();
    saved(&mut left, &first, 1);
    ready(&mut right, 1, json!([group(&first, 1)])).unwrap();
    let edit = |db: &Connection, key: &str, value: Value| {
        let mut current = find("profile").unwrap().current(db, "alice").unwrap();
        let revision = current["revision"].as_u64().unwrap() + 1;
        current["draft"][key] = value;
        current["revision"] = json!(revision);
        find("profile")
            .unwrap()
            .write(db, "alice", &current)
            .unwrap();
        find("history")
            .unwrap()
            .write(db, &format!("alice:{revision}"), &current)
            .unwrap();
    };
    edit(&left, "name", json!("小雨二号"));
    edit(&right, "level", json!(109));
    let second = ready(&mut left, 1, json!([])).unwrap();
    saved(&mut left, &second, 2);
    let third = ready(&mut right, 2, json!([group(&second, 2)])).unwrap();
    assert_eq!(third["send"]["changes"].as_array().unwrap().len(), 2);
    saved(&mut right, &third, 3);
    ready(&mut left, 3, json!([group(&third, 3)])).unwrap();
    for db in [&left, &right] {
        let profile = find("profile").unwrap().current(db, "alice").unwrap();
        assert_eq!(profile["revision"], 3);
        assert_eq!(profile["draft"]["name"], "小雨二号");
        assert_eq!(profile["draft"]["level"], 109);
        assert_eq!(snapshot(db).unwrap().history.len(), 3);
    }
    edit(&left, "level", json!(110));
    edit(&right, "level", json!(111));
    let fourth = ready(&mut left, 3, json!([])).unwrap();
    assert!(matches!(
        ready(&mut right, 4, json!([group(&fourth, 4)])),
        Err(BackupError::DataChanged)
    ));
    assert_eq!(
        find("profile").unwrap().current(&right, "alice").unwrap()["draft"]["level"],
        111
    );
    assert_eq!(step(&mut right, Reply::Start).unwrap()["pull"]["since"], 3);
}
#[test]
fn large_backlog_keeps_linked_entries_together_and_cascade_never_erases_unsent_details() {
    let mut backlog: Vec<_> = (0..10001)
        .map(|i| Change {
            kind: "earning".into(),
            id: i.to_string(),
            base: 0,
            value: json!({"entry":i}),
        })
        .collect();
    for kind in ["stock", "movement", "account"] {
        backlog.push(Change {
            kind: kind.into(),
            id: "k".into(),
            base: 0,
            value: json!({"test":1}),
        })
    }
    let batch = pack(backlog).unwrap();
    assert_eq!(batch.len(), 10000);
    assert_eq!(batch[0].kind, "stock");
    assert_eq!(batch[2].kind, "account");
    let root = tempfile::tempdir().unwrap();
    let mut db = open(root.path(), true).unwrap();
    fixtures(&db);
    let first = ready(&mut db, 0, json!([])).unwrap();
    saved(&mut db, &first, 1);
    let remove = json!({"seq":2,"operation":uuid::Uuid::new_v4().to_string(),"changes":[{"kind":"goal","id":"g","base":1,"value":null}]});
    assert!(matches!(
        ready(&mut db, 2, json!([remove])),
        Err(BackupError::DataChanged)
    ));
    assert_eq!(snapshot(&db).unwrap().adjustments.len(), 1);
}
#[test]
fn shared_trade_contract_replays_sales_and_reversal_without_extra_stock() {
    let batches: Vec<Value> = serde_json::from_str(include_str!(
        "../../../../../server/tests/fixtures/fantasy-delta.json"
    ))
    .unwrap();
    let root = tempfile::tempdir().unwrap();
    let mut db = open(root.path(), true).unwrap();
    for (i, batch) in batches.iter().enumerate() {
        let mut event = batch.clone();
        event.as_object_mut().unwrap().remove("since");
        event["seq"] = json!(i + 1);
        let response = ready(&mut db, i as u32 + 1, json!([event])).unwrap();
        assert_eq!(response["status"], "done");
        let before = snapshot(&db).unwrap();
        assert_eq!(before.stock[0].3, 2);
        assert_eq!(before.warehouse.len(), usize::from(i != 1));
        assert_eq!(before.entries.len(), if i == 0 { 1 } else { 2 });
    }
    assert_eq!(
        find("warehouse").unwrap().current(&db, "ring").unwrap()["revision"],
        2
    );
}
