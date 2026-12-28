use super::*;
use crate::agent::provider::{ChatProfile, ChatStorage};
use serde_json::{json, Value};
use std::path::PathBuf;

fn fixture(owner: &str, key: &str) -> (Request, ChatTarget) {
    let request = serde_json::from_value(json!({
        "editId":"editor", "providerId":"a", "revision":1,
        "choice":{"version":1,"credentialId":key,"model":"demo"},
        "chatId": Uuid::new_v4().to_string(), "requestId":Uuid::new_v4().to_string(),
        "continuing":false,"text":"sample"
    }))
    .unwrap();
    let target = ChatTarget {
        extension: None,
        memory: None,
        images: false,
        storage: ChatStorage {
            db: PathBuf::new(),
            owner: owner.into(),
        },
        binding: Binding {
            account: None,
            provider_id: "a".into(),
            revision: 1,
            context_window: None,
            profile: ChatProfile {
                credential_id: key.into(),
                base_url: "https://a.example".into(),
                model: "demo".into(),
                effort: None,
            },
        },
        key: zeroize::Zeroizing::new(Vec::new()),
    };
    (request, target)
}

#[test]
fn concurrent_requests_are_exclusive_per_chat_and_revoked_per_owner_and_key() {
    let state = ChatState::default();
    let register = |owner, key| {
        let (request, target) = fixture(owner, key);
        let (tx, rx) = oneshot::channel();
        state.reserve(&request, &target, tx).unwrap();
        assert!(matches!(
            state.reserve(&request, &target, oneshot::channel().0),
            Err(Error::Busy)
        ));
        assert_eq!(state.ensure_idle(&request.chat_id), Err(Error::Busy));
        (request, rx)
    };
    let (a, mut first) = register("guest", "primary");
    let (b, mut spare) = register("guest", "spare");
    let (_, mut other) = register("someone", "primary");
    state.close(&a.chat_id, Some("old")).unwrap();
    state.revoke("guest", "b", None);
    assert!(first.try_recv().is_err());
    state.revoke("guest", "a", Some("primary"));
    assert_eq!(first.try_recv(), Ok(Error::Revoked));
    assert!(spare.try_recv().is_err());
    state.close(&a.chat_id, Some(&a.request_id)).unwrap();
    assert_eq!(
        state.slots.lock().unwrap()[&a.chat_id].cancelled,
        Some(Error::Revoked)
    );
    state.close(&b.chat_id, Some(&b.request_id)).unwrap();
    assert_eq!(spare.try_recv(), Ok(Error::Stopped));
    state.revoke("guest", "a", None);
    assert!(other.try_recv().is_err());
    state.revoke("someone", "a", None);
    assert_eq!(other.try_recv(), Ok(Error::Revoked));
}

#[test]
fn long_running_directory_registry_keeps_only_live_chat_locks() {
    let state = ChatState::default();
    let active = state.directory("active").unwrap().try_lock_owned().unwrap();
    for n in 0..10000 {
        let lock = state.directory(&n.to_string()).unwrap();
        assert!(lock.try_lock().is_ok());
        assert!(state.directory("active").unwrap().try_lock().is_err());
    }
    drop(active);
    let _again = state.directory("active").unwrap().try_lock_owned().unwrap();
    assert_eq!(state.directories.lock().unwrap().len(), 1);
}

#[test]
fn incomplete_negative_and_inconsistent_usage_is_unknown() {
    let sample = json!({"inputTokens":8,"cachedInputTokens":3,"outputTokens":5,"reasoningOutputTokens":2,"totalTokens":13});
    assert_eq!(Usage::reported(&sample).unwrap().total_tokens, 13);
    for (field, value) in [
        ("inputTokens", json!(-1)),
        ("totalTokens", json!(100)),
        ("outputTokens", json!(null)),
        ("cachedInputTokens", json!(9)),
        ("reasoningOutputTokens", json!(6)),
    ] {
        let mut bad = sample.clone();
        bad[field] = value;
        assert_eq!(Usage::reported(&bad), None);
    }
    assert!(Usage::reported(&json!({})).is_none());
}

