use super::*;
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
};

#[test]
fn only_loopback_streamable_http_is_allowed() {
    for invalid in [
        "https://example.org/mcp",
        "http://localhost:8000/mcp",
        "http://127.0.0.1:8080/mcp?k=1",
        "http://127.0.0.1:8080/mcp#fragment",
        "http://127.0.0.1:80/mcp",
        "http://user@127.0.0.1:8010/mcp",
        "file:///C:/test",
    ] {
        assert!(transport::endpoint(invalid).is_err());
    }
    assert!(transport::endpoint("http://[::1]:8600/mcp").is_ok());
}

pub(in crate::agent) fn grant(target: &mut ChatTarget, item: Extension) -> Grant {
    let mut db = open(&target.storage.db).unwrap();
    let draft=serde_json::from_value(json!({"name":"test","baseUrl":target.binding.profile.base_url,"model":"demo","alias":"local"})).unwrap();
    let saved = provider::store::Provider::bind("guest", "a".into(), draft, "test-key").unwrap();
    let saved = provider::store::save(&mut db, "guest", saved, None, None).unwrap();
    db.execute("UPDATE providers SET is_default=1", []).unwrap();
    target.binding.profile.credential_id = saved.credential_id;
    target.binding.revision = saved.revision;
    install(&db, target, item)
}

pub(in crate::agent) fn install(db: &Connection, target: &ChatTarget, item: Extension) -> Grant {
    let kind = item.kind();
    let entry = change(
        db,
        "guest",
        Action::Save {
            revision: None,
            item,
        },
    )
    .unwrap()
    .remove(0);
    Grant {
        kind,
        additional: vec![],
        revision: entry.revision,
        provider_id: "a".into(),
        version: 1,
        base_url: target.binding.profile.base_url.clone(),
    }
}

pub(in crate::agent) fn skill(db: &Connection) -> String {
    change(
        db,
        "guest",
        Action::Save {
            revision: None,
            item: Extension::Skill {
                name: "Code".into(),
                instructions: "PROJECT_SKILL_91".into(),
            },
        },
    )
    .unwrap()
    .remove(0)
    .revision
}

fn sample_tool() -> Definition {
    Definition {
        name: "demo".into(),
        description: "local test".into(),
        input_schema: json!({"type":"object","properties":{},"additionalProperties":false,"required":[]}),
    }
}

