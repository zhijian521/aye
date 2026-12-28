use super::*;
use std::{
    io::{self, Read, Write},
    net::{TcpListener, TcpStream},
};

const PARTIAL: &str = "## 候选回复 🧪";
const FIXTURE_KEY: &str = "synthetic-chat-key";

fn engine() -> shared::Engine {
    shared::Engine::Candidate(PathBuf::from(
        std::env::var_os("AYE_P0_EXE")
            .expect("Set AYE_P0_EXE to the signed Windows OpenCode candidate"),
    ))
}

fn bind(target: &mut ChatTarget, listener: &TcpListener) {
    target.binding.profile.base_url = format!("http://{}/v1", listener.local_addr().unwrap());
    target.key = zeroize::Zeroizing::new(FIXTURE_KEY.as_bytes().to_vec());
}

fn reply_update(body: tauri::ipc::InvokeResponseBody) -> UpdateView {
    let tauri::ipc::InvokeResponseBody::Json(raw) = body else {
        panic!()
    };
    let event: Value = serde_json::from_str(&raw).unwrap();
    assert!(event.get("tool").is_none());
    assert_eq!(event["replace"], true);
    assert_eq!(event["index"], 0);
    UpdateView {
        text: event["text"].as_str().unwrap().to_owned(),
        sequence: event["sequence"].as_u64().unwrap(),
    }
}

#[derive(Debug)]
struct UpdateView {
    text: String,
    sequence: u64,
}

fn receive(listener: &TcpListener) -> (TcpStream, Value) {
    let (stream, body) = model_request(listener);
    assert_eq!(body["model"], "demo");
    assert_eq!(body["store"], false);
    assert_eq!(body["stream"], true);
    assert!(body.get("tools").is_none());
    assert!(!body.to_string().contains(FIXTURE_KEY));
    (stream, body)
}

fn no_more_requests(listener: &TcpListener) {
    listener.set_nonblocking(true).unwrap();
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        io::ErrorKind::WouldBlock
    );
}

fn split_reply(step: usize, answer: &str) -> (String, usize) {
    let wire = model_wire(step, None, answer);
    let split = wire.find("event: response.output_item.done").unwrap();
    (wire, split)
}

async fn run_turn(
    state: &ChatState,
    client: &AccountHttp,
    target: &mut ChatTarget,
    request: &Request,
    updates: Channel<Update>,
) -> Result<Answer> {
    let existing = history::lookup(&target.storage, &request.chat_id).unwrap();
    let (stop, cancel) = oneshot::channel();
    state.reserve(request, target, stop).unwrap();
    timeout(
        Duration::from_secs(35),
        shared::send_with_engine(
            &|_| true,
            state,
            client,
            target,
            request,
            existing,
            updates,
            cancel,
            engine(),
        ),
    )
    .await
    .expect("Candidate chat timed out")
}