#[test]
#[ignore = "Signed OpenCode on a synthetic local Responses service"]
fn local_shared_chat_switches_sites_without_project_tools() {
    use std::{
        io::{BufRead, BufReader, Read, Write},
        net::TcpListener,
    };
    let root = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let other = TcpListener::bind("127.0.0.1:0").unwrap();
    let other_url = format!("http://{}/v1", other.local_addr().unwrap());
    let (mut request, mut target) = fixture("guest", "key");
    target.storage.db = root.path().join("agent.sqlite3");
    target.binding.profile.base_url = format!("http://{}/v1", listener.local_addr().unwrap());
    target.key = zeroize::Zeroizing::new(b"synthetic-key".to_vec());
    let mut db = projects::open(&target.storage.db).unwrap();
    let site = &target.binding.profile.base_url;
    let draft = serde_json::from_value(
        json!({"name":"test","baseUrl":site,"model":"demo","alias":"local"}),
    )
    .unwrap();
    let provider =
        crate::agent::provider::store::Provider::bind("guest", "a".into(), draft, "test-key")
            .unwrap();
    let provider =
        crate::agent::provider::store::save(&mut db, "guest", provider, None, None).unwrap();
    db.execute("UPDATE providers SET is_default=1", []).unwrap();
    target.binding.profile.credential_id = provider.credential_id;
    target.binding.revision = provider.revision;
    let skill = projects::extensions::tests::install(
        &db,
        &target,
        projects::extensions::Extension::Skill {
            name: "test".into(),
            instructions: "ONLY_ONCE_SKILL".into(),
        },
    );
    let revision = projects::memory::sample(&db, None);
    let grant: projects::memory::Grant = serde_json::from_value(
        json!({"baseUrl":site,"providerId":"a","version":1,"revisions":[revision]}),
    )
    .unwrap();
    let server = std::thread::spawn(move || {
        for step in 0..3 {
            let listener = if step == 2 { &other } else { &listener };
            let (stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(10)))
                .unwrap();
            let mut reader = BufReader::new(stream);
            let mut lines = reader.by_ref().lines().map(|line| line.unwrap());
            assert!(lines.next().unwrap().starts_with("POST /v1/responses "));
            let headers: Vec<_> = lines
                .take_while(|s| !s.is_empty())
                .map(|s| s.to_ascii_lowercase())
                .collect();
            assert!(headers
                .iter()
                .any(|h| h == "authorization: bearer synthetic-key"));
            let size: usize = headers
                .iter()
                .find_map(|h| h.strip_prefix("content-length: "))
                .unwrap()
                .parse()
                .unwrap();
            let mut bytes = vec![0; size];
            reader.read_exact(&mut bytes).unwrap();
            let body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            let messages = body["input"].to_string();
            assert_eq!(messages.contains("ONLY_ONCE_SKILL"), step == 0);
            assert_eq!(messages.contains("TEST_ONLY_42"), step == 1);
            assert!(!messages.contains("synthetic-key"));
            assert!(messages.contains(&format!("question-{step}")));
            assert_eq!(messages.contains("reply-0"), step == 1);
            if step != 1 {
                assert!(body.get("tools").is_none());
                assert_eq!(body["store"], false);
                assert_eq!(
                    body["input"].as_array().unwrap().len(),
                    if step == 0 { 2 } else { 1 }
                );
            }
            let mut stream = reader.into_inner();
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n"
            )
            .unwrap();
            let text = format!("reply-{step}");
            let item = json!({"id":"msg_1","type":"message","role":"assistant","content":[{"type":"output_text","text":text,"annotations":[]}],"status":"completed"});
            for event in [
                json!({"type":"response.created","response":{"id":"resp_1","created_at":0,"model":"demo","output":[]}}),
                json!({"type":"response.output_item.added","output_index":0,"item":{"type":"message","id":"msg_1","role":"assistant","content":[],"status":"in_progress"}}),
                json!({"type":"response.output_text.delta","output_index":0,"content_index":0,"item_id":"msg_1","delta":text}),
                json!({"type":"response.output_item.done","output_index":0,"item":item}),
                json!({"type":"response.completed","response":{"id":"resp_1","created_at":0,"model":"demo","status":"completed","output":[item],"usage":{"input_tokens":10,"output_tokens":4,"total_tokens":14}}}),
            ] {
                write!(
                    stream,
                    "event: {}\ndata: {event}\n\n",
                    event["type"].as_str().unwrap()
                )
                .unwrap();
            }
        }
    });
    tauri::async_runtime::block_on(async {
        let state = ChatState::default();
        let client = AccountHttp::new().unwrap();
        for step in 0..3 {
            request.text = format!("question-{step}");
            request.request_id = Uuid::new_v4().to_string();
            request.continuing = step > 0;
            request.extension = (step == 0).then(|| skill.clone());
            request.memory = (step == 1).then(|| grant.clone());
            if step == 2 {
                target.binding.profile.base_url = other_url.clone();
                assert!(grant.resolve(&target, None).is_err());
                target.binding.provider_id = "b".into();
                request.provider_id = "b".into();
            }
            let (stop, cancel) = oneshot::channel();
            let existing = history::lookup(&target.storage, &request.chat_id).unwrap();
            state.reserve(&request, &target, stop).unwrap();
            let reply = timeout(
                Duration::from_secs(45),
                shared::send(
                    &|_| true,
                    &state,
                    &client,
                    &mut target,
                    &request,
                    existing,
                    Channel::new(|_| Ok(())),
                    cancel,
                ),
            )
            .await
            .unwrap()
            .unwrap();
            assert_eq!(reply.answer, format!("reply-{step}"));
            assert_eq!(reply.usage.unwrap().total_tokens, 14);
        }
        let transcript = history::read_local(&target.storage, &request.chat_id).unwrap();
        assert_eq!(transcript.turns.len(), 3);
        assert_eq!(transcript.start, 2);
    });
    server.join().unwrap();
}

