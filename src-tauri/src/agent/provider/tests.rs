use super::*;
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    thread,
};
use zeroize::Zeroizing;

fn draft(base_url: &str) -> Draft {
    Draft {
        name: "测试站".into(),
        base_url: base_url.into(),
        model: "test-model".into(),
        alias: "default".into(),
        effort: None,
        models: vec![],
        model_settings: BTreeMap::new(),
        context_window: None,
    }
}

#[test]
fn dialog_template_is_present_in_the_windows_binary() {
    use ::windows::{
        core::w,
        Win32::{
            System::LibraryLoader::{FindResourceW, GetModuleHandleW},
            UI::WindowsAndMessaging::RT_DIALOG,
        },
    };
    unsafe {
        let module = GetModuleHandleW(None).unwrap();
        assert!(!FindResourceW(Some(module), w!("AYE_AGENT_KEY"), RT_DIALOG).is_invalid());
    }
}

#[test]
fn validates_and_normalizes_before_opening_a_dialog_or_connecting() {
    for url in [
        "",
        "https:///a",
        "http://example.org",
        "http://localhost",
        "file:///tmp",
        "https://a/#",
        "https://a/v1?token=x",
        "https://user@a",
        "https://@a",
        "https://a\\other",
        "https://a/v1/responses/",
    ] {
        assert!(
            matches!(draft(url).validate(), Err(Error::InvalidUrl)),
            "{url}"
        );
    }
    for url in [
        "http://[::1]:8080",
        "http://127.0.0.1/v1",
        "https://example.org/v1",
    ] {
        assert_eq!(
            draft(&format!(" {url}/ ")).validate().unwrap().base_url,
            url
        );
    }
    let mut invalid = draft("https://example.org");
    invalid.alias = "  ".to_owned();
    assert!(matches!(invalid.validate(), Err(Error::InvalidInput)));
    assert!(matches!(
        Provider::bind("guest", "id".into(), draft("https://a"), "invalid\n"),
        Err(Error::InvalidKey)
    ));
    assert!(serde_json::from_value::<Draft>(
        json!({"name":"a", "alias":"b", "model":"c", "baseUrl":"https://a", "key":"x"})
    )
    .is_err());
}

#[test]
fn reopens_only_for_the_same_owner_service_address_and_credential() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("agent.sqlite3");
    let owner = r#"["https://aye.example","one"]"#;
    let secret = "synthetic-key-12345";
    let pending = Provider::bind(
        owner,
        "stable".into(),
        draft("https://site.example/v1"),
        secret,
    )
    .unwrap();
    let tested = store::TestResult::now(Some(45)).unwrap();
    let saved = store::save(
        &mut store::open(&path).unwrap(),
        owner,
        pending,
        None,
        Some(&tested),
    )
    .unwrap();
    let public = serde_json::to_value(&saved).unwrap();
    assert_eq!(public.as_object().unwrap().len(), 7);
    assert!(!public.to_string().contains(secret));
    assert!(public.get("sealed").is_none());
    assert!(!fs::read(&path)
        .unwrap()
        .windows(secret.len())
        .any(|part| part == secret.as_bytes()));
    let db = store::open(&path).unwrap();
    let loaded = store::load(&db, owner).unwrap().unwrap();
    assert_eq!(loaded.revision, 1);
    let catalog = serde_json::to_value(store::list(&db, owner).unwrap()).unwrap();
    assert_eq!(catalog[0]["keys"][0]["latency"], 45);
    assert_eq!(loaded.credential_id, saved.credential_id);
    assert!(loaded.open_key(owner).unwrap().as_slice() == secret.as_bytes());
    for other in [
        "guest",
        r#"["https://aye.example","two"]"#,
        r#"["https://other.example","one"]"#,
    ] {
        assert!(store::load(&db, other).unwrap().is_none());
        assert!(loaded.open_key(other).is_err());
    }
    for field in ["id", "key", "url"] {
        let mut changed = loaded.clone();
        match field {
            "id" => changed.id.push('2'),
            "key" => changed.credential_id.push('2'),
            _ => changed.draft.base_url.push('2'),
        }
        assert!(changed.open_key(owner).is_err());
    }
}

