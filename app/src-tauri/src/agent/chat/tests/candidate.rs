use super::*;
use std::{
    net::TcpListener,
    sync::atomic::{AtomicBool, AtomicUsize, Ordering},
};

#[derive(Clone, Copy)]
enum Decision {
    Approve,
    Refuse,
    LeaseExpired,
    AccountChanged,
    HiddenTool,
}

fn exercise(mode: &str, tool: &str, args: Value, decision: Decision) {
    let path = PathBuf::from(
        std::env::var_os("AYE_P0_EXE").expect("Set AYE_P0_EXE to the signed candidate"),
    );
    let root = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let (mut request, mut target) = fixture("guest", "workbench-key");
    request.assistant = true;
    request.text = "工作台专项请求".into();
    request.workbench = Some(
        serde_json::from_value(
            json!({"mode":mode,"lease":"local","today":"2026-12-24","time":"13:05"}),
        )
        .unwrap(),
    );
    target.storage.db = root.path().join("agent.sqlite3");
    target.binding.profile.base_url = format!("http://{}/v1", listener.local_addr().unwrap());
    target.key = zeroize::Zeroizing::new(b"workbench-key".to_vec());

    let external = tool == "external";
    let external_worker = external.then(|| {
        let (extension, worker) = projects::extensions::tests::server(true);
        request.extension = Some(projects::extensions::tests::grant(&mut target, extension));
        worker
    });
    let expected_names = if external {
        &["external"][..]
    } else {
        request.workbench.as_ref().unwrap().names()
    };
    let exposed = expected_names
        .iter()
        .map(|name| format!("aye_{name}"))
        .collect::<std::collections::BTreeSet<_>>();
    let refused = matches!(decision, Decision::Refuse);
    let completes = matches!(decision, Decision::Approve | Decision::Refuse);
    let answer_text = match (tool, refused) {
        ("check_in_habit", true) => "已取消打卡",
        ("check_in_habit", false) => "已收到打卡回执",
        _ => "已收到待办回执",
    };
    let callback_args = args.clone();
    let name = match tool {
        "read" | "shell" => tool.to_owned(),
        _ => format!("aye_{tool}"),
    };
    let provider = std::thread::spawn(move || {
        for step in 0..if completes { 2 } else { 1 } {
            let (stream, body) = model_request(&listener);
            let names = body["tools"]
                .as_array()
                .unwrap()
                .iter()
                .map(|t| t["name"].as_str().unwrap().to_owned())
                .collect();
            assert_eq!(exposed, names);
            assert_eq!(body["input"][0]["role"], "developer");
            assert!(body["input"][0]["content"]
                .as_str()
                .unwrap()
                .contains("2026-12-24 13:05"));
            assert_eq!(body["input"][1]["content"][0]["text"], "工作台专项请求");
            if step == 0 {
                model_reply(stream, step, Some((&name, &args)), "");
            } else {
                let input = body["input"].as_array().unwrap();
                assert_eq!(input.len(), 4);
                assert_eq!(input[2]["name"], name);
                assert_eq!(input[3]["call_id"], input[2]["call_id"]);
                let output = input[3]["output"].to_string();
                assert!(
                    output.contains(if refused {
                        "cancelled"
                    } else if external {
                        "ok-1"
                    } else {
                        "local-fixture-receipt"
                    }),
                    "{output}"
                );
                model_reply(stream, step, None, answer_text);
            }
        }
        listener
    });

    tauri::async_runtime::block_on(async {
        let client = Arc::new(AccountHttp::new().unwrap());
        let generation = client.session_generation().unwrap();
        let lease = Arc::new(AtomicBool::new(true));
        let state = Arc::new(ChatState::default());
        let calls = Arc::new(AtomicUsize::new(0));
        let texts = Arc::new(Mutex::new(Vec::<(u64, String)>::new()));
        let (stop, cancel) = oneshot::channel();
        state.reserve(&request, &target, stop).unwrap();
        let id = request.request_id.clone();
        let expected_tool = tool.to_owned();
        let updates = {
            let (client, lease, state, calls, texts) = (
                client.clone(),
                lease.clone(),
                state.clone(),
                calls.clone(),
                texts.clone(),
            );
            Channel::new(move |body| {
                let tauri::ipc::InvokeResponseBody::Json(raw) = body else {
                    panic!()
                };
                let event: Value = serde_json::from_str(&raw).unwrap();
                let Some(call) = event.get("tool") else {
                    assert_eq!(event["replace"], true);
                    texts.lock().unwrap().push((
                        event["sequence"].as_u64().unwrap(),
                        event["text"].as_str().unwrap().to_owned(),
                    ));
                    return Ok(());
                };
                assert_eq!(calls.fetch_add(1, Ordering::SeqCst), 0);
                assert_eq!(call["name"], expected_tool);
                if external {
                    assert_eq!(call["args"]["name"], "demo");
                    assert_eq!(call["args"]["preview"], "{}");
                } else {
                    assert_eq!(call["args"], callback_args);
                }
                assert_eq!(call["review"], true);
                let token = call["id"].as_str().unwrap();
                let reply = |review, result| {
                    state.answer_tool(
                        &id,
                        token,
                        client.session_generation().unwrap(),
                        |key| key == "local" && lease.load(Ordering::SeqCst),
                        review,
                        result,
                    )
                };
                let receipt = || Some(json!({"data":"local-fixture-receipt"}));
                assert_eq!(reply(Some(false), None), Err(Error::Revoked));
                assert_eq!(reply(None, receipt()), Err(Error::Protocol));
                match decision {
                    Decision::Approve => {
                        reply(Some(true), None).unwrap();
                        assert_eq!(reply(Some(true), None), Err(Error::Revoked));
                        reply(
                            None,
                            if external {
                                Some(json!({"approved":true}))
                            } else {
                                receipt()
                            },
                        )
                        .unwrap();
                    }
                    Decision::Refuse => {
                        reply(None, Some(json!({"error":"cancelled","retry":false}))).unwrap();
                        assert_eq!(reply(Some(true), None), Err(Error::Revoked));
                    }
                    Decision::LeaseExpired => {
                        lease.store(false, Ordering::SeqCst);
                        assert_eq!(reply(Some(true), None), Err(Error::Revoked));
                    }
                    Decision::AccountChanged => {
                        client.invalidate_test_session();
                        assert_ne!(client.session_generation(), Some(generation));
                        assert_eq!(reply(Some(true), None), Err(Error::Revoked));
                    }
                    Decision::HiddenTool => panic!("unlisted tool generated a workbench call"),
                }
                Ok(())
            })
        };
        let answer = timeout(
            Duration::from_secs(35),
            shared::send_with_engine(
                &|key| key == "local" && lease.load(Ordering::SeqCst),
                &state,
                &client,
                &mut target,
                &request,
                None,
                updates,
                cancel,
                shared::Engine::Candidate(path),
            ),
        )
        .await
        .expect("candidate workbench timed out");
        let saved = history::lookup(&target.storage, &request.chat_id).unwrap();
        let texts = texts.lock().unwrap();
        if completes {
            let answer = answer.unwrap();
            assert_eq!(answer.answer, answer_text);
            assert_eq!(answer.usage.unwrap().total_tokens, 14);
            assert!(saved.is_some());
            assert_eq!(
                history::read_local(&target.storage, &request.chat_id)
                    .unwrap()
                    .turns[0]
                    .answer,
                answer_text
            );
            assert_eq!(texts.last().unwrap().1, answer_text);
            assert!(texts.windows(2).all(|pair| pair[0].0 < pair[1].0));
        } else {
            assert_eq!(
                answer.err(),
                Some(if matches!(decision, Decision::HiddenTool) {
                    Error::Engine
                } else {
                    Error::Revoked
                })
            );
            assert!(saved.is_none());
            assert!(texts.is_empty());
        }
        assert_eq!(
            calls.load(Ordering::SeqCst),
            usize::from(!matches!(decision, Decision::HiddenTool))
        );
        assert!(state.ensure_idle(&request.chat_id).is_ok());
    });
    if let Some(worker) = external_worker {
        worker.join().unwrap();
    }
    let listener = provider.join().unwrap();
    listener.set_nonblocking(true).unwrap();
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
}