#[test]
fn skill_bundle_is_revoked_as_a_unit() {
    let root = tempfile::tempdir().unwrap();
    let (_, mut target) = fixture("guest", "key");
    target.storage.db = root.path().join("agent.sqlite3");
    projects::extensions::tests::check_bundle(&mut target);
}

#[test]
fn external_grant_requires_workbench_and_the_same_provider_key() {
    let root = tempfile::tempdir().unwrap();
    let (_, mut target) = fixture("guest", "key");
    target.storage.db = root.path().join("agent.sqlite3");
    let grant = projects::extensions::tests::grant(
        &mut target,
        projects::extensions::Extension::Mcp {
            url: "http://127.0.0.1:9999/mcp".into(),
            tool: projects::extensions::Definition {
                name: "sample".into(),
                description: String::new(),
                input_schema: json!({"type":"object"}),
            },
        },
    );
    assert!(grant.resolve(&target, true).is_ok());
    assert!(grant.resolve(&target, false).is_err());
    target.binding.profile.credential_id = "different".into();
    assert!(grant.resolve(&target, true).is_err());
}

#[test]
fn only_compaction_reports_match_split_summary_chunks_once() {
    let mut summary = ChatReport::default();
    let mut ordinary = ChatReport::default();
    summary.track_summary();
    for word in ["摘要", "🧪ok"] {
        let line = format!(
            "data: {}\r\n",
            json!({"type":"response.output_text.delta","delta":word})
        );
        for part in line.as_bytes().chunks(3) {
            summary.observe(part);
            ordinary.observe(part);
        }
    }
    assert!(!ordinary.consume_summary("摘要"));
    assert!(!summary.consume_summary("other"));
    assert!(summary.consume_summary("摘要🧪"));
    assert!(summary.consume_summary("ok"));
    assert!(!summary.consume_summary("ok"));
}