#[test]
fn rotation_is_atomic_and_stale_editors_cannot_overwrite_a_newer_revision() {
    let owner = "guest";
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("agent.sqlite3");
    let mut db = store::open(&path).unwrap();
    let old = Provider::bind(owner, "stable".into(), draft("https://a/v1"), "first").unwrap();
    let saved = store::save(&mut db, owner, old, None, None).unwrap();
    let selection = Selection {
        id: saved.id.clone(),
        version: 1,
        key_id: saved.credential_id.clone(),
    };
    let next = Provider::bind(owner, saved.id.clone(), draft("https://b/v1"), "second").unwrap();
    let editor = Editor {
        id: "edit".into(),
        account: None,
        owner: owner.into(),
        path,
        saved: Some(saved.clone()),
        pending: Some((Some(selection.clone()), next.clone())),
        tested: None,
        testing: None,
        vision: None,
    };
    assert!(matches!(
        editor.resolve(next.draft.clone(), &saved.credential_id, Some(&selection)),
        Err(Error::KeyRequired)
    ));
    assert!(matches!(
        editor.resolve(next.draft.clone(), "other", Some(&selection)),
        Err(Error::KeyRequired)
    ));
    let pending = editor
        .resolve(next.draft.clone(), &next.credential_id, Some(&selection))
        .unwrap();
    let unchanged = store::load(&db, owner).unwrap().unwrap();
    assert_eq!(unchanged.credential_id, saved.credential_id);
    let rotated = store::save(&mut db, owner, pending, Some(&selection), None).unwrap();
    assert_eq!(rotated.revision, 2);
    assert_eq!(rotated.id, saved.id);
    assert_ne!(rotated.credential_id, saved.credential_id);
    assert!(matches!(
        store::save(&mut db, owner, saved, Some(&selection), None),
        Err(Error::Stale)
    ));
    assert_eq!(
        db.query_row("SELECT COUNT(*) FROM credentials", [], |row| row
            .get::<_, u32>(0))
            .unwrap(),
        1
    );
    assert!(
        store::load(&db, owner)
            .unwrap()
            .unwrap()
            .open_key(owner)
            .unwrap()
            .as_slice()
            == b"second"
    );
    let state = ProviderState(Mutex::new(Some(editor)));
    let client = AccountHttp::new().unwrap();
    assert_eq!(
        state.with("expired", &client, |_| Ok(())),
        Err(Error::Stale)
    );
    let unverified = Account {
        origin: "https://aye.example".into(),
        user_id: "one".into(),
    };
    assert_eq!(
        unverified.verified_session(&client),
        Err(Error::SignInRequired)
    );
}

// A synthetic Responses endpoint. Assert only presence/matches for headers and
// inputs to keep the test output independent of any request content.
fn probe(status: u16, body: &str) -> Result<u64> {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}/custom/v1", listener.local_addr().unwrap());
    let response = format!("HTTP/1.1 {status} Test\r\nLocation: {base}/elsewhere\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
    let server = thread::spawn(move || {
        let (stream, _) = listener.accept().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        let mut input = BufReader::new(stream);
        let mut lines = input.by_ref().lines().map(|line| line.unwrap());
        assert!(lines
            .next()
            .unwrap()
            .starts_with("POST /custom/v1/responses "));
        let headers: Vec<_> = lines
            .take_while(|line| !line.is_empty())
            .map(|line| line.to_ascii_lowercase())
            .collect();
        assert!(headers
            .iter()
            .any(|line| line == "authorization: bearer synthetic"));
        let size: usize = headers
            .iter()
            .find_map(|s| s.strip_prefix("content-length: "))
            .unwrap()
            .parse()
            .unwrap();
        let mut bytes = vec![0; size];
        input.read_exact(&mut bytes).unwrap();
        let data: Value = serde_json::from_slice(&bytes).unwrap();
        assert!(
            data == json!({"input":"Reply with OK.","model":"test-model","max_output_tokens":64,"stream":false,"store":false})
        );
        if status == 0 {
            thread::sleep(Duration::from_millis(350));
        } else {
            input.get_mut().write_all(response.as_bytes()).unwrap();
        }
    });
    let timeout = if status == 0 {
        Duration::from_millis(180)
    } else {
        Duration::from_secs(3)
    };
    let result = tauri::async_runtime::block_on(connection::test(
        &draft(&base),
        Zeroizing::new(b"synthetic".to_vec()),
        timeout,
    ));
    server.join().unwrap();
    result
}

