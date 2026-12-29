use super::*;

const READ: &[&str] = &["aye_changes", "aye_find", "aye_read", "aye_search"];
const DEVELOP: &[&str] = &[
    "aye_changes",
    "aye_find",
    "aye_propose",
    "aye_read",
    "aye_search",
];
const ORIGINAL: &str = "result=0\r\nuser edit stays\r\n";
const OUTSIDE: &str = "OUT_OF_SCOPE_FIXTURE";

fn setup_scoped(
    f: &Fixture,
    access: &str,
) -> (TcpListener, Work, Vec<Source>, ChatTarget, fs::File) {
    setup_with(f, |input| {
        input["access"] = json!(access);
        input["permission"] = json!("ask");
    })
}

fn fixture_context(body: &Value, expected_tools: &[&str]) -> String {
    let mut names: Vec<_> = body["tools"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|tool| tool["name"].as_str().unwrap())
        .collect();
    names.sort_unstable();
    assert_eq!(names, expected_tools);
    let context = body["input"].to_string();
    assert!(context.contains("SAMPLE_NATIVE_TEST"));
    assert!(!context.contains(OUTSIDE));
    assert!(!context.contains("PROJECT_CONFIG_SENTINEL"));
    assert!(!context.contains("aye-opencode-server-"));
    context
}

fn read(path: &str) -> (&str, Value) {
    ("aye_read", json!({"path":path,"start":1,"end":2}))
}

fn assert_no_request(listener: TcpListener) {
    listener.set_nonblocking(true).unwrap();
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
}

#[test]
#[ignore = "Requires the verified OpenCode 2.6.7 candidate (AYE_P0_EXE)"]
fn local_server_project_team_binds_leader_and_drops_revoked_requests() {
    use crate::agent::projects::work::tests::teams;

    for revoke in [false, true] {
        let f = Fixture::new();
        let lease = teams::select(&f, "local", None)["lease"].clone();
        let mut settings = teams::library();
        settings["teams"][0]["members"][0]["model"] = json!("code");
        teams::write(&f, &lease, 0, settings.clone());
        let (listener, work, sources, target, _guard) = setup_with(&f, |input| {
            open(&f.scope)
                .unwrap()
                .execute("UPDATE providers SET models='[\"code\"]'", [])
                .unwrap();
            input["access"] = json!("read");
            input["permission"] = json!("ask");
            input["team"] = json!({"id":teams::TEAM,"version":1,"lease":lease});
        });
        let id = work.id.clone();
        let (sent, received) = tokio::sync::oneshot::channel();
        let upstream = std::thread::spawn(move || {
            let (mut stream, _, body) = request_with_headers(&listener);
            assert_eq!(body["model"], "code");
            let context = fixture_context(&body, READ);
            assert!(context.contains("LEAD_FIXTURE_CONTEXT"));
            assert!(context.contains(teams::DEVELOPER));
            assert!(!context.contains("MEMBER_PRIVATE_CONTEXT"));
            sent.send(()).unwrap();
            if revoke {
                stream
                    .set_read_timeout(Some(Duration::from_secs(8)))
                    .unwrap();
                match stream.read(&mut [0; 1]) {
                    Ok(0) => {}
                    Err(error) if error.kind() == std::io::ErrorKind::ConnectionReset => {}
                    other => panic!("revoked team's model connection must close: {other:?}"),
                }
            } else {
                let plan = json!({
                    "summary": "负责人只读分析",
                    "steps": [teams::planned_step("verify", &[])]
                });
                respond(stream, 0, None, &plan.to_string(), 30);
            }
            listener
        });
        let result = tauri::async_runtime::block_on(async {
            let path = binary();
            let run = runner::exercise_restricted_server(
                &path,
                &|| {},
                &f.client,
                &f.scope,
                work,
                target,
                sources,
                None,
            );
            let revoke_team = async {
                tokio::time::timeout(Duration::from_secs(12), received)
                    .await
                    .unwrap()
                    .unwrap();
                if revoke {
                    settings["teams"][0]["enabled"] = json!(false);
                    teams::write(&f, &lease, 1, settings);
                }
            };
            futures_util::future::join(run, revoke_team).await.0
        });
        assert_eq!(result.is_err(), revoke, "{result:?}");
        complete_plan(&f.scope, &f.client, &id, result).unwrap();
        let saved = get(&open(&f.scope).unwrap(), "guest", &id).unwrap();
        assert_eq!(
            saved.status,
            if revoke {
                Status::Cancelled
            } else {
                Status::Planning
            }
        );
        if revoke {
            assert!(saved.steps.is_empty());
            assert!(saved.handoff.is_none());
        } else {
            assert_eq!(saved.steps, ["负责人只读分析"]);
            assert!(saved.handoff_view.is_some());
        }
        assert_no_request(upstream.join().unwrap());
    }
}