#[test]
fn chat_report_handles_split_events_and_provider_failures() {
    let mut report = ChatReport::default();
    report.observe(b"event: response.completed\r\nda");
    report.observe(br#"ta: {"type":"response.completed","response":{"usage":{"input_tokens":9,"output_tokens":3,"total_tokens":12,"input_tokens_details":{"cached_tokens":2},"output_tokens_details":{"reasoning_tokens":1}}}}"#);
    report.observe(b"\r\n\r\n");
    let usage = report.usage.unwrap();
    assert_eq!(
        (
            usage.total_tokens,
            usage.cached_input_tokens,
            usage.reasoning_output_tokens
        ),
        (12, 2, 1)
    );
    report.failed(401);
    assert_eq!(report.error, Some(Error::Authentication));
    report.failed(429);
    assert_eq!(report.error, Some(Error::RateLimited));
}

#[test]
#[ignore = "Signed OpenCode using only a synthetic model and an isolated workbench"]
fn local_workbench_tools() {
    use std::net::TcpListener;
    for external in [false, true] {
        let root = tempfile::tempdir().unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let (mut request, mut target) = fixture("guest", "key");

        target.key = zeroize::Zeroizing::new(b"synthetic-key".to_vec());
        request.assistant = true;
        request.workbench = Some(
            serde_json::from_value(json!({"mode":"ask","lease":"demo","today":"2026-12-14"}))
                .unwrap(),
        );
        request.text = "show today and create a task for Monday".into();
        target.storage.db = root.path().join("agent.sqlite3");
        target.binding.profile.base_url = format!("http://{}/v1", listener.local_addr().unwrap());
        let tool_server = external.then(|| {
            let (item, worker) = projects::extensions::tests::server(true);
            let grant = projects::extensions::tests::grant(&mut target, item);
            assert!(grant.resolve(&target, false).is_err());
            request.revision = target.binding.revision;
            request.extension = Some(grant);
            worker
        });
        let calls = if external {
            vec![("external", json!({}))]
        } else {
            vec![
                ("today", json!({})),
                (
                    "create_tasks",
                    json!({"tasks":[{"title":"整理需求","dueDate":"2026-12-21","projectId":null}]}),
                ),
                ("search_notes", json!({"query":"demo"})),
                ("read_note", json!({"reference":"demo","offset":0})),
                ("append_note", json!({"reference":"demo","markdown":"demo"})),
                (
                    "habit_stats",
                    json!({"query":null,"from":"2026-12-01","to":"2026-12-25"}),
                ),
                (
                    "create_habit",
                    json!({"title":"reading","period":"week","unit":"times","target":3,"start":"2026-12-14","weeks":0,"weekdays":[1,3,5],"activities":[],"time":null,"markdown":null}),
                ),
                (
                    "check_in_habit",
                    json!({"title":"reading","amount":1,"activity":null,"reflection":"read for today"}),
                ),
                ("list_notes", json!({"offset":0})),
                (
                    "list_tasks",
                    json!({"query":null,"projectId":null,"from":null,"to":null,"status":"all","offset":0}),
                ),
                (
                    "calendar",
                    json!({"from":"2026-12-14","to":"2026-12-21","offset":0}),
                ),
                ("list_reminders", json!({"kind":"all","offset":0})),
                (
                    "set_task_reminder",
                    json!({"projectId":"p","taskId":"t","date":null,"time":"08:00"}),
                ),
                (
                    "create_alarm",
                    json!({"title":"demo","date":null,"time":"08:30","repeat":"weekly","weekdays":[1,3]}),
                ),
                ("list_bookmarks", json!({"query":null,"offset":0})),
                (
                    "create_bookmark",
                    json!({"title":"demo","url":"https://example.org/"}),
                ),
            ]
        };
        let order = calls.iter().map(|(name, _)| *name).collect::<Vec<_>>();
        let server = std::thread::spawn(move || {
            for step in 0..=calls.len() {
                let (stream, data) = model_request(&listener);
                let names = data["tools"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .filter_map(|t| t["name"].as_str())
                    .collect::<Vec<_>>();
                if external {
                    assert_eq!(names, vec!["aye_external"]);
                } else {
                    assert_eq!(
                        names.iter().filter(|name| name.ends_with("today")).count(),
                        1
                    );
                }
                assert!(!names.iter().any(|n| n.contains("shell")
                    || n.contains("patch")
                    || n.ends_with("aye_read")));
                if step > 0 {
                    assert!(
                        data["input"].to_string().contains(&format!("ok-{step}")),
                        "missing tool result"
                    );
                }
                let call = calls.get(step).map(|(tool, args)| {
                    let name = names.iter().copied().find(|n| n.ends_with(tool)).unwrap();
                    (name, args)
                });
                model_reply(stream, step, call, "done");
            }
        });
        tauri::async_runtime::block_on(async {
            let state = Arc::new(ChatState::default());
            let client = AccountHttp::new().unwrap();
            let (stop, cancel) = oneshot::channel();
            state.reserve(&request, &target, stop).unwrap();
            let id = request.request_id.clone();
            let generation = client.session_generation().unwrap();
            let ui = state.clone();
            let updates = Channel::new(move |body| {
                let tauri::ipc::InvokeResponseBody::Json(raw) = body else {
                    panic!()
                };
                let event: Value = serde_json::from_str(&raw).unwrap();
                if let Some(call) = event.get("tool") {
                    let write = matches!(
                        call["name"].as_str(),
                        Some(
                            "create_tasks"
                                | "read_note"
                                | "append_note"
                                | "external"
                                | "create_habit"
                                | "check_in_habit"
                                | "create_alarm"
                                | "set_task_reminder"
                                | "create_bookmark"
                        )
                    );
                    assert_eq!(call["review"], write);
                    let token = call["id"].as_str().unwrap();
                    let claim = |review| {
                        ui.answer_tool(
                            &id,
                            token,
                            generation,
                            |lease| lease == "demo",
                            Some(review),
                            None,
                        )
                    };
                    if write {
                        assert!(claim(false).is_err());
                    }
                    claim(write).unwrap();
                    assert!(claim(true).is_err());
                    if external {
                        assert_eq!(call["args"]["name"], "demo");
                        assert_eq!(call["args"]["preview"], "{}");
                        ui.answer_tool(
                            &id,
                            token,
                            generation,
                            |_| true,
                            None,
                            Some(json!({"approved":true})),
                        )
                        .unwrap();
                        return Ok(());
                    }
                    ui.answer_tool(
                        &id,
                        token,
                        generation,
                        |_| true,
                        None,
                        Some(json!({"data":format!("ok-{}",order.iter().position(|name|call["name"]==*name).unwrap()+1)})),
                    )
                    .unwrap();
                }
                Ok(())
            });
            let answer = timeout(
                Duration::from_secs(55),
                shared::send(
                    &|_| true,
                    &state,
                    &client,
                    &mut target,
                    &request,
                    None,
                    updates,
                    cancel,
                ),
            )
            .await
            .unwrap()
            .unwrap();
            assert_eq!(answer.answer, "done");
        });
        server.join().unwrap();
        if let Some(worker) = tool_server {
            worker.join().unwrap();
        }
    }
}

fn model_request(listener: &std::net::TcpListener) -> (std::net::TcpStream, Value) {
    use std::io::{BufRead, BufReader, Read};
    let (stream, _) = listener.accept().unwrap();
    let mut reader = BufReader::new(stream);
    let mut lines = reader
        .by_ref()
        .lines()
        .map(|l| l.unwrap().to_ascii_lowercase());
    assert_eq!(lines.next().unwrap(), "post /v1/responses http/1.1");
    let headers = lines.take_while(|l| !l.is_empty()).collect::<Vec<_>>();
    let size: usize = headers
        .iter()
        .find_map(|h| h.strip_prefix("content-length: "))
        .unwrap()
        .parse()
        .unwrap();
    let mut bytes = vec![0; size];
    reader.read_exact(&mut bytes).unwrap();
    let data: Value = serde_json::from_slice(&bytes).unwrap();
    (reader.into_inner(), data)
}

fn model_reply(
    mut stream: std::net::TcpStream,
    step: usize,
    call: Option<(&str, &Value)>,
    answer: &str,
) {
    use std::io::Write as _;
    stream
        .write_all(model_wire(step, call, answer).as_bytes())
        .unwrap();
}

fn model_wire(step: usize, call: Option<(&str, &Value)>, answer: &str) -> String {
    use std::fmt::Write as _;
    let mut events = String::new();
    let mut send = |event: Value| {
        write!(
            events,
            "event: {}\ndata: {event}\n\n",
            event["type"].as_str().unwrap()
        )
        .unwrap()
    };
    let resp = format!("resp_{step}");
    send(
        json!({"type":"response.created","response":{"id":resp,"created_at":0,"model":"demo","output":[]}}),
    );
    let mut item = if let Some((name, _)) = call {
        json!({"id":format!("fc_{step}"),"type":"function_call","call_id":format!("call_{step}"),"name":name,"arguments":"","status":"in_progress"})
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
        item["content"] = json!([{"type":"output_text","text":answer,"annotations":[]}]);
        send(
            json!({"type":"response.output_text.delta","output_index":0,"content_index":0,"item_id":"msg_1","delta":answer}),
        );
    }
    item["status"] = json!("completed");
    send(json!({"type":"response.output_item.done","output_index":0,"item":item}));
    send(
        json!({"type":"response.completed","response":{"id":resp,"created_at":0,"model":"demo","status":"completed","output":[item],"usage":{"input_tokens":10,"output_tokens":4,"total_tokens":14}}}),
    );
    format!("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{events}", events.len())
}

mod candidate;
mod plain;