fn task_args() -> Value {
    json!({"tasks":[{"title":"整理需求","dueDate":"2026-12-24","projectId":null}]})
}

#[test]
#[ignore = "Requires the signed Windows OpenCode candidate (AYE_P0_EXE)"]
fn local_server_workbench_approves_task_with_one_claim() {
    exercise("ask", "create_tasks", task_args(), Decision::Approve);
}

#[test]
#[ignore = "Requires the signed Windows OpenCode candidate (AYE_P0_EXE)"]
fn local_server_workbench_auto_habit_requires_confirmation() {
    for decision in [Decision::Approve, Decision::Refuse] {
        exercise(
            "auto",
            "check_in_habit",
            json!({
                "title":"健身","amount":1,"activity":"力量训练","reflection":"燕麦和鸡蛋。运动消耗 320 千卡。"
            }),
            decision,
        );
    }
}

#[test]
#[ignore = "Requires the signed Windows OpenCode candidate (AYE_P0_EXE)"]
fn local_server_workbench_revokes_pending_approval() {
    for decision in [Decision::LeaseExpired, Decision::AccountChanged] {
        exercise("ask", "create_tasks", task_args(), decision);
    }
}

#[test]
#[ignore = "Requires the signed Windows OpenCode candidate (AYE_P0_EXE)"]
fn local_server_workbench_rejects_unlisted_tools() {
    exercise("read", "create_tasks", task_args(), Decision::HiddenTool);
    exercise(
        "auto",
        "read",
        json!({"path":"README.md"}),
        Decision::HiddenTool,
    );
    exercise(
        "auto",
        "shell",
        json!({"command":"echo fixture"}),
        Decision::HiddenTool,
    );
}

#[test]
#[ignore = "Requires signed OpenCode 2.6.7 (AYE_P0_EXE)"]
fn local_server_workbench_routes_approved_external_tool() {
    exercise("ask", "external", json!({}), Decision::Approve);
}
