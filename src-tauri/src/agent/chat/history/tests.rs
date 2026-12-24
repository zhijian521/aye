// 会话索引、回执与本机转录的存储规则。模块入口来自 history.rs。
use super::*;
use serde_json::json;

fn saved_chat() -> (tempfile::TempDir, ChatStorage, Request, Binding, Uuid) {
    let root = tempfile::tempdir().unwrap();
    let storage = ChatStorage {
        db: root.path().join("agent.sqlite3"),
        owner: json!(["https://one.example", "user"]).to_string(),
    };
    let request = Request {
        engine: crate::agent::projects::work::EngineKind::Codex,
        assistant: false,
        edit_id: "editor".into(),
        choice: crate::agent::provider::ChatChoice {
            version: 1,
            credential_id: "first".into(),
            model: "model".into(),
            effort: None,
        },
        provider_id: "demo".into(),
        revision: 1,
        chat_id: Uuid::new_v4().to_string(),
        request_id: Uuid::new_v4().to_string(),
        continuing: false,
        fork_from: None,
        summary_only: false,
        attachments: vec![],
        text: "first   message\n标题".into(),
    };
    let binding = Binding {
        account: None,
        context_window: None,
        profile: ChatProfile {
            base_url: "https://a.example".into(),
            credential_id: "first".into(),
            model: "model".into(),
            effort: None,
        },
        provider_id: "demo".into(),
        revision: 1,
    };
    let directory = Uuid::new_v4();
    record(&storage, &request, &binding, "thread", &directory, None).unwrap();
    (root, storage, request, binding, directory)
}

#[test]
fn local_transcript_imports_codex_isolates_providers_and_preserves_receipts() {
    let (_root, storage, mut request, mut binding, _) = saved_chat();
    let legacy = lookup(&storage, &request.chat_id).unwrap().unwrap();
    request.engine = crate::agent::projects::work::EngineKind::Opencode;
    request.continuing = true;
    request.request_id = Uuid::new_v4().to_string();
    let previous = Turn {
        id: "old".into(),
        question: "old question".into(),
        images: 0,
        answer: "old answer".into(),
        route: None,
        error: None,
    };
    record_local(
        &storage,
        &request,
        &binding,
        Some(&legacy),
        &[previous],
        "reply",
        Meter::default(),
    )
    .unwrap();
    assert_eq!(
        record_local(
            &storage,
            &request,
            &binding,
            Some(&legacy),
            &[],
            "duplicate",
            Meter::default()
        ),
        Err(Error::Stale)
    );
    let next = lookup(&storage, &request.chat_id).unwrap().unwrap();
    assert!(next.thread.starts_with("aye:"));
    assert!(list(&storage).unwrap()[0].shared);
    binding.provider_id = "other".into();
    binding.profile.base_url = "https://other.example".into();
    request.request_id = Uuid::new_v4().to_string();
    request.text = "next site".into();
    record_local(
        &storage,
        &request,
        &binding,
        Some(&next),
        &[],
        "other answer",
        Meter::default(),
    )
    .unwrap();
    let mut history = read_local(&storage, &request.chat_id).unwrap();
    assert_eq!(history.start, 2);
    assert_eq!(history.turns.len(), 3);
    annotate(&storage, &request.chat_id, &mut history.turns).unwrap();
    assert_eq!(history.turns[0].answer, "old answer");
    assert_eq!(
        history.turns[1].route.as_ref().unwrap().base_url,
        "https://a.example"
    );
    assert_eq!(
        history.turns[2].route.as_ref().unwrap().base_url,
        "https://other.example"
    );
    let other = ChatStorage {
        owner: "guest".into(),
        db: storage.db.clone(),
    };
    assert!(read_local(&other, &request.chat_id).is_err());
    manage(
        &storage,
        &request.chat_id,
        Some(&request.request_id),
        0,
        Change::Delete,
    )
    .unwrap();
    assert!(read_local(&storage, &request.chat_id).is_err());
}

