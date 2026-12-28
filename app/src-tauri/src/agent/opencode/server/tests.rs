use super::*;
use crate::agent::opencode::ACTIVE;
use std::net::SocketAddr;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};

fn fixture() -> (tempfile::TempDir, TaskScope, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let project = dir.path().join("工程");
    std::fs::create_dir(&project).unwrap();
    let scope = TaskScope {
        owner: None,
        account_generation: 1,
        site: "fixture-site".into(),
        project,
        permission_revision: 1,
    };
    let path = std::env::var_os("AYE_P0_EXE")
        .map(PathBuf::from)
        .expect("Set AYE_P0_EXE to the pinned signed Windows OpenCode 2.6.7");
    (dir, scope, path)
}

#[test]
fn server_port_and_session_paths_are_bounded() {
    assert_eq!(
        port("server listening on http://127.0.0.1:12345\r\n"),
        Some(12345)
    );
    for rejected in [
        "server listening on http://0.0.0.0:3080\n",
        "server listening on http://127.0.0.1:3080/path\n",
        "server listening on http://127.0.0.1:0\n",
        "http://127.0.0.1:3080\n",
    ] {
        assert_eq!(port(rejected), None);
    }
    assert_eq!(session_id("ses_test"), Ok("ses_test"));
    assert!(session_id("ses_../interrupt?resume=true").is_err());
}

#[test]
fn server_event_decoder_handles_chunk_boundaries_and_fails_closed() {
    let mut decoder = Sse::default();
    assert!(decoder.read(b":keep-alive\r\n", true).unwrap().is_none());
    assert!(decoder.read(b"da", false).unwrap().is_none());
    assert!(decoder.read(b"ta: {\"type\":\r\n", true).unwrap().is_none());
    assert!(decoder
        .read(b"data: \"server.connected\"}\r\n", true)
        .unwrap()
        .is_none());
    assert_eq!(
        decoder.read(b"\r\n", true).unwrap().unwrap()["type"],
        "server.connected"
    );
    assert!(decoder
        .read(b"event: effect/http-api/stream/failure\n", true)
        .is_err());
    assert!(Sse::default()
        .read(&vec![b'x'; MAX_REPLY + 1], false)
        .is_err());
    let mut invalid = Sse::default();
    invalid.read(b"data: {}\n", true).unwrap();
    assert!(invalid.read(b"\n", true).is_err());
}

async fn post<T: DeserializeOwned>(conn: &Connection, path: &str, body: Value) -> T {
    conn.json(
        conn.request(Method::POST, path)
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(body.to_string()),
    )
    .await
    .unwrap()
}

async fn make_session(conn: &Connection, parent: Option<&str>, id: &str) -> SessionState {
    let reply: Data<SessionState> =
        post(conn, "/api/session", json!({"id":id, "parentID":parent})).await;
    reply.data
}

async fn prompt(conn: &Connection, child: &str) {
    let _: Value = post(
        conn,
        &format!("/api/session/{child}/prompt"),
        json!({"text":"Local test"}),
    )
    .await;
}

async fn info(conn: &Connection) -> Info {
    conn.json(conn.request(Method::GET, "/api/info"))
        .await
        .unwrap()
}

fn addr(conn: &Connection) -> SocketAddr {
    conn.base.trim_start_matches("http://").parse().unwrap()
}

