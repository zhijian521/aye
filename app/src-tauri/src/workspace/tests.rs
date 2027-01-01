use super::*;
mod writes;

fn sample() -> Value {
    decode(include_str!(
        "../../../../server/tests/fixtures/project-todo-commands.json"
    ))
    .unwrap()["initial"]
        .clone()
}
fn local(db: &mut Connection) -> Value {
    execute(db, &json!({"op":"select","mode":"local"}), None).unwrap()["lease"].clone()
}

#[test]
#[ignore = "manual release benchmark using isolated SQLite files"]
fn benchmark_task_completion() {
    benchmark_task_writes(false);
}

#[test]
#[ignore = "manual release benchmark using isolated SQLite files"]
fn benchmark_task_edit() {
    benchmark_task_writes(true);
}

fn benchmark_task_writes(edit: bool) {
    const WARMUP: usize = 5;
    const RUNS: usize = WARMUP + 40;
    fn timings(mut values: Vec<u128>) -> String {
        values.sort_unstable();
        let half = values.len() / 2;
        let median = (values[half - 1] + values[half]) / 2;
        let p95 = values[(values.len() * 95).div_ceil(100) - 1];
        format!("{median}/{p95}")
    }
    for account in [false, true] {
        for count in [10, 100, 1000] {
            for delta in [false, true] {
                let dir = tempfile::tempdir().unwrap();
                let path = dir.path().join("board.db");
                let mut db = open(&path).unwrap();
                let mode = if account { "account" } else { "local" };
                let space = execute(
                    &mut db,
                    &json!({"op":"select","mode":mode}),
                    Some("benchmark"),
                )
                .unwrap();
                let mut board = writes::task_board(count);
                board::write(&db, space["id"].as_str().unwrap(), &board).unwrap();
                drop(db);
                let read = json!({"op":"board","lease":space["lease"]});
                let mut totals = Vec::new();
                let mut bytes = 0;
                for i in 0..RUNS {
                    let elapsed = if delta {
                        0
                    } else {
                        let start = std::time::Instant::now();
                        let stored = execute(&mut open(&path).unwrap(), &read, None).unwrap();
                        let elapsed = start.elapsed().as_micros();
                        assert_eq!(stored, board);
                        elapsed
                    };
                    let mut next = board;
                    let project = next["projects"][0]["id"].clone();
                    let task = &mut next["projects"][0]["tasks"][0];
                    let command = if edit {
                        task["title"] = json!(if i % 2 == 0 { "修改" } else { "初稿" });
                        edit_command(&project, task)
                    } else {
                        let done = i % 2 == 0;
                        let mut command = json!({"type":"task.complete","projectId":project,
                            "id":task["id"],"completed":done});
                        task["completed"] = json!(done);
                        if done {
                            command["completedOn"] = json!("2026-12-19");
                            task["completedOn"] = command["completedOn"].clone();
                        } else {
                            task.as_object_mut().unwrap().remove("completedOn");
                        }
                        command
                    };
                    next["revision"] = json!(5 + i);
                    let mut req = json!({"op":"save","lease":space["lease"],"command":command,
                    "expected":4+i,"operation":uuid()});
                    if !delta {
                        req["board"] = next.clone();
                    }
                    bytes = req.to_string().len();
                    let start = std::time::Instant::now();
                    assert_eq!(
                        execute(&mut open(&path).unwrap(), &req, None).unwrap(),
                        true
                    );
                    let saved = start.elapsed().as_micros();
                    if i >= WARMUP {
                        totals.push(elapsed + saved);
                    }
                    board = next;
                }
                let mut db = open(&path).unwrap();
                assert_eq!(execute(&mut db, &read, None).unwrap(), board);
                for (table, expected) in [
                    ("operation_results", RUNS),
                    ("pending", if account { RUNS } else { 0 }),
                ] {
                    let n: usize = db
                        .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
                        .unwrap();
                    assert_eq!(n, expected);
                }
                println!(
                    "{mode} n={count} delta={delta} bytes={bytes} us p50/p95={}",
                    timings(totals)
                );
            }
        }
    }
}

fn edit_command(project: &Value, task: &Value) -> Value {
    json!({"type":"task.edit","projectId":project,"id":task["id"],
        "title":task["title"],"description":task["description"],"dueDate":task["dueDate"]})
}

#[test]
fn single_edit_preserves_plan_and_replays_once_after_restart() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("edit.db");
    let mut db = open(&path).unwrap();
    let select = json!({"op":"select","mode":"account"});
    let space = execute(&mut db, &select, Some("user")).unwrap();
    let key = text(&space["id"]).unwrap();
    let mut board = sample();
    board["lastSync"] = json!({"localRevision":2,"cloudRevision":3});
    board::write(&db, key, &board).unwrap();
    let project = &board["projects"][0];
    let base = project["tasks"][0].clone();
    let mut command = edit_command(&project["id"], &base);
    command["dueDate"] = Value::Null;
    let mut save = json!({"op":"save","lease":space["lease"],"expected":4,"operation":uuid(),"command":command});
    db.execute_batch("CREATE TEMP TRIGGER fail_receipt BEFORE INSERT ON operation_results BEGIN SELECT RAISE(ABORT,'failed'); END;").unwrap();
    assert!(execute(&mut db, &save, None).is_err());
    assert_eq!(board::read(&db, key).unwrap(), board);
    db.execute_batch("DROP TRIGGER fail_receipt").unwrap();
    assert_eq!(execute(&mut db, &save, None).unwrap(), true);
    board["revision"] = json!(5);
    board["projects"][0]["tasks"][0]["dueDate"] = Value::Null;
    drop(db);

    let mut db = open(&path).unwrap();
    local(&mut db);
    let lease = execute(&mut db, &select, Some("user")).unwrap()["lease"].clone();
    assert_eq!(execute(&mut db, &save, None), Err(Error::Changed));
    save["lease"] = lease.clone();
    assert_eq!(execute(&mut db, &save, None).unwrap(), true);
    save["command"]["title"] = json!("其他修改");
    assert_eq!(execute(&mut db, &save, None), Err(Error::Conflict));
    save["operation"] = json!(uuid());
    assert_eq!(execute(&mut db, &save, None), Err(Error::Conflict));
    assert_eq!(board::read(&db, key).unwrap(), board);
    let queued = execute(&mut db, &json!({"op":"queue","lease":lease}), None).unwrap();
    assert_eq!(queued["body"], json!({"base":base,"command":command}));
    assert_eq!(queued["revision"], 5);
    for table in ["pending", "operation_results"] {
        assert_eq!(
            db.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
    }
}

#[test]
fn single_edit_replaces_and_clears_plan_without_reopening_task() {
    let mut db = open(Path::new(":memory:")).unwrap();
    let lease = local(&mut db);
    let mut board = sample();
    board::write(&db, "guest", &board).unwrap();
    let project = &board["projects"][0];
    let mut cmd = edit_command(&project["id"], &project["tasks"][1]);
    cmd["destinationProjectId"] = project["id"].clone();
    cmd["title"] = json!("已校对");
    cmd["description"] = json!("完成说明");
    cmd["dueDate"] = json!("2028-02-29");
    for plan in [
        json!({"checklist":[{"id":uuid(),"title":"复核","completed":false}],"link":null}),
        Value::Null,
    ] {
        cmd["plan"] = plan.clone();
        let save = json!({"op":"save","lease":lease,"operation":uuid(),"expected":board["revision"],"command":cmd});
        let before = db.total_changes();
        assert_eq!(execute(&mut db, &save, None).unwrap(), true);
        assert_eq!(db.total_changes() - before, 3);
        board["revision"] = json!(number(&board["revision"]).unwrap() + 1);
        let task = &mut board["projects"][0]["tasks"][1];
        for field in ["title", "description", "dueDate"] {
            task[field] = cmd[field].clone();
        }
        if plan.is_null() {
            task.as_object_mut().unwrap().remove("plan");
        } else {
            task["plan"] = plan;
        }
        assert_eq!(board::read(&db, "guest").unwrap(), board);
    }
}

#[test]
fn single_edit_rejects_invalid_fields_moves_and_no_change() {
    let mut db = open(Path::new(":memory:")).unwrap();
    let lease = local(&mut db);
    let board = sample();
    board::write(&db, "guest", &board).unwrap();
    let project = &board["projects"][0];
    let mut save = json!({"op":"save","lease":lease,"expected":4,"operation":uuid(),
        "command":edit_command(&project["id"], &project["tasks"][0])});
    assert_eq!(execute(&mut db, &save, None), Err(Error::Conflict));
    save["command"]["title"] = json!("改名");
    let before = db.total_changes();
    for (key, value) in [
        ("title", json!(" ")),
        ("description", Value::Null),
        ("completed", json!(true)),
        ("dueDate", json!("2027-02-29")),
        ("destinationProjectId", board["projects"][1]["id"].clone()),
        ("plan", json!({"checklist":[],"link":"javascript:bad"})),
        (
            "plan",
            json!({"checklist":[{"id":"a","title":"步骤","completed":true,"extra":true}],"link":null}),
        ),
    ] {
        let mut invalid = save.clone();
        invalid["command"][key] = value;
        assert_eq!(
            execute(&mut db, &invalid, None),
            Err(Error::Invalid),
            "{key}"
        );
    }
    save["command"].as_object_mut().unwrap().remove("dueDate");
    assert_eq!(execute(&mut db, &save, None), Err(Error::Invalid));
    assert_eq!(db.total_changes(), before);
    assert_eq!(board::read(&db, "guest").unwrap(), board);
}