#[test]
fn assistant_is_separate_from_existing_chats_and_survives_reopen() {
    let (_root, storage, mut request, binding, _) = saved_chat();
    request.assistant = true;
    request.chat_id = Uuid::new_v4().to_string();
    request.request_id = Uuid::new_v4().to_string();
    record_local(
        &storage,
        &request,
        &binding,
        None,
        &[],
        "assistant",
        Meter::default(),
    )
    .unwrap();
    let reopened = list(&storage).unwrap();
    assert_eq!(reopened.len(), 2);
    assert_eq!(reopened.iter().filter(|e| e.assistant).count(), 1);
    assert!(
        lookup(&storage, &request.chat_id)
            .unwrap()
            .unwrap()
            .assistant
    );
    manage(
        &storage,
        &request.chat_id,
        Some(&request.request_id),
        0,
        Change::Delete,
    )
    .unwrap();
    assert!(!list(&storage).unwrap()[0].assistant);
}

#[test]
fn abandoned_summary_is_cleaned_without_touching_an_indexed_thread() {
    let (_root, storage, _, _, saved) = saved_chat();
    let pending = Uuid::new_v4();
    for id in [saved, pending] {
        std::fs::create_dir_all(home(&storage, id)).unwrap();
        abandon(&storage, id).unwrap();
    }
    assert!(home(&storage, saved).is_dir());
    assert!(!home(&storage, pending).exists());
}

#[test]
fn receipts_survive_reopen_without_guessing_legacy_routes_or_reviving_revoked_content() {
    let (_root, storage, request, _, _) = saved_chat();
    let sample = json!({"id":"thread","ephemeral":false,"modelProvider":"aye","turns":[
        {"id":"legacy","status":"completed","items":[{"type":"agentMessage","text":"old"}]},
        {"id":"current","status":"completed","items":[{"type":"agentMessage","text":"late"}]}
    ]});
    let other = ChatStorage {
        db: storage.db.clone(),
        owner: "guest".into(),
    };
    let receipt = |turn| Receipt {
        turn,
        meter: Meter::default(),
        error: Some(Error::Revoked),
    };
    report(&storage, &request, receipt("current")).unwrap();
    assert_eq!(
        report(&storage, &request, receipt("legacy")),
        Err(Error::Stale)
    );
    assert_eq!(
        report(&other, &request, receipt("current")),
        Err(Error::Stale)
    );
    let mut turns = transcript(&sample, "thread").unwrap();
    annotate(&other, &request.chat_id, &mut turns).unwrap();
    assert!(turns.iter().all(|t| t.route.is_none()));
    annotate(&storage, &request.chat_id, &mut turns).unwrap();
    assert!(turns[0].route.is_none());
    assert_eq!(turns[0].answer, "old");
    assert_eq!(turns[1].error, Some(Error::Revoked));
    assert!(turns[1].answer.is_empty());
    assert_eq!(turns[1].route.as_ref().unwrap().model, "model");
    manage(
        &storage,
        &request.chat_id,
        Some(&request.request_id),
        0,
        Change::Delete,
    )
    .unwrap();
    assert_eq!(
        report(&storage, &request, receipt("current")),
        Err(Error::Stale)
    );
    assert_eq!(
        open(&storage)
            .unwrap()
            .query_row("SELECT count(*) FROM agent_chat_receipts", [], |r| r
                .get::<_, u32>(0))
            .unwrap(),
        0
    );
}

