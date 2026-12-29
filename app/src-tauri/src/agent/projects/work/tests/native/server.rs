use super::*;
use runner::ServerScenario;
use std::{net::TcpListener, path::PathBuf};

mod scoped;

pub(super) fn binary() -> PathBuf {
    std::env::var_os("AYE_P0_EXE")
        .map(PathBuf::from)
        .expect("Set AYE_P0_EXE to the pinned signed Windows OpenCode 2.6.7")
}

fn tool_path(path: &Path) -> &str {
    let path = path.to_str().unwrap();
    path.strip_prefix(r"\\?\").unwrap_or(path)
}

fn setup(f: &Fixture) -> (TcpListener, Work, ChatTarget, fs::File) {
    let (listener, work, _, target, guard) = setup_with(f, |_| {});
    (listener, work, target, guard)
}

fn setup_with(
    f: &Fixture,
    configure: impl FnOnce(&mut Value),
) -> (TcpListener, Work, Vec<Source>, ChatTarget, fs::File) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let site = format!("http://{}/v1", listener.local_addr().unwrap());
    let mut db = open(&f.scope).unwrap();
    let provider = store::Provider::bind(
        "guest",
        "service".into(),
        serde_json::from_value(
            json!({"name":"Candidate","baseUrl":site,"model":"fixture","alias":"test"}),
        )
        .unwrap(),
        "fixture-upstream-key",
    )
    .unwrap();
    db.execute_batch("DELETE FROM credentials; DELETE FROM providers;")
        .unwrap();
    store::save(&mut db, "guest", provider, None, None).unwrap();
    db.execute("UPDATE providers SET is_default=1", []).unwrap();
    let mut input = draft(f);
    configure(&mut input);
    let (work, sources, target, guard) =
        prepare(&f.scope, &f.client, serde_json::from_value(input).unwrap()).unwrap();
    (listener, work, sources, target, guard)
}

fn model_request(listener: &TcpListener) -> (std::net::TcpStream, Value) {
    let (stream, headers, body) = request_with_headers(listener);
    assert_eq!(headers[0], "POST /v1/responses HTTP/1.1");
    assert!(headers
        .iter()
        .any(|header| header.eq_ignore_ascii_case("authorization: Bearer fixture-upstream-key")));
    assert_eq!(body["model"], "fixture");
    assert_eq!(body["store"], false);
    assert!(!body.to_string().contains("fixture-upstream-key"));
    (stream, body)
}

fn model(listener: &TcpListener) -> std::net::TcpStream {
    let (stream, body) = model_request(listener);
    assert!(body.get("tools").is_none());
    assert!(body["input"].to_string().contains("SAMPLE_NATIVE_TEST"));
    stream
}

