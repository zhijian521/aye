use super::*;
use crate::agent::provider::{Binding, ChatChoice, ChatProfile};
use std::{
    io::{BufRead, BufReader as Reader, Read, Write},
    net::TcpListener,
    thread,
};

#[test]
fn isolation_requires_an_empty_environment_and_the_expected_service() {
    let cwd = Path::new("empty");
    let result = json!({
        "modelProvider":"aye", "model":"demo", "cwd":cwd, "runtimeWorkspaceRoots":[], "instructionSources":[],
        "sandbox":{"type":"readOnly","networkAccess":false}, "approvalPolicy":"never",
        "thread":{"id":"thread", "ephemeral":false, "modelProvider":"aye", "cwd":cwd}
    });
    assert!(check_thread(&result, cwd, "demo").is_ok());
    for key in [
        "runtimeWorkspaceRoots",
        "instructionSources",
        "approvalPolicy",
        "sandbox",
        "model",
        "modelProvider",
        "cwd",
    ] {
        let mut unsafe_result = result.clone();
        unsafe_result[key] = json!(["unexpected"]);
        assert_eq!(
            check_thread(&unsafe_result, cwd, "demo"),
            Err(Error::Isolation)
        );
    }
}

#[test]
fn reconciles_final_items_and_ignores_duplicates_and_unrelated_turns() {
    let mut reply = Reply::default();
    let mut events = vec![];
    let mut apply = |method: &str, params: Value| {
        reply.apply(
            &json!({"method":method,"params":params}),
            "th",
            "t",
            &mut |update| {
                events.push(update);
                Ok(())
            },
        )
    };
    for turn in ["other", "t", "t"] {
        apply(
            "item/agentMessage/delta",
            json!({"threadId":"th","turnId":turn,"itemId":"msg","delta":"hi"}),
        )
        .unwrap();
    }
    for _ in 0..2 {
        apply("item/completed",json!({"threadId":"th","turnId":"t","item":{"id":"msg","type":"agentMessage","text":"hi"}})).unwrap();
    }
    let result = apply(
        "turn/completed",
        json!({"threadId":"th","turn":{"id":"t","status":"completed"}}),
    );
    assert_eq!(result, Ok(Some("hi".to_owned())));
    assert_eq!(events.len(), 3);
    assert!(events[2].replace);
    assert_eq!(events[2].sequence, 3);
}

#[test]
fn refuses_tool_events_and_classifies_stream_failures_without_remote_text() {
    assert_eq!(
        Reply::default().failure(&json!("other")),
        Error::ServiceError
    );
    assert_eq!(
        Reply {
            bytes: 1,
            ..Reply::default()
        }
        .failure(&json!("other")),
        Error::Disconnected
    );
    assert_eq!(failure(&json!("badRequest")), Error::Incompatible);
    assert_eq!(failure(&json!("modelNotFound")), Error::ModelUnavailable);
    assert_eq!(
        failure(&json!("apiKeySpendLimitExceeded")),
        Error::RateLimited
    );
    let mut reply = Reply::default();
    for kind in ["commandExecution", "fileChange", "mcpToolCall", "unknown"] {
        let msg = json!({"method":"item/started","params":{"threadId":"th","turnId":"t","item":{"type":kind}}});
        assert_eq!(
            reply.apply(&msg, "th", "t", &mut |_| panic!()),
            Err(Error::Isolation)
        );
    }
    for (code, expected) in [
        (401, Error::Authentication),
        (429, Error::RateLimited),
        (500, Error::Disconnected),
        (422, Error::Incompatible),
        (504, Error::Timeout),
    ] {
        let error = json!({"message":"private", "codexErrorInfo":{"httpConnectionFailed":{"httpStatusCode":code}}});
        let msg = json!({"method":"turn/completed","params":{"threadId":"th","turn":{"id":"t","status":"failed","error":error}}});
        assert_eq!(
            reply.apply(&msg, "th", "t", &mut |_| panic!()),
            Err(expected)
        );
    }
}

const LONG_CHAT: usize = 32;

