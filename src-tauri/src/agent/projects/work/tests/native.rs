use super::*;
use std::io::{BufRead, BufReader, Read, Write};

mod restart;

#[test]
#[ignore = "Signed Windows OpenCode and Node, local timed command output"]
fn local_opencode_native_terminal_progress() {
    let f = Fixture::new();
    fs::write(f.directory.join("tick.cjs"), "let i=0; const t=setInterval(()=>{console.log('TICK_'+(++i)); if(i===5) clearInterval(t)},550)").unwrap();
    let (task, sources, mut target, _guard) =
        prepare(&f.scope, serde_json::from_value(draft(&f)).unwrap()).unwrap();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    target.binding.profile.base_url = format!("http://{}/v1", listener.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        let (stream, _) = request(&listener);
        respond(
            stream,
            0,
            Some((
                "bash",
                json!({"command":"node tick.cjs","description":"timed output"}),
            )),
            "",
            30,
        );
        let (stream, data) = request(&listener);
        assert!(data["input"].to_string().contains("TICK_5"));
        respond(stream, 1, None, "done", 30);
    });
    let observed = std::sync::Mutex::new(Vec::new());
    let update = || {
        let work = get(&open(&f.scope).unwrap(), "guest", &task.id).unwrap();
        let view = serde_json::to_value(&work).unwrap();
        if let Some(item) = view["nativeItems"].get(0) {
            let text = item["output"].as_str().unwrap();
            if item["status"] == "inProgress" && !text.is_empty() {
                observed.lock().unwrap().push(text.to_owned());
            }
        }
    };
    tauri::async_runtime::block_on(async {
        tokio::time::timeout(
            Duration::from_secs(35),
            runner::run(update, &f.client, &f.scope, &task.id, target, sources),
        )
        .await
    })
    .unwrap()
    .unwrap();
    server.join().unwrap();
    let work = get(&open(&f.scope).unwrap(), "guest", &task.id).unwrap();
    let receipt = serde_json::to_value(work).unwrap();
    let command = &receipt["nativeItems"][0];
    assert_eq!(command["status"], "completed");
    assert_eq!(command["exitCode"], 0);
    assert_eq!(
        command["output"],
        "TICK_1\nTICK_2\nTICK_3\nTICK_4\nTICK_5\n"
    );
    assert!(observed
        .into_inner()
        .unwrap()
        .iter()
        .any(|s| s.contains("TICK_1") && !s.contains("TICK_5")));
}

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
fn interrupted_native_tasks_reopen_without_replaying_and_keep_directory_ownership() {
    let f = Fixture::new();
    let db = open(&f.scope).unwrap();
    let mut input = draft(&f);
    let start = |value: &Value| prepare(&f.scope, serde_json::from_value(value.clone()).unwrap());
    let (mut first, _, _, guard) = start(&input).unwrap();
    first.native_thread = Some("ses_previous".into());
    save(&db, "guest", &first).unwrap();
    assert_eq!(start(&input).err(), Some(Failure::Busy));
    let second = f.directory.parent().unwrap().join("other");
    fs::create_dir(&second).unwrap();
    let project = super::super::super::remember(&db, "guest", second.to_str().unwrap()).unwrap();
    let mut other = input.clone();
    other["projectId"] = json!(project.id);
    let (parallel, _, _, _other_guard) = start(&other).unwrap();
    assert_ne!(parallel.native_home, first.native_home);
    let mut waiting = input.clone();
    waiting["enqueue"] = json!(true);
    let (queued, files, _, _queue_guard) = start(&waiting).unwrap();
    assert_eq!(
        queue::tick(&f.scope, &f.client, &queued.id, &files).unwrap(),
        Status::Queued
    );
    fs::write(f.directory.join("written.txt"), "saved once").unwrap();
    drop(guard);
    recover(&f.scope, &db, &mut first).unwrap();
    assert_eq!(first.status, Status::Interrupted);
    assert_eq!(
        queue::tick(&f.scope, &f.client, &queued.id, &files).unwrap(),
        Status::Planning
    );
    f.decide(&queued, Decision::Cancel).unwrap();
    input["parentId"] = json!(first.id);
    let (next, _, _, _guard) = start(&input).unwrap();
    assert!(next.native_thread.is_none());
    assert_ne!(next.native_home, first.native_home);
    assert_eq!(
        get(&db, "guest", &parallel.id).unwrap().status,
        Status::Planning
    );
    assert_eq!(
        fs::read_to_string(f.directory.join("written.txt")).unwrap(),
        "saved once"
    );
}

fn request(listener: &std::net::TcpListener) -> (std::net::TcpStream, Value) {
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

    (request.into_inner(), body)
}
fn respond(
    mut stream: std::net::TcpStream,
    step: usize,
    call: Option<(&str, Value)>,
    text: &str,
    tokens: u64,
) {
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
        send(
            json!({"type":"response.output_text.delta","output_index":0,"content_index":0,"item_id":item["id"],"delta":text}),
        );
        item["content"] = json!([{"type":"output_text","text":text,"annotations":[]}]);
    }
    item["status"] = json!("completed");
    send(json!({"type":"response.output_item.done","output_index":0,"item":item}));
    send(
        json!({"type":"response.completed","response":{"id":response,"created_at":0,"model":"fixture","status":"completed",
                "output":[item],"usage":{"input_tokens":tokens,"output_tokens":4,"total_tokens":tokens+4}}}),
    );
}

