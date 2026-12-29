use super::*;
use std::io::{BufRead, BufReader, Read, Write};

mod restart;
mod server;

#[test]
fn project_memory_requires_same_registration_and_directory() {
    let f = Fixture::new();
    let mut input = draft(&f);
    let db = open(&f.scope).unwrap();
    let id = input["projectId"].as_str().unwrap().to_owned();
    let revision = crate::agent::projects::memory::sample(&db, Some(id.clone()));
    let grant: crate::agent::projects::memory::Grant = serde_json::from_value(json!({"providerId":"service","baseUrl":"https://example.test/v1","version":input["choice"]["version"],"revisions":[revision]})).unwrap();
    let other_dir = f.directory.parent().unwrap().join("second").join("project");
    fs::create_dir_all(&other_dir).unwrap();
    let other = super::super::super::remember(&db, "guest", other_dir.to_str().unwrap()).unwrap();
    input["projectId"] = json!(other.id);
    let mut wrong: WorkInput = serde_json::from_value(input.clone()).unwrap();
    wrong.memory = Some(grant.clone());
    assert_eq!(
        prepare(&f.scope, &f.client, wrong).err(),
        Some(Failure::Stale)
    );
    input["projectId"] = json!(id);
    let (mut task, _, target, _lock) =
        prepare(&f.scope, &f.client, serde_json::from_value(input).unwrap()).unwrap();
    assert!(grant.resolve(&target, None).is_err());
    assert!(grant
        .resolve(&target, Some((&other.id, &task.root_identity)))
        .is_err());
    assert_eq!(
        grant
            .resolve(&target, Some((&id, &task.root_identity)))
            .unwrap(),
        vec!["TEST_ONLY_42"]
    );
    finish(&mut task, Status::Completed, None);
    save(&db, "guest", &task).unwrap();
    fs::rename(&f.directory, f.directory.with_file_name("moved")).unwrap();
    fs::create_dir(&f.directory).unwrap();
    assert!(grant
        .resolve(&target, Some((&id, &task.root_identity)))
        .is_err());
    db.execute("DELETE FROM agent_projects WHERE id=?1", [&id])
        .unwrap();
    let added = super::super::super::remember(&db, "guest", f.directory.to_str().unwrap()).unwrap();
    assert!(grant
        .resolve(&target, Some((&added.id, &task.root_identity)))
        .is_err());
}

fn draft(f: &Fixture) -> Value {
    let db = open(&f.scope).unwrap();
    let project =
        super::super::super::remember(&db, "guest", f.directory.to_str().unwrap()).unwrap();
    let version: u64 = db
        .query_row("SELECT version FROM providers", [], |r| r.get(0))
        .unwrap();
    json!({"projectId":project.id,"objective":"fix the SAMPLE_NATIVE_TEST","access":"develop","permission":"native","paths":[],
        "check":{"type":"written"},"choice":{"providerId":"service","model":"fixture","version":version}})
}

#[test]
fn direct_execution_is_explicit_and_opencode_development_only() {
    let f = Fixture::new();
    let input = draft(&f);
    for (name, value) in [
        ("access", json!("read")),
        ("access", json!("selected")),
        ("check", json!({"type":"none"})),
        ("overview", json!([])),
    ] {
        let mut invalid = input.clone();
        invalid[name] = value;
        assert_eq!(
            prepare(
                &f.scope,
                &f.client,
                serde_json::from_value(invalid).unwrap()
            )
            .err(),
            Some(Failure::InvalidInput)
        );
    }
    let (task, _, _, _lock) =
        prepare(&f.scope, &f.client, serde_json::from_value(input).unwrap()).unwrap();
    assert_eq!(task.native_home.as_ref(), Some(&task.id));
    let (view, private) = encode(&task).unwrap();
    assert!(!view.contains("native_home"));
    assert_eq!(
        decode(&view, &private).unwrap().native_home,
        task.native_home
    );
}

#[test]
fn archived_native_receipts_open_a_fresh_session() {
    let f = Fixture::new();
    let db = open(&f.scope).unwrap();
    let mut input = draft(&f);
    let (mut previous, _, _, guard) = prepare(
        &f.scope,
        &f.client,
        serde_json::from_value(input.clone()).unwrap(),
    )
    .unwrap();
    previous.native_thread = Some(Uuid::new_v4().to_string());
    finish(&mut previous, Status::Completed, None);
    save(&db, "guest", &previous).unwrap();
    drop(guard);
    input["parentId"] = json!(previous.id);
    let (next, _, _, _guard) =
        prepare(&f.scope, &f.client, serde_json::from_value(input).unwrap()).unwrap();
    assert!(next.native_thread.is_none());
    assert_ne!(next.native_home, previous.native_home);
    assert_eq!(next.parent_id.as_ref(), Some(&previous.id));
}

#[test]
fn switching_permissions_and_branching_do_not_reuse_native_history() {
    let f = Fixture::new();
    let mut input = draft(&f);
    let start = |value: &Value| {
        prepare(
            &f.scope,
            &f.client,
            serde_json::from_value(value.clone()).unwrap(),
        )
        .unwrap()
        .0
    };
    let db = open(&f.scope).unwrap();
    let mut first = start(&input);
    first.native_thread = Some("ses_original".into());
    finish(&mut first, Status::Completed, None);
    save(&db, "guest", &first).unwrap();
    input["parentId"] = json!(first.id);
    input["permission"] = json!("full");
    let mut restricted = start(&input);
    assert_eq!(
        (
            restricted.native_thread.as_ref(),
            restricted.native_home.as_ref()
        ),
        (None, None)
    );
    finish(&mut restricted, Status::Completed, None);
    save(&db, "guest", &restricted).unwrap();
    input["permission"] = json!("native");
    for parent in [first.id, restricted.id] {
        input["parentId"] = json!(parent);
        let mut branch = start(&input);
        assert!(branch.native_thread.is_none());
        assert_eq!(branch.native_home.as_ref(), Some(&branch.id));
        finish(&mut branch, Status::Completed, None);
        save(&db, "guest", &branch).unwrap();
    }
}