fn send_unlisted_call(mut stream: std::net::TcpStream, name: &str, args: Value) {
    let created = json!({"type":"response.created","response":{"id":"resp_fixture","created_at":1,"model":"fixture","output":[]}});
    let item = json!({"type":"response.output_item.added","output_index":0,"item":{
        "type":"function_call","id":"fc_fixture","name":name,"call_id":"call_fixture","status":"in_progress",
        "arguments":args.to_string()
    }});
    let body = format!("data: {created}\n\ndata: {item}\n\n");
    let wire = format!("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
    // The relay closes as soon as it sees the first unlisted function.
    stream.write_all(wire.as_bytes()).unwrap();
}

#[test]
#[ignore = "Requires the verified OpenCode 2.6.7 candidate (AYE_P0_EXE)"]
fn local_server_project_compacts_then_continues() {
    let f = Fixture::new();
    let (listener, work, target, _guard) = setup(&f);
    let id = work.id.clone();
    let upstream = std::thread::spawn(move || {
        const SUMMARY: &str = "## Objective\n- Keep the fixture fact\n\n## Requirements\n- (none)\n\n## Decisions\n- (none)\n\n## Work State\n### Completed\n- Recorded a fact\n### Active\n- (none)\n### Blocked\n- (none)\n\n## Next Move\n1. Answer from the summary\n\n## Relevant Files\n- (none)\n\n## Important Context\n- COMPACTED_FIXTURE_FACT";
        for (step, text) in ["首轮事实", SUMMARY, "压缩后继续"].into_iter().enumerate() {
            let (stream, body) = model_request(&listener);
            assert!(body.get("tools").is_none());
            let history = body["input"].to_string();
            if step == 1 {
                assert!(history.contains("首轮事实") && history.contains("## Objective"));
            }
            if step == 2 {
                assert!(history.contains("COMPACTED_FIXTURE_FACT"));
                assert!(history.contains("CONTINUE_AFTER_SUMMARY"));
            }
            respond(stream, step, None, text, 30);
        }
        listener
    });
    let (text, _) = tauri::async_runtime::block_on(runner::exercise_server(
        &binary(),
        &|| {},
        &f.client,
        &f.scope,
        work,
        target,
        ServerScenario {
            follow_up: Some("CONTINUE_AFTER_SUMMARY"),
            compact_before_follow_up: true,
            ..ServerScenario::default()
        },
    ))
    .unwrap();
    assert_eq!(text, ["首轮事实", "压缩后继续"]);
    let listener = upstream.join().unwrap();
    listener.set_nonblocking(true).unwrap();
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
    let work = get(&open(&f.scope).unwrap(), "guest", &id).unwrap();
    let view = serde_json::to_value(work).unwrap();
    assert_eq!(view["nativeProgress"]["compactions"], 1);
    assert_eq!(view["nativeProgress"]["requests"], 3);
    assert!(!view["nativeItems"]
        .to_string()
        .contains("COMPACTED_FIXTURE_FACT"));
}

#[test]
#[ignore = "Requires the verified OpenCode 2.6.7 candidate (AYE_P0_EXE)"]
fn local_server_project_model_and_reconnect() {
    for reconnect in [false, true] {
        let f = Fixture::new();
        let (listener, work, target, _guard) = setup(&f);
        let id = work.id.clone();
        let upstream = std::thread::spawn(move || {
            respond_after_delta(model(&listener), 0, None, "模型转发完成", 30, || {
                std::thread::sleep(Duration::from_millis(450));
            });
            listener
        });
        let observed = std::sync::Mutex::new(Vec::new());
        let notify = || {
            let work = get(&open(&f.scope).unwrap(), "guest", &id).unwrap();
            let view = serde_json::to_value(work).unwrap();
            if let Some(item) = view["nativeItems"].get(0) {
                observed
                    .lock()
                    .unwrap()
                    .push((item["id"].clone(), item["status"].clone()));
            }
        };
        let (text, edits) = tauri::async_runtime::block_on(runner::exercise_server(
            &binary(),
            &notify,
            &f.client,
            &f.scope,
            work,
            target,
            ServerScenario {
                reconnect_after_delta: reconnect,
                ..ServerScenario::default()
            },
        ))
        .unwrap();
        assert_eq!(text, ["模型转发完成"]);
        assert!(edits.is_empty());
        let listener = upstream.join().unwrap();
        listener.set_nonblocking(true).unwrap();
        assert_eq!(
            listener.accept().unwrap_err().kind(),
            std::io::ErrorKind::WouldBlock
        );
        let work = get(&open(&f.scope).unwrap(), "guest", &id).unwrap();
        let view = serde_json::to_value(work).unwrap();
        assert_eq!(view["nativeProgress"]["requests"], 1);
        assert_eq!(view["nativeProgress"]["inputTokens"], 30);
        assert_eq!(view["nativeItems"].as_array().unwrap().len(), 1);
        assert_eq!(view["nativeItems"][0]["status"], "completed");
        let observed = observed.lock().unwrap();
        assert!(observed.iter().any(|(_, status)| status == "inProgress"));
        assert!(observed
            .iter()
            .all(|(id, _)| id == &view["nativeItems"][0]["id"]));
        assert!(!view.to_string().contains("fixture-upstream-key"));
    }
}

#[test]
#[ignore = "Requires the verified OpenCode 2.6.7 candidate (AYE_P0_EXE)"]
fn local_server_project_provider_revocation_drops_inflight_reply() {
    let f = Fixture::new();
    let (listener, work, target, _guard) = setup(&f);
    let id = work.id.clone();
    let database = f.scope.storage.db.clone();
    let upstream = std::thread::spawn(move || {
        let mut stream = model(&listener);
        crate::agent::provider::store::open(&database)
            .unwrap()
            .execute(
                "UPDATE providers SET version=version+1 WHERE id='service'",
                [],
            )
            .unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(8)))
            .unwrap();
        match stream.read(&mut [0; 1]) {
            Ok(0) => {}
            Err(error) if error.kind() == std::io::ErrorKind::ConnectionReset => {}
            other => panic!("provider socket must close after revocation: {other:?}"),
        }
    });
    let result = tauri::async_runtime::block_on(runner::exercise_server(
        &binary(),
        &|| {},
        &f.client,
        &f.scope,
        work,
        target,
        ServerScenario::default(),
    ));
    assert_eq!(result.err(), Some(Failure::Stale));
    upstream.join().unwrap();
    let work = get(&open(&f.scope).unwrap(), "guest", &id).unwrap();
    assert!(work.native_items.is_empty());
}

