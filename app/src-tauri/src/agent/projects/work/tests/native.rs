use super::*;
use std::io::{BufRead, BufReader, Read, Write};

mod restart;
mod server;

#[test]
#[ignore = "Signed Windows OpenCode and Node, local timed command output"]
fn local_opencode_native_terminal_progress() {
    let f = Fixture::new();
    fs::write(f.directory.join("tick.cjs"), "let i=0; const t=setInterval(()=>{console.log('TICK_'+(++i)); if(i===5) clearInterval(t)},550)").unwrap();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let site = format!("http://{}/v1", listener.local_addr().unwrap());
    let mut db = open(&f.scope).unwrap();
    let draft_provider = serde_json::from_value(
        json!({"name":"Test","baseUrl":site,"model":"fixture","alias":"test"}),
    )
    .unwrap();
    db.execute_batch("DELETE FROM credentials; DELETE FROM providers;")
        .unwrap();
    let provider =
        store::Provider::bind("guest", "service".into(), draft_provider, "fixture-key").unwrap();
    store::save(&mut db, "guest", provider, None, None).unwrap();
    db.execute("UPDATE providers SET is_default=1", []).unwrap();
    let mut input = draft(&f);
    let revision = crate::agent::projects::memory::sample(
        &db,
        Some(input["projectId"].as_str().unwrap().into()),
    );
    let skill = crate::agent::projects::extensions::tests::skill(&db);
    input["extension"] = json!({"kind":"skill","providerId":"service","baseUrl":site,"version":input["choice"]["version"],"revision":skill});
    input["memory"] = json!({"providerId":"service","baseUrl":site,"version":input["choice"]["version"],"revisions":[revision]});
    let (task, sources, target, _guard) =
        prepare(&f.scope, serde_json::from_value(input).unwrap()).unwrap();
    let server = std::thread::spawn(move || {
        let (stream, first) = request(&listener);
        assert!(first["input"].to_string().contains("TEST_ONLY_42"));
        assert_eq!(
            first["input"]
                .to_string()
                .matches("PROJECT_SKILL_91")
                .count(),
            1
        );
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
        assert!(data["input"].to_string().contains("TEST_ONLY_42"));
        assert_eq!(
            data["input"]
                .to_string()
                .matches("PROJECT_SKILL_91")
                .count(),
            1
        );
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
    assert!(!receipt.to_string().contains("TEST_ONLY_42"));
    assert!(!receipt.to_string().contains("PROJECT_SKILL_91"));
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

#[test]
fn project_memory_requires_same_registration_and_directory() {
    let f = Fixture::new();
    let mut input = draft(&f);
    let db = open(&f.scope).unwrap();
    let id = input["projectId"].as_str().unwrap().to_owned();
    let revision = crate::agent::projects::memory::sample(&db, Some(id.clone()));
    let grant: crate::agent::projects::memory::Grant = serde_json::from_value(json!({"providerId":"service","baseUrl":"https://example.test/v1","version":input["choice"]["version"],"revisions":[revision]})).unwrap();
    let other_dir = f.directory.parent().unwrap().join("second").join("project");
    fs::create_dir_all(&other_dir).unwrap();
    let other = super::super::super::remember(&db, "guest", other_dir.to_str().unwrap()).unwrap();
    input["projectId"] = json!(other.id);
    let mut wrong: WorkInput = serde_json::from_value(input.clone()).unwrap();
    wrong.memory = Some(grant.clone());
    assert_eq!(prepare(&f.scope, wrong).err(), Some(Failure::Stale));
    input["projectId"] = json!(id);
    let (mut task, _, target, _lock) =
        prepare(&f.scope, serde_json::from_value(input).unwrap()).unwrap();
    assert!(grant.resolve(&target, None).is_err());
    assert!(grant
        .resolve(&target, Some((&other.id, &task.root_identity)))
        .is_err());
    assert_eq!(
        grant
            .resolve(&target, Some((&id, &task.root_identity)))
            .unwrap(),
        vec!["TEST_ONLY_42"]
    );
    finish(&mut task, Status::Completed, None);
    save(&db, "guest", &task).unwrap();
    fs::rename(&f.directory, f.directory.with_file_name("moved")).unwrap();
    fs::create_dir(&f.directory).unwrap();
    assert!(grant
        .resolve(&target, Some((&id, &task.root_identity)))
        .is_err());
    db.execute("DELETE FROM agent_projects WHERE id=?1", [&id])
        .unwrap();
    let added = super::super::super::remember(&db, "guest", f.directory.to_str().unwrap()).unwrap();
    assert!(grant
        .resolve(&target, Some((&added.id, &task.root_identity)))
        .is_err());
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
    let (stream, _, body) = request_with_headers(listener);
    (stream, body)
}

fn request_with_headers(
    listener: &std::net::TcpListener,
) -> (std::net::TcpStream, Vec<String>, Value) {
    let (stream, _) = listener.accept().unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(7)))
        .unwrap();
    let mut request = BufReader::new(stream);
    let mut len = 0;
    let mut headers = Vec::new();
    for line in request.by_ref().lines() {
        let line = line.unwrap();
        if line.is_empty() {
            break;
        }
        if let Some(size) = line.to_lowercase().strip_prefix("content-length: ") {
            len = size.parse().unwrap();
        }
        headers.push(line);
    }
    let mut bytes = vec![0; len];
    request.read_exact(&mut bytes).unwrap();
    let body: Value = serde_json::from_slice(&bytes).unwrap();

    (request.into_inner(), headers, body)
}
fn respond(
    stream: std::net::TcpStream,
    step: usize,
    call: Option<(&str, Value)>,
    text: &str,
    tokens: u64,
) {
    respond_after_delta(stream, step, call, text, tokens, || {});
}

fn respond_after_delta(
    mut stream: std::net::TcpStream,
    step: usize,
    call: Option<(&str, Value)>,
    text: &str,
    tokens: u64,
    after_delta: impl FnOnce(),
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
        after_delta();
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
#[ignore = "Signed Windows OpenCode with Aye's restricted tools and a loopback model"]
fn local_opencode_project_automatic_multifile() {
    let f = Fixture::new();
    let mut input = draft(&f);
    input["permission"] = json!("full");
    let paths = ["price.js", "report.js", "test.js"];
    for path in paths {
        fs::write(f.directory.join(path), "const count = 0;\r\n// keep\r\n").unwrap();
    }
    // A project's own engine preferences must not replace Aye's tool list.
    fs::write(
        f.directory.join("opencode.json"),
        r#"{"instructions":["project-only.md"]}"#,
    )
    .unwrap();
    fs::write(
        f.directory.join("project-only.md"),
        "PROJECT_CONFIG_SENTINEL",
    )
    .unwrap();
    let (work, sources, mut target, lock) =
        prepare(&f.scope, serde_json::from_value(input).unwrap()).unwrap();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    target.binding.profile.base_url = format!("http://{}/v1", listener.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        for step in 0..paths.len() + 2 {
            let (stream, body) = request(&listener);
            let mut names = body["tools"]
                .as_array()
                .unwrap()
                .iter()
                .map(|item| item["name"].as_str().unwrap())
                .collect::<Vec<_>>();
            names.sort_unstable();
            assert_eq!(
                names,
                [
                    "aye_changes",
                    "aye_find",
                    "aye_propose",
                    "aye_read",
                    "aye_search"
                ]
            );
            let context = body["input"].to_string();
            assert!(!context.contains("PROJECT_CONFIG_SENTINEL"));
            let call = if let Some(path) = paths.get(step) {
                Some(("aye_read", json!({"path":path,"start":1,"end":1})))
            } else if step == paths.len() {
                let edits =
                    paths.map(|path| json!({"path":path,"before":"count = 0","after":"count = 1"}));
                Some(("aye_propose", json!({"edits":edits})))
            } else {
                assert!(context.contains("proposed"));
                None
            };
            respond(stream, step, call, "Review three changes", 30);
        }
    });
    let (steps, edits) = tauri::async_runtime::block_on(async {
        tokio::time::timeout(
            Duration::from_secs(40),
            runner::run(|| {}, &f.client, &f.scope, &work.id, target, sources),
        )
        .await
        .unwrap()
        .unwrap()
    });
    server.join().unwrap();
    let db = open(&f.scope).unwrap();
    let mut saved = get(&db, "guest", &work.id).unwrap();
    assert_eq!(edits.len(), paths.len());
    for path in paths {
        assert_eq!(
            fs::read_to_string(f.directory.join(path)).unwrap(),
            "const count = 0;\r\n// keep\r\n"
        );
    }
    saved.steps = steps;
    saved.edits = edits;
    await_approval(&mut saved, Status::AwaitingEdit);
    save(&db, "guest", &saved).unwrap();
    let done = permissions::advance(&f.scope, &f.client, &lock, saved).unwrap();
    assert_eq!(done.status, Status::Completed);
    assert_eq!(done.check_result.unwrap().exit_code, 0);
    for path in paths {
        assert_eq!(
            fs::read_to_string(f.directory.join(path)).unwrap(),
            "const count = 1;\r\n// keep\r\n"
        );
    }
    assert_eq!(
        fs::read_to_string(f.directory.join("notes.txt")).unwrap(),
        "untouched user change"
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