#[test]
fn single_completion_preserves_board_and_queues_once() {
    let mut db = open(Path::new(":memory:")).unwrap();
    let space = execute(
        &mut db,
        &json!({"op":"select","mode":"account"}),
        Some("user"),
    )
    .unwrap();
    let key = text(&space["id"]).unwrap();
    let mut expected = sample();
    expected["lastSync"] = json!({"localRevision":2,"cloudRevision":3});
    board::write(&db, key, &expected).unwrap();
    let project = &expected["projects"][0];
    let task = project["tasks"][0].clone();
    let save = json!({"op":"save","lease":space["lease"],"expected":4,"operation":uuid(),
        "command":{"type":"task.complete","projectId":project["id"],"id":task["id"],
            "completed":true,"completedOn":"2026-12-19"}});
    for _ in 0..2 {
        assert_eq!(execute(&mut db, &save, None).unwrap(), true);
    }
    let mut competing = save.clone();
    competing["operation"] = json!(uuid());
    assert_eq!(execute(&mut db, &competing, None), Err(Error::Conflict));
    expected["revision"] = json!(5);
    expected["projects"][0]["tasks"][0]["completed"] = json!(true);
    expected["projects"][0]["tasks"][0]["completedOn"] = json!("2026-12-19");
    assert_eq!(board::read(&db, key).unwrap(), expected);
    let queue = json!({"op":"queue","lease":space["lease"]});
    let queued = execute(&mut db, &queue, None).unwrap();
    assert_eq!(
        queued["body"],
        json!({"base":task,"command":save["command"]})
    );
    assert_eq!(queued["revision"], 5);
    assert_eq!(queued["operation"], save["operation"]);
    let mut undo = save.clone();
    undo["expected"] = json!(5);
    undo["command"]["completed"] = json!(false);
    undo["command"]
        .as_object_mut()
        .unwrap()
        .remove("completedOn");
    assert_eq!(execute(&mut db, &undo, None), Err(Error::Conflict));
    undo["operation"] = json!(uuid());
    db.execute_batch("CREATE TEMP TRIGGER fail_queue BEFORE INSERT ON pending BEGIN SELECT RAISE(ABORT,'failed'); END;").unwrap();
    assert!(execute(&mut db, &undo, None).is_err());
    assert_eq!(board::read(&db, key).unwrap(), expected);
    db.execute_batch("DROP TRIGGER fail_queue").unwrap();
    execute(&mut db, &undo, None).unwrap();
    expected["revision"] = json!(6);
    expected["projects"][0]["tasks"][0] = task;
    assert_eq!(board::read(&db, key).unwrap(), expected);
    assert_eq!(
        db.query_row("SELECT count(*) FROM pending", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        2
    );
    local(&mut db);
    assert_eq!(execute(&mut db, &save, None), Err(Error::Changed));
}

#[test]
fn single_completion_rejects_invalid_or_inactive_targets() {
    let mut db = open(Path::new(":memory:")).unwrap();
    let lease = local(&mut db);
    let mut original = sample();
    board::write(&db, "guest", &original).unwrap();
    let project = &original["projects"][0];
    let save = json!({"op":"save","lease":lease,"expected":4,"operation":uuid(),
        "command":{"type":"task.complete","projectId":project["id"],"id":project["tasks"][0]["id"],
            "completed":true,"completedOn":"2026-12-19"}});
    for (field, value) in [
        ("type", json!("task.edit")),
        ("completedOn", json!("2026-02-29")),
        ("completedOn", Value::Null),
        ("title", json!("unexpected")),
        ("projectId", json!("missing")),
        ("id", json!("missing")),
        ("completed", json!(false)),
    ] {
        let mut invalid = save.clone();
        invalid["command"][field] = value;
        assert!(execute(&mut db, &invalid, None).is_err(), "{field}");
    }
    let mut full = save.clone();
    full["board"] = original.clone();
    full["board"]["revision"] = json!(5);
    full["board"]["projects"][1]["title"] = json!("");
    assert_eq!(execute(&mut db, &full, None), Err(Error::Invalid));
    assert_eq!(board::read(&db, "guest").unwrap(), original);
    db.execute(
        "INSERT INTO archives(space,id,project,task,project_title,title,description,archived,snapshot)
         VALUES('guest',?,?,?,'project','task','','2026-12-18','{}')",
        params![uuid(),text(&save["command"]["projectId"]).unwrap(),text(&save["command"]["id"]).unwrap()],
    ).unwrap();
    assert_eq!(execute(&mut db, &save, None), Err(Error::Conflict));
    db.execute("UPDATE archives SET restored='2026-12-19'", [])
        .unwrap();
    original["projects"][0]["archived"] = json!(true);
    board::write(&db, "guest", &original).unwrap();
    assert_eq!(execute(&mut db, &save, None), Err(Error::Conflict));
    assert_eq!(board::read(&db, "guest").unwrap(), original);
}

#[test]
fn restart_backup_and_isolation() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("test.db");
    let mut db = open(&path).unwrap();
    let lease = local(&mut db);
    board::write(&db, "guest", &sample()).unwrap();
    let req = json!({"op":"board","lease":lease});
    assert_eq!(execute(&mut db, &req, None).unwrap(), sample());
    drop(db);
    let mut db = open(&path).unwrap();
    assert_eq!(execute(&mut db, &req, None).unwrap(), sample());
    let file = execute(&mut db, &json!({"op":"export","lease":lease}), None).unwrap();
    let mut restore = json!({"op":"restoreBackup","file":file,"lease":lease,"label":"copy"});
    let copy = execute(&mut db, &restore, None).unwrap();
    assert_eq!(execute(&mut db, &restore, None).unwrap(), copy);
    restore["file"]["payload"]["board"]["revision"] = json!(20);
    assert_eq!(execute(&mut db, &restore, None), Err(Error::Invalid));
    let account = json!({"op":"select","mode":"account"});
    assert_eq!(execute(&mut db, &account, None), Err(Error::Denied));
    let first = execute(&mut db, &account, Some("one")).unwrap();
    assert_eq!(execute(&mut db, &req, None), Err(Error::Changed));
    assert_eq!(
        board::read(&db, text(&first["id"]).unwrap()).unwrap()["projects"],
        json!([])
    );
    let other = execute(&mut db, &account, Some("two")).unwrap();
    assert_ne!(first["id"], other["id"]);
    let lease = local(&mut db);
    let selected = execute(
        &mut db,
        &json!({"op":"select","mode":"copy","lease":lease,"id":copy}),
        None,
    )
    .unwrap();
    assert_eq!(selected["id"], copy);
    assert_eq!(board::read(&db, text(&copy).unwrap()).unwrap(), sample());
    db.pragma_update(None, "user_version", 99).unwrap();
    drop(db);
    assert!(matches!(open(&path), Err(Error::NewerSchema)));
}

#[test]
fn selecting_spaces_persists_defaults_and_preserves_explicit_choices() {
    let mut db = open(Path::new(":memory:")).unwrap();
    let local = execute(&mut db, &json!({"op":"select","mode":"local"}), None).unwrap();
    assert_eq!(local["settings"]["automaticBackup"], true);
    execute(
        &mut db,
        &json!({"op":"preferences","lease":local["lease"],"settings":{"automaticBackup":false}}),
        None,
    )
    .unwrap();
    let local = execute(&mut db, &json!({"op":"select","mode":"local"}), None).unwrap();
    assert_eq!(local["settings"]["automaticBackup"], false);

    let account = execute(
        &mut db,
        &json!({"op":"select","mode":"account"}),
        Some("owner"),
    )
    .unwrap();
    for key in [
        "todos",
        "habits",
        "reminders",
        "notes",
        "bookmarks",
        "fantasy",
    ] {
        assert_eq!(account["settings"][key], true, "{key} should default on");
    }
    assert_eq!(account["settings"]["automaticBackup"], true);

    db.execute(
        "UPDATE spaces SET settings=? WHERE owner=?",
        params![
            json!({"todos":false,"automaticBackup":false,"paused":true,"bookmarks":true,"shortcuts":false}).to_string(),
            "owner"
        ],
    )
    .unwrap();
    let account = execute(
        &mut db,
        &json!({"op":"select","mode":"account"}),
        Some("owner"),
    )
    .unwrap();
    assert_eq!(account["settings"]["todos"], false);
    assert_eq!(account["settings"]["automaticBackup"], false);
    assert_eq!(account["settings"]["paused"], true);
    assert_eq!(account["settings"]["bookmarks"], false);
    assert!(account["settings"].get("shortcuts").is_none());
    for key in ["habits", "reminders", "notes", "fantasy"] {
        assert_eq!(
            account["settings"][key], true,
            "missing {key} should default on"
        );
    }
}

#[test]
fn note_reads_only_return_the_requested_part_in_the_active_space() {
    let mut db = open(Path::new(":memory:")).unwrap();
    let lease = local(&mut db);
    let read = json!({"op":"readObject","kind":"notes","lease":lease});
    let mut catalog = read.clone();
    catalog["part"] = json!("library");
    assert_eq!(execute(&mut db, &catalog, None).unwrap(), Value::Null);

    let mut bodies = serde_json::Map::new();
    let entries: Vec<_> = (0..7)
        .map(|i| {
            let body = match i {
                1 => "aye:encrypted-note:2:once:salt:device:ticket:iv:sealed".into(),
                2 => "aye:encrypted-note:2:short:header".into(),
                3 => "aye:encrypted-note:1:a:b:c:d".into(),
                4 => "aye:encrypted-note:2:once:salt:device:ticket:".into(),
                _ => format!("笔记 {i}\0\n{}", "x".repeat(95000)),
            };
            let hash = format!("{:x}", Sha256::digest(body.as_bytes()));
            bodies.insert(hash.clone(), Value::String(body));
            json!({"id":uuid(),"kind":"document","title":format!("笔记 {i}"),"updatedAt":i,
                "deletedAt":null,"parentId":null,"hash":hash})
        })
        .collect();
    let library = json!({"generation":5,"entries":entries,"baseline":{"owner":"previous","catalog":{"entries":[]}}});
    let data = json!({"library":library,"bodies":bodies,"drafts":[{
        "id":uuid(),"documentId":entries[0]["id"],"title":"草稿","baseHash":entries[0]["hash"],
        "updatedAt":9,"markdown":"尚未保存"
    },{
        "id":uuid(),"documentId":entries[2]["id"],"title":"另一份","baseHash":entries[2]["hash"],
        "updatedAt":10,"markdown":"另一个文档的草稿"
    }]});
    let mut write =
        json!({"op":"writeObject","kind":"notes","lease":lease,"version":0,"data":data});
    assert_eq!(execute(&mut db, &write, None).unwrap(), 1);
    assert_eq!(
        execute(&mut db, &catalog, None).unwrap(),
        json!({"version":1,"data":{"library":library}})
    );

    let keys: Vec<_> = entries.iter().map(|entry| entry["hash"].clone()).collect();
    let mut document = read.clone();
    document["part"] = json!("document");
    document["hashes"] = json!([keys[0]]);
    document["documentId"] = entries[0]["id"].clone();
    assert_eq!(
        execute(&mut db, &document, None).unwrap(),
        json!({"version":1,"data":{"body":bodies[keys[0].as_str().unwrap()],"drafts":[data["drafts"][0]]}})
    );
    document["hashes"] = json!([keys[1]]);
    assert_eq!(execute(&mut db, &document, None), Err(Error::Changed));
    document["hashes"] = json!([keys[0], keys[1]]);
    assert_eq!(execute(&mut db, &document, None), Err(Error::Invalid));
    let mut drafts = read.clone();
    drafts["part"] = json!("drafts");
    assert_eq!(
        execute(&mut db, &drafts, None).unwrap()["data"],
        json!({"drafts":data["drafts"]})
    );
    drafts["documentId"] = entries[2]["id"].clone();
    assert_eq!(
        execute(&mut db, &drafts, None).unwrap()["data"],
        json!({"drafts":[data["drafts"][1]]})
    );
    drafts["documentId"] = json!("bad");
    assert_eq!(execute(&mut db, &drafts, None), Err(Error::Invalid));
    let mut protection = read.clone();
    protection["part"] = json!("protection");
    protection["hashes"] = json!(keys);
    assert_eq!(
        execute(&mut db, &protection, None).unwrap()["data"],
        json!({"protected":[keys[1],keys[3]]})
    );
    protection["hashes"] = json!(vec![&keys[0]; 241]);
    assert_eq!(execute(&mut db, &protection, None), Err(Error::Invalid));
    let mut query = read.clone();
    query["part"] = json!("bodies");
    query["hashes"] = json!(&keys[..6]);
    bodies.remove(keys[6].as_str().unwrap());
    assert_eq!(
        execute(&mut db, &query, None).unwrap(),
        json!({"version":1,"data":{"bodies":bodies}})
    );
    query["hashes"] = json!(["0".repeat(64)]);
    assert_eq!(
        execute(&mut db, &query, None).unwrap()["data"],
        json!({"bodies":{}})
    );
    for invalid in [json!(keys), json!([]), json!(["bad"]), Value::Null] {
        query["hashes"] = invalid;
        assert_eq!(execute(&mut db, &query, None), Err(Error::Invalid));
    }
    write["version"] = json!(1);
    write["part"] = json!("library");
    assert_eq!(execute(&mut db, &write, None), Err(Error::Invalid));
    assert_eq!(
        execute(&mut db, &read, None).unwrap(),
        json!({"version":1,"data":data})
    );
    for (kind, part) in [
        ("bookmarks", "library"),
        ("bookmarks", "drafts"),
        ("notes", "document"),
        ("notes", "unknown"),
    ] {
        let bad = json!({"op":"readObject","kind":kind,"part":part,"lease":lease});
        assert_eq!(execute(&mut db, &bad, None), Err(Error::Invalid));
    }
    db.execute("UPDATE objects SET data='[]' WHERE kind='notes'", [])
        .unwrap();
    query["hashes"] = json!([keys[0]]);
    assert_eq!(execute(&mut db, &query, None), Err(Error::Invalid));
    assert_eq!(execute(&mut db, &catalog, None), Err(Error::Invalid));
    let account = execute(
        &mut db,
        &json!({"op":"select","mode":"account"}),
        Some("alice"),
    )
    .unwrap();
    assert_eq!(execute(&mut db, &catalog, None), Err(Error::Changed));
    catalog["lease"] = account["lease"].clone();
    assert_eq!(execute(&mut db, &catalog, None).unwrap(), Value::Null);
}