#[test]
#[ignore = "Requires signed Codex, uses a loopback model service and synthetic files"]
fn local_codex_project_plan() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base_url = format!("http://{}/v1", listener.local_addr().unwrap());
    let fixture = tempfile::tempdir().unwrap();
    let expected = r#"{"steps":["Update the sample"],"edits":[]}"#;
    let server = thread::spawn(move || {
        let (stream, _) = listener.accept().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut request = Reader::new(stream);
        let mut lines = request.by_ref().lines().map(|line| line.unwrap());
        assert!(lines.next().unwrap().starts_with("POST /v1/responses "));
        let headers: Vec<_> = lines
            .take_while(|line| !line.is_empty())
            .map(|line| line.to_ascii_lowercase())
            .collect();
        assert!(headers
            .iter()
            .any(|line| line == "authorization: bearer synthetic-project-key"));
        let size = headers
            .iter()
            .find_map(|line| line.strip_prefix("content-length: "))
            .unwrap()
            .parse()
            .unwrap();
        let mut bytes = vec![0; size];
        request.read_exact(&mut bytes).unwrap();
        let body: Value = serde_json::from_slice(&bytes).unwrap();
        let incoming = body["input"].to_string();
        assert!(incoming.contains("AUTHORIZED-FIXTURE-TEXT"));
        assert!(!incoming.contains("OUTSIDE-FIXTURE-TEXT"));
        assert!(!incoming.contains("synthetic-project-key"));
        assert!(body["tools"]
            .as_array()
            .unwrap()
            .iter()
            .all(|tool| tool["name"] == "message_user"));
        let mut response = request.into_inner();
        write!(
            response,
            "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n"
        )
        .unwrap();
        let item = json!({"type":"message","role":"assistant","id":"plan","status":"completed","content":[{"type":"output_text","text":expected,"annotations":[]}]});
        for event in [
            json!({"type":"response.created","response":{"id":"plan-response"}}),
            json!({"type":"response.output_item.done","item":item}),
            json!({"type":"response.completed","response":{"status":"completed","id":"plan-response","output":[item]}}),
        ] {
            write!(
                response,
                "event: {}\ndata: {event}\n\n",
                event["type"].as_str().unwrap()
            )
            .unwrap();
        }
    });
    fs::write(fixture.path().join("outside.txt"), "OUTSIDE-FIXTURE-TEXT").unwrap();
    let target = ChatTarget {
        images: false,
        storage: ChatStorage {
            db: fixture.path().join("agent.sqlite3"),
            owner: "guest".into(),
        },
        binding: Binding {
            account: None,
            provider_id: "sample".into(),
            revision: 1,
            context_window: None,
            profile: ChatProfile {
                credential_id: "sample-key".into(),
                base_url,
                model: "aye-test".into(),
                effort: None,
            },
        },
        key: zeroize::Zeroizing::new(b"synthetic-project-key".to_vec()),
    };
    let answer = tauri::async_runtime::block_on(async {
        timeout(
            Duration::from_secs(35),
            propose_project_changes(None, target, "AUTHORIZED-FIXTURE-TEXT"),
        )
        .await
    })
    .unwrap()
    .unwrap();
    assert_eq!(answer, expected);
    server.join().unwrap();
}

