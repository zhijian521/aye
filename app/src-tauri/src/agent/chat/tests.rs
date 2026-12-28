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