#[test]
fn check_in_preserves_sync_state_and_rechecks_conflicts() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("habits.db");
    let mut db = open(&path).unwrap();
    let lease = local(&mut db);
    let id = uuid();
    let record = json!({"id":uuid(),"date":"2026-12-02","amount":5,"activity":"阅读","reflection":"读完第一章"});
    let plan = json!({"start":"2026-12-01","weeks":8,"weekdays":[2,4,6],"noteId":"","sections":["","","","","","",""],"activities":["阅读"],"archived":false,"pinned":true});
    let goal = json!({"id":id,"title":"阅读","unit":"minutes","period":"week","target":90,"records":[],"paused":false,"plan":plan});
    let mut data = json!({"version":5,"habits":[goal],"baseline":[goal],"pendingWriteRevision":4,"deletedIds":[uuid()]});
    let read = json!({"op":"readObject","kind":"habits","lease":lease});
    let view =
        json!({"op":"readObject","kind":"habits","lease":lease,"part":"checkIn","knownVersion":5});
    let mut write = json!({"op":"writeObject","kind":"habits","lease":lease,"version":1,"edit":{"type":"record","id":id,"record":record}});
    let create = json!({"op":"writeObject","kind":"habits","lease":lease,"version":0,"data":data});
    assert_eq!(execute(&mut db, &create, None).unwrap(), 1);
    assert_eq!(
        execute(&mut db, &view, None).unwrap(),
        json!({"version":1,"data":{"version":5}})
    );
    let mut wrong = write.clone();
    wrong["kind"] = json!("notes");
    assert_eq!(execute(&mut db, &wrong, None), Err(Error::Invalid));
    for (key, value) in [
        ("data", data.clone()),
        ("kind", json!("bookmarks")),
        ("lease", json!(uuid())),
        ("part", json!("checkIn")),
        ("version", json!(0)),
    ] {
        let mut bad = write.clone();
        bad[key] = value;
        assert!(execute(&mut db, &bad, None).is_err());
    }
    for (key, value) in [
        ("amount", json!(0)),
        ("date", json!("2026-02-29")),
        ("activity", json!("跑步")),
        ("baseline", json!([])),
        ("reflection", json!("字".repeat(1001))),
    ] {
        let mut bad = write.clone();
        bad["edit"]["record"][key] = value;
        assert_eq!(execute(&mut db, &bad, None), Err(Error::Invalid));
    }
    db.execute_batch(
        "CREATE TRIGGER stop_save BEFORE UPDATE ON objects BEGIN SELECT RAISE(ABORT,'stop'); END;",
    )
    .unwrap();
    assert!(execute(&mut db, &write, None).is_err());
    db.execute_batch("DROP TRIGGER stop_save").unwrap();
    assert_eq!(execute(&mut db, &read, None).unwrap()["data"], data);
    assert_eq!(execute(&mut db, &write, None).unwrap(), 2);
    drop(db);
    let mut db = open(&path).unwrap();
    assert_eq!(execute(&mut db, &write, None), Err(Error::Conflict));
    write["version"] = json!(2);
    assert!(execute(&mut db, &write, None).is_err());
    data["habits"][0]["records"] = json!([record]);
    data["version"] = json!(6);
    assert_eq!(
        execute(&mut db, &read, None).unwrap(),
        json!({"version":2,"data":data})
    );
    assert_eq!(
        execute(&mut db, &view, None).unwrap(),
        json!({"version":2,"data":{"version":6,"habits":data["habits"]}})
    );
    write["edit"]["record"]["id"] = json!(uuid());
    for (index, key) in ["/paused", "/plan/archived"].iter().enumerate() {
        let mut disabled = data.clone();
        *disabled["habits"][0].pointer_mut(key).unwrap() = json!(true);
        disabled["version"] = json!(7 + index);
        let save = json!({"op":"writeObject","kind":"habits","lease":lease,"version":2+index,"data":disabled});
        write["version"] = execute(&mut db, &save, None).unwrap();
        assert_eq!(execute(&mut db, &write, None), Err(Error::Invalid));
        assert_eq!(execute(&mut db, &read, None).unwrap()["data"], disabled);
    }
}

#[test]
fn note_edits_preserve_other_windows_and_recover_after_failure() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("notes.db");
    let mut db = open(&path).unwrap();
    let lease = local(&mut db);
    let digest = |s: &str| format!("{:x}", Sha256::digest(s.as_bytes()));
    let old = digest("old");
    let hash = digest("new");
    let first = uuid();
    let second = uuid();
    let draft = json!({"id":uuid(),"documentId":first,"baseHash":old,"title":"正文","updatedAt":5,"markdown":"new"});
    let mut other = draft.clone();
    other["id"] = json!(uuid());
    let baseline = json!({"owner":"owner","catalog":{"revision":1,"entries":[]}});
    let data = json!({"library":{"entries":[
        {"id":first,"title":"正文","kind":"document","parentId":null,"deletedAt":null,"updatedAt":1,"hash":old},
        {"id":second,"title":"副本","kind":"document","parentId":null,"deletedAt":null,"updatedAt":2,"hash":old}],
        "generation":1,"baseline":baseline},"bodies":{(old.clone()):"old"},"drafts":[other]});
    let read = json!({"op":"readObject","kind":"notes","lease":lease});
    let state = json!({"op":"readObject","kind":"notes","lease":lease,"part":"draftState","documentId":first,"draftId":draft["id"]});
    let create = json!({"op":"writeObject","kind":"notes","lease":lease,"version":0,"data":data});
    let mut write = json!({"op":"writeObject","kind":"notes","lease":lease,"version":1,"edit":{"type":"draft","draft":draft}});
    let mut commit = json!({"op":"writeObject","kind":"notes","lease":lease,"version":2,"edit":{"type":"commit","draft":draft,"hash":hash,"updatedAt":10}});
    assert_eq!(execute(&mut db, &create, None).unwrap(), 1);
    assert_eq!(
        execute(&mut db, &state, None).unwrap(),
        json!({"version":1,"data":{"encrypted":false,"draft":null}})
    );
    assert_eq!(execute(&mut db, &write, None).unwrap(), 2);
    assert_eq!(execute(&mut db, &write, None), Err(Error::Conflict));
    drop(db);
    let mut db = open(&path).unwrap();
    assert_eq!(
        execute(&mut db, &state, None).unwrap(),
        json!({"version":2,"data":{"encrypted":false,"draft":draft}})
    );
    let saved = execute(&mut db, &read, None).unwrap();
    db.execute_batch(
        "CREATE TRIGGER stop_save BEFORE UPDATE ON objects BEGIN SELECT RAISE(ABORT,'stop'); END;",
    )
    .unwrap();
    assert!(execute(&mut db, &commit, None).is_err());
    db.execute_batch("DROP TRIGGER stop_save").unwrap();
    for (key, value) in [
        ("data", data.clone()),
        ("kind", json!("habits")),
        ("part", json!("library")),
        ("version", json!(0)),
    ] {
        let mut bad = commit.clone();
        bad[key] = value;
        assert_eq!(execute(&mut db, &bad, None), Err(Error::Invalid));
    }
    for (key, value) in [
        ("hash", json!(old)),
        ("updatedAt", json!(-1)),
        ("type", json!("rename")),
    ] {
        let mut bad = commit.clone();
        bad["edit"][key] = value;
        assert!(execute(&mut db, &bad, None).is_err());
    }
    assert_eq!(execute(&mut db, &read, None).unwrap(), saved);
    write["version"] = json!(2);
    write["edit"]["draft"]["markdown"] = json!("newer");
    write["edit"]["draft"]["updatedAt"] = json!(6);
    assert_eq!(execute(&mut db, &write, None).unwrap(), 3);
    assert_eq!(execute(&mut db, &commit, None), Err(Error::Conflict));
    commit["version"] = json!(3);
    assert_eq!(execute(&mut db, &commit, None).unwrap(), 4);
    let updated = execute(&mut db, &read, None).unwrap();
    let after = &updated["data"];
    assert_eq!(after["library"]["entries"][0]["hash"], hash);
    assert_eq!(after["library"]["entries"][0]["updatedAt"], 10);
    assert_eq!(
        after["library"]["entries"][1],
        data["library"]["entries"][1]
    );
    assert_eq!(after["library"]["generation"], 2);
    assert_eq!(after["library"]["baseline"], baseline);
    assert_eq!(
        after["bodies"],
        json!({(hash.clone()):"new",(old.clone()):"old"})
    );
    assert_eq!(after["drafts"], json!([other, write["edit"]["draft"]]));
    commit["version"] = json!(4);
    commit["edit"]["draft"] = write["edit"]["draft"].clone();
    commit["edit"]["hash"] = json!(digest("newer"));
    assert!(execute(&mut db, &commit, None).is_err());
    assert_eq!(execute(&mut db, &read, None).unwrap(), updated);
    commit["edit"]["draft"]["baseHash"] = json!(hash);
    write["version"] = json!(4);
    write["edit"]["draft"] = commit["edit"]["draft"].clone();
    assert_eq!(execute(&mut db, &write, None).unwrap(), 5);
    commit["version"] = json!(5);
    assert_eq!(execute(&mut db, &commit, None).unwrap(), 6);
    let final_data = execute(&mut db, &read, None).unwrap();
    assert_eq!(final_data["data"]["drafts"], json!([other]));
    assert_eq!(
        final_data["data"]["bodies"],
        json!({(digest("newer")):"newer",(old):"old"})
    );
    let file = execute(
        &mut db,
        &json!({"op":"export","lease":lease,"modules":["notes"]}),
        None,
    )
    .unwrap();
    let mut expected = final_data["data"].clone();
    expected["library"]
        .as_object_mut()
        .unwrap()
        .remove("baseline");
    assert_eq!(file["payload"]["objects"]["notes"], expected);
    let copy = execute(
        &mut db,
        &json!({"op":"restoreBackup","lease":lease,"file":file,"label":"copy"}),
        None,
    )
    .unwrap();
    let selected = execute(
        &mut db,
        &json!({"op":"select","mode":"copy","lease":lease,"id":copy}),
        None,
    )
    .unwrap();
    let restored = execute(
        &mut db,
        &json!({"op":"readObject","lease":selected["lease"],"kind":"notes"}),
        None,
    )
    .unwrap();
    assert_eq!(restored["data"], expected);
    execute(
        &mut db,
        &json!({"op":"select","mode":"account"}),
        Some("alice"),
    )
    .unwrap();
    assert_eq!(execute(&mut db, &write, None), Err(Error::Changed));
    assert_eq!(execute(&mut db, &state, None), Err(Error::Changed));
}