#[test]
#[ignore = "Requires the verified OpenCode 2.6.7 candidate (AYE_P0_EXE)"]
fn local_server_project_account_change_drops_inflight_reply() {
    let f = Fixture::new();
    let (listener, work, target, _guard) = setup(&f);
    let id = work.id.clone();
    let (sent, received) = tokio::sync::oneshot::channel();
    let upstream = std::thread::spawn(move || {
        let mut stream = model(&listener);
        sent.send(()).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(8)))
            .unwrap();
        match stream.read(&mut [0; 1]) {
            Ok(0) => {}
            Err(error) if error.kind() == std::io::ErrorKind::ConnectionReset => {}
            other => panic!("provider socket must close after the account changes: {other:?}"),
        }
        listener
    });
    let result = tauri::async_runtime::block_on(async {
        let switch = async {
            tokio::time::timeout(Duration::from_secs(12), received)
                .await
                .unwrap()
                .unwrap();
            f.client.invalidate_test_session();
        };
        let path = binary();
        let run = runner::exercise_server(
            &path,
            &|| {},
            &f.client,
            &f.scope,
            work,
            target,
            ServerScenario::default(),
        );
        futures_util::future::join(run, switch).await.0
    });
    assert_eq!(result.err(), Some(Failure::Stale));
    let listener = upstream.join().unwrap();
    listener.set_nonblocking(true).unwrap();
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
    let work = get(&open(&f.scope).unwrap(), "guest", &id).unwrap();
    assert!(work.native_items.is_empty());
    assert_eq!(
        serde_json::to_value(work).unwrap()["nativeProgress"]["requests"],
        1
    );
}

