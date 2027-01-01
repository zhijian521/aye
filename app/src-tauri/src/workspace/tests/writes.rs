use super::*;

pub(super) fn task_board(count: usize) -> Value {
    let mut board = sample();
    let template = &board["projects"][0]["tasks"][0];
    let tasks = (0..count)
        .map(|i| {
            let mut task = template.clone();
            task["id"] = json!(format!("10000000-0000-4000-8000-{i:012}"));
            task
        })
        .collect();
    board["projects"][0]["tasks"] = Value::Array(tasks);
    board
}

#[test]
fn single_task_changes() {
    for (mode, rows) in [("local", 3), ("account", 4)] {
        for count in [10, 100, 1000] {
            let mut db = open(Path::new(":memory:")).unwrap();
            let space =
                execute(&mut db, &json!({"op":"select","mode":mode}), Some("test")).unwrap();
            let key = text(&space["id"]).unwrap();
            let mut board = task_board(count);
            board::write(&db, key, &board).unwrap();
            let project = board["projects"][0]["id"].clone();
            let id = &board["projects"][0]["tasks"][0]["id"];
            let done = json!({"type":"task.complete","projectId":project,"id":id,
                "completed":true,"completedOn":"2026-12-19"});
            let undo =
                json!({"type":"task.complete","projectId":project,"id":id,"completed":false});
            let mut edit = edit_command(&project, &board["projects"][0]["tasks"][0]);
            edit["title"] = json!("修改");
            for command in [done, undo, edit] {
                let req = json!({"op":"save","lease":space["lease"],"expected":board["revision"],
                    "operation":uuid(),"command":command});
                let before = db.total_changes();
                assert_eq!(execute(&mut db, &req, None).unwrap(), true);
                assert_eq!(
                    db.total_changes() - before,
                    rows,
                    "{mode} {count} {command}"
                );
                assert_eq!(execute(&mut db, &req, None).unwrap(), true);
                assert_eq!(db.total_changes() - before, rows, "replay {mode} {count}");

                board["revision"] = json!(board["revision"].as_u64().unwrap() + 1);
                let target = &mut board["projects"][0]["tasks"][0];
                if command["type"] == "task.edit" {
                    target["title"] = command["title"].clone();
                } else {
                    target["completed"] = command["completed"].clone();
                    if command["completed"] == true {
                        target["completedOn"] = command["completedOn"].clone();
                    } else {
                        target.as_object_mut().unwrap().remove("completedOn");
                    }
                }
                assert_eq!(board::read(&db, key).unwrap(), board);
            }
            for (table, expected) in [
                ("operation_results", 3),
                ("pending", if mode == "account" { 3 } else { 0 }),
            ] {
                let n: usize = db
                    .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
                    .unwrap();
                assert_eq!(n, expected);
            }
        }
    }
}

#[test]
fn note_autosave() {
    let digest = |s: &str| format!("{:x}", Sha256::digest(s.as_bytes()));
    for count in [10, 100, 240] {
        let mut db = open(Path::new(":memory:")).unwrap();
        let lease = local(&mut db);
        let mut data = json!({"library":{"entries":[],"generation":1},"bodies":{},"drafts":[]});
        for i in 0..count {
            let body = format!("{i:08}{}", "文".repeat(2728));
            let hash = digest(&body);
            data["bodies"][&hash] = json!(body);
            data["library"]["entries"].as_array_mut().unwrap().push(json!({
                "id":format!("20000000-0000-4000-8000-{i:012}"),"kind":"document","title":"正文",
                "parentId":null,"deletedAt":null,"updatedAt":1,"hash":hash
            }));
        }
        let write = |version, edit: Value| {
            json!({"op":"writeObject","kind":"notes","lease":lease,
            "version":version,"edit":edit})
        };
        let create =
            json!({"op":"writeObject","kind":"notes","lease":lease,"version":0,"data":data});
        assert_eq!(execute(&mut db, &create, None).unwrap(), 1);
        let first = &data["library"]["entries"][0];
        let old = text(&first["hash"]).unwrap().to_owned();
        let body = format!("updated!{}", "文".repeat(2728));
        let hash = digest(&body);
        let draft = json!({"id":uuid(),"documentId":first["id"],"baseHash":old,
            "title":"正文","updatedAt":2,"markdown":body});
        let state = json!({"op":"readObject","kind":"notes","lease":lease,"part":"draftState",
            "documentId":first["id"],"draftId":draft["id"]});
        let library = json!({"op":"readObject","kind":"notes","lease":lease,"part":"library"});
        let before = db.total_changes();
        assert_eq!(
            execute(&mut db, &state, None).unwrap(),
            json!({"version":1,"data":{"encrypted":false,"draft":null}})
        );
        assert_eq!(
            execute(
                &mut db,
                &write(1, json!({"type":"draft","draft":draft})),
                None
            )
            .unwrap(),
            2
        );
        assert_eq!(
            execute(&mut db, &state, None).unwrap(),
            json!({"version":2,"data":{"encrypted":false,"draft":draft}})
        );
        assert_eq!(
            execute(&mut db, &library, None).unwrap(),
            json!({"version":2,"data":{"library":data["library"]}})
        );
        assert_eq!(db.total_changes() - before, 1);
        let commit = write(
            2,
            json!({"type":"commit","draft":draft,"hash":hash,"updatedAt":3}),
        );
        assert_eq!(execute(&mut db, &commit, None).unwrap(), 3);
        assert_eq!(db.total_changes() - before, 2);
        data["library"]["generation"] = json!(2);
        data["library"]["entries"][0]["hash"] = json!(hash);
        data["library"]["entries"][0]["updatedAt"] = json!(3);
        data["bodies"].as_object_mut().unwrap().remove(&old);
        data["bodies"][&hash] = json!(body);
        let read = json!({"op":"readObject","kind":"notes","lease":lease});
        assert_eq!(
            execute(&mut db, &read, None).unwrap(),
            json!({"version":3,"data":data})
        );
    }
}