#[test]
fn note_edits_recheck_protection_and_deleted_parents() {
    let mut db = open(Path::new(":memory:")).unwrap();
    let lease = local(&mut db);
    let folder = uuid();
    let document = uuid();
    let sealed = "aye:encrypted-note:2:a:b:c:d";
    let hash = format!("{:x}", Sha256::digest(sealed.as_bytes()));
    let data = json!({"library":{"generation":0,"entries":[
        {"id":folder,"title":"目录","kind":"folder","hash":null,"parentId":null,"updatedAt":2,"deletedAt":3},
        {"id":document,"title":"文档","kind":"document","hash":hash,"parentId":folder,"updatedAt":1,"deletedAt":null}]},
        "bodies":{(hash.clone()):sealed},"drafts":[]});
    let draft = json!({"id":uuid(),"title":"文档","documentId":document,"baseHash":hash,"updatedAt":4,"markdown":"plain"});
    let mut write = json!({"op":"writeObject","kind":"notes","version":1,"lease":lease,"edit":{"type":"draft","draft":draft}});
    let state = json!({"op":"readObject","kind":"notes","lease":lease,"part":"draftState","documentId":document,"draftId":draft["id"]});
    execute(
        &mut db,
        &json!({"op":"writeObject","kind":"notes","version":0,"lease":lease,"data":data}),
        None,
    )
    .unwrap();
    assert_eq!(execute(&mut db, &write, None), Err(Error::Invalid));
    assert_eq!(
        execute(&mut db, &state, None).unwrap(),
        json!({"version":1,"data":{"encrypted":true,"draft":null}})
    );
    write["edit"]["draft"]["markdown"] = json!(sealed);
    assert_eq!(execute(&mut db, &write, None).unwrap(), 2);
    write["version"] = json!(2);
    write["edit"]["type"] = json!("commit");
    write["edit"]["hash"] = json!(hash);
    write["edit"]["updatedAt"] = json!(5);
    assert_eq!(execute(&mut db, &write, None), Err(Error::Invalid));
    assert_eq!(
        execute(&mut db, &state, None).unwrap()["data"]["draft"],
        write["edit"]["draft"]
    );
}

#[test]
fn workbench_preferences_keep_order_and_pending_state_in_their_own_space() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("test.db");
    let mut db = open(&path).unwrap();
    let account = json!({"op":"select","mode":"account"});
    let alice = execute(&mut db, &account, Some("alice")).unwrap();
    let read = json!({"op":"readObject","kind":"shortcuts","lease":alice["lease"]});
    let data = json!({
        "ids":["action-note","action-task"],"revision":2,"pending":true,
        "searchEngine":"bing","sidebarOpen":false
    });
    let mut write = json!({"op":"writeObject","kind":"shortcuts","lease":alice["lease"],"version":0,"data":data});
    assert_eq!(execute(&mut db, &write, None).unwrap(), 1);
    assert_eq!(execute(&mut db, &write, None), Err(Error::Conflict));
    write["version"] = json!(1);
    write["data"]["ids"] = json!(["action-note", "action-note"]);
    assert_eq!(execute(&mut db, &write, None), Err(Error::Invalid));
    write["data"] = json!({"ids":null,"revision":2,"pending":true,"sidebarOpen":false});
    assert_eq!(execute(&mut db, &write, None).unwrap(), 2);
    write["version"] = json!(2);
    write["data"] = data.clone();
    assert_eq!(execute(&mut db, &write, None).unwrap(), 3);
    drop(db);

    let mut db = open(&path).unwrap();
    assert_eq!(execute(&mut db, &read, None).unwrap()["data"], data);
    let backup = execute(
        &mut db,
        &json!({"op":"export","lease":alice["lease"]}),
        None,
    )
    .unwrap();
    assert_eq!(backup["payload"]["objects"].get("shortcuts"), None);
    let bob = execute(&mut db, &account, Some("bob")).unwrap();
    assert_eq!(execute(&mut db, &read, None), Err(Error::Changed));
    let read_bob = json!({"op":"readObject","kind":"shortcuts","lease":bob["lease"]});
    assert!(execute(&mut db, &read_bob, None).unwrap().is_null());
}

#[test]
fn failed_import_and_stale_writer_never_publish() {
    let mut db = open(Path::new(":memory:")).unwrap();
    let lease = local(&mut db);
    let mut bad = sample();
    bad["projects"][0]["tasks"][0]["title"] = json!("");
    assert_eq!(board::write(&db, "guest", &bad), Err(Error::Invalid));
    assert_eq!(board::read(&db, "guest").unwrap()["revision"], 0);
    board::write(&db, "guest", &sample()).unwrap();
    let mut next = sample();
    next["revision"] = json!(5);
    let cmd = json!({"op":"save","lease":lease,"expected":4,"board":next});
    execute(&mut db, &cmd, None).unwrap();
    assert_eq!(execute(&mut db, &cmd, None), Err(Error::Conflict));
    assert_eq!(board::read(&db, "guest").unwrap(), next);
}

#[test]
fn local_archive_boundary_paging_and_restore() {
    let mut db = open(Path::new(":memory:")).unwrap();
    let lease = local(&mut db);
    let mut board = sample();
    let mut tasks = Vec::new();
    for i in 0..30 {
        let mut task = board["projects"][0]["tasks"][1].clone();
        task["id"] = json!(uuid());
        task["title"] = json!(format!("验证%{i}"));
        task["completedOn"] = json!(if i < 28 { "2026-01-31" } else { "2026-02-01" });
        tasks.push(task);
    }
    board["projects"][0]["tasks"] = json!(tasks);
    board::write(&db, "guest", &board).unwrap();
    let now = "2026-04-30T12:00:00Z";
    assert_eq!(
        archive::move_completed(&db, "guest", "automatic", now).unwrap()["archived"],
        28
    );
    let req =
        json!({"op":"history","query":{"page":2,"search":"验证%","month":"2026-01"},"lease":lease});
    let page = execute(&mut db, &req, None).unwrap();
    assert_eq!(page["page"], 1);
    assert_eq!(page["items"].as_array().unwrap().len(), 3);
    let id = &page["items"][0]["id"];
    let detail = json!({"op":"detail","lease":lease,"id":id});
    assert_eq!(
        execute(&mut db, &detail, None).unwrap()["completedOn"],
        "2026-01-31"
    );
    let stats = json!({"op":"stats","lease":lease});
    assert_eq!(execute(&mut db, &stats, None).unwrap()["total"], 28);
    execute(
        &mut db,
        &json!({"op":"restore","lease":lease,"id":id,"operation":uuid(),"expected":5}),
        None,
    )
    .unwrap();
    assert_eq!(execute(&mut db, &detail, None), Err(Error::Conflict));
    db.execute(
        "UPDATE archives SET restored='2026-02-01T00:00:00Z' WHERE restored IS NOT NULL",
        [],
    )
    .unwrap();
    assert_eq!(
        archive::move_completed(&db, "guest", "automatic", now).unwrap()["archived"],
        0
    );
    db.execute(
        "UPDATE archives SET restored='2026-01-31T23:59:59Z' WHERE restored IS NOT NULL",
        [],
    )
    .unwrap();
    assert_eq!(
        archive::move_completed(&db, "guest", "automatic", now).unwrap()["archived"],
        1
    );
    assert_eq!(execute(&mut db, &stats, None).unwrap()["total"], 28);
    db.execute("DELETE FROM projects WHERE space='guest'", [])
        .unwrap();
    execute(
        &mut db,
        &json!({"op":"restore","lease":lease,"id":id,"operation":uuid(),"expected":7}),
        None,
    )
    .unwrap();
    assert_eq!(
        board::read(&db, "guest").unwrap()["projects"][0]["title"],
        "收件箱"
    );
    let file = execute(&mut db, &json!({"op":"export","lease":lease}), None).unwrap();
    let copy = execute(
        &mut db,
        &json!({"op":"restoreBackup","lease":lease,"label":"recovered","file":file}),
        None,
    )
    .unwrap();
    assert_eq!(
        board::read(&db, text(&copy).unwrap()).unwrap(),
        board::read(&db, "guest").unwrap()
    );
}

#[test]
fn invalid_archive_attempts_never_publish_a_change_or_replay_across_leases() {
    let mut db = open(Path::new(":memory:")).unwrap();
    let lease = local(&mut db);
    board::write(&db, "guest", &sample()).unwrap();
    let request =
        json!({"op":"archive","scope":"all","operation":uuid(),"lease":lease,"expected":4});
    for (field, value) in [
        ("expected", Value::Null),
        ("expected", json!(-1)),
        ("operation", json!("invalid")),
        ("scope", json!("invalid")),
    ] {
        let mut bad = request.clone();
        bad[field] = value;
        assert_eq!(execute(&mut db, &bad, None), Err(Error::Invalid));
    }
    assert_eq!(board::read(&db, "guest").unwrap(), sample());
    assert_eq!(execute(&mut db, &request, None).unwrap(), 1);
    let account = execute(
        &mut db,
        &json!({"op":"select","mode":"account"}),
        Some("other"),
    )
    .unwrap();
    assert_eq!(execute(&mut db, &request, None), Err(Error::Changed));
    let automatic =
        json!({"op":"archive","scope":"automatic","operation":uuid(),"lease":account["lease"]});
    assert_eq!(execute(&mut db, &automatic, None).unwrap(), 0);
    let count: i64 = db
        .query_row("SELECT COUNT(*) FROM operation_results", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count, 1);
}