#[test]
#[ignore = "Requires the verified OpenCode 2.6.7 candidate (AYE_P0_EXE) and Node"]
fn local_server_project_native_tools_and_follow_up() {
    let mut f = Fixture::new();
    let project = f.directory.with_file_name("中文工程");
    fs::rename(&f.directory, &project).unwrap();
    f.directory = project.clone();
    let source = project.join("说明.txt");
    let output = project.join("结果.txt");
    fs::write(&source, "AYE_READ_ONLY_FIXTURE").unwrap();
    fs::write(
        project.join("check.cjs"),
        "console.log('AYE_TEST_EXIT_7'); process.exitCode=7;",
    )
    .unwrap();
    let (listener, work, target, _guard) = setup(&f);
    let id = work.id.clone();
    let upstream = std::thread::spawn(move || {
        let mut shell_exit = None;
        for step in 0..5 {
            let (stream, body) = model_request(&listener);
            let mut names: Vec<_> = body["tools"]
                .as_array()
                .unwrap()
                .iter()
                .map(|tool| tool["name"].as_str().unwrap())
                .collect();
            names.sort_unstable();
            assert_eq!(names, ["read", "shell", "write"]);
            let history = body["input"].to_string();
            let (call, text) = match step {
                0 => (Some(("read", json!({"path": tool_path(&source)}))), ""),
                1 => {
                    assert!(
                        history.contains("AYE_READ_ONLY_FIXTURE"),
                        "read output: {}",
                        body["input"].as_array().unwrap().last().unwrap()["output"]
                    );
                    (
                        Some((
                            "write",
                            json!({"path": tool_path(&output), "content":"验证完成"}),
                        )),
                        "",
                    )
                }
                2 => {
                    assert_eq!(fs::read_to_string(&output).unwrap(), "验证完成");
                    (
                        Some((
                            "shell",
                            json!({"command":"node check.cjs","workdir":tool_path(&project),"timeout":6000}),
                        )),
                        "",
                    )
                }
                3 => {
                    assert!(
                        history.contains("AYE_TEST_EXIT_7"),
                        "shell output: {}",
                        body["input"].as_array().unwrap().last().unwrap()["output"]
                    );
                    let output = &body["input"].as_array().unwrap().last().unwrap()["output"];
                    shell_exit = output.as_array().unwrap().iter().find_map(|item| {
                        item["text"]
                            .as_str()?
                            .strip_prefix("Exit code: ")?
                            .parse::<i64>()
                            .ok()
                    });
                    // The Windows shell can map Node's exit code to its own nonzero exit code.
                    assert!(shell_exit.is_some_and(|code| code != 0), "{output}");
                    (None, "首轮报告")
                }
                4 => {
                    assert!(history.contains("首轮报告"));
                    assert!(history.contains("SECOND_TURN_FIXTURE"));
                    (None, "续聊报告")
                }
                _ => unreachable!(),
            };
            respond(stream, step, call, text, 30);
        }
        (listener, shell_exit.unwrap())
    });
    let seen = std::sync::Mutex::new(Vec::new());
    let approvals = std::sync::Mutex::new(Vec::new());
    let approve = |request: &crate::agent::opencode::server::PermissionRequest| {
        approvals.lock().unwrap().push(request.resources.clone());
        request.resources == ["node check.cjs"]
    };
    let notify = || {
        let work = get(&open(&f.scope).unwrap(), "guest", &id).unwrap();
        let view = serde_json::to_value(work).unwrap();
        if let Some(items) = view["nativeItems"].as_array() {
            seen.lock().unwrap().extend(items.iter().cloned());
        }
    };
    let (text, edits) = tauri::async_runtime::block_on(runner::exercise_server(
        &binary(),
        &notify,
        &f.client,
        &f.scope,
        work,
        target,
        ServerScenario {
            project_tools: true,
            follow_up: Some("SECOND_TURN_FIXTURE"),
            approve: Some(&approve),
            ..ServerScenario::default()
        },
    ))
    .unwrap();
    assert!(edits.is_empty());
    assert_eq!(text, ["首轮报告", "续聊报告"]);
    let (listener, shell_exit) = upstream.join().unwrap();
    listener.set_nonblocking(true).unwrap();
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
    let approvals = approvals.into_inner().unwrap();
    assert_eq!(approvals, [vec!["node check.cjs".to_owned()]]);
    let items = seen.into_inner().unwrap();
    assert!(items
        .iter()
        .any(|item| item["kind"] == "inspection" && item["status"] == "completed"));
    assert!(items
        .iter()
        .any(|item| item["kind"] == "fileChange" && item["status"] == "completed"));
    assert!(items.iter().any(|item| item["kind"] == "commandExecution"
        && item["status"] == "failed"
        && item["exitCode"] == shell_exit));
    let work = get(&open(&f.scope).unwrap(), "guest", &id).unwrap();
    let view = serde_json::to_value(work).unwrap();
    assert_eq!(view["nativeProgress"]["requests"], 5);
    assert!(!view["nativeItems"].to_string().contains("首轮报告"));
    assert!(!view["nativeItems"]
        .to_string()
        .contains("AYE_READ_ONLY_FIXTURE"));
}

#[test]
#[ignore = "Requires the verified OpenCode 2.6.7 candidate (AYE_P0_EXE) and Node"]
fn local_server_project_rejects_shell_and_interrupts_turn() {
    let f = Fixture::new();
    let (listener, work, target, _guard) = setup(&f);
    let id = work.id.clone();
    let directory = f.directory.clone();
    let command = r#"node -e "require('node:fs').writeFileSync('denied.txt','bad')""#;
    let upstream = std::thread::spawn(move || {
        let (stream, _) = model_request(&listener);
        respond(
            stream,
            0,
            Some((
                "shell",
                json!({"command":command,"workdir":tool_path(&directory),"timeout":6000}),
            )),
            "",
            30,
        );
        listener
    });
    let approvals = std::sync::Mutex::new(Vec::new());
    let reject = |request: &crate::agent::opencode::server::PermissionRequest| {
        approvals.lock().unwrap().push(request.resources.clone());
        false
    };
    let result = tauri::async_runtime::block_on(runner::exercise_server(
        &binary(),
        &|| {},
        &f.client,
        &f.scope,
        work,
        target,
        ServerScenario {
            project_tools: true,
            approve: Some(&reject),
            ..ServerScenario::default()
        },
    ));
    assert_eq!(result.err(), Some(Failure::Interrupted));
    let listener = upstream.join().unwrap();
    listener.set_nonblocking(true).unwrap();
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
    assert_eq!(approvals.into_inner().unwrap(), [vec![command.to_owned()]]);
    assert!(!f.directory.join("denied.txt").exists());
    let work = get(&open(&f.scope).unwrap(), "guest", &id).unwrap();
    let view = serde_json::to_value(work).unwrap();
    assert!(view["nativeItems"]
        .as_array()
        .unwrap()
        .iter()
        .any(|item| item["kind"] == "commandExecution"
            && item["status"] == "failed"
            && item["exitCode"].is_null()));
}