#[test]
#[ignore = "Requires the verified OpenCode 2.6.7 candidate (AYE_P0_EXE)"]
fn local_server_project_restricted_read_stays_in_scope() {
    let f = Fixture::new();
    let outside = f.directory.with_file_name("outside.txt");
    fs::write(&outside, OUTSIDE).unwrap();
    fs::write(
        f.directory.join("project-only.md"),
        "PROJECT_CONFIG_SENTINEL",
    )
    .unwrap();
    fs::write(
        f.directory.join("opencode.json"),
        r#"{"instructions":["project-only.md"]}"#,
    )
    .unwrap();
    let (listener, work, sources, target, _guard) = setup_scoped(&f, "read");
    let id = work.id.clone();
    let upstream = std::thread::spawn(move || {
        for step in 0..3 {
            let (stream, body) = model_request(&listener);
            let context = fixture_context(&body, READ);
            let call = match step {
                0 => Some(read("../outside.txt")),
                1 => {
                    assert!(
                        context.contains("outside the authorized scope"),
                        "{context}"
                    );
                    Some(read("number.txt"))
                }
                _ => {
                    assert!(context.contains("user edit stays"), "{context}");
                    None
                }
            };
            respond(stream, step, call, "只读检查完成", 30);
        }
        listener
    });
    let runner::Reply {
        steps: text, edits, ..
    } = tauri::async_runtime::block_on(runner::exercise_restricted_server(
        &binary(),
        &|| {},
        &f.client,
        &f.scope,
        work,
        target,
        sources,
        None,
    ))
    .unwrap();
    assert_eq!(text, ["只读检查完成"]);
    assert!(edits.is_empty());
    assert_no_request(upstream.join().unwrap());
    let work = get(&open(&f.scope).unwrap(), "guest", &id).unwrap();
    assert!(work.native_items.is_empty() && work.native_progress.is_none());
    let reads: Vec<_> = work
        .activity
        .iter()
        .filter(|entry| entry.tool == "read")
        .collect();
    assert_eq!(reads.len(), 2);
    assert_eq!(reads[0].failure, Some(Failure::Boundary));
    assert_eq!(reads[1].references, ["number.txt:1-2"]);
    assert_eq!(fs::read_to_string(outside).unwrap(), OUTSIDE);
    assert_eq!(
        fs::read_to_string(f.directory.join("number.txt")).unwrap(),
        ORIGINAL
    );
}