#[test]
fn competing_windows_archive_and_restore_once() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("windows.db");
    let mut first = open(&path).unwrap();
    let lease = local(&mut first);
    board::write(&first, "guest", &sample()).unwrap();
    let mut second = open(&path).unwrap();
    let history = json!({"op":"history","lease":lease,"query":{"page":0,"search":""}});
    for revision in [4, 5] {
        let page = execute(&mut first, &history, None).unwrap();
        assert_eq!(page, execute(&mut second, &history, None).unwrap());
        let mut action = if revision == 4 {
            json!({"op":"archive","scope":"all"})
        } else {
            json!({"op":"restore","id":page["items"][0]["id"]})
        };
        action["expected"] = json!(revision);
        action["lease"] = lease.clone();
        action["operation"] = json!(uuid());
        let mut other = action.clone();
        other["operation"] = json!(uuid());
        let gate = std::sync::Barrier::new(2);
        let race = |db: &mut Connection, req: &Value| {
            gate.wait();
            execute(db, req, None)
        };
        let (a, b) = std::thread::scope(|s| {
            let a = s.spawn(|| race(&mut first, &action));
            let b = race(&mut second, &other);
            (a.join().unwrap(), b)
        });
        let (winner, result, loser) = if a.is_ok() {
            (&action, a, b)
        } else {
            (&other, b, a)
        };
        assert_eq!(loser, Err(Error::Conflict));
        assert!(result.is_ok());
        assert_eq!(execute(&mut second, winner, None), result);
        assert_eq!(page["revision"], revision);
        let refreshed = execute(&mut first, &history, None).unwrap();
        assert_eq!(refreshed["revision"], revision + 1);
        assert_eq!(refreshed["total"], 5 - revision);
    }
    let board = board::read(&first, "guest").unwrap();
    assert_eq!(board["projects"][0]["tasks"].as_array().unwrap().len(), 3);
    assert_eq!(
        board["projects"][0]["tasks"][2],
        sample()["projects"][0]["tasks"][1]
    );
}

#[test]
fn old_archive_page_cannot_restore_a_replacement_or_change_destination() {
    let mut db = open(Path::new(":memory:")).unwrap();
    let lease = local(&mut db);
    let mut seed = sample();
    let project = &mut seed["projects"][0];
    project["tasks"][1]["plan"] = project["tasks"][0]["plan"].clone();
    let mut task = project["tasks"][1].clone();
    let pid = project["id"].clone();
    board::write(&db, "guest", &seed).unwrap();
    let archive = |expected: i64| json!({"op":"archive","lease":lease,"scope":"all","operation":uuid(),"expected":expected});
    execute(&mut db, &archive(4), None).unwrap();
    let history = json!({"op":"history","lease":lease,"query":{"page":0,"search":""}});
    let page = execute(&mut db, &history, None).unwrap();
    let id = &page["items"][0]["id"];
    let restore = |expected: i64| json!({"op":"restore","lease":lease,"id":id,"operation":uuid(),"expected":expected});
    execute(&mut db, &restore(5), None).unwrap();
    task["title"] = json!("新版");
    let save = json!({"op":"save","lease":lease,"expected":6,"operation":uuid(),"command":edit_command(&pid,&task)});
    execute(&mut db, &save, None).unwrap();
    execute(&mut db, &archive(7), None).unwrap();
    assert_eq!(execute(&mut db, &restore(5), None), Err(Error::Conflict));
    assert_eq!(
        execute(&mut db, &history, None).unwrap()["items"][0]["id"],
        *id
    );
    let mut board = board::read(&db, "guest").unwrap();
    board["projects"][0]["archived"] = json!(true);
    board["revision"] = json!(9);
    let switch = json!({"op":"save","lease":lease,"expected":8,"operation":uuid(),"board":board,"command":{"type":"project.archive","id":pid,"archived":true}});
    execute(&mut db, &switch, None).unwrap();
    assert_eq!(execute(&mut db, &restore(8), None), Err(Error::Conflict));
    assert_eq!(board::read(&db, "guest").unwrap(), board);
    execute(&mut db, &restore(9), None).unwrap();
    let after = board::read(&db, "guest").unwrap();
    assert_eq!(after["projects"][2]["title"], "收件箱");
    assert_eq!(after["projects"][2]["tasks"], json!([task]));
}

#[test]
fn archive_receipts_survive_restart_and_roll_back_with_the_queue() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("receipts.db");
    let mut db = open(&path).unwrap();
    let space = execute(
        &mut db,
        &json!({"op":"select","mode":"account"}),
        Some("user"),
    )
    .unwrap();
    let lease = &space["lease"];
    let key = text(&space["id"]).unwrap();
    board::write(&db, key, &sample()).unwrap();
    let archive =
        json!({"op":"archive","lease":lease,"scope":"all","expected":4,"operation":uuid()});
    let history = json!({"op":"history","lease":lease,"query":{"page":0,"search":""}});
    let mut action = archive.clone();
    let queue = json!({"op":"queue","lease":lease});
    let mut empty = Value::Null;
    for step in 0..2 {
        let board = board::read(&db, key).unwrap();
        let page = execute(&mut db, &history, None).unwrap();
        db.execute_batch("CREATE TEMP TRIGGER interrupt BEFORE INSERT ON operation_results BEGIN SELECT RAISE(ABORT,'interrupt'); END;").unwrap();
        assert_eq!(execute(&mut db, &action, None), Err(Error::Conflict));
        assert_eq!(board::read(&db, key).unwrap(), board);
        assert_eq!(execute(&mut db, &history, None).unwrap(), page);
        assert!(execute(&mut db, &queue, None).unwrap().is_null());
        drop(db);
        db = open(&path).unwrap();
        let result = execute(&mut db, &action, None).unwrap();
        drop(db);
        db = open(&path).unwrap();
        assert_eq!(execute(&mut db, &action, None).unwrap(), result);
        let item = execute(&mut db, &queue, None).unwrap();
        assert_eq!(item["body"]["base"], sample()["projects"][0]["tasks"][1]);
        assert_eq!(item["revision"], 5 + step);
        if step == 0 {
            empty =
                json!({"op":"archive","lease":lease,"scope":"all","expected":5,"operation":uuid()});
            assert_eq!(execute(&mut db, &empty, None).unwrap(), 0);
            action = json!({"op":"restore","lease":lease,"id":item["body"]["command"]["archiveId"],"expected":5,"operation":uuid()});
            let ack = json!({"op":"ack","lease":lease,"operation":item["operation"],"revision":5});
            execute(&mut db, &ack, None).unwrap();
        }
    }
    assert_eq!(execute(&mut db, &empty, None).unwrap(), 0);
    empty["expected"] = json!(6);
    assert_eq!(execute(&mut db, &empty, None), Err(Error::Conflict));
    assert_eq!(board::read(&db, key).unwrap()["revision"], 6);
    let block = json!({"op":"block","lease":lease,"operation":action["operation"],"revision":6,"current":null});
    execute(&mut db, &block, None).unwrap();
    let project = &sample()["projects"][0];
    for (expected, index) in [(6, 1), (7, 0)] {
        let mut edit = edit_command(&project["id"], &project["tasks"][index]);
        edit["title"] = json!("edit");
        let save = json!({"op":"save","lease":lease,"operation":uuid(),"expected":expected,"command":edit});
        execute(&mut db, &save, None).unwrap();
    }
    let next = execute(&mut db, &queue, None).unwrap();
    assert_eq!(next["body"]["command"]["id"], project["tasks"][0]["id"]);
}

#[test]
fn outbox_is_durable_ordered_and_idempotent() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("outbox.db");
    let mut db = open(&path).unwrap();
    let account = execute(
        &mut db,
        &json!({"op":"select","mode":"account"}),
        Some("user"),
    )
    .unwrap();
    let lease = &account["lease"];
    let key = text(&account["id"]).unwrap();
    board::write(&db, key, &sample()).unwrap();
    let mut next = sample();
    next["revision"] = json!(5);
    next["projects"][0]["title"] = json!("first");
    let pid = next["projects"][0]["id"].clone();
    let save = json!({"op":"save","lease":lease,"operation":uuid(),"board":next,"expected":4,
      "command":{"type":"project.edit","id":pid,"title":"first"}});
    execute(&mut db, &save, None).unwrap();
    execute(&mut db, &save, None).unwrap();
    let mut invalid = save.clone();
    invalid["command"]["title"] = json!("changed");
    assert_eq!(execute(&mut db, &invalid, None), Err(Error::Conflict));
    let archive =
        json!({"op":"archive","scope":"all","lease":lease,"operation":uuid(),"expected":5});
    assert_eq!(execute(&mut db, &archive, None).unwrap(), 1);
    assert_eq!(execute(&mut db, &archive, None).unwrap(), 1);
    drop(db);
    let mut db = open(&path).unwrap();
    let queue = json!({"op":"queue","lease":lease});
    let first = execute(&mut db, &queue, None).unwrap();
    assert_eq!(first["operation"], save["operation"]);
    let ack = json!({"op":"ack","operation":first["operation"],"revision":first["revision"],"lease":lease});
    execute(&mut db, &ack, None).unwrap();
    assert_eq!(execute(&mut db, &ack, None), Err(Error::Conflict));
    let second = execute(&mut db, &queue, None).unwrap();
    assert_eq!(second["body"]["command"]["type"], "history.archive");
    assert_eq!(second["body"]["base"]["title"], "校对");
    let guest = local(&mut db);
    assert_eq!(execute(&mut db, &queue, None), Err(Error::Changed));
    assert_eq!(
        execute(&mut db, &json!({"op":"queue","lease":guest}), None),
        Err(Error::Denied)
    );
    let back = execute(
        &mut db,
        &json!({"op":"select","mode":"account"}),
        Some("user"),
    )
    .unwrap();
    let mut replay = archive.clone();
    replay["lease"] = back["lease"].clone();
    assert_ne!(replay["lease"], archive["lease"]);
    assert_eq!(execute(&mut db, &archive, None), Err(Error::Changed));
    assert_eq!(execute(&mut db, &replay, None).unwrap(), 1);
    assert_eq!(
        execute(&mut db, &json!({"op":"queue","lease":back["lease"]}), None).unwrap(),
        second
    );
}