pub(in crate::agent) fn server(call: bool) -> (Extension, std::thread::JoinHandle<()>) {
    let socket = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/mcp", socket.local_addr().unwrap());
    let worker = std::thread::spawn(move || {
        for step in 0..if call { 5 } else { 4 } {
            let (stream, _) = socket.accept().unwrap();
            stream
                .set_read_timeout(Some(std::time::Duration::from_secs(5)))
                .unwrap();
            let mut reader = BufReader::new(stream);
            let headers: Vec<_> = reader
                .by_ref()
                .lines()
                .map(|s| s.unwrap().to_lowercase())
                .take_while(|s| !s.is_empty())
                .collect();
            assert!(!headers.iter().any(|h| h.starts_with("authorization:")));
            if step > 0 {
                assert!(headers.iter().any(|h| h == "mcp-session-id: local-id"));
            }
            if step == if call { 4 } else { 3 } {
                assert!(headers[0].starts_with("delete /mcp "));
                write!(
                    reader.into_inner(),
                    "HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n"
                )
                .unwrap();
                break;
            }
            let size: usize = headers
                .iter()
                .find_map(|h| h.strip_prefix("content-length: "))
                .unwrap()
                .parse()
                .unwrap();
            let mut body = vec![0; size];
            reader.read_exact(&mut body).unwrap();
            let body: Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(
                body["method"],
                [
                    "initialize",
                    "notifications/initialized",
                    "tools/list",
                    "tools/call"
                ][step]
            );
            let mut stream = reader.into_inner();
            let result = match step {
                0 => {
                    json!({"protocolVersion":"2025-06-18","capabilities":{"tools":{}},"serverInfo":{"name":"sample","version":"1"}})
                }
                1 => {
                    write!(
                        stream,
                        "HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                    )
                    .unwrap();
                    continue;
                }
                2 => json!({"tools":[sample_tool()]}),
                _ => {
                    assert_eq!(body["params"], json!({"name":"demo","arguments":{}}));
                    json!({"content":[{"type":"text","text":"ok-1"}]})
                }
            };
            let reply = json!({"jsonrpc":"2.0","result":result,"id":body["id"]});
            if step == 2 {
                write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n: ping\r\n\r\ndata: {reply}\r\n\r\n").unwrap();
            } else {
                write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nMcp-Session-Id: local-id\r\nConnection: close\r\n\r\n{reply}").unwrap();
            }
        }
    });
    (
        Extension::Mcp {
            url,
            tool: sample_tool(),
        },
        worker,
    )
}

#[test]
fn discovery_and_schema_changes_do_not_execute_a_tool() {
    tauri::async_runtime::block_on(async {
        let (Extension::Mcp { url, tool }, worker) = server(false) else {
            unreachable!()
        };
        assert!(transport::discover(&url).await.unwrap() == vec![tool]);
        worker.join().unwrap();
        let (Extension::Mcp { url, mut tool }, worker) = server(false) else {
            unreachable!()
        };
        tool.input_schema["required"] = json!(["other"]);
        assert!(transport::call(&url, &tool, &json!({}), &|| true)
            .await
            .is_err());
        worker.join().unwrap();
        let (Extension::Mcp { url, tool }, worker) = server(false) else {
            unreachable!()
        };
        assert!(transport::call(&url, &tool, &json!({}), &|| false)
            .await
            .is_err());
        worker.join().unwrap();
    });
}

#[test]
fn editing_disabling_and_removing_invalidate_old_grants() {
    let temp = tempfile::tempdir().unwrap();
    let storage = ChatStorage {
        db: temp.path().join("agent.sqlite3"),
        owner: "guest".into(),
    };
    let db = open(&storage.db).unwrap();
    let item = Extension::Skill {
        name: "format".into(),
        instructions: "bullets".into(),
    };
    let entry = change(
        &db,
        "guest",
        Action::Save {
            revision: None,
            item: item.clone(),
        },
    )
    .unwrap()
    .remove(0);
    assert!(change(&db, "other", Action::List).unwrap().is_empty());
    assert!(load(&db, "other", &entry.revision).is_err());
    let edited = change(
        &db,
        "guest",
        Action::Save {
            revision: Some(entry.revision.clone()),
            item,
        },
    )
    .unwrap()
    .remove(0);
    assert!(load(&db, "guest", &entry.revision).is_err());
    let disabled = change(
        &db,
        "guest",
        Action::Toggle {
            revision: edited.revision.clone(),
            enabled: false,
        },
    )
    .unwrap()
    .remove(0);
    assert!(!disabled.enabled);
    assert!(load(&db, "guest", &edited.revision).is_err());
    assert!(change(
        &db,
        "guest",
        Action::Remove {
            revision: disabled.revision
        }
    )
    .unwrap()
    .is_empty());
}

pub(in crate::agent) fn check_bundle(target: &mut ChatTarget) {
    let mut first = grant(
        target,
        Extension::Skill {
            name: "A".into(),
            instructions: "alpha".into(),
        },
    );
    let db = open(&target.storage.db).unwrap();
    let second = skill(&db);
    first.additional.push(second.clone());
    let Extension::Skill { instructions, .. } = first.resolve(target, false).unwrap() else {
        panic!()
    };
    assert_eq!(instructions, "alpha\n\n## Code\nPROJECT_SKILL_91");
    first.additional.push(second.clone());
    assert!(first.resolve(target, false).is_err());
    first.additional.pop();
    change(
        &db,
        "guest",
        Action::Toggle {
            revision: second,
            enabled: false,
        },
    )
    .unwrap();
    assert!(first.resolve(target, false).is_err());
}