#[test]
fn only_accepts_completed_responses_and_never_relays_remote_error_content() {
    let success = r#"{"status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"OK"}]}]}"#;
    assert!(probe(200, success).is_ok());
    for (status, body, error) in [
        (401, "synthetic", Error::Authentication),
        (403, "", Error::Authentication),
        (429, "", Error::RateLimited),
        (503, "", Error::Unavailable),
        (307, "", Error::Redirect),
        (200, "<html>", Error::Incompatible),
        (
            200,
            r#"{"status":"completed","output":[]}"#,
            Error::Incompatible,
        ),
        (200, r#"{"status":"incomplete"}"#, Error::Incomplete),
        (
            404,
            r#"{"error":{"code":"model_not_found","message":"synthetic"}}"#,
            Error::ModelUnavailable,
        ),
        (0, "", Error::Timeout),
    ] {
        let result = probe(status, body).unwrap_err();
        assert!(!serde_json::to_string(&result)
            .unwrap()
            .contains("synthetic"));
        assert_eq!(result, error);
    }
}

#[test]
fn model_catalog_and_context_window_survive_reopen() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("agent.sqlite3");
    let mut db = store::open(&path).unwrap();
    let mut settings = draft("https://example.test/v1");
    settings.models = vec![" other ".into(), "other".into(), settings.model.clone()];
    settings.context_window = Some(1000);
    assert!(matches!(
        settings.clone().validate(),
        Err(Error::InvalidInput)
    ));
    settings.context_window = Some(32768);
    assert_eq!(settings.settings_for("other").context_window, Some(32768));
    settings.model_settings.insert(
        "other".into(),
        ModelSettings {
            effort: Some("low".into()),
            context_window: Some(8192),
        },
    );
    let mut invalid = settings.clone();
    invalid
        .model_settings
        .insert("not-configured".into(), ModelSettings::default());
    assert!(matches!(invalid.validate(), Err(Error::InvalidInput)));
    let settings = settings.validate().unwrap();
    let provider =
        Provider::bind("guest", "site".into(), settings.clone(), "synthetic-key").unwrap();
    let saved = store::save(&mut db, "guest", provider, None, None).unwrap();
    drop(db);
    let mut db = store::open(&path).unwrap();
    let loaded = store::load(&db, "guest").unwrap().unwrap();
    assert_eq!(loaded.draft.models, ["other"]);
    assert_eq!(loaded.draft.context_window, Some(32768));
    assert_eq!(
        loaded.draft.settings_for("other"),
        ModelSettings {
            effort: Some("low".into()),
            context_window: Some(8192)
        }
    );
    let model_list_only = Provider {
        draft: Draft {
            models: vec!["other".into(), "third".into()],
            ..settings
        },
        ..loaded
    };
    let selection = Selection {
        id: saved.id,
        version: 1,
        key_id: saved.credential_id,
    };
    let updated = store::save(&mut db, "guest", model_list_only, Some(&selection), None).unwrap();
    assert_eq!(updated.revision, saved.revision);
    let new_context = Provider {
        draft: Draft {
            context_window: None,
            ..updated.draft.clone()
        },
        ..updated
    };
    let updated = store::save(
        &mut db,
        "guest",
        new_context,
        Some(&Selection {
            version: 2,
            ..selection
        }),
        None,
    )
    .unwrap();
    assert_eq!(updated.revision, saved.revision + 1);
    assert!(store::load(&db, "guest")
        .unwrap()
        .unwrap()
        .draft
        .context_window
        .is_none());
}