#[test]
fn pages_resume_atomically_and_reject_changes_during_download() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("client.db");
    let mut db = open(&path).unwrap();
    let account = execute(
        &mut db,
        &json!({"op":"select","mode":"account"}),
        Some("owner"),
    )
    .unwrap();
    let lease = &account["lease"];
    let mut project = sample()["projects"][0].clone();
    let task = project["tasks"][0].clone();
    let pid = project["id"].clone();
    project.as_object_mut().unwrap().remove("tasks");
    let first = json!({"op":"receive","lease":lease,"cursor":{"since":0},"page":{"status":"ready","through":5,"next":"3","entries":[{"kind":"task","id":task["id"],"project":pid,"value":task,"position":0}]}});
    let result = execute(&mut db, &first, None).unwrap();
    assert_eq!(execute(&mut db, &first, None).unwrap()["retry"], true);
    drop(db);
    let mut db = open(&path).unwrap();
    let read = json!({"op":"board","lease":lease});
    assert_eq!(
        execute(&mut db, &read, None).unwrap()["projects"],
        json!([])
    );
    let final_page = json!({"op":"receive","lease":lease,"cursor":result["cursor"],"page":{"status":"ready","through":5,"next":null,"entries":[{"kind":"project","id":pid,"project":pid,"value":project,"position":0}]}});
    assert_eq!(
        execute(&mut db, &final_page, None).unwrap()["changed"],
        true
    );
    let mut board = execute(&mut db, &read, None).unwrap();
    assert_eq!(board["projects"][0]["tasks"][0], task);
    board["revision"] = json!(2);
    board["projects"][0]["title"] = json!("local");
    let save = json!({"op":"save","expected":1,"board":board,"lease":lease,"command":{"type":"project.edit","id":pid,"title":"local"}});
    execute(&mut db, &save, None).unwrap();
    let late = json!({"op":"receive","lease":lease,"cursor":{"since":5},"page":{"status":"ready","through":6,"next":null,"entries":[{"kind":"project","id":pid,"project":pid,"value":null,"position":0}]}});
    assert_eq!(execute(&mut db, &late, None).unwrap()["retry"], true);
    assert_eq!(execute(&mut db, &read, None).unwrap(), board);
}

#[test]
fn copies_are_explicit_and_backups_are_scoped() {
    let temp = tempfile::tempdir().unwrap();
    let mut db = open(&temp.path().join("copies.db")).unwrap();
    local(&mut db);
    let original = sample();
    board::write(&db, "guest", &original).unwrap();
    let auth = execute(
        &mut db,
        &json!({"op":"select","mode":"account"}),
        Some("user"),
    )
    .unwrap();
    let lease = &auth["lease"];
    let stats = json!({"op":"spaces","lease":lease});
    assert_eq!(execute(&mut db, &stats, None).unwrap()["tasks"], 0);
    let copy =
        json!({"op":"copyTasks","lease":lease,"revision":original["revision"],"source":"guest"});
    assert_eq!(execute(&mut db, &copy, None).unwrap(), true);
    assert_eq!(execute(&mut db, &copy, None).unwrap(), false);
    let counts = execute(&mut db, &stats, None).unwrap();
    assert_eq!(counts["tasks"], 3);
    assert!(number(&counts["pending"]).unwrap() >= 3);
    assert_eq!(board::read(&db, "guest").unwrap(), original);
    let id = counts["backups"][0]["id"].clone();
    assert_eq!(
        execute(
            &mut db,
            &json!({"op":"storedBackup","lease":lease,"id":id}),
            None
        )
        .unwrap()["payload"]["board"]["projects"],
        json!([])
    );
    let g = local(&mut db);
    assert_eq!(
        execute(
            &mut db,
            &json!({"op":"storedBackup","lease":g,"id":id}),
            None
        ),
        Err(Error::Denied)
    );
    for _ in 0..6 {
        execute(&mut db, &json!({"op":"snapshot","lease":g}), None).unwrap();
    }
    assert_eq!(
        execute(&mut db, &json!({"op":"spaces","lease":g}), None).unwrap()["backups"]
            .as_array()
            .unwrap()
            .len(),
        5
    );
}

#[test]
fn modules_reject_duplicate_creation_and_validate_backups_before_publishing() {
    let temp = tempfile::tempdir().unwrap();
    let mut db = open(&temp.path().join("modules.db")).unwrap();
    let lease = local(&mut db);
    let hash = format!("{:x}", Sha256::digest("测试".as_bytes()));
    let doc = uuid();
    let rule = json!({"id":"alarm1","kind":"alarm","target":"","date":"2027-05-01","time":"19:30","name":"晚饭","zone":"local","lead":10,"repeat":"once","weekdays":[],"enabled":true,"start":42});
    for invalid in [
        json!({"rules":[rule,rule]}),
        json!({"rules":[{"id":"x"}]}),
        json!({"rules":[],"voice":true}),
    ] {
        let write =
            json!({"op":"writeObject","lease":lease,"version":0,"kind":"reminders","data":invalid});
        assert_eq!(execute(&mut db, &write, None), Err(Error::Invalid));
    }
    for (kind, data) in [
        (
            "reminders",
            json!({"rules":[rule],"base":[],"sent":[{"id":"alarm1","at":50,"snooze":120}]}),
        ),
        (
            "habits",
            json!({"version":0,"habits":[{"id":uuid(),"title":"阅读","unit":"minutes","period":"week","target":90,"records":[{"id":uuid(),"date":"2026-12-02","amount":20,"activity":"阅读","reflection":"第一章\n第二章"}],"paused":false,"plan":{"start":"2026-12-01","weeks":8,"weekdays":[2,4,6],"noteId":doc,"sections":["","",hash,"","","",""],"activities":["阅读"],"archived":false,"pinned":true}}],"deletedIds":["old"]}),
        ),
        (
            "bookmarks",
            json!({"bookmarks":[],"pending":[],"conflicts":[]}),
        ),
        ("alarms", json!({"alarms":"[]","voice":"false"})),
        (
            "notes",
            json!({"library":{"generation":1,"entries":[{"kind":"document","hash":hash,"id":doc,"parentId":null,"title":"测试","updatedAt":42,"deletedAt":null,"rank":0,"favorite":true}]},"bodies":{(hash.clone()):"测试"},"drafts":[{"id":"d","documentId":doc,"title":"测试","baseHash":hash,"markdown":"草稿","updatedAt":42}]}),
        ),
    ] {
        let write = json!({"op":"writeObject","lease":lease,"version":0,"kind":kind,"data":data});
        assert_eq!(execute(&mut db, &write, None).unwrap(), 1);
        assert_eq!(execute(&mut db, &write, None), Err(Error::Conflict));
        assert_eq!(
            execute(
                &mut db,
                &json!({"op":"readObject","lease":lease,"kind":kind}),
                None
            )
            .unwrap()["data"],
            data
        );
    }
    let mut backup = execute(&mut db, &json!({"op":"export","lease":lease}), None).unwrap();
    assert!(backup["payload"]["objects"].get("alarms").is_none());
    assert_eq!(
        backup["payload"]["objects"]["reminders"],
        json!({"rules":[rule]})
    );
    assert!(backup["payload"]["objects"]["habits"]
        .get("deletedIds")
        .is_none());
    assert_eq!(
        backup["payload"]["objects"]["notes"]["drafts"][0]["markdown"],
        "草稿"
    );
    let copy = execute(
        &mut db,
        &json!({"op":"restoreBackup","lease":lease,"file":backup,"label":"copy"}),
        None,
    )
    .unwrap();
    assert!(copy.is_string());
    let just_notes = execute(
        &mut db,
        &json!({"op":"export","lease":lease,"modules":["notes"],"drafts":false}),
        None,
    )
    .unwrap();
    let preview = execute(
        &mut db,
        &json!({"op":"inspectBackup","lease":lease,"file":just_notes}),
        None,
    )
    .unwrap();
    assert_eq!(preview["modules"], json!(["notes"]));
    assert_eq!(
        just_notes["payload"]["objects"]["notes"]["drafts"],
        json!([])
    );
    assert_eq!(just_notes["payload"]["history"], json!([]));
    assert_eq!(
        just_notes["payload"]["objects"]["notes"]["library"]["entries"][0]["rank"],
        0
    );
    let folder = uuid();
    let mut invalid_activity = backup["payload"]["objects"]["habits"].clone();
    assert_eq!(
        invalid_activity["habits"][0]["records"][0]["activity"],
        "阅读"
    );
    invalid_activity["habits"][0]["records"][0]["activity"] = json!(" ");
    let mut invalid_reflection = backup["payload"]["objects"]["habits"].clone();
    assert_eq!(
        invalid_reflection["habits"][0]["records"][0]["reflection"],
        "第一章\n第二章"
    );
    invalid_reflection["habits"][0]["records"][0]["reflection"] = json!("字".repeat(1001));
    let mut missing_plan = backup["payload"]["objects"]["habits"].clone();
    missing_plan["habits"][0]
        .as_object_mut()
        .unwrap()
        .remove("plan");
    let mut invalid_plan = backup["payload"]["objects"]["habits"].clone();
    assert_eq!(invalid_plan["habits"][0]["plan"]["noteId"], doc);
    invalid_plan["habits"][0]["plan"]["weekdays"] = json!([2, 2]);
    for (kind, invalid) in [
        ("habits", invalid_reflection),
        ("habits", invalid_activity),
        ("habits", invalid_plan),
        ("habits", missing_plan),
        (
            "notes",
            json!({"library":{"generation":1,"entries":[{"id":folder,"kind":"folder","parentId":null,"hash":null,"updatedAt":0,"deletedAt":null,"title":"bad order","rank":240}]},"bodies":{},"drafts":[]}),
        ),
        (
            "notes",
            json!({"library":{"generation":1,"entries":[{"id":folder,"kind":"folder","parentId":folder,"hash":null,"updatedAt":0,"deletedAt":null,"title":"loop"}]},"bodies":{},"drafts":[]}),
        ),
        (
            "bookmarks",
            json!({"bookmarks":[{"id":"one","title":"invalid","url":"file:///private"}],"pending":[]}),
        ),
        (
            "habits",
            json!({"version":0,"habits":[{"id":"goal","title":"walk","period":"week","unit":"minutes","target":1,"paused":false,"records":[{"id":"record","amount":1,"date":"2025-02-29"}]}]}),
        ),
    ] {
        let mut corrupt = backup.clone();
        corrupt["payload"]["objects"][kind] = invalid;
        corrupt["checksum"] = json!(checksum(&corrupt["payload"]));
        assert_eq!(
            execute(
                &mut db,
                &json!({"op":"inspectBackup","lease":lease,"file":corrupt}),
                None
            ),
            Err(Error::Invalid)
        );
    }
    backup["payload"]["objects"]["notes"]["bodies"][&hash] = json!("bad");
    backup["checksum"] = json!(checksum(&backup["payload"]));
    assert_eq!(
        execute(
            &mut db,
            &json!({"op":"inspectBackup","lease":lease,"file":backup}),
            None
        ),
        Err(Error::Invalid)
    );
    let auth = execute(
        &mut db,
        &json!({"op":"select","mode":"account"}),
        Some("user"),
    )
    .unwrap();
    for kind in ["notes", "bookmarks", "habits"] {
        assert_eq!(
            execute(
                &mut db,
                &json!({"op":"readObject","lease":auth["lease"],"kind":kind}),
                None
            )
            .unwrap(),
            Value::Null
        );
    }
    assert_eq!(
        execute(
            &mut db,
            &json!({"op":"readObject","lease":auth["lease"],"kind":"alarms"}),
            None
        )
        .unwrap()["version"],
        1
    );
}