fn fake_site(listener: TcpListener, second_site: bool, paired: std::sync::Arc<std::sync::Barrier>) {
    let count = if second_site { 4 } else { 5 + LONG_CHAT };
    for index in 0..count {
        let (stream, _) = listener.accept().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(4)))
            .unwrap();
        let mut request = Reader::new(stream);
        let mut lines = request.by_ref().lines().map(|line| line.unwrap());
        assert!(lines.next().unwrap().starts_with("POST /v1/responses "));
        let headers: Vec<_> = lines
            .take_while(|line| !line.is_empty())
            .map(|line| line.to_ascii_lowercase())
            .collect();
        let (authorization, model, effort) = if second_site {
            ("authorization: bearer synthetic-b", "aye-b", "medium")
        } else if index == 0 {
            (
                "authorization: bearer synthetic-test-key",
                "aye-test",
                "high",
            )
        } else {
            ("authorization: bearer synthetic-spare", "aye-spare", "low")
        };
        assert!(headers.iter().any(|line| line == authorization));
        let size: usize = headers
            .iter()
            .find_map(|line| line.strip_prefix("content-length: "))
            .unwrap()
            .parse()
            .unwrap();
        let mut bytes = vec![0; size];
        request.read_exact(&mut bytes).unwrap();
        let body: Value = serde_json::from_slice(&bytes).unwrap();
        assert!(body["stream"] == true && body["model"] == model);
        assert_eq!(body["reasoning"]["effort"], effort);
        assert!(body["tools"]
            .as_array()
            .unwrap()
            .iter()
            .all(|tool| tool["name"] == "message_user"));
        let input = body["input"].to_string();
        if second_site && index == 3 {
            assert!(input.contains("aye-question-0") && input.contains("rejected-question"));
            let mut stream = request.into_inner();
            write!(stream, "HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{{\"error\":{{\"message\":\"rejected\",\"type\":\"invalid_request_error\"}}}}").unwrap();
            continue;
        }
        assert_eq!(input.contains("input_image"), second_site && index == 0);
        assert_eq!(
            input.contains("attachment-content"),
            second_site && index == 0
        );
        assert!(
            !input.contains("<cwd>")
                && !input.contains("synthetic-test-key")
                && !input.contains("AGENTS.md")
        );
        assert_eq!(
            input.contains("aye-question-0"),
            (!second_site && index < 5) || index == 1
        );
        if index >= 5 {
            assert!(input.contains(&format!("long-chat-{index}")));
            assert_eq!(input.contains("aye-answer-5"), index > 5);
        }
        assert_eq!(
            input.contains("other-site-question"),
            second_site && index == 0
        );
        assert_eq!(
            input.contains("confirmed-summary"),
            second_site && index == 2
        );
        assert_eq!(input.contains("fork-question"), index == 1);
        assert_eq!(input.contains("fork-answer"), !second_site && index == 1);
        assert!(!input.contains("other-site-answer"));
        if index == 1 || !second_site && matches!(index, 2 | 3) {
            assert!(input.contains("aye-answer-0"));
        }
        if index == 4 {
            assert!(!input.contains("aye-answer-0"));
        }
        if index == 0 {
            paired.wait();
        }
        let mut response = request.into_inner();
        write!(
            response,
            "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n"
        )
        .unwrap();
        let rid = format!("resp_{index}");
        let mid = format!("msg_{index}");
        let answer = if second_site && index == 1 {
            "fork-answer".to_owned()
        } else if second_site {
            "other-site-answer".to_owned()
        } else {
            format!("aye-answer-{index}")
        };
        let mut item = json!({"type":"message","role":"assistant","id":mid,"status":"in_progress","content":[]});
        let mut send = |event: Value| {
            write!(
                response,
                "event: {}\ndata: {event}\n\n",
                event["type"].as_str().unwrap()
            )
            .unwrap();
        };
        send(json!({"type":"response.created","response":{"id":rid}}));
        send(json!({"type":"response.output_item.added","item":item}));
        send(
            json!({"type":"response.output_text.delta","item_id":mid,"content_index":0,"output_index":0,"delta":answer}),
        );
        if index == 3 {
            let _ = response.read(&mut [0u8; 1]);
            continue;
        }
        if index == 4 {
            continue; // Drop the stream without a completion event.
        }
        item["status"] = json!("completed");
        item["content"] = json!([{"type":"output_text","text":answer,"annotations":[]}]);
        send(json!({"type":"response.output_item.done","item":item}));
        let mut completed = json!({"status":"completed","id":rid,"output":[item]});
        if !(second_site && index == 2 || index >= 5 && index % 3 == 0) {
            completed["usage"] = json!({
                "input_tokens":42 + index, "input_tokens_details":{"cached_tokens":4},
                "output_tokens":8, "output_tokens_details":{"reasoning_tokens":2}, "total_tokens":50 + index
            });
        }
        send(json!({"type":"response.completed","response":completed}));
    }
}

#[test]
fn managed_config_enables_compaction_only_for_a_configured_window() {
    let defaults = config("https://example.test/v1", None);
    assert!(!defaults.contains("model_context_window"));
    assert!(!defaults.contains("model_auto_compact_token_limit"));
    let configured = config("https://example.test/v1", Some(32768));
    assert!(configured
        .starts_with("model_context_window = 32768\nmodel_auto_compact_token_limit = 26214\n"));
}