#[test]
fn pins_persist_without_changing_activity_and_require_the_current_owner_and_version() {
    let (_root, storage, request, _, _) = saved_chat();
    let id = &request.chat_id;
    let head = Some(request.request_id.as_str());
    let original = list(&storage).unwrap().remove(0);
    assert!(!original.pinned);
    let other = ChatStorage {
        owner: "another-owner".into(),
        ..storage.clone()
    };
    assert_eq!(manage(&other, id, head, 0, Change::Pin), Err(Error::Stale));
    manage(&storage, id, head, 0, Change::Pin).unwrap();
    let pinned = list(&storage).unwrap().remove(0);
    assert!(pinned.pinned);
    assert_eq!(pinned.updated, original.updated);
    assert_eq!(
        manage(&storage, id, head, 0, Change::Unpin),
        Err(Error::Stale)
    );
    manage(&storage, id, head, 1, Change::Unpin).unwrap();
    assert!(!list(&storage).unwrap()[0].pinned);
    manage(&storage, id, head, 2, Change::Pin).unwrap();
    manage(&storage, id, head, 3, Change::Delete).unwrap();
    let db = open(&storage).unwrap();
    assert_eq!(
        db.query_row("SELECT count(*) FROM agent_chat_pins", [], |row| row
            .get::<_, i64>(0))
            .unwrap(),
        0
    );
}

#[test]
fn groups_archive_and_deletion_check_owner_version_and_clean_only_the_chosen_chat() {
    let (_root, storage, mut request, binding, directory) = saved_chat();
    let id = &request.chat_id;
    let head = Some(request.request_id.as_str());
    let other = ChatStorage {
        db: storage.db.clone(),
        owner: "guest".into(),
    };
    let path = home(&storage, directory);
    std::fs::create_dir_all(&path).unwrap();
    std::fs::write(path.join("sample"), "fixture").unwrap();
    let sibling = home(&storage, Uuid::new_v4());
    std::fs::create_dir_all(&sibling).unwrap();
    assert_eq!(
        manage(&other, id, head, 0, Change::Delete),
        Err(Error::Stale)
    );
    manage(
        &storage,
        id,
        head,
        0,
        Change::Edit {
            title: "测试标题".into(),
            group: "分组".into(),
        },
    )
    .unwrap();
    assert_eq!(
        manage(&storage, id, head, 0, Change::Archive),
        Err(Error::Stale)
    );
    manage(&storage, id, head, 1, Change::Archive).unwrap();
    let archived = lookup(&storage, id).unwrap().unwrap();
    assert_eq!(archived.validate_route(&binding, None), Err(Error::Stale));
    let items = list(&storage).unwrap();
    assert!(items[0].archived && items[0].title == "测试标题" && items[0].group == "分组");
    manage(&storage, id, head, 2, Change::Restore).unwrap();
    assert!(!list(&storage).unwrap()[0].archived);
    request.request_id = Uuid::new_v4().to_string();
    request.continuing = true;
    request
        .attachments
        .push(super::super::attachments::Attachment::Text {
            name: "text.md".into(),
            data: "content".into(),
        });
    record(&storage, &request, &binding, "thread", &directory, None).unwrap();
    let source = lookup(&storage, id).unwrap().unwrap();
    assert!(source.has_attachments && !source.has_images);
    assert_eq!(
        manage(&storage, id, items[0].head.as_deref(), 3, Change::Delete),
        Err(Error::Stale)
    );
    manage(&storage, id, source.head.as_deref(), 3, Change::Delete).unwrap();
    assert!(list(&storage).unwrap().is_empty());
    assert!(!path.exists() && sibling.is_dir());
    let db = open(&storage).unwrap();
    for table in [
        "agent_chat_labels",
        "agent_chat_pins",
        "agent_chat_files",
        "agent_chat_routes",
        "agent_chat_receipts",
        "agent_chat_cleanup",
    ] {
        let count: u32 = db
            .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 0);
    }
}