#[test]
fn archive_search_preserves_scope_literal_matches_and_page_order() {
    let mut db = open(Path::new(":memory:")).unwrap();
    let lease = local(&mut db);
    db.execute_batch(
        "INSERT INTO spaces(id,label) VALUES('other','');
         WITH RECURSIVE n(i) AS (VALUES(50) UNION ALL SELECT i-1 FROM n WHERE i>1)
         INSERT INTO archives
         SELECT 'guest',printf('%02d',i),'p',printf('%02d',i),'项目 Alpha','周报'||i,'记录',
                '2026-01-01','2026-02-01',NULL,'{}' FROM n;
         INSERT INTO archives VALUES
         ('guest','a','p','a','项目 Alpha','周报','A%_B','2026-01-01','2026-02-02',NULL,'{}'),
         ('guest','b','q','b','项目 Beta','周报','a12b','2026-02-01','2026-02-01',NULL,'{}'),
         ('guest','c','q','c','项目 Beta','其他','周报',NULL,'2026-03-01',NULL,'{}'),
         ('guest','d','p','d','项目 Alpha','周报','A%_B','2026-01-02','2026-02-01','2026-03-01','{}'),
         ('other','a','p','a','项目 Alpha','周报','A%_B','2026-01-02','2026-02-01',NULL,'{}');",
    )
    .unwrap();
    let mut list = |query: Value| {
        execute(
            &mut db,
            &json!({"op":"history","lease":lease,"query":query}),
            None,
        )
        .unwrap()
    };
    for page in [0, 1, 2, 9007199254740991_i64] {
        let result = list(json!({"search":"  周报 ","page":page}));
        assert_eq!(result, list(json!({"search":" ", "page":page})));
        assert_eq!(result["total"], 53);
        assert_eq!(result["page"], page.min(2));
        let items = result["items"].as_array().unwrap();
        assert_eq!(items.len(), if page < 2 { 25 } else { 3 });
        match page {
            0 => {
                assert_eq!(items[0]["id"], "b");
                assert_eq!(items[1]["id"], "a");
                assert_eq!(items[24]["id"], "23");
            }
            1 => {
                assert_eq!(items[0]["id"], "24");
                assert_eq!(items[24]["id"], "48");
            }
            _ => {
                assert_eq!(items[0]["id"], "49");
                assert_eq!(items[2]["id"], "c");
                assert!(items[2].get("completedOn").is_none());
            }
        }
    }
    let literal = list(json!({"search":"a%_b","page":0}));
    assert_eq!(literal["total"], 1);
    assert_eq!(literal["items"][0]["id"], "a");
    let exact = list(json!({"search":"记录","page":2,"projectId":"p"}));
    assert_eq!(exact["page"], 1);
    assert_eq!(exact["items"].as_array().unwrap().len(), 25);
    let month = list(json!({"search":"项目 bETA","page":0,"month":"2026-02"}));
    assert_eq!(month["total"], 1);
    assert_eq!(month["items"][0]["id"], "b");
    let empty = list(json!({"search":"周报","page":4,"projectId":"q","month":"2026-01"}));
    assert_eq!(
        empty,
        json!({"revision":0,"page":0,"pageSize":25,"total":0,"items":[]})
    );
}

