use super::*;
use crate::agent::provider::{ChatProfile, ChatStorage};
use serde_json::json;

fn fixture(owner: &str, key: &str) -> (Request, ChatTarget) {
    let request = serde_json::from_value(json!({
        "editId":"editor", "providerId":"a", "revision":1,
        "choice":{"version":1,"credentialId":key,"model":"demo"},
        "chatId": Uuid::new_v4().to_string(), "requestId":Uuid::new_v4().to_string(),
        "engine":"opencode","continuing":false,"text":"sample"
    }))
    .unwrap();
    let target = ChatTarget {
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
        assert!(state
            .reserve(&request, &target, &None, tx)
            .unwrap()
            .is_none());
        assert!(matches!(
            state.reserve(&request, &target, &None, oneshot::channel().0),
            Err(Error::Busy)
        ));
        assert_eq!(state.discard_idle(&request.chat_id), Err(Error::Busy));
        (request, rx)
    };
    let (a, mut first) = register("guest", "primary");
    let (b, mut spare) = register("guest", "spare");
    let (_, mut other) = register("someone", "primary");
    state.close(&a.chat_id, Some("old")).unwrap();
    state.expire(&a.chat_id, &a.request_id);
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
fn usage_requires_a_matching_increase_in_thread_total() {
    let mut meter = Meter::default();
    let sample = |total| {
        json!({
            "total":{"totalTokens":total},
            "last":{"inputTokens":8,"cachedInputTokens":3,"outputTokens":5,"reasoningOutputTokens":2,"totalTokens":13}
        })
    };
    meter.update(Some(0), &sample(13));
    assert_eq!(meter.last.unwrap().total_tokens, 13);
    meter.update(meter.cumulative, &sample(13));
    assert!(meter.last.is_none());
    meter.update(meter.cumulative, &sample(26));
    assert_eq!(meter.last.unwrap().total_tokens, 13);
    meter.update(None, &sample(26));
    assert!(meter.last.is_none());
}

#[test]
#[ignore = "Signed OpenCode and Codex on a synthetic local Responses service"]
fn local_shared_chat_switches_engines_without_project_tools() {
    use std::{
        io::{BufRead, BufReader, Read, Write},
        net::TcpListener,
    };
    let root = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let (mut request, mut target) = fixture("guest", "key");
    target.storage.db = root.path().join("agent.sqlite3");
    target.binding.profile.base_url = format!("http://{}/v1", listener.local_addr().unwrap());
    target.key = zeroize::Zeroizing::new(b"synthetic-key".to_vec());
    let server = std::thread::spawn(move || {
        for step in 0..3 {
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
            assert!(!messages.contains("synthetic-key"));
            assert!(messages.contains(&format!("question-{step}")));
            assert_eq!(messages.contains("reply-0"), step == 1);
            if step != 1 {
                assert!(body.get("tools").is_none());
                assert_eq!(body["store"], false);
                assert_eq!(body["input"].as_array().unwrap().len(), 1);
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
            request.engine = if step == 1 {
                EngineKind::Codex
            } else {
                EngineKind::Opencode
            };
            request.text = format!("question-{step}");
            request.request_id = Uuid::new_v4().to_string();
            request.continuing = step > 0;
            if step == 2 {
                target.binding.provider_id = "b".into();
                request.provider_id = "b".into();
            }
            let (stop, cancel) = oneshot::channel();
            let existing = history::lookup(&target.storage, &request.chat_id).unwrap();
            state.reserve(&request, &target, &None, stop).unwrap();
            let reply = timeout(
                Duration::from_secs(45),
                shared::send(
                    &state,
                    &client,
                    &mut target,
                    None,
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
            if request.engine == EngineKind::Opencode {
                assert_eq!(reply.usage.unwrap().total_tokens, 14);
            }
        }
        let transcript = history::read_local(&target.storage, &request.chat_id).unwrap();
        assert_eq!(transcript.turns.len(), 3);
        assert_eq!(transcript.start, 2);
    });
    server.join().unwrap();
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
