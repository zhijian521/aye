use super::*;
use std::io::{BufRead, BufReader, Read, Write};

fn draft(f: &Fixture) -> Value {
    let db = open(&f.scope).unwrap();
    let project =
        super::super::super::remember(&db, "guest", f.directory.to_str().unwrap()).unwrap();
    let version: u64 = db
        .query_row("SELECT version FROM providers", [], |r| r.get(0))
        .unwrap();
    json!({"projectId":project.id,"objective":"fix the SAMPLE_NATIVE_TEST","access":"develop","permission":"native","paths":[],
        "check":{"type":"written"},"choice":{"providerId":"service","model":"fixture","version":version}})
}

#[test]
fn direct_execution_is_explicit_and_opencode_development_only() {
    let f = Fixture::new();
    let input = draft(&f);
    for (name, value) in [
        ("access", json!("read")),
        ("access", json!("selected")),
        ("check", json!({"type":"none"})),
        ("overview", json!([])),
    ] {
        let mut invalid = input.clone();
        invalid[name] = value;
        assert_eq!(
            prepare(&f.scope, serde_json::from_value(invalid).unwrap()).err(),
            Some(Failure::InvalidInput)
        );
    }
    let (task, _, _, _lock) = prepare(&f.scope, serde_json::from_value(input).unwrap()).unwrap();
    assert_eq!(task.native_home.as_ref(), Some(&task.id));
    let (view, private) = encode(&task).unwrap();
    assert!(!view.contains("native_home"));
    assert_eq!(
        decode(&view, &private).unwrap().native_home,
        task.native_home
    );
}

#[test]
fn archived_native_receipts_open_a_fresh_session() {
    let f = Fixture::new();
    let db = open(&f.scope).unwrap();
    let mut input = draft(&f);
    let (mut previous, _, _, guard) =
        prepare(&f.scope, serde_json::from_value(input.clone()).unwrap()).unwrap();
    previous.native_thread = Some(Uuid::new_v4().to_string());
    finish(&mut previous, Status::Completed, None);
    save(&db, "guest", &previous).unwrap();
    drop(guard);
    input["parentId"] = json!(previous.id);
    let (next, _, _, _guard) = prepare(&f.scope, serde_json::from_value(input).unwrap()).unwrap();
    assert!(next.native_thread.is_none());
    assert_ne!(next.native_home, previous.native_home);
    assert_eq!(next.parent_id.as_ref(), Some(&previous.id));
}

#[test]
fn switching_permissions_and_branching_do_not_reuse_native_history() {
    let f = Fixture::new();
    let mut input = draft(&f);
    let start = |value: &Value| {
        prepare(&f.scope, serde_json::from_value(value.clone()).unwrap())
            .unwrap()
            .0
    };
    let db = open(&f.scope).unwrap();
    let mut first = start(&input);
    first.native_thread = Some("ses_original".into());
    finish(&mut first, Status::Completed, None);
    save(&db, "guest", &first).unwrap();
    input["parentId"] = json!(first.id);
    input["permission"] = json!("full");
    let mut restricted = start(&input);
    assert_eq!(
        (
            restricted.native_thread.as_ref(),
            restricted.native_home.as_ref()
        ),
        (None, None)
    );
    finish(&mut restricted, Status::Completed, None);
    save(&db, "guest", &restricted).unwrap();
    input["permission"] = json!("native");
    for parent in [first.id, restricted.id] {
        input["parentId"] = json!(parent);
        let mut branch = start(&input);
        assert!(branch.native_thread.is_none());
        assert_eq!(branch.native_home.as_ref(), Some(&branch.id));
        finish(&mut branch, Status::Completed, None);
        save(&db, "guest", &branch).unwrap();
    }
}