#[test]
#[ignore = "manual release measurement with 100,000 archive records"]
fn archive_load_profile() {
    use std::time::Instant;
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("perf.db");
    let mut db = open(&path).unwrap();
    let lease = local(&mut db);
    let mut board = sample();
    let tasks:Vec<_>=(0..1000).map(|_|json!({"id":uuid(),"title":"编辑","description":"说明","dueDate":null,"completed":false})).collect();
    board["projects"][0]["tasks"] = json!(tasks);
    board["projects"].as_array_mut().unwrap().truncate(1);
    board::write(&db, "guest", &board).unwrap();
    db.execute_batch("WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<100000)
 INSERT INTO archives SELECT 'guest',printf('%036d',i),printf('%036d',i%10),printf('%036d',i),'计划 '||i%10,
 '历史'||i,CASE WHEN i%100=0 THEN '中文检索' ELSE '记录和核对内容' END ||printf('%0400d',i),
 date('2025-01-01',printf('-%d days',i%700)),'2026-01-01T00:00:00Z',NULL,'{}' FROM n;").unwrap();
    drop(db);
    let mut db = open(&path).unwrap();
    let page = json!({"op":"history","lease":lease,"query":{"page":0,"search":""}});
    let at = Instant::now();
    assert_eq!(execute(&mut db, &page, None).unwrap()["total"], 100000);
    eprintln!("cold {:?}", at.elapsed());
    let search = |page, term: &str| json!({"op":"history","lease":lease,"query":{"page":page,"search":term}});
    let mut filtered = search(0, "历史");
    filtered["query"]["projectId"] = json!(format!("{:036}", 0));
    filtered["query"]["month"] = json!("2024-12");
    for (name, request, count, expected) in [
        ("write", json!({"op":"save","lease":lease}), 100, None),
        ("page", page, 100, Some((100000, 0))),
        ("search", search(1, "中文检索"), 20, Some((1000, 1))),
        ("miss", search(1, "不存在"), 20, Some((0, 0))),
        ("all", search(0, "历史"), 20, Some((100000, 0))),
        ("last", search(99999, "历史"), 20, Some((100000, 3999))),
        ("filtered", filtered, 20, Some((429, 0))),
        ("stats", json!({"op":"stats","lease":lease}), 20, None),
    ] {
        let mut times = vec![];
        for i in 0..count + 2 {
            let now = Instant::now();
            let mut req = request.clone();
            if name == "write" {
                let mut value = board::read(&db, "guest").unwrap();
                req["expected"] = value["revision"].clone();
                value["revision"] = json!(number(&value["revision"]).unwrap() + 1);
                value["projects"][0]["tasks"][0]["title"] = json!(format!("修改{i}"));
                req["board"] = value;
                req["operation"] = json!(uuid());
            }
            let result = execute(&mut db, &req, None).unwrap();
            if i >= 2 {
                times.push(now.elapsed());
            }
            if let Some((total, page)) = expected {
                assert_eq!(result["total"], total, "{name}");
                assert_eq!(result["page"], page, "{name}");
                assert_eq!(
                    result["items"].as_array().unwrap().len(),
                    (total - page * 25).min(25) as usize
                );
            }
        }
        times.sort();
        let median = (times[count / 2 - 1] + times[count / 2]) / 2;
        eprintln!(
            "{name} median {median:?} p95 {:?}",
            times[count * 95 / 100 - 1]
        );
    }
}

#[test]
fn web_backup_preview_does_not_publish_to_the_current_account() {
    let mut db = open(Path::new(":memory:")).unwrap();
    let select = json!({"op":"select","mode":"account"});
    let original = execute(&mut db, &select, Some("one")).unwrap();
    let raw = sample().to_string();
    let browser =
        json!({"format":"aye-web-todos","version":1,"source":raw,"checksum":checksum(&sample())});
    assert_eq!(
        execute(
            &mut db,
            &json!({"op":"inspectBackup","file":browser,"lease":original["lease"]}),
            None
        )
        .unwrap()["tasks"],
        3
    );
    assert_eq!(
        board::read(&db, text(&original["id"]).unwrap()).unwrap()["projects"],
        json!([])
    );
}

#[test]
fn offline_edits_survive_switches_and_restore_into_an_empty_database_without_uploads() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("source.db");
    let mut db = open(&path).unwrap();
    let origin = "https://one.example.test";
    let alice = json!([origin, "alice"]).to_string();
    let account = json!({"op":"select","mode":"account"});
    let space = execute(&mut db, &account, Some(&alice)).unwrap();
    let lease = &space["lease"];
    let board = sample();
    board::write(&db, text(&space["id"]).unwrap(), &board).unwrap();
    let project = &board["projects"][0];
    let mut command = edit_command(&project["id"], &project["tasks"][0]);
    command["title"] = json!("offline");
    let save = json!({"op":"save","lease":lease,"expected":4,"operation":uuid(),"command":command});
    execute(&mut db, &save, None).unwrap();
    let archive =
        json!({"op":"archive","scope":"all","lease":lease,"operation":uuid(),"expected":5});
    assert_eq!(execute(&mut db, &archive, None).unwrap(), 1);
    drop(db);

    let mut db = open(&path).unwrap();
    let resume = json!({"op":"select","mode":"resume","origin":origin});
    assert_eq!(execute(&mut db, &resume, None).unwrap()["owner"], alice);
    let queue = json!({"op":"queue","lease":lease});
    let head = execute(&mut db, &queue, None).unwrap();
    assert_eq!(head["operation"], save["operation"]);
    let file = execute(&mut db, &json!({"op":"export","lease":lease}), None).unwrap();
    assert_eq!(file["payload"]["history"].as_array().unwrap().len(), 1);
    assert_eq!(
        file["payload"]["board"]["projects"][0]["tasks"][0]["title"],
        "offline"
    );
    let other = json!({"op":"select","mode":"resume","origin":"https://two.example.test"});
    assert!(execute(&mut db, &other, None).unwrap()["owner"].is_null());
    assert_eq!(execute(&mut db, &queue, None), Err(Error::Changed));
    let bob = json!([origin, "bob"]).to_string();
    let second = execute(&mut db, &account, Some(&bob)).unwrap();
    assert!(execute(
        &mut db,
        &json!({"op":"queue","lease":second["lease"]}),
        None
    )
    .unwrap()
    .is_null());
    let current = execute(&mut db, &account, Some(&alice)).unwrap();
    let mut ack =
        json!({"op":"ack","lease":lease,"operation":head["operation"],"revision":head["revision"]});
    assert_eq!(execute(&mut db, &ack, None), Err(Error::Changed));
    let queue = json!({"op":"queue","lease":current["lease"]});
    assert_eq!(execute(&mut db, &queue, None).unwrap(), head);

    let mut target = open(&dir.path().join("restored.db")).unwrap();
    let guest = local(&mut target);
    let restore = json!({"op":"restoreBackup","lease":guest,"file":file,"label":"copy"});
    let id = execute(&mut target, &restore, None).unwrap();
    let copy = execute(
        &mut target,
        &json!({"op":"select","mode":"copy","lease":guest,"id":id}),
        None,
    )
    .unwrap();
    assert!(copy["owner"].is_null());
    let restored = execute(
        &mut target,
        &json!({"op":"export","lease":copy["lease"]}),
        None,
    )
    .unwrap();
    assert_eq!(restored["payload"], file["payload"]);
    assert_eq!(restored["checksum"], file["checksum"]);
    assert_eq!(
        target
            .query_row("SELECT count(*) FROM pending", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        0
    );

    ack["lease"] = current["lease"].clone();
    execute(&mut db, &ack, None).unwrap();
    assert_eq!(execute(&mut db, &ack, None), Err(Error::Conflict));
    assert_eq!(
        execute(&mut db, &queue, None).unwrap()["body"]["command"]["type"],
        "history.archive"
    );
}

#[test]
fn decisions_keep_dependent_changes_and_allow_unrelated_work() {
    let mut db = open(Path::new(":memory:")).unwrap();
    let owner = execute(
        &mut db,
        &json!({"op":"select","mode":"account"}),
        Some("one"),
    )
    .unwrap();
    let lease = &owner["lease"];
    let key = text(&owner["id"]).unwrap();
    let first = uuid();
    let body = json!({"command":{"type":"task.edit","projectId":"a","id":"b","title":"local"},"base":{"id":"b","title":"old"}});
    outbox::enqueue(&db, key, &first, &body).unwrap();
    outbox::enqueue(&db, key, &uuid(), &body).unwrap();
    let edit = uuid();
    let complete = uuid();
    outbox::enqueue(&db, key, &edit, &json!({"command":{"type":"task.edit","projectId":"a","id":"c","destinationProjectId":"a"}})).unwrap();
    outbox::enqueue(
        &db,
        key,
        &complete,
        &json!({"command":{"type":"task.complete","projectId":"a","id":"d","completed":true}}),
    )
    .unwrap();
    // A move depends on the source and destination. Later changes on either side must wait.
    for command in [
        json!({"type":"task.edit","projectId":"a","id":"e","destinationProjectId":"z"}),
        json!({"type":"task.edit","projectId":"a","id":"f"}),
        json!({"type":"task.complete","projectId":"z","id":"g"}),
    ] {
        outbox::enqueue(&db, key, &uuid(), &json!({"command":command})).unwrap();
    }
    let other = uuid();
    outbox::enqueue(
        &db,
        key,
        &other,
        &json!({"command":{"type":"project.create","id":"another"}}),
    )
    .unwrap();
    let queue = json!({"op":"queue","lease":lease});
    let remote = json!({"id":"b","title":"remote"});
    execute(
        &mut db,
        &json!({"op":"block","operation":first,"revision":0,"lease":lease,"current":remote}),
        None,
    )
    .unwrap();
    for operation in [edit, complete, other] {
        assert_eq!(
            execute(&mut db, &queue, None).unwrap()["operation"],
            operation
        );
        let ack = json!({"op":"ack","operation":operation,"revision":0,"lease":lease});
        execute(&mut db, &ack, None).unwrap();
        assert_eq!(execute(&mut db, &ack, None), Err(Error::Conflict));
    }
    assert_eq!(execute(&mut db, &queue, None).unwrap()["conflict"], remote);
    execute(
        &mut db,
        &json!({"op":"resolve","lease":lease,"operation":first,"choice":"local","title":"merged"}),
        None,
    )
    .unwrap();
    let next = execute(&mut db, &queue, None).unwrap();
    assert_eq!(next["body"]["base"], remote);
    assert_ne!(next["operation"], first);
    assert_eq!(next["body"]["command"]["title"], "merged");
}

#[test]
fn two_replicas_observe_ordered_archives_restoration_and_tombstones() {
    let mut clients = [
        open(Path::new(":memory:")).unwrap(),
        open(Path::new(":memory:")).unwrap(),
    ];
    let mut project = sample()["projects"][0].clone();
    let task = project["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["completed"] == true)
        .unwrap()
        .clone();
    project.as_object_mut().unwrap().remove("tasks");
    let pid = project["id"].clone();
    let aid = uuid();
    let mut history = json!({"kind":"history","project":pid,"id":aid,"snapshot":task,"archived":"2026-03-02T00:00:00Z","restored":null,"title":project["title"]});
    let project_entry =
        json!({"kind":"project","id":pid,"project":pid,"value":project,"position":0});
    let task_entry = json!({"kind":"task","project":pid,"id":task["id"],"position":0,"value":task});
    let mut tombstone = task_entry.clone();
    tombstone["value"] = Value::Null;
    let mut out = Vec::new();
    for db in &mut clients {
        let auth = execute(db, &json!({"op":"select","mode":"account"}), Some("same")).unwrap();
        let lease = &auth["lease"];
        let page = |since: u64, through: u64, entries: Value| json!({"op":"receive","lease":lease,"cursor":{"since":since},"page":{"through":through,"next":null,"status":"ready","entries":entries}});
        history["restored"] = Value::Null;
        execute(db, &page(0, 2, json!([project_entry, task_entry])), None).unwrap();
        execute(db, &page(2, 5, json!([tombstone, history])), None).unwrap();
        assert_eq!(
            execute(db, &json!({"op":"stats","lease":lease}), None).unwrap()["total"],
            1
        );
        history["restored"] = json!("2026-04-14T00:00:00Z");
        execute(db, &page(5, 7, json!([task_entry, history])), None).unwrap();
        assert_eq!(
            execute(db, &json!({"op":"stats","lease":lease}), None).unwrap()["total"],
            0
        );
        let file = execute(db, &json!({"op":"export","lease":lease}), None).unwrap();
        assert_eq!(file["payload"]["board"]["projects"][0]["tasks"][0], task);
        out.push(file);
    }
    assert_eq!(out[0], out[1]);
}

#[test]
fn initial_board_is_available_before_history_and_resumes_after_restart() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("initial.db");
    let mut db = open(&path).unwrap();
    let origin = "https://workspace.example.test";
    let owner = json!([origin, "owner"]).to_string();
    let auth = execute(
        &mut db,
        &json!({"op":"select","mode":"account"}),
        Some(&owner),
    )
    .unwrap();
    let lease = &auth["lease"];
    let request = json!({"op":"cursor","lease":lease,"prioritizeActive":true});
    let first = execute(&mut db, &request, None).unwrap();
    assert_eq!(first, json!({"since":0,"phase":"active"}));
    let mut project = sample()["projects"][0].clone();
    let pid = project["id"].clone();
    let done = project["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["completed"] == true)
        .unwrap()
        .clone();
    let task = project["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["completed"] == false)
        .unwrap()
        .clone();
    project.as_object_mut().unwrap().remove("tasks");
    let response = json!({"op":"receive","lease":lease,"cursor":first,"page":{"through":9,"status":"ready","next":null,
       "entries":[{"kind":"project","project":pid,"id":pid,"value":project,"position":0},
       {"kind":"task","project":pid,"id":task["id"],"value":task,"position":0}]}});
    let result = execute(&mut db, &response, None).unwrap();
    assert_eq!(result["changed"], true);
    assert_eq!(
        result["cursor"],
        json!({"since":0,"through":9,"phase":"history"})
    );
    drop(db);
    let mut db = open(&path).unwrap();
    let resume = json!({"op":"select","mode":"resume","origin":origin});
    let offline = execute(&mut db, &resume, None).unwrap();
    assert_eq!(offline["owner"], owner);
    assert_eq!(offline["lease"], *lease);
    assert_eq!(execute(&mut db, &request, None).unwrap(), result["cursor"]);
    let export = json!({"op":"export","lease":lease});
    let partial = execute(&mut db, &export, None).unwrap();
    assert_eq!(partial["partial"], true);
    assert_eq!(partial["payload"]["board"]["projects"][0]["tasks"][0], task);
    let history = json!({"kind":"history","id":uuid(),"project":pid,"title":"历史","snapshot":done,"archived":"2026-02-01T00:00:00Z","restored":null});
    let finish = json!({"op":"receive","lease":lease,"cursor":result["cursor"],"page":{"through":9,"status":"ready","next":null,"entries":[history]}});
    assert_eq!(
        execute(&mut db, &finish, None).unwrap()["cursor"],
        json!({"since":9})
    );
    let full = execute(&mut db, &export, None).unwrap();
    assert_eq!(full["partial"], false);
    assert_eq!(full["payload"]["board"]["projects"][0]["tasks"][0], task);
    assert_eq!(full["payload"]["history"][0]["snapshot"], done);

    let other = json!({"op":"select","mode":"resume","origin":"https://other.example.test"});
    assert_eq!(execute(&mut db, &other, None).unwrap()["id"], "guest");
    assert_eq!(execute(&mut db, &export, None), Err(Error::Changed));
    assert_eq!(execute(&mut db, &resume, None).unwrap()["id"], "guest");
}

#[test]
fn agent_teams_validate_models_and_stay_in_the_local_space() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("teams.db");
    let mut db = open(&path).unwrap();
    let lease = local(&mut db);
    let team = json!({
        "id":"a7841f9e-682a-43e3-bfa9-3e31f3fe7bcd", "name":"应用小组",
        "members":[
            {"id":"a7841f9e-682a-43e3-bfa9-3e31f3fe7bce","name":"产品","role":"lead","model":"plan-large","instructions":"设计验收条件"},
            {"id":"a7841f9e-682a-43e3-bfa9-3e31f3fe7bcf","name":"前端","role":"developer","model":"code-fast","instructions":""}
        ]
    });
    let save = json!({"op":"writeObject","kind":"agentTeams","lease":lease,"version":0,"data":{"teams":[team]}});
    let read = json!({"op":"readObject","kind":"agentTeams","lease":lease});
    assert_eq!(execute(&mut db, &save, None).unwrap(), json!(1));
    assert_eq!(execute(&mut db, &save, None), Err(Error::Conflict));
    for (field, invalid) in [
        ("role", json!("lead")),
        ("model", json!("\ninvalid")),
        ("name", json!(" ")),
    ] {
        let mut bad = save.clone();
        bad["version"] = json!(1);
        bad["data"]["teams"][0]["members"][1][field] = invalid;
        assert_eq!(execute(&mut db, &bad, None), Err(Error::Invalid));
    }
    let file = execute(&mut db, &json!({"op":"export","lease":lease}), None).unwrap();
    assert!(file["payload"]["objects"].get("agentTeams").is_none());
    db.execute_batch("DROP TABLE agent_team_revocations; PRAGMA user_version=4;")
        .unwrap();
    drop(db);
    let mut db = open(&path).unwrap();
    assert_eq!(execute(&mut db, &read, None).unwrap()["data"], save["data"]);
    let mut disabled = save.clone();
    disabled["data"]["teams"][0]["enabled"] = json!(false);
    assert_eq!(execute(&mut db, &disabled, None), Err(Error::Conflict));
    disabled["version"] = json!(1);
    assert_eq!(execute(&mut db, &disabled, None).unwrap(), json!(2));
    let revoked: u64 = db
        .query_row(
            "SELECT version FROM agent_team_revocations WHERE space='guest'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(revoked, 2);
    let other = execute(
        &mut db,
        &json!({"op":"select","mode":"account"}),
        Some("account"),
    )
    .unwrap();
    assert_eq!(execute(&mut db, &read, None), Err(Error::Changed));
    let mut other_read = read;
    other_read["lease"] = other["lease"].clone();
    assert_eq!(
        execute(&mut db, &other_read, Some("account")).unwrap(),
        Value::Null
    );
}