#[test]
#[ignore = "Requires a signed local Windows Codex installation, contacts only a loopback fixture"]
fn local_codex_chat() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let dir = tempfile::tempdir().unwrap();
    let target = ChatTarget {
        images: true,
        storage: ChatStorage {
            db: dir.path().join("agent.sqlite3"),
            owner: "guest".into(),
        },
        binding: Binding {
            account: None,
            provider_id: "demo".into(),
            revision: 1,
            context_window: None,
            profile: ChatProfile {
                credential_id: "demo-key".into(),
                base_url: format!("http://{}/v1", listener.local_addr().unwrap()),
                model: "aye-test".into(),
                effort: Some("high".into()),
            },
        },
        key: zeroize::Zeroizing::new(b"synthetic-test-key".to_vec()),
    };
    let other = TcpListener::bind("127.0.0.1:0").unwrap();
    let other_url = format!("http://{}/v1", other.local_addr().unwrap());
    let paired = std::sync::Arc::new(std::sync::Barrier::new(2));
    let barrier = paired.clone();
    let second = thread::spawn(move || fake_site(other, true, barrier));
    let site = listener.try_clone().unwrap();
    let server = thread::spawn(move || fake_site(site, false, paired));
    tauri::async_runtime::block_on(timeout_test(target, other_url));
    second.join().unwrap();
    server.join().unwrap();
    listener.set_nonblocking(true).unwrap();
    assert!(listener.accept().is_err());
}