#[test]
#[ignore = "Requires the signed Windows OpenCode candidate (AYE_P0_EXE)"]
fn local_server_chat_streams_and_replays_only_current_site() {
    use base64::Engine as _;

    let root = tempfile::tempdir().unwrap();
    let first = TcpListener::bind("127.0.0.1:0").unwrap();
    let second = TcpListener::bind("127.0.0.1:0").unwrap();
    let (mut request, mut target) = fixture("guest", "key");
    target.storage.db = root.path().join("agent.sqlite3");
    target.images = true;
    bind(&mut target, &first);
    let mut png = io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(2, 2)
        .write_to(&mut png, image::ImageFormat::Png)
        .unwrap();
    let inline = format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(png.into_inner()),
    );
    request.attachments = vec![
        Attachment::Text {
            name: "sample.txt".into(),
            data: "附件内容".into(),
        },
        Attachment::Image {
            name: "sample.png".into(),
            data: inline.clone(),
        },
    ];
    attachments::validate(&request.attachments).unwrap();
    let next_site = format!("http://{}/v1", second.local_addr().unwrap());
    let (visible, wait_for_partial) = std::sync::mpsc::channel();
    let model = std::thread::spawn(move || {
        for step in 0..3 {
            let (mut stream, body) = receive(if step < 2 { &first } else { &second });
            let user = json!({"role":"user","content":[{"type":"input_text","text":format!("问题 {step}")}]});
            if step == 0 {
                assert_eq!(
                    body["input"],
                    json!([{"role":"user","content":[
                        {"type":"input_text","text":"问题 0"},
                        {"type":"input_text","text":"\n\n[sample.txt]\n附件内容"},
                        {"type":"input_text","text":"\n\n[sample.png]"},
                        {"type":"input_image","image_url":inline}
                    ]}])
                );
                let (wire, split) = split_reply(step, PARTIAL);
                stream.write_all(&wire.as_bytes()[..split]).unwrap();
                // The test can't succeed if Aye waits for response.completed to send its first update.
                wait_for_partial
                    .recv_timeout(Duration::from_secs(15))
                    .unwrap();
                stream.write_all(&wire.as_bytes()[split..]).unwrap();
            } else {
                let expected = if step == 1 {
                    json!([
                        {"role":"user","content":"问题 0\n\n[sample.txt]\n附件内容\n\n[sample.png]"},
                        {"role":"assistant","content":PARTIAL}, user
                    ])
                } else {
                    json!([user])
                };
                assert_eq!(body["input"], expected);
                assert!(!body["input"].to_string().contains("data:image/"));
                model_reply(stream, step, None, &format!("回复 {step}"));
            }
        }
        (first, second)
    });

    tauri::async_runtime::block_on(async {
        let client = AccountHttp::new().unwrap();
        let state = ChatState::default();
        for step in 0..3 {
            request.text = format!("问题 {step}");
            request.request_id = Uuid::new_v4().to_string();
            request.continuing = step > 0;
            if step > 0 {
                request.attachments.clear();
            }
            if step == 2 {
                // Change only the URL on the selected provider.
                target.binding.profile.base_url.clone_from(&next_site);
            }
            let visible = visible.clone();
            let events = Arc::new(Mutex::new(Vec::<UpdateView>::new()));
            let observed = events.clone();
            let updates = Channel::new(move |body| {
                let event = reply_update(body);
                let mut list = observed.lock().unwrap();
                if step == 0 && list.is_empty() {
                    assert_eq!(event.text, PARTIAL);
                    visible.send(()).unwrap();
                }
                list.push(event);
                Ok(())
            });
            let reply = run_turn(&state, &client, &mut target, &request, updates)
                .await
                .unwrap();
            assert_eq!(
                reply.answer,
                if step == 0 {
                    PARTIAL.into()
                } else {
                    format!("回复 {step}")
                }
            );
            assert_eq!(reply.usage.unwrap().total_tokens, 14);
            let events = events.lock().unwrap();
            assert_eq!(events.last().unwrap().text, reply.answer);
            assert!(events
                .iter()
                .enumerate()
                .all(|(i, event)| event.sequence == i as u64 + 1));
        }
        let reopened = history::read_local(&target.storage, &request.chat_id).unwrap();
        assert_eq!(reopened.turns.len(), 3);
        assert_eq!(reopened.start, 2);
        assert_eq!(reopened.turns[0].images, 1);
        assert_eq!(reopened.turns[0].answer, PARTIAL);
        assert_eq!(reopened.turns[2].answer, "回复 2");
    });
    let (first, second) = model.join().unwrap();
    no_more_requests(&first);
    no_more_requests(&second);
}

#[derive(Clone, Copy)]
enum Interrupt {
    Stop,
    CredentialRevoked,
    AccountChanged,
}