#[test]
fn branch_commit_checks_the_source_and_rolls_back_if_the_route_cannot_be_saved() {
    let (_root, storage, mut request, mut target, directory) = saved_chat();
    let source = lookup(&storage, &request.chat_id).unwrap().unwrap();
    request.continuing = true;
    request.fork_from = Some(request.request_id.clone());
    request.request_id = Uuid::new_v4().to_string();
    target.provider_id = "other".into();
    target.profile.base_url = "https://b.example".into();
    request.provider_id = target.provider_id.clone();
    assert_eq!(source.validate_route(&target, None), Err(Error::Stale));
    assert_eq!(
        source.validate_route(&target, Some("outdated")),
        Err(Error::Stale)
    );
    assert_eq!(
        record(&storage, &request, &target, "fork", &directory, None),
        Err(Error::Stale)
    );
    prepare_branch(&storage, &request, &target, &source, "fork").unwrap();
    assert!(prepare_branch(&storage, &request, &target, &source, "retry").is_err());
    // Reopening after a crash between preparation and completion still selects the source.
    let original = lookup(&storage, &request.chat_id).unwrap().unwrap();
    assert_eq!(original.thread, source.thread);
    assert_eq!(original.head, request.fork_from);
    let db = open(&storage).unwrap();
    db.execute_batch(
        "CREATE TRIGGER fail_route BEFORE INSERT ON agent_chat_routes
        BEGIN SELECT RAISE(ABORT, 'test write failure'); END;",
    )
    .unwrap();
    assert_eq!(
        record(&storage, &request, &target, "fork", &directory, None),
        Err(Error::HistoryFailed)
    );
    assert_eq!(
        lookup(&storage, &request.chat_id).unwrap().unwrap().thread,
        source.thread
    );
    db.execute_batch("DROP TRIGGER fail_route").unwrap();
    record(&storage, &request, &target, "fork", &directory, None).unwrap();
    assert_eq!(
        lookup(&storage, &request.chat_id).unwrap().unwrap().thread,
        "fork"
    );
    let entries = list(&storage).unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].head.as_ref(), Some(&request.request_id));
    assert_eq!(entries[0].id, request.chat_id);
    assert_eq!(entries[0].provider_id, "other");
    request.request_id = Uuid::new_v4().to_string();
    assert_eq!(
        prepare_branch(&storage, &request, &target, &source, "late"),
        Err(Error::Stale)
    );
}