async fn timeout_test(mut target: ChatTarget, other_url: String) {
    timeout(Duration::from_secs(60), async {
        let mut engine = Engine::start(Uuid::new_v4(), None, &target, None, false)
            .await
            .unwrap();
        let mut request = crate::agent::chat::Request {
            engine: crate::agent::projects::work::EngineKind::Codex,
            assistant: false,
            chat_id: Uuid::new_v4().to_string(),
            request_id: Uuid::new_v4().to_string(),
            text: "aye-question-0".into(),
            continuing: false,
            fork_from: None,
            summary_only: false,
            attachments: vec![],
            edit_id: "demo".into(),
            provider_id: "demo".into(),
            revision: 1,
            choice: ChatChoice {
                version: 1,
                credential_id: "demo-key".into(),
                model: "aye-test".into(),
                effort: Some("high".into()),
            },
        };
        history::record(
            &target.storage,
            &request,
            &target.binding,
            &engine.thread,
            &engine.directory,
            None,
        )
        .unwrap();
        let other = ChatTarget {
            images: true,
            storage: target.storage.clone(),
            binding: Binding {
                account: None,
                provider_id: "second".into(),
                revision: 1,
                context_window: None,
                profile: ChatProfile {
                    credential_id: "other-key".into(),
                    base_url: other_url.clone(),
                    model: "aye-b".into(),
                    effort: Some("medium".into()),
                },
            },
            key: zeroize::Zeroizing::new(b"synthetic-b".to_vec()),
        };
        let first = async {
            let turn = engine.begin(&request.text, &[]).await.unwrap();
            let mut deltas = 0;
            let answer = engine
                .stream(&turn, |update| {
                    if !update.replace {
                        deltas += 1;
                    }
                    Ok(())
                })
                .await
                .unwrap();
            assert!(deltas > 0 && answer == "aye-answer-0");
            let counts = engine.meter.last.expect("turn usage");
            assert_eq!(
                (
                    counts.input_tokens,
                    counts.cached_input_tokens,
                    counts.output_tokens,
                    counts.reasoning_output_tokens,
                    counts.total_tokens
                ),
                (42, 4, 8, 2, 50)
            );
            history::report(
                &target.storage,
                &request,
                history::Receipt {
                    turn: &turn,
                    meter: engine.meter,
                    error: None,
                },
            )
            .unwrap();
        };
        let independent = async {
            let mut second = Engine::start(Uuid::new_v4(), None, &other, None, false)
                .await
                .unwrap();
            use crate::agent::chat::attachments::{validate, Attachment};
            use base64::{engine::general_purpose::STANDARD, Engine as _};
            let mut sample = std::io::Cursor::new(Vec::new());
            image::RgbImage::new(64, 64)
                .write_to(&mut sample, image::ImageFormat::Png)
                .unwrap();
            let files = [
                Attachment::Text {
                    name: "hello.md".into(),
                    data: "attachment-content".into(),
                },
                Attachment::Image {
                    name: "sample.png".into(),
                    data: format!(
                        "data:image/png;base64,{}",
                        STANDARD.encode(sample.into_inner())
                    ),
                },
            ];
            validate(&files).unwrap();
            let turn = second.begin("other-site-question", &files).await.unwrap();
            assert_eq!(
                second.stream(&turn, |_| Ok(())).await.unwrap(),
                "other-site-answer"
            );
            let thread = second.thread.clone();
            let transcript = second.read_thread(&thread).await.unwrap();
            let visible = history::transcript(&transcript["thread"], &thread).unwrap();
            let rendered = serde_json::to_string(&visible).unwrap();
            assert!(rendered.contains("attachment-content") && !rendered.contains("base64"));
            assert!(history::forkable(&transcript["thread"], &thread).is_err());
        };
        futures_util::future::join(first, independent).await;
        drop(engine);
        let mut entry = history::lookup(&target.storage, &request.chat_id)
            .unwrap()
            .unwrap();
        let restored = Engine::read_history(None, &target.storage, &entry)
            .await
            .unwrap();
        assert_eq!(restored.len(), 1);
        let json = serde_json::to_value(restored).unwrap();
        assert!(json[0]["question"] == request.text && json[0]["answer"] == "aye-answer-0");
        target.binding.profile.credential_id = "spare".into();
        target.binding.profile.model = "aye-spare".into();
        target.binding.profile.effort = Some("low".into());
        target.key = zeroize::Zeroizing::new(b"synthetic-spare".to_vec());
        assert!(entry.matches(&target.binding));
        assert!(!entry.matches(&other.binding));
        let original = history::lookup(&target.storage, &request.chat_id)
            .unwrap()
            .unwrap();
        request.continuing = true;
        for (site, question, answer) in [
            (&other, "fork-question", "fork-answer"),
            (&target, "back-question", "aye-answer-1"),
        ] {
            request.fork_from = Some(request.request_id.clone());
            request.request_id = Uuid::new_v4().to_string();
            request.provider_id = site.binding.provider_id.clone();
            let mut fork = Engine::start(Uuid::new_v4(), None, site, Some(&entry), true)
                .await
                .unwrap();
            history::prepare_branch(&site.storage, &request, &site.binding, &entry, &fork.thread)
                .unwrap();
            let turn = fork.begin(question, &[]).await.unwrap();
            assert_eq!(fork.stream(&turn, |_| Ok(())).await.unwrap(), answer);
            history::record(
                &site.storage,
                &request,
                &site.binding,
                &fork.thread,
                &fork.directory,
                Some(history::Receipt {
                    turn: &turn,
                    meter: fork.meter,
                    error: None,
                }),
            )
            .unwrap();
            drop(fork);
            entry = history::lookup(&site.storage, &request.chat_id)
                .unwrap()
                .unwrap();
            assert!(entry.matches(&site.binding));
        }
        let mut restored = Engine::read_history(None, &target.storage, &entry)
            .await
            .unwrap();
        history::annotate(&target.storage, &request.chat_id, &mut restored).unwrap();
        assert_eq!(restored.len(), 3);
        let json = serde_json::to_value(&restored).unwrap();
        for (i, model) in ["aye-test", "aye-b", "aye-spare"].iter().enumerate() {
            assert_eq!(json[i]["route"]["model"], *model);
            assert_eq!(
                json[i]["route"]["usage"]["totalTokens"],
                if i == 0 { 50 } else { 51 }
            );
        }
        let mut summary = Engine::start(Uuid::new_v4(), None, &other, None, false)
            .await
            .unwrap();
        let turn = summary.begin("confirmed-summary", &[]).await.unwrap();
        summary.stream(&turn, |_| Ok(())).await.unwrap();
        assert_eq!(summary.meter.last, None);
        drop(summary);
        let mut rejected = Engine::start(Uuid::new_v4(), None, &other, Some(&entry), true)
            .await
            .unwrap();
        request.fork_from = Some(request.request_id.clone());
        request.request_id = Uuid::new_v4().to_string();
        request.provider_id = other.binding.provider_id.clone();
        history::prepare_branch(
            &other.storage,
            &request,
            &other.binding,
            &entry,
            &rejected.thread,
        )
        .unwrap();
        let turn = rejected.begin("rejected-question", &[]).await.unwrap();
        assert!(matches!(
            rejected.stream(&turn, |_| Ok(())).await,
            Err(Error::Incompatible | Error::ServiceError)
        ));
        drop(rejected);
        assert_eq!(
            history::lookup(&target.storage, &request.chat_id)
                .unwrap()
                .unwrap()
                .thread,
            entry.thread
        );
        engine = Engine::start(Uuid::new_v4(), None, &target, Some(&original), false)
            .await
            .unwrap();
        entry.directory = Uuid::new_v4();
        assert!(matches!(
            Engine::read_history(None, &target.storage, &entry).await,
            Err(Error::HistoryMissing)
        ));
        let turn = engine.begin("aye-question-1", &[]).await.unwrap();
        assert_eq!(
            engine.stream(&turn, |_| Ok(())).await.unwrap(),
            "aye-answer-2"
        );
        assert_eq!(engine.meter.last.unwrap().total_tokens, 52);
        let turn = engine.begin("aye-question-2", &[]).await.unwrap();
        assert!(engine.meter.last.is_none());
        let result = engine.stream(&turn, |_| Err(Error::Stopped)).await;
        assert_eq!(result, Err(Error::Stopped));
        assert!(engine.interrupt(&turn).await);
        drop(engine);
        let mut fresh = Engine::start(Uuid::new_v4(), None, &target, None, false)
            .await
            .unwrap();
        let turn = fresh.begin("aye-question-0", &[]).await.unwrap();
        let result = fresh.stream(&turn, |_| Ok(())).await;
        assert_eq!(result, Err(Error::Disconnected));
        drop(fresh);

        let mut long = Engine::start(Uuid::new_v4(), None, &target, None, false)
            .await
            .unwrap();
        request.chat_id = Uuid::new_v4().to_string();
        request.provider_id = target.binding.provider_id.clone();
        request.fork_from = None;
        for index in 5..5 + LONG_CHAT {
            request.request_id = Uuid::new_v4().to_string();
            if index == 21 {
                drop(long);
                let entry = history::lookup(&target.storage, &request.chat_id)
                    .unwrap()
                    .unwrap();
                long = Engine::start(Uuid::new_v4(), None, &target, Some(&entry), false)
                    .await
                    .unwrap();
            }
            request.continuing = index > 5;
            request.text = format!("long-chat-{index}");
            history::record(
                &target.storage,
                &request,
                &target.binding,
                &long.thread,
                &long.directory,
                None,
            )
            .unwrap();
            let turn = long.begin(&request.text, &[]).await.unwrap();
            assert_eq!(
                long.stream(&turn, |_| Ok(())).await.unwrap(),
                format!("aye-answer-{index}")
            );
            let expected = (index % 3 != 0).then_some(50 + index as u64);
            assert_eq!(
                long.meter.last.map(|u| u.total_tokens),
                expected,
                "turn {index}"
            );
            history::report(
                &target.storage,
                &request,
                history::Receipt {
                    turn: &turn,
                    meter: long.meter,
                    error: None,
                },
            )
            .unwrap();
        }
        drop(long);
        let entry = history::lookup(&target.storage, &request.chat_id)
            .unwrap()
            .unwrap();
        let mut restored = Engine::read_history(None, &target.storage, &entry)
            .await
            .unwrap();
        history::annotate(&target.storage, &request.chat_id, &mut restored).unwrap();
        assert_eq!(restored.len(), LONG_CHAT);
        for (index, turn) in (5..).zip(restored) {
            let json = serde_json::to_value(turn).unwrap();
            assert_eq!(json["answer"], format!("aye-answer-{index}"));
            assert_eq!(
                json["route"]["usage"]["totalTokens"].as_u64(),
                (index % 3 != 0).then_some(50 + index)
            );
        }
    })
    .await
    .unwrap();
}