#[test]
#[ignore = "Signed Windows OpenCode, synthetic context pressure on a loopback endpoint"]
fn local_opencode_native_compacts_tool_history() {
    let f = Fixture::new();
    let (task, sources, mut target, _guard) =
        prepare(&f.scope, serde_json::from_value(draft(&f)).unwrap()).unwrap();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    target.binding.profile.base_url = format!("http://{}/v1", listener.local_addr().unwrap());
    target.binding.context_window = Some(64000);
    let server = std::thread::spawn(move || {
        for index in 0..3 {
            let (stream, body) = request(&listener);
            let context = body["input"].to_string();
            let tools = body["tools"].as_array().map_or(0, Vec::len);
            assert_eq!(tools == 0, index == 1);
            assert_eq!(body["model"], "fixture");
            assert!(!context.contains("fixture-key"));
            match index {
                0 => respond(
                    stream,
                    index,
                    Some(("read", json!({"filePath":"number.txt"}))),
                    "",
                    62000,
                ),
                1 => respond(stream, index, None, "SUMMARY_ANCHOR", 40),
                _ => {
                    assert!(context.contains("SUMMARY_ANCHOR"));
                    respond(stream, index, None, "Finished after compaction", 70)
                }
            }
        }
    });
    let (steps, _) = tauri::async_runtime::block_on(async {
        tokio::time::timeout(
            Duration::from_secs(35),
            runner::run(|| {}, &f.client, &f.scope, &task.id, target, sources),
        )
        .await
    })
    .unwrap()
    .unwrap();
    let work = get(&open(&f.scope).unwrap(), "guest", &task.id).unwrap();
    let receipt = serde_json::to_value(&work).unwrap();
    assert_eq!(receipt["nativeProgress"]["compactions"], 1);
    assert_eq!(receipt["nativeProgress"]["inputTokens"], 70);
    assert!(!receipt.to_string().contains("SUMMARY_ANCHOR"));
    assert_eq!(steps, vec!["Finished after compaction"]);
    server.join().unwrap();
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
        for index in 0..12 {
            let (mut stream, body) = request(&listener);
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
                    stream,
                    "HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                )
                .unwrap();
                continue;
            }
            assert!(!context.contains("fixture-key") && !context.contains("Aye project protocol"));
            if index == 5 {
                assert!(context.contains("SAMPLE_NATIVE_TEST") && context.contains("FOLLOW_UP"));
            }
            if index == 8 {
                assert!(context.contains("CHECK_DISK_FIRST"));
                assert!(!context.contains("timer.cjs") && !context.contains("SAMPLE_NATIVE_TEST"));
            }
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
                8 => Some(("read", json!({"filePath":"started.txt"}))),
                9 => Some((
                    "bash",
                    json!({"command":"aye_nonexistent_tool_14b9 --version","description":"missing tool"}),
                )),
                10 => Some((
                    "bash",
                    json!({"command":"node large.cjs","description":"verify remaining work"}),
                )),
                _ => None,
            };
            respond(stream, step, call, "Verified **sample**", 10);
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
            assert_eq!(events["nativeProgress"]["inputTokens"], 10);
            assert_eq!(events["nativeProgress"]["requests"], 5);
            assert_eq!(events["nativeProgress"]["window"], 64000);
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
    target.binding.profile.base_url = base.clone();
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
    // A user-initiated follow-up checks disk in a fresh thread. The interrupted
    // tool call is never replayed, even when the next command fails.
    drop(_guard);
    fs::write(
        f.directory.join("large.cjs"),
        "console.log('CHECKED' + 'x'.repeat(10000) + 'FINAL_RESULT')",
    )
    .unwrap();
    let mut follow = draft(&f);
    follow["objective"] = json!("CHECK_DISK_FIRST");
    follow["parentId"] = json!(task.id);
    let (next, sources, mut target, _lock) =
        prepare(&f.scope, serde_json::from_value(follow).unwrap()).unwrap();
    assert!(next.native_thread.is_none());
    target.binding.profile.base_url = base;
    target.binding.profile.model = "gpt-6-astra".into();
    let (answer, _) = tauri::async_runtime::block_on(async {
        tokio::time::timeout(
            Duration::from_secs(35),
            runner::run(|| {}, &f.client, &f.scope, &next.id, target, sources),
        )
        .await
    })
    .unwrap()
    .unwrap();
    assert_eq!(answer, vec!["Verified **sample**"]);
    let receipt = serde_json::to_value(get(&db, "guest", &next.id).unwrap()).unwrap();
    let items = receipt["nativeItems"].as_array().unwrap();
    assert!(
        items
            .iter()
            .any(|item| item["kind"] == "commandExecution" && item["status"] == "failed"),
        "{items:?}"
    );
    assert!(items.iter().any(|item| item["exitCode"] == 0
        && item["truncated"] == true
        && item["output"].as_str().unwrap().starts_with("CHECKED")
        && item["output"]
            .as_str()
            .unwrap()
            .trim_end()
            .ends_with("FINAL_RESULT")));
    assert!(!f.directory.join("finished.txt").exists());
    server.join().unwrap();
}