#[test]
fn upgrades_single_provider_in_place_and_preserves_thread_binding() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("agent.sqlite3");
    let owner = "guest";
    let old = Provider::bind(
        owner,
        "existing".into(),
        draft("https://old.example/v1"),
        "synthetic-old",
    )
    .unwrap();
    let legacy = rusqlite::Connection::open(&path).unwrap();
    legacy.execute_batch(store::SCHEMA).unwrap();
    legacy.execute("INSERT INTO providers VALUES('guest','existing',7,'旧站','https://old.example/v1','model',?1,1)",[&old.credential_id]).unwrap();
    legacy
        .execute(
            "INSERT INTO credentials VALUES('guest','existing',?1,'之前的密钥',?2)",
            rusqlite::params![old.credential_id, old.sealed],
        )
        .unwrap();
    drop(legacy);
    let mut db = store::open(&path).unwrap();
    use crate::agent::chat::upgrade_history;
    upgrade_history(&mut db, owner).unwrap();
    db.execute_batch(
        "INSERT INTO agent_chats(owner,id,title,updated,provider,revision,directory,thread) VALUES
          ('guest','matched',x'01',1,'existing',7,'dir-1','th-1'),
          ('guest','old',x'01',1,'existing',6,'dir-2','th-2');",
    )
    .unwrap();
    for _ in 0..2 {
        upgrade_history(&mut db, owner).unwrap();
    }
    let routes: Vec<(String, String, String)> = db
        .prepare("SELECT chat_id,credential_id,model FROM agent_chat_routes")
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap();
    assert_eq!(
        routes,
        [("matched".into(), old.credential_id.clone(), "model".into())]
    );
    let mut current = store::load(&db, owner).unwrap().unwrap();
    assert_eq!(current.revision, 7);
    assert_eq!(current.credential_id, old.credential_id);
    assert!(current.open_key(owner).unwrap().as_slice() == b"synthetic-old");
    let selection = Selection {
        id: old.id.clone(),
        key_id: old.credential_id.clone(),
        version: 1,
    };
    current.draft.name = "新名称".into();
    let renamed = store::save(&mut db, owner, current, Some(&selection), None).unwrap();
    assert_eq!(renamed.revision, 7);
    let reopened = store::open(&path).unwrap();
    let catalog = store::list(&reopened, owner).unwrap();
    assert_eq!(catalog.len(), 1);
    assert_eq!(catalog[0].version, 2);
    assert_eq!(catalog[0].provider.draft.name, "新名称");
    assert!(store::list(&reopened, "another").unwrap().is_empty());
    assert!(matches!(
        store::manage(&mut db, owner, &selection, Action::Delete),
        Err(Error::Stale)
    ));
    let public = serde_json::to_string(&catalog).unwrap();
    assert!(!public.contains("sealed") && !public.contains("synthetic-old"));
}

#[test]
fn defaults_are_explicit_and_disabling_a_service_or_key_never_falls_back() {
    let mut db = store::open(std::path::Path::new(":memory:")).unwrap();
    let owner = "guest";
    let a = Provider::bind(
        owner,
        "first".into(),
        draft("https://a.example"),
        "secret-a",
    )
    .unwrap();
    let b = Provider::bind(
        owner,
        "second".into(),
        draft("https://b.example"),
        "secret-b",
    )
    .unwrap();
    let a = store::save(&mut db, owner, a, None, None).unwrap();
    let b = store::save(&mut db, owner, b, None, None).unwrap();
    assert_eq!(a.revision, b.revision);
    assert_eq!(store::load(&db, owner).unwrap().unwrap().id, a.id);
    let mut pick = Selection {
        id: b.id.clone(),
        key_id: b.credential_id.clone(),
        version: 1,
    };
    assert!(store::manage(&mut db, "other", &pick, Action::Toggle).is_err());
    let disabled = store::manage(&mut db, owner, &pick, Action::Toggle).unwrap();
    assert_eq!(disabled, vec![a.id.clone()]);
    pick.version += 1;
    let current = store::load(&db, owner).unwrap().unwrap();
    assert_eq!(current.id, b.id);
    assert!(current.open_key(owner).unwrap().as_slice() == b"secret-b");
    store::tested(
        &db,
        owner,
        &current,
        &store::TestResult::now(Some(87)).unwrap(),
    )
    .unwrap();
    let services = serde_json::to_value(store::list(&db, owner).unwrap()).unwrap();
    assert_eq!(services[1]["keys"][0]["latency"], 87);
    assert!(services[1]["keys"][0]["testedAt"].as_i64().unwrap() > 0);
    store::manage(&mut db, owner, &pick, Action::Toggle).unwrap();
    pick.version += 1;
    assert!(store::load(&db, owner).unwrap().is_none());
    let disabled = store::manage(&mut db, owner, &pick, Action::Toggle).unwrap();
    assert!(disabled.is_empty());
    pick.version += 1;
    assert_eq!(store::load(&db, owner).unwrap().unwrap().id, b.id);
    store::manage(&mut db, owner, &pick, Action::ToggleKey).unwrap();
    pick.version += 1;
    assert!(store::selected(&db, owner, &pick).is_err());
    assert!(store::load(&db, owner).unwrap().is_none());
    assert!(store::tested(
        &db,
        owner,
        &current,
        &store::TestResult::now(Some(1)).unwrap()
    )
    .is_err());
    store::manage(&mut db, owner, &pick, Action::Delete).unwrap();
    let count: u32 = db
        .query_row("SELECT COUNT(*) FROM credentials", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count, 1);
    assert!(store::load(&db, owner).unwrap().is_none());
}