#[test]
fn interrupted_native_tasks_reopen_without_replaying_and_keep_directory_ownership() {
    let f = Fixture::new();
    let db = open(&f.scope).unwrap();
    let mut input = draft(&f);
    let start = |value: &Value| {
        prepare(
            &f.scope,
            &f.client,
            serde_json::from_value(value.clone()).unwrap(),
        )
    };
    let (mut first, _, _, guard) = start(&input).unwrap();
    first.native_thread = Some("ses_previous".into());
    save(&db, "guest", &first).unwrap();
    assert_eq!(start(&input).err(), Some(Failure::Busy));
    let second = f.directory.parent().unwrap().join("other");
    fs::create_dir(&second).unwrap();
    let project = super::super::super::remember(&db, "guest", second.to_str().unwrap()).unwrap();
    let mut other = input.clone();
    other["projectId"] = json!(project.id);
    let (parallel, _, _, _other_guard) = start(&other).unwrap();
    assert_ne!(parallel.native_home, first.native_home);
    let mut waiting = input.clone();
    waiting["enqueue"] = json!(true);
    let (queued, files, _, _queue_guard) = start(&waiting).unwrap();
    assert_eq!(
        queue::tick(&f.scope, &f.client, &queued.id, &files).unwrap(),
        Status::Queued
    );
    fs::write(f.directory.join("written.txt"), "saved once").unwrap();
    drop(guard);
    recover(&f.scope, &db, &mut first).unwrap();
    assert_eq!(first.status, Status::Interrupted);
    assert_eq!(
        queue::tick(&f.scope, &f.client, &queued.id, &files).unwrap(),
        Status::Planning
    );
    f.decide(&queued, Decision::Cancel).unwrap();
    input["parentId"] = json!(first.id);
    let (next, _, _, _guard) = start(&input).unwrap();
    assert!(next.native_thread.is_none());
    assert_ne!(next.native_home, first.native_home);
    assert_eq!(
        get(&db, "guest", &parallel.id).unwrap().status,
        Status::Planning
    );
    assert_eq!(
        fs::read_to_string(f.directory.join("written.txt")).unwrap(),
        "saved once"
    );
}

fn request(listener: &std::net::TcpListener) -> (std::net::TcpStream, Value) {
    let (stream, _, body) = request_with_headers(listener);
    (stream, body)
}

fn request_with_headers(
    listener: &std::net::TcpListener,
) -> (std::net::TcpStream, Vec<String>, Value) {
    let (stream, _) = listener.accept().unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(7)))
        .unwrap();
    let mut request = BufReader::new(stream);
    let mut len = 0;
    let mut headers = Vec::new();
    for line in request.by_ref().lines() {
        let line = line.unwrap();
        if line.is_empty() {
            break;
        }
        if let Some(size) = line.to_lowercase().strip_prefix("content-length: ") {
            len = size.parse().unwrap();
        }
        headers.push(line);
    }
    let mut bytes = vec![0; len];
    request.read_exact(&mut bytes).unwrap();
    let body: Value = serde_json::from_slice(&bytes).unwrap();

    (request.into_inner(), headers, body)
}
fn respond(
    stream: std::net::TcpStream,
    step: usize,
    call: Option<(&str, Value)>,
    text: &str,
    tokens: u64,
) {
    respond_after_delta(stream, step, call, text, tokens, || {});
}

fn respond_after_delta(
    mut stream: std::net::TcpStream,
    step: usize,
    call: Option<(&str, Value)>,
    text: &str,
    tokens: u64,
    after_delta: impl FnOnce(),
) {
    write!(
        stream,
        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n"
    )
    .unwrap();
    let mut send = |event: Value| {
        write!(
            stream,
            "event: {}\ndata: {event}\n\n",
            event["type"].as_str().unwrap()
        )
        .unwrap()
    };

    let response = format!("resp_{step}");
    send(
        json!({"type":"response.created","response":{"id":response,"created_at":0,"model":"fixture","output":[]}}),
    );
    let mut item = if let Some((name, _)) = &call {
        json!({"id":format!("fc_{step}"),"type":"function_call","call_id":format!("call_{step}"),
                    "name":name,"arguments":"","status":"in_progress"})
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
        send(
            json!({"type":"response.output_text.delta","output_index":0,"content_index":0,"item_id":item["id"],"delta":text}),
        );
        after_delta();
        item["content"] = json!([{"type":"output_text","text":text,"annotations":[]}]);
    }
    item["status"] = json!("completed");
    send(json!({"type":"response.output_item.done","output_index":0,"item":item}));
    send(
        json!({"type":"response.completed","response":{"id":response,"created_at":0,"model":"fixture","status":"completed",
                "output":[item],"usage":{"input_tokens":tokens,"output_tokens":4,"total_tokens":tokens+4}}}),
    );
}