fn interrupt_during_stream(reason: Interrupt) {
    let root = tempfile::tempdir().unwrap();
    let provider = TcpListener::bind("127.0.0.1:0").unwrap();
    let (request, mut target) = fixture("guest", "key");
    target.storage.db = root.path().join("agent.sqlite3");
    bind(&mut target, &provider);
    let model = std::thread::spawn(move || {
        let (mut stream, _) = receive(&provider);
        let (wire, split) = split_reply(0, PARTIAL);
        stream.write_all(&wire.as_bytes()[..split]).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(8)))
            .unwrap();
        // Wait for Aye to drop the upstream connection without a completed response.
        match stream.read(&mut [0]) {
            Ok(0) => {}
            Err(e)
                if matches!(
                    e.kind(),
                    io::ErrorKind::ConnectionReset | io::ErrorKind::ConnectionAborted
                ) => {}
            result => panic!("Upstream connection remained open: {result:?}"),
        }
        provider
    });
    tauri::async_runtime::block_on(async {
        let state = Arc::new(ChatState::default());
        let client = Arc::new(AccountHttp::new().unwrap());
        let events = Arc::new(Mutex::new(Vec::<UpdateView>::new()));
        let updates = {
            let (state, client, events) = (state.clone(), client.clone(), events.clone());
            let (chat, id) = (request.chat_id.clone(), request.request_id.clone());
            Channel::new(move |body| {
                let event = reply_update(body);
                assert_eq!(event.text, PARTIAL);
                let mut events = events.lock().unwrap();
                assert!(events.is_empty(), "Updates arrived after interruption");
                events.push(event);
                match reason {
                    Interrupt::Stop => state.close(&chat, Some(&id)).unwrap(),
                    Interrupt::CredentialRevoked => state.revoke("guest", "a", Some("key")),
                    Interrupt::AccountChanged => client.invalidate_test_session(),
                }
                Ok(())
            })
        };
        let answer = run_turn(&state, &client, &mut target, &request, updates).await;
        assert_eq!(
            answer.err(),
            Some(match reason {
                Interrupt::Stop => Error::Stopped,
                Interrupt::CredentialRevoked => Error::Revoked,
                Interrupt::AccountChanged => Error::Stale,
            })
        );
        assert_eq!(events.lock().unwrap().len(), 1);
        assert!(history::lookup(&target.storage, &request.chat_id)
            .unwrap()
            .is_none());
        assert!(state.ensure_idle(&request.chat_id).is_ok());
    });
    no_more_requests(&model.join().unwrap());
}

#[test]
#[ignore = "Requires the signed Windows OpenCode candidate (AYE_P0_EXE)"]
fn local_server_chat_stop_closes_inflight_response() {
    interrupt_during_stream(Interrupt::Stop);
}

#[test]
#[ignore = "Requires the signed Windows OpenCode candidate (AYE_P0_EXE)"]
fn local_server_chat_drops_stale_response() {
    interrupt_during_stream(Interrupt::CredentialRevoked);
    interrupt_during_stream(Interrupt::AccountChanged);
}

#[test]
#[ignore = "Requires the signed Windows OpenCode candidate (AYE_P0_EXE)"]
fn local_server_chat_rejects_tool_calls_and_does_not_retry_rate_limit() {
    for tool in [Some("read"), Some("aye_create_tasks"), None] {
        let root = tempfile::tempdir().unwrap();
        let provider = TcpListener::bind("127.0.0.1:0").unwrap();
        let (request, mut target) = fixture("guest", "key");
        target.storage.db = root.path().join("agent.sqlite3");
        bind(&mut target, &provider);
        let model = std::thread::spawn(move || {
            let (mut stream, _) = receive(&provider);
            if let Some(tool) = tool {
                model_reply(stream, 0, Some((tool, &json!({}))), "");
            } else {
                stream.write_all(b"HTTP/1.1 429 Too Many Requests\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
            }
            provider
        });
        tauri::async_runtime::block_on(async {
            let state = ChatState::default();
            let client = AccountHttp::new().unwrap();
            let updates = Channel::new(|_| panic!("Rejected request sent an update"));
            let answer = run_turn(&state, &client, &mut target, &request, updates).await;
            assert_eq!(
                answer.err(),
                Some(if tool.is_some() {
                    Error::Engine
                } else {
                    Error::RateLimited
                })
            );
            assert!(history::lookup(&target.storage, &request.chat_id)
                .unwrap()
                .is_none());
        });
        no_more_requests(&model.join().unwrap());
    }
}
