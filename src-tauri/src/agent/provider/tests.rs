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
    let saved = store::save(&mut store::open(&path).unwrap(), owner, pending).unwrap();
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
    let mut db = store::open(std::path::Path::new(":memory:")).unwrap();
    let old = Provider::bind(owner, "stable".into(), draft("https://a/v1"), "first").unwrap();
    let saved = store::save(&mut db, owner, old).unwrap();
    let next = Provider::bind(owner, saved.id.clone(), draft("https://b/v1"), "second").unwrap();
    let editor = Editor {
        id: "edit".into(),
        account: None,
        owner: owner.into(),
        path: PathBuf::new(),
        saved: Some(saved.clone()),
        pending: Some(next.clone()),
        testing: None,
    };
    assert!(matches!(
        editor.resolve(next.draft.clone(), &saved.credential_id),
        Err(Error::KeyRequired)
    ));
    assert!(matches!(
        editor.resolve(next.draft.clone(), "other"),
        Err(Error::KeyRequired)
    ));
    let pending = editor
        .resolve(next.draft.clone(), &next.credential_id)
        .unwrap();
    let unchanged = store::load(&db, owner).unwrap().unwrap();
    assert_eq!(unchanged.credential_id, saved.credential_id);
    let rotated = store::save(&mut db, owner, pending).unwrap();
    assert_eq!(rotated.revision, 2);
    assert_eq!(rotated.id, saved.id);
    assert_ne!(rotated.credential_id, saved.credential_id);
    assert!(matches!(
        store::save(&mut db, owner, saved),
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