#[test]
#[ignore = "Requires the verified OpenCode 2.6.7 candidate (AYE_P0_EXE)"]
fn local_server_project_restricted_proposal_needs_current_approval() {
    for scenario in ["allow", "deny", "file changed"] {
        let f = Fixture::new();
        let file = f.directory.join("number.txt");
        let (listener, work, sources, target, guard) = setup_scoped(&f, "develop");
        let id = work.id.clone();
        let upstream = std::thread::spawn(move || {
            let (stream, body) = model_request(&listener);
            fixture_context(&body, DEVELOP);
            respond(stream, 0, Some(read("number.txt")), "", 30);
            let (stream, body) = model_request(&listener);
            assert!(fixture_context(&body, DEVELOP).contains("result=0"));
            respond(
                stream,
                1,
                Some((
                    "aye_propose",
                    json!({
                        "edits":[{"path":"number.txt","before":"result=0","after":"result=1"}]
                    }),
                )),
                "",
                30,
            );
            let (stream, body) = model_request(&listener);
            let context = fixture_context(&body, DEVELOP);
            assert!(
                context.contains("proposed") && context.contains("applied"),
                "{context}"
            );
            respond(stream, 2, None, "待批准的修改", 30);
            listener
        });
        let runner::Reply { steps, edits, .. } =
            tauri::async_runtime::block_on(runner::exercise_restricted_server(
                &binary(),
                &|| {},
                &f.client,
                &f.scope,
                work,
                target,
                sources,
                None,
            ))
            .unwrap();
        assert_no_request(upstream.join().unwrap());
        assert_eq!(steps, ["待批准的修改"]);
        assert_eq!(edits.len(), 1);
        assert_eq!(fs::read_to_string(&file).unwrap(), ORIGINAL);
        let db = open(&f.scope).unwrap();
        let mut work = get(&db, "guest", &id).unwrap();
        assert!(work
            .activity
            .iter()
            .any(|act| act.tool == "propose" && act.failure.is_none()));
        work.steps = steps;
        work.edits = edits;
        await_approval(&mut work, Status::AwaitingEdit);
        save(&db, "guest", &work).unwrap();
        drop(guard);
        match scenario {
            "allow" => {
                let check = f.decide(&work, Decision::Allow).unwrap();
                assert_eq!(check.status, Status::AwaitingCheck);
                assert_eq!(
                    f.decide(&work, Decision::Allow).unwrap_err(),
                    Failure::Stale
                );
                let done = f.decide(&check, Decision::Allow).unwrap();
                assert_eq!(done.status, Status::Completed);
                assert_eq!(done.check_result.unwrap().exit_code, 0);
                assert_eq!(
                    fs::read_to_string(&file).unwrap(),
                    ORIGINAL.replace("result=0", "result=1")
                );
            }
            "deny" => {
                assert_eq!(
                    f.decide(&work, Decision::Deny).unwrap().status,
                    Status::Denied
                );
                assert_eq!(fs::read_to_string(&file).unwrap(), ORIGINAL);
            }
            _ => {
                let changed = format!("{ORIGINAL}late user change\r\n");
                fs::write(&file, &changed).unwrap();
                let failed = f.decide(&work, Decision::Allow).unwrap();
                assert_eq!(failed.failure, Some(Failure::Conflict));
                assert_eq!(fs::read_to_string(&file).unwrap(), changed);
            }
        }
    }
}

#[test]
#[ignore = "Requires the verified OpenCode 2.6.7 candidate (AYE_P0_EXE)"]
fn local_server_project_restricted_refuses_unlisted_calls() {
    for (access, tool) in [("read", "aye_propose"), ("develop", "shell")] {
        let f = Fixture::new();
        let (listener, work, sources, target, _guard) = setup_scoped(&f, access);
        let id = work.id.clone();
        let upstream = std::thread::spawn(move || {
            let (stream, body) = model_request(&listener);
            fixture_context(&body, if access == "read" { READ } else { DEVELOP });
            let args = if access == "read" {
                json!({"edits":[{"path":"number.txt","before":"result=0","after":"result=1"}]})
            } else {
                json!({"command":"echo synthetic fixture"})
            };
            send_unlisted_call(stream, tool, args);
            listener
        });
        let result = tauri::async_runtime::block_on(runner::exercise_restricted_server(
            &binary(),
            &|| {},
            &f.client,
            &f.scope,
            work,
            target,
            sources,
            None,
        ));
        assert_eq!(result.err(), Some(Failure::Boundary));
        assert_no_request(upstream.join().unwrap());
        let work = get(&open(&f.scope).unwrap(), "guest", &id).unwrap();
        assert!(work.edits.is_empty() && work.approval.is_none());
        assert!(work.activity.iter().all(|item| item.tool != "propose"));
        assert_eq!(
            fs::read_to_string(f.directory.join("number.txt")).unwrap(),
            ORIGINAL
        );
    }
}

#[test]
#[ignore = "Requires the verified OpenCode 2.6.7 candidate (AYE_P0_EXE)"]
fn local_server_project_restricted_selected_without_files_has_no_tools() {
    let f = Fixture::new();
    let (listener, work, sources, target, _guard) = setup_scoped(&f, "selected");
    let upstream = std::thread::spawn(move || {
        respond(model(&listener), 0, None, "未提供文件", 30);
        listener
    });
    let runner::Reply { steps, edits, .. } =
        tauri::async_runtime::block_on(runner::exercise_restricted_server(
            &binary(),
            &|| {},
            &f.client,
            &f.scope,
            work,
            target,
            sources,
            None,
        ))
        .unwrap();
    assert_eq!(steps, ["未提供文件"]);
    assert!(edits.is_empty());
    assert_no_request(upstream.join().unwrap());
}