#[test]
fn history_is_scoped_by_owner_and_continuation_requires_the_saved_binding() {
    let (_root, storage, mut request, mut binding, directory) = saved_chat();
    let entry = lookup(&storage, &request.chat_id).unwrap().unwrap();
    assert!(entry.matches(&binding));
    assert_eq!(entry.directory, directory);
    let encrypted: Vec<u8> = open(&storage)
        .unwrap()
        .query_row("SELECT title FROM agent_chats", [], |row| row.get(0))
        .unwrap();
    assert!(!encrypted.windows(5).any(|chunk| chunk == b"first"));
    request.continuing = true;
    request.request_id = Uuid::new_v4().to_string();
    binding.revision += 1;
    binding.profile.credential_id = "second".into();
    binding.profile.model = "next".into();
    binding.profile.effort = Some("medium".into());
    assert!(entry.matches(&binding));
    request.text = "follow up".into();
    record(&storage, &request, &binding, "thread", &directory, None).unwrap();
    let entries = list(&storage).unwrap();
    assert_eq!(entries.len(), 1);
    assert!(entries[0].profile.as_ref() == Some(&binding.profile));
    let db = open(&storage).unwrap();
    let first: String = db
        .query_row(
            "SELECT credential_id FROM agent_chat_routes ORDER BY rowid LIMIT 1",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(first, "first");
    assert_eq!(entries[0].provider_id, binding.provider_id);
    assert_eq!(entries[0].title, "first message 标题");
    assert_eq!(preview(&storage).unwrap()[0].title, entries[0].title);
    assert!(entries[0].updated > 0);
    for owner in [
        "guest".into(),
        json!(["https://two.example", "user"]).to_string(),
        json!(["https://one.example", "other"]).to_string(),
    ] {
        let other = ChatStorage {
            db: storage.db.clone(),
            owner,
        };
        assert!(list(&other).unwrap().is_empty());
        assert!(preview(&other).unwrap().is_empty());
        assert!(lookup(&other, &request.chat_id).unwrap().is_none());
        assert!(dpapi(&encrypted, &context(&other.owner, &request.chat_id), false).is_none());
        assert_eq!(
            record(&other, &request, &binding, "thread", &directory, None),
            Err(Error::Stale)
        );
    }
    binding.profile.base_url = "https://b.example".into();
    assert!(!entry.matches(&binding));
    assert_eq!(
        record(&storage, &request, &binding, "thread", &directory, None),
        Err(Error::Stale)
    );
    assert!(matches!(
        lookup(&storage, "../another"),
        Err(Error::HistoryMissing)
    ));
}

#[test]
fn only_completed_text_turns_can_cross_providers() {
    let mut thread = json!({"id":"a","modelProvider":"aye","ephemeral":false,"status":{"type":"idle"},"turns":[
        {"id":"one","status":"completed","items":[
            {"type":"userMessage","content":[{"type":"text","text":"one"}]},
            {"type":"agentMessage","text":"answer"}
        ]}
    ]});
    assert!(forkable(&thread, "a").is_ok());
    thread["status"] = json!({"type":"active", "activeFlags":["waitingOnApproval"]});
    assert!(matches!(forkable(&thread, "a"), Err(Error::Unfinished)));
    thread["status"] = json!({"type":"notLoaded"});
    for status in ["interrupted", "inProgress", "failed"] {
        thread["turns"][0]["status"] = json!(status);
        assert!(matches!(forkable(&thread, "a"), Err(Error::Unfinished)));
    }
    thread["turns"][0]["status"] = json!("completed");
    for kind in [
        "requestApproval",
        "commandExecution",
        "mcpToolCall",
        "fileChange",
    ] {
        thread["turns"][0]["items"][1]["type"] = json!(kind);
        assert!(matches!(forkable(&thread, "a"), Err(Error::Isolation)));
    }
}

#[test]
fn restores_only_visible_text_and_marks_partial_turns() {
    let entry = Entry {
        assistant: false,
        directory: Uuid::new_v4(),
        thread: "thread".into(),
        cumulative: None,
        provider: "demo".into(),
        base_url: None,
        head: None,
        has_attachments: false,
        has_images: false,
        archived: false,
    };
    let mut thread = json!({
        "id":"thread", "ephemeral":false, "modelProvider":"aye", "turns":[
            {"id":"a","status":"completed","items":[
                {"type":"userMessage","content":[{"type":"text","text":"question"}]},
                {"type":"reasoning","text":"private"},
                {"type":"agentMessage","text":"answer"}
            ]},
            {"id":"b","status":"interrupted","items":[{"type":"agentMessage","text":"partial"}]},
            {"id":"c","status":"failed","error":"private","items":[
                {"type":"userMessage","content":[{"type":"text","text":"last"}]}
            ]}
        ]
    });
    let turns = transcript(&thread, &entry.thread).unwrap();
    assert_eq!(turns[0].question, "question");
    assert_eq!(turns[0].answer, "answer");
    assert_eq!(turns[0].error, None);
    assert_eq!(turns[1].error, Some(Error::Stopped));
    assert_eq!(turns[2].error, Some(Error::Unfinished));
    assert!(!serde_json::to_string(&turns).unwrap().contains("private"));
    thread["turns"][0]["items"][0]["type"] = json!("fileChange");
    assert!(matches!(
        transcript(&thread, &entry.thread),
        Err(Error::Isolation)
    ));
    thread["id"] = json!("other");
    assert!(matches!(
        transcript(&thread, &entry.thread),
        Err(Error::HistoryMissing)
    ));
    thread["id"] = json!("thread");
    thread["turns"] = json!([]);
    assert!(matches!(
        transcript(&thread, &entry.thread),
        Err(Error::HistoryMissing)
    ));
}