#[test]
fn adding_and_rotating_spare_keys_preserves_primary_and_rolls_back_alias_conflicts() {
    let mut db = store::open(std::path::Path::new(":memory:")).unwrap();
    let owner = "guest";
    let make = |alias: &str, key: &str| {
        let mut input = draft("https://a.example");
        input.alias = alias.to_owned();
        Provider::bind(owner, "a".into(), input, key).unwrap()
    };
    let primary = store::save(&mut db, owner, make("primary", "key-1"), None, None).unwrap();
    let mut pick = Selection {
        id: primary.id.clone(),
        key_id: String::new(),
        version: 1,
    };
    let spare = store::save(&mut db, owner, make("spare", "key-2"), Some(&pick), None).unwrap();
    assert_eq!(spare.revision, primary.revision);
    pick.version += 1;
    pick.key_id = spare.credential_id;
    let conflict = store::save(&mut db, owner, make("primary", "key-3"), Some(&pick), None);
    assert!(matches!(conflict, Err(Error::DuplicateAlias)));
    assert!(
        store::selected(&db, owner, &pick)
            .unwrap()
            .open_key(owner)
            .unwrap()
            .as_slice()
            == b"key-2"
    );
    let rotated = store::save(&mut db, owner, make("spare", "key-3"), Some(&pick), None).unwrap();
    pick.version += 1;
    assert!(store::selected(&db, owner, &pick).is_err());
    let current = store::load(&db, owner).unwrap().unwrap();
    assert_eq!(current.credential_id, primary.credential_id);
    pick.key_id = rotated.credential_id;
    let disabled = store::manage(&mut db, owner, &pick, Action::Default).unwrap();
    assert!(disabled.is_empty());
    pick.version += 1;
    let current = store::load(&db, owner).unwrap().unwrap();
    assert_eq!(current.revision, 2);
    assert!(current.open_key(owner).unwrap().as_slice() == b"key-3");
    let next = Provider::bind(
        owner,
        "a".into(),
        draft("https://new.example"),
        "new-address",
    )
    .unwrap();
    store::save(&mut db, owner, next, Some(&pick), None).unwrap();
    assert_eq!(store::list(&db, owner).unwrap()[0].keys.len(), 1);
    assert!(
        store::load(&db, owner)
            .unwrap()
            .unwrap()
            .open_key(owner)
            .unwrap()
            .as_slice()
            == b"new-address"
    );
}

#[test]
fn image_probe_sends_only_a_generated_swatch_and_requires_the_right_color() {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    for success in [true, false] {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/v1", listener.local_addr().unwrap());
        let server = thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            let mut input = BufReader::new(stream);
            let mut lines = input.by_ref().lines().map(|line| line.unwrap());
            assert!(lines.next().unwrap().starts_with("POST /v1/responses "));
            let headers: Vec<_> = lines
                .take_while(|line| !line.is_empty())
                .map(|s| s.to_ascii_lowercase())
                .collect();
            let size: usize = headers
                .iter()
                .find_map(|s| s.strip_prefix("content-length: "))
                .unwrap()
                .parse()
                .unwrap();
            let mut bytes = vec![0; size];
            input.read_exact(&mut bytes).unwrap();
            let body: Value = serde_json::from_slice(&bytes).unwrap();
            let parts = body["input"][0]["content"].as_array().unwrap();
            assert_eq!(parts.len(), 2);
            let png = parts[1]["image_url"]
                .as_str()
                .unwrap()
                .strip_prefix("data:image/png;base64,")
                .unwrap();
            let image = image::load_from_memory(&STANDARD.decode(png).unwrap())
                .unwrap()
                .to_rgb8();
            assert_eq!(image.dimensions(), (64, 64));
            let color = match image.get_pixel(0, 0).0 {
                [255, 0, 0] => "red",
                [0, 255, 0] => "green",
                [0, 0, 255] => "blue",
                [255, 255, 0] => "yellow",
                _ => panic!(),
            };
            let answer = if success { color } else { "unknown" };
            let reply=json!({"status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":answer}]}]}).to_string();
            write!(
                input.get_mut(),
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{reply}",
                reply.len()
            )
            .unwrap();
        });
        let result = tauri::async_runtime::block_on(connection::test_image(
            &draft(&base),
            Zeroizing::new(b"synthetic".to_vec()),
        ));
        server.join().unwrap();
        assert_eq!(result.is_ok(), success);
    }
}