#[test]
#[ignore = "Requires the verified OpenCode 2.6.7 candidate (AYE_P0_EXE)"]
fn local_server_project_blocks_unadvertised_function_calls() {
    let f = Fixture::new();
    let file = f.directory.join("number.txt");
    let original = fs::read(&file).unwrap();
    let (listener, work, target, _guard) = setup(&f);
    let upstream = std::thread::spawn(move || {
        let (stream, body) = model_request(&listener);
        assert!(body["tools"]
            .as_array()
            .unwrap()
            .iter()
            .all(|tool| tool["name"] != "edit"));
        send_unlisted_call(
            stream,
            "edit",
            json!({"path":tool_path(&file),"oldString":"result=0","newString":"result=1"}),
        );
    });
    let result = tauri::async_runtime::block_on(runner::exercise_server(
        &binary(),
        &|| {},
        &f.client,
        &f.scope,
        work,
        target,
        ServerScenario {
            project_tools: true,
            ..ServerScenario::default()
        },
    ));
    upstream.join().unwrap();
    assert_eq!(result.err(), Some(Failure::Boundary));
    assert_eq!(fs::read(f.directory.join("number.txt")).unwrap(), original);
}

#[test]
#[ignore = "Requires the verified OpenCode 2.6.7 candidate (AYE_P0_EXE) and Node"]
fn local_server_project_cancel_stops_running_child() {
    let f = Fixture::new();
    fs::write(
        f.directory.join("worker.cjs"),
        r#"
        const {spawn}=require('node:child_process')
        const child=spawn(process.execPath,['child.cjs'],{stdio:'ignore'})
        child.on('exit',code=>process.exitCode=code)
    "#,
    )
    .unwrap();
    fs::write(
        f.directory.join("child.cjs"),
        r#"
        const fs=require('node:fs')
        fs.writeFileSync('child-started.txt','started')
        setTimeout(()=>fs.writeFileSync('child-finished.txt','finished'),3000)
    "#,
    )
    .unwrap();
    let (listener, work, target, _guard) = setup(&f);
    let id = work.id.clone();
    let project = f.directory.clone();
    let upstream = std::thread::spawn(move || {
        let (stream, _) = model_request(&listener);
        respond(
            stream,
            0,
            Some((
                "shell",
                json!({
                "command":"node worker.cjs", "workdir":tool_path(&project), "timeout":10000
                    }),
            )),
            "",
            30,
        );
        listener
    });
    let approve = |request: &crate::agent::opencode::server::PermissionRequest| {
        request.resources == ["node worker.cjs"]
    };
    let result = tauri::async_runtime::block_on(async {
        let cancel = async {
            tokio::time::timeout(Duration::from_secs(12), async {
                while !f.directory.join("child-started.txt").exists() {
                    tokio::time::sleep(Duration::from_millis(30)).await;
                }
            })
            .await
            .unwrap();
            let db = open(&f.scope).unwrap();
            let mut work = get(&db, "guest", &id).unwrap();
            finish(&mut work, Status::Cancelled, None);
            save(&db, "guest", &work).unwrap();
        };
        let path = binary();
        let run = runner::exercise_server(
            &path,
            &|| {},
            &f.client,
            &f.scope,
            work,
            target,
            ServerScenario {
                project_tools: true,
                approve: Some(&approve),
                ..ServerScenario::default()
            },
        );
        let (result, _) = futures_util::future::join(run, cancel).await;
        result
    });
    assert_eq!(result.err(), Some(Failure::Stale));
    let listener = upstream.join().unwrap();
    listener.set_nonblocking(true).unwrap();
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
    std::thread::sleep(Duration::from_millis(3100));
    assert!(!f.directory.join("child-finished.txt").exists());
    assert_eq!(
        get(&open(&f.scope).unwrap(), "guest", &id).unwrap().status,
        Status::Cancelled
    );
}