async fn disconnected(addr: SocketAddr) {
    timeout(REQUEST, async {
        while tokio::net::TcpStream::connect(addr).await.is_ok() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
}

async fn wait_for<T>(mut predicate: impl AsyncFnMut() -> Option<T>) -> T {
    timeout(REQUEST, async {
        loop {
            if let Some(value) = predicate().await {
                return value;
            }
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
    })
    .await
    .unwrap()
}

enum ModelReply {
    Text,
    Pending,
    Rejected,
}

fn mock_model(
    listener: Arc<TcpListener>,
    respond: ModelReply,
) -> (JoinHandle<()>, oneshot::Receiver<()>) {
    let (received, request) = oneshot::channel();
    let task = tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let mut bytes = Vec::new();
        while !bytes.windows(4).any(|x| x == b"\r\n\r\n") {
            let mut chunk = [0; 1024];
            let count = socket.read(&mut chunk).await.unwrap();
            assert!(count > 0 && bytes.len() < 16 * 1024);
            bytes.extend_from_slice(&chunk[..count]);
        }
        assert!(bytes.starts_with(b"POST /v1/responses HTTP/1.1\r\n"));
        assert!(String::from_utf8_lossy(&bytes)
            .to_lowercase()
            .contains("authorization: bearer synthetic"));
        received.send(()).unwrap();
        match respond {
            ModelReply::Pending => return std::future::pending::<()>().await,
            ModelReply::Rejected => {
                let body = r#"{"error":{"message":"fixture rejects compaction","type":"invalid_request_error"}}"#;
                let reply = format!(
                    "HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                socket.write_all(reply.as_bytes()).await.unwrap();
                socket.shutdown().await.unwrap();
                return;
            }
            ModelReply::Text => {}
        }
        let item = json!({"id":"msg_fixture","type":"message","role":"assistant","content":[
            {"type":"output_text","text":"Parent finished","annotations":[]}
        ],"status":"completed"});
        let mut response = json!({"id":"resp_fixture","object":"response","created_at":1,
            "model":"fixture","status":"in_progress","output":[]});
        let mut body = String::new();
        let mut send = |kind: &str, mut data: Value| {
            data["type"] = json!(kind);
            body.push_str(&format!("event: {kind}\ndata: {data}\n\n"));
        };
        send("response.created", json!({"response":response}));
        let mut starting = item.clone();
        starting["status"] = json!("in_progress");
        starting["content"] = json!([]);
        send(
            "response.output_item.added",
            json!({"output_index":0,"item":starting}),
        );
        send(
            "response.output_text.delta",
            json!({"output_index":0,"content_index":0,"item_id":"msg_fixture","delta":"Parent finished"}),
        );
        send(
            "response.output_item.done",
            json!({"output_index":0,"item":item}),
        );
        response["status"] = json!("completed");
        response["output"] = json!([item]);
        response["usage"] = json!({"input_tokens":10,"output_tokens":5,"total_tokens":15});
        send("response.completed", json!({"response":response}));
        let reply = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        socket.write_all(reply.as_bytes()).await.unwrap();
        socket.shutdown().await.unwrap();
    });
    (task, request)
}

#[test]
#[ignore = "Requires the verified OpenCode 2.6.7 candidate (AYE_P0_EXE)"]
fn local_server_lifecycle() {
    tauri::async_runtime::block_on(async {
        let (_project, scope, path) = fixture();
        let model = Arc::new(TcpListener::bind("127.0.0.1:0").await.unwrap());
        let mut settings = isolated_settings();
        settings["enabled_providers"] = json!(["aye"]);
        settings["model"] = json!("aye/fixture");
        settings["small_model"] = json!("aye/fixture");
        settings["provider"] = json!({"aye":{"npm":"@ai-sdk/openai","name":"Fixture",
            "options":{"baseURL":format!("http://{}/v1",model.local_addr().unwrap()),"apiKey":"synthetic"},
            "models":{"fixture":{"name":"Fixture","limit":{"context":64000,"output":4096}}}
        }});
        let server = Server::launch(
            fixture_binary(&path).await.unwrap(),
            scope.clone(),
            settings,
            STARTUP,
            SERVE,
            None,
        )
        .await
        .unwrap();
        let conn = server.connection(&scope).unwrap();
        let server_addr = addr(&conn);
        let server_home = info(&conn).await.paths.tmp.parent().unwrap().to_owned();
        assert!(ACTIVE.try_write().is_err());
        for changed in [
            TaskScope {
                owner: Some("account".into()),
                ..scope.clone()
            },
            TaskScope {
                account_generation: 2,
                ..scope.clone()
            },
            TaskScope {
                site: "another-site".into(),
                ..scope.clone()
            },
            TaskScope {
                project: scope.project.join("another-project"),
                ..scope.clone()
            },
            TaskScope {
                permission_revision: 2,
                ..scope.clone()
            },
        ] {
            assert_eq!(server.active(&changed).await, Err(EngineError::Cancelled));
        }
        let mut events = server.subscribe(&scope).await.unwrap();
        assert_eq!(
            timeout(REQUEST, events.next()).await.unwrap().unwrap()["type"],
            "server.connected"
        );
        let root = make_session(&conn, None, "ses_fixture_parent").await.id;
        let child = make_session(&conn, Some(&root), "ses_fixture_child").await;
        assert_eq!(child.parent_id.as_deref(), Some(root.as_str()));
        let page = server.children(&scope, &root, None).await.unwrap();
        assert_eq!(page.data.len(), 1);
        assert_eq!(page.data[0].id, child.id);
        if let Some(cursor) = page.cursor.next {
            let next = server.children(&scope, &root, Some(&cursor)).await.unwrap();
            assert!(next.data.is_empty());
        }
        assert_eq!(
            server.session(&scope, &child.id).await.unwrap().id,
            child.id
        );
        timeout(REQUEST, async {
            loop {
                let event = events.next().await.unwrap();
                if event["type"] == "session.created"
                    && event["data"].to_string().contains(&child.id)
                {
                    break;
                }
            }
        })
        .await
        .unwrap();
        drop(events);
        let mut events = server.subscribe(&scope).await.unwrap();
        assert_eq!(
            timeout(REQUEST, events.next()).await.unwrap().unwrap()["type"],
            "server.connected"
        );
        drop(events);

        let second = Server::start(&path, scope.clone()).await.unwrap();
        let other = second.connection(&scope).unwrap();
        assert_ne!(server_addr, addr(&other));
        assert_ne!(server_home, info(&other).await.paths.tmp.parent().unwrap());
        let url = format!("{}/api/session/{root}", other.base);
        assert_eq!(
            conn.client
                .get(&url)
                .basic_auth(USER, Some(conn.password.as_str()))
                .timeout(REQUEST)
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(
            other
                .request(Method::GET, &format!("/api/session/{root}"))
                .timeout(REQUEST)
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::NOT_FOUND
        );
        drop(other);
        second.close().await.unwrap();

        let (parent_model, request) = mock_model(model.clone(), ModelReply::Text);
        prompt(&conn, &root).await;
        timeout(REQUEST, request).await.unwrap().unwrap();
        parent_model.await.unwrap();
        wait_for(async || {
            (server.session(&scope, &root).await.unwrap().outcome == Some(Outcome::Succeeded))
                .then_some(())
        })
        .await;
        let (first_model, request) = mock_model(model.clone(), ModelReply::Pending);
        prompt(&conn, &child.id).await;
        timeout(REQUEST, request).await.unwrap().unwrap();
        wait_for(async || {
            (server.active(&scope).await.unwrap() == [child.id.clone()]).then_some(())
        })
        .await;
        assert!(server.interrupt(&scope, &child.id).await.unwrap());
        wait_for(async || {
            (server.session(&scope, &child.id).await.unwrap().outcome == Some(Outcome::Interrupted))
                .then_some(())
        })
        .await;
        first_model.abort();

        let other_child = make_session(&conn, Some(&root), "ses_fixture_second").await;
        let (second_model, request) = mock_model(model, ModelReply::Pending);
        prompt(&conn, &other_child.id).await;
        timeout(REQUEST, request).await.unwrap().unwrap();
        wait_for(async || {
            server
                .active(&scope)
                .await
                .unwrap()
                .contains(&other_child.id)
                .then_some(())
        })
        .await;
        drop(conn);
        let mut last_stream = server.subscribe(&scope).await.unwrap();
        server.cancel().await.unwrap();
        assert_eq!(last_stream.next().await, Err(EngineError::LaunchFailed));
        second_model.abort();
        disconnected(server_addr).await;
        assert!(ACTIVE.try_write().is_ok());
        wait_for(async || (!server_home.exists()).then_some(())).await;
    });
}

#[test]
#[ignore = "Requires the verified OpenCode 2.6.7 candidate (AYE_P0_EXE)"]
fn local_server_failed_compaction_is_in_history() {
    use crate::agent::opencode::Endpoint;

    tauri::async_runtime::block_on(async {
        let (_project, scope, path) = fixture();
        let model = Arc::new(TcpListener::bind("127.0.0.1:0").await.unwrap());
        let endpoint = Endpoint {
            url: format!("http://{}/v1", model.local_addr().unwrap()),
            key: "synthetic".into(),
            window: 64000,
        };
        let server = Server::start_with_model(&path, scope.clone(), &endpoint)
            .await
            .unwrap();
        let id = "ses_compaction_fixture";
        server.create(&scope, id).await.unwrap();
        let (reply, request) = mock_model(model.clone(), ModelReply::Text);
        server
            .prompt(&scope, id, "msg_compaction_fixture", "Local sample")
            .await
            .unwrap();
        timeout(REQUEST, request).await.unwrap().unwrap();
        reply.await.unwrap();
        wait_for(async || {
            (server.session(&scope, id).await.unwrap().outcome == Some(Outcome::Succeeded)
                && server.active(&scope).await.unwrap().is_empty())
            .then_some(())
        })
        .await;

        let mut stream = server.subscribe(&scope).await.unwrap();
        assert_eq!(
            timeout(REQUEST, stream.next()).await.unwrap().unwrap()["type"],
            "server.connected"
        );
        let (reply, request) = mock_model(model, ModelReply::Rejected);
        server.compact(&scope, id).await.unwrap();
        timeout(REQUEST, request).await.unwrap().unwrap();
        reply.await.unwrap();
        let mut events = Vec::new();
        let failed = timeout(REQUEST, async {
            loop {
                let event = stream.next().await.unwrap();
                if event["data"]["sessionID"] != id {
                    continue;
                }
                events.push(event["type"].clone());
                if event["type"] == "session.compaction.failed" {
                    break;
                }
            }
        })
        .await;
        assert!(
            failed.is_ok(),
            "expected a failed compaction event: {events:?}"
        );
        let history = server.messages(&scope, id, None).await.unwrap();
        assert!(history
            .data
            .iter()
            .any(|item| item["type"] == "compaction" && item["status"] == "failed"));
        server.close().await.unwrap();
    });
}

#[test]
#[ignore = "Requires the verified OpenCode 2.6.7 candidate (AYE_P0_EXE)"]
fn local_server_start_failure_and_unexpected_exit() {
    use ::windows::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE};
    use std::os::windows::io::FromRawHandle;

    tauri::async_runtime::block_on(async {
        let (_project, scope, path) = fixture();
        let unsigned = scope.project.join(super::super::EXE);
        std::fs::write(&unsigned, b"not a signed binary").unwrap();
        assert!(matches!(
            Server::start(&unsigned, scope.clone()).await,
            Err(EngineError::Untrusted)
        ));
        let binary = fixture_binary(&path).await.unwrap();
        assert!(matches!(
            Server::launch(
                binary,
                scope.clone(),
                isolated_settings(),
                Duration::ZERO,
                SERVE,
                None
            )
            .await,
            Err(EngineError::Timeout)
        ));
        assert!(ACTIVE.try_write().is_ok());
        let binary = fixture_binary(&path).await.unwrap();
        assert!(matches!(
            Server::launch(
                binary,
                scope.clone(),
                isolated_settings(),
                STARTUP,
                &["serve", "--not-an-option"],
                None
            )
            .await,
            Err(EngineError::LaunchFailed)
        ));
        assert!(ACTIVE.try_write().is_ok());

        let server = Server::start(&path, scope.clone()).await.unwrap();
        let conn = server.connection(&scope).unwrap();
        let endpoint = addr(&conn);
        let info = info(&conn).await;
        drop(conn);
        unsafe {
            let handle = OpenProcess(PROCESS_TERMINATE, false, info.pid).unwrap();
            let _owner = OwnedHandle::from_raw_handle(handle.0);
            TerminateProcess(handle, 123).unwrap();
        }
        disconnected(endpoint).await;
        wait_for(async || (!info.paths.tmp.parent().unwrap().exists()).then_some(())).await;
        assert!(matches!(
            server.active(&scope).await,
            Err(EngineError::LaunchFailed)
        ));
        assert!(ACTIVE.try_write().is_ok());
        server.close().await.unwrap();

        let server = Server::start(&path, scope.clone()).await.unwrap();
        let conn = server.connection(&scope).unwrap();
        let endpoint = addr(&conn);
        let info = self::info(&conn).await;
        drop(conn);
        drop(server);
        disconnected(endpoint).await;
        wait_for(async || (!info.paths.tmp.parent().unwrap().exists()).then_some(())).await;
        assert!(ACTIVE.try_write().is_ok());
    });
}