#[test]
#[ignore = "Signed Windows OpenCode, local Node and a synthetic Responses endpoint; temporary project only"]
fn local_opencode_native_runs_tests_edits_and_resumes() {
    let f = Fixture::new();
    let mut input = draft(&f);
    fs::write(
        f.directory.join("sample.js"),
        "console.log('NODE_NATIVE_OK');process.exit(1)\n",
    )
    .unwrap();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}/v1", listener.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        for index in 0..8 {
            let (stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(7)))
                .unwrap();
            let mut request = BufReader::new(stream);
            let mut len = 0;
            for line in request.by_ref().lines() {
                let line = line.unwrap();
                if line.is_empty() {
                    break;
                }
                if let Some(size) = line.to_lowercase().strip_prefix("content-length: ") {
                    len = size.parse().unwrap();
                }
            }
            let mut bytes = vec![0; len];
            request.read_exact(&mut bytes).unwrap();
            let body: Value = serde_json::from_slice(&bytes).unwrap();
            let context = body["input"].to_string();
            assert_eq!(body["model"], "gpt-6-astra");
            assert_eq!(body["store"], false);
            assert!(body["tools"]
                .as_array()
                .unwrap()
                .iter()
                .any(|v| v["name"] == "bash"));
            if index == 6 {
                write!(
                    request.into_inner(),
                    "HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                )
                .unwrap();
                continue;
            }
            assert!(!context.contains("fixture-key") && !context.contains("Aye project protocol"));
            if index == 5 {
                assert!(context.contains("SAMPLE_NATIVE_TEST") && context.contains("FOLLOW_UP"));
            }
            let mut stream = request.into_inner();
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n"
            )
            .unwrap();
            let mut send = |event: Value| {
                write!(
                    stream,
                    "event: {}\ndata: {event}\n\n",
                    event["type"].as_str().unwrap()
                )
                .unwrap()
            };
            let step = index;
            let call = match index {
                0 | 3 => Some((
                    "bash",
                    json!({"command":"node sample.js","description":"check"}),
                )),
                1 => Some(("read", json!({"filePath":"sample.js"}))),
                2 => Some((
                    "edit",
                    json!({"filePath":"sample.js","oldString":"exit(1)","newString":"exit(0)"}),
                )),
                7 => Some((
                    "bash",
                    json!({"command":"node timer.cjs","description":"wait"}),
                )),
                _ => None,
            };
            let response = format!("resp_{step}");
            send(
                json!({"type":"response.created","response":{"id":response,"created_at":0,"model":"fixture","output":[]}}),
            );
            let mut item = if let Some((name, _)) = &call {
                json!({"id":format!("fc_{step}"),"type":"function_call","call_id":format!("call_{step}"),
                    "name":name,"arguments":"","status":"in_progress"})
            } else {
                json!({"id":"msg_1","type":"message","role":"assistant","content":[],"status":"in_progress"})
            };
            send(json!({"type":"response.output_item.added","output_index":0,"item":item}));
            if let Some((_, args)) = call {
                item["arguments"] = json!(args.to_string());
                send(
                    json!({"type":"response.function_call_arguments.delta","output_index":0,"item_id":item["id"],"delta":item["arguments"]}),
                );
                send(
                    json!({"type":"response.function_call_arguments.done","output_index":0,"item_id":item["id"],"arguments":item["arguments"]}),
                );
            } else {
                let text = "Verified **sample**";
                send(
                    json!({"type":"response.output_text.delta","output_index":0,"content_index":0,"item_id":item["id"],"delta":text}),
                );
                item["content"] = json!([{"type":"output_text","text":text,"annotations":[]}]);
            }
            item["status"] = json!("completed");
            send(json!({"type":"response.output_item.done","output_index":0,"item":item}));
            send(
                json!({"type":"response.completed","response":{"id":response,"created_at":0,"model":"fixture","status":"completed",
                "output":[item],"usage":{"input_tokens":10,"output_tokens":4,"total_tokens":14}}}),
            );
        }
    });
    let db = open(&f.scope).unwrap();
    let mut original = None;
    for round in 0..3 {
        let (task, sources, mut target, _guard) =
            prepare(&f.scope, serde_json::from_value(input.clone()).unwrap()).unwrap();
        assert_eq!(task.native_thread, original);
        target.binding.profile.base_url = base.clone();
        target.binding.profile.model = "gpt-6-astra".into();
        let reply = tauri::async_runtime::block_on(async {
            tokio::time::timeout(
                Duration::from_secs(35),
                runner::run(|| {}, &f.client, &f.scope, &task.id, target, sources),
            )
            .await
        })
        .unwrap();
        if round == 2 {
            assert_eq!(reply.err(), Some(Failure::NativeProvider));
            let mut failed = get(&db, "guest", &task.id).unwrap();
            finish(&mut failed, Status::Failed, Some(Failure::NativeProvider));
            save(&db, "guest", &failed).unwrap();
            break;
        }
        let (steps, edits) = reply.unwrap();
        assert_eq!(steps, vec!["Verified **sample**"]);
        assert!(edits.is_empty());
        let mut result = get(&db, "guest", &task.id).unwrap();
        if round == 0 {
            let events = serde_json::to_value(&result).unwrap();
            let items = events["nativeItems"].as_array().unwrap();
            assert!(items
                .iter()
                .any(|v| v["kind"] == "inspection" && v["output"] == ""));
            assert!(
                items.iter().any(|v| v["exitCode"] == 1
                    && v["output"].as_str().unwrap().contains("NODE_NATIVE_OK")),
                "{items:?}"
            );
            assert!(
                items.iter().any(|v| v["kind"] == "fileChange"
                    && v["status"] == "completed"
                    && v["title"].as_str().unwrap().contains("sample.js")
                    && v["output"].as_str().unwrap().contains("exit(0)")),
                "{items:?}"
            );
            assert!(items.iter().any(|v| v["exitCode"] == 0), "{items:?}");
            assert!(fs::read_to_string(f.directory.join("sample.js"))
                .unwrap()
                .contains("exit(0)"));
        }
        original = result.native_thread.clone();
        assert!(original.is_some());
        finish(&mut result, Status::Completed, None);
        save(&db, "guest", &result).unwrap();
        input["parentId"] = json!(task.id);
        input["objective"] = json!("FOLLOW_UP");
    }
    // Dropping the native runner after cancellation must also stop a running child.
    fs::write(f.directory.join("timer.cjs"), "const fs=require('node:fs');fs.writeFileSync('started.txt','ok');setTimeout(()=>fs.writeFileSync('finished.txt','done'),2500);").unwrap();
    let (task, sources, mut target, _guard) =
        prepare(&f.scope, serde_json::from_value(draft(&f)).unwrap()).unwrap();
    target.binding.profile.base_url = base;
    target.binding.profile.model = "gpt-6-astra".into();
    tauri::async_runtime::block_on(async {
        let run = Box::pin(runner::run(
            || {},
            &f.client,
            &f.scope,
            &task.id,
            target,
            sources,
        ));
        let cancel = Box::pin(async {
            while !f.directory.join("started.txt").exists() {
                tokio::time::sleep(Duration::from_millis(80)).await;
            }
            assert_eq!(
                f.decide(&task, Decision::Cancel).unwrap().status,
                Status::Cancelled
            );
        });
        match tokio::time::timeout(Duration::from_secs(35), select(run, cancel))
            .await
            .unwrap()
        {
            Either::Right((_, running)) => drop(running),
            Either::Left(_) => panic!("expected a running command"),
        }
        tokio::time::sleep(Duration::from_secs(3)).await;
        assert!(
            f.directory.join("started.txt").exists() && !f.directory.join("finished.txt").exists()
        );
        assert_eq!(
            get(&db, "guest", &task.id).unwrap().status,
            Status::Cancelled
        );
    });
    server.join().unwrap();
}