#[test]
fn models_request_is_explicit_and_only_returns_unique_ids() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}/v1", listener.local_addr().unwrap());
    let server = thread::spawn(move || {
        let (stream, _) = listener.accept().unwrap();
        let mut input = BufReader::new(stream);
        let mut lines = input.by_ref().lines().map(|line| line.unwrap());
        assert!(lines.next().unwrap().starts_with("GET /v1/models "));
        let headers: Vec<_> = lines.take_while(|line| !line.is_empty()).collect();
        assert!(headers
            .iter()
            .any(|h| h.eq_ignore_ascii_case("authorization: bearer synthetic")));
        let body = r#"{"data":[{"id":"two"},{"id":"one","owner":"synthetic"},{"id":"two"},{"id":"synthetic"},{"id":"invalid id"}]}"#;
        write!(
            input.get_mut(),
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        )
        .unwrap();
    });
    let mut input = draft(&base);
    input.model.clear();
    assert!(input.clone().validate().is_err());
    let request = input.validate_fields(true).unwrap();
    let ids = tauri::async_runtime::block_on(connection::models(
        &request,
        Zeroizing::new(b"synthetic".to_vec()),
    ))
    .unwrap();
    assert_eq!(ids, ["one", "two"]);
    server.join().unwrap();
}

#[test]
fn chat_resolves_explicit_keys_and_freezes_each_request_across_default_changes() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("agent.sqlite3");
    let mut db = store::open(&path).unwrap();
    let owner = "guest";
    let a = Provider::bind(owner, "a".into(), draft("https://a.example"), "synthetic-a").unwrap();
    let b = Provider::bind(owner, "b".into(), draft("https://b.example"), "synthetic-b").unwrap();
    let a = store::save(&mut db, owner, a, None, None).unwrap();
    let b = store::save(&mut db, owner, b, None, None).unwrap();
    let mut editor = Editor {
        id: "editor".into(),
        path,
        account: None,
        owner: owner.into(),
        saved: None,
        pending: None,
        tested: None,
        testing: None,
        vision: None,
    };
    editor.refresh().unwrap();
    let state = ProviderState(Mutex::new(Some(editor)));
    let client = AccountHttp::new().unwrap();
    let mut choice = ChatChoice {
        version: 1,
        credential_id: a.credential_id.clone(),
        model: "custom".into(),
        effort: Some("medium".into()),
    };
    let resolve = |id: &str, choice: &ChatChoice| {
        state.chat_target("editor", id, 1, choice, &client, |target| target)
    };
    assert!(matches!(resolve(&b.id, &choice), Err(Error::Stale)));
    let frozen = resolve(&a.id, &choice).unwrap();
    assert!(!frozen.images);
    state
        .with("editor", &client, |editor| {
            editor.vision = Some((
                Selection {
                    id: a.id.clone(),
                    version: 1,
                    key_id: a.credential_id.clone(),
                },
                choice.model.clone(),
            ));
            Ok(())
        })
        .unwrap();
    assert!(resolve(&a.id, &choice).unwrap().images);
    choice.model = "another".into();
    assert!(!resolve(&a.id, &choice).unwrap().images);
    choice.model = "custom".into();
    let pick = Selection {
        id: b.id.clone(),
        version: 1,
        key_id: b.credential_id.clone(),
    };
    let disabled = store::manage(&mut db, owner, &pick, Action::Default).unwrap();
    assert_eq!(disabled, vec![a.id.clone()]);
    state.with("editor", &client, Editor::refresh).unwrap();
    assert!(matches!(resolve(&a.id, &choice), Err(Error::Stale)));
    choice.version = 1;
    assert!(matches!(resolve(&a.id, &choice), Err(Error::Stale)));
    choice.version = 2;
    choice.credential_id = b.credential_id.clone();
    let switched = resolve(&b.id, &choice).unwrap();
    assert!(switched.binding != frozen.binding);
    assert!(switched.key.as_slice() == b"synthetic-b");
    assert_eq!(frozen.binding.profile.model, "custom");
    assert_eq!(frozen.binding.profile.base_url, "https://a.example");
    let other = resolve(&b.id, &choice).unwrap();
    assert!(other.binding != frozen.binding);
    assert!(other.key.as_slice() == b"synthetic-b");
    choice.effort = Some("unknown".into());
    assert!(matches!(resolve(&b.id, &choice), Err(Error::InvalidInput)));
    choice.effort = None;
    choice.model.clear();
    assert!(matches!(resolve(&b.id, &choice), Err(Error::InvalidInput)));
    assert!(frozen.key.as_slice() == b"synthetic-a");
}
