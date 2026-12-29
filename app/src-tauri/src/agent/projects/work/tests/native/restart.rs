//! Run a real Tauri host in another process. The test owns both the profile and the project.
use super::*;
use std::process::Command;

const PROFILE: &str = "AYE_CRASH_TEST_PROFILE";

#[test]
#[ignore = "Isolated Tauri desktop host, Windows WebView2, signed OpenCode (AYE_P0_EXE) and Node"]
fn local_opencode_desktop_restart() {
    if let Ok(id) = std::env::var(PROFILE) {
        // No caller-supplied paths or normal application profiles.
        assert!(
            id.starts_with("aye-restart-")
                && id.bytes().all(|v| v.is_ascii_alphanumeric() || v == b'-')
        );
        let mut context = tauri::generate_context!();
        context.config_mut().identifier = id.clone();
        let root = PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap()).join(id);
        assert!(root.join("sample/interrupt.cjs").is_file());
        crate::application_builder()
            .any_thread()
            .setup(move |app| {
                assert_eq!(app.path().app_local_data_dir().unwrap(), root);
                assert!(app.get_webview_window("main").is_some());
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    let result = tokio::time::timeout(
                        Duration::from_secs(30),
                        tauri::async_runtime::spawn(exercise(handle, root)),
                    )
                    .await;
                    eprintln!("desktop test exited unexpectedly: {result:?}");
                    std::process::exit(1);
                });
                Ok(())
            })
            .run(context)
            .unwrap();
        return;
    }
    let profile = tempfile::Builder::new()
        .prefix("aye-restart-")
        .tempdir_in(std::env::var_os("LOCALAPPDATA").unwrap())
        .unwrap();
    let project = profile.path().join("sample");
    fs::create_dir(&project).unwrap();
    let engine = profile
        .path()
        .join("engines/opencode")
        .join(crate::agent::opencode::server::VERSION);
    fs::create_dir_all(&engine).unwrap();
    fs::copy(super::server::binary(), engine.join("opencode.exe")).unwrap();
    // A project-local server should not be contacted even by native tasks.
    let unused = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    unused.set_nonblocking(true).unwrap();
    let url = format!("http://{}/mcp", unused.local_addr().unwrap());
    fs::write(
        project.join("opencode.json"),
        json!({"mcp":{"fixture":{"type":"remote","url":url,"enabled":true}}}).to_string(),
    )
    .unwrap();
    fs::write(
        project.join("interrupt.cjs"),
        r#"
        const fs = require('node:fs');
        if ('AYE_TEST_PARENT_TOKEN' in process.env) fs.writeFileSync('inherited.txt', 'unexpected');
        fs.appendFileSync('first.txt', 'A');
        fs.appendFileSync('second.txt', 'B');
        console.log('PHASE_1');
        setTimeout(() => fs.writeFileSync('late.txt', 'oops'), 4000);
    "#,
    )
    .unwrap();
    let mut command = Command::new(std::env::current_exe().unwrap());
    command
        .env(PROFILE, profile.path().file_name().unwrap())
        .env("AYE_TEST_PARENT_TOKEN", "synthetic")
        .args([
            "--ignored",
            "--nocapture",
            "--exact",
            concat!(module_path!(), "::local_opencode_desktop_restart")
                .split_once("::")
                .unwrap()
                .1,
        ]);
    let mut first = command.spawn().unwrap();
    let start = Instant::now();
    while !project.join("second.txt").exists() && start.elapsed() < Duration::from_secs(35) {
        assert!(first.try_wait().unwrap().is_none());
        std::thread::sleep(Duration::from_millis(50));
    }
    first.kill().unwrap();
    first.wait().unwrap();
    assert!(project.join("second.txt").exists());
    assert!(!project.join("inherited.txt").exists());
    assert!(
        matches!(unused.accept(), Err(error) if error.kind() == std::io::ErrorKind::WouldBlock)
    );
    let mut second = command.spawn().unwrap();
    let start = Instant::now();
    loop {
        if let Some(status) = second.try_wait().unwrap() {
            assert!(status.success());
            break;
        }
        if start.elapsed() >= Duration::from_secs(35) {
            second.kill().unwrap();
            second.wait().unwrap();
            panic!("relaunch timeout")
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    assert!(profile.path().join("recovered").is_file());
    assert_eq!(fs::read_to_string(project.join("first.txt")).unwrap(), "A");
    assert_eq!(fs::read_to_string(project.join("second.txt")).unwrap(), "B");
    assert!(!project.join("late.txt").exists());
}

async fn exercise(app: AppHandle, root: PathBuf) -> Result<()> {
    let client = app.state::<AccountHttp>();
    if let Ok(id) = fs::read_to_string(root.join("task")) {
        let page = list_agent_project_work(
            app.clone(),
            client,
            None,
            Some(history::Query {
                selected: Some(id),
                ..Default::default()
            }),
        )
        .await?;
        let item = &page.thread[0];
        assert_eq!(item.status, Status::Interrupted);
        assert!(item.native_thread.is_none());
        assert!(item.approval.is_none());
        assert!(item.native_progress.is_some());
        tokio::time::sleep(Duration::from_millis(4500)).await;
        fs::write(root.join("recovered"), "ok").unwrap();
        app.exit(0);
    } else {
        let scope = Scope::new(&app, None, &client)?;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/v1", listener.local_addr().unwrap());
        let input = {
            let mut db = open(&scope)?;
            let config = serde_json::from_value(
                json!({"name":"Synthetic","baseUrl":base,"model":"fixture","alias":"test"}),
            )
            .unwrap();
            let provider =
                store::Provider::bind("guest", "service".into(), config, "fixture-key").unwrap();
            store::save(&mut db, "guest", provider, None, None).unwrap();
            db.execute("UPDATE providers SET is_default=1 WHERE owner='guest'", [])
                .unwrap();
            let path = directory(&root.join("sample")).unwrap();
            let project =
                super::super::super::super::remember(&db, "guest", path.to_str().unwrap()).unwrap();
            let version: u64 = db
                .query_row("SELECT version FROM providers", [], |row| row.get(0))
                .unwrap();
            serde_json::from_value(json!({"projectId":project.id,"objective":"run once","access":"develop","permission":"native","paths":[],
              "check":{"type":"written"},"choice":{"providerId":"service","model":"fixture","version":version}})).unwrap()
        };
        let project = root.join("sample");
        std::thread::spawn(move || {
            let (stream, _) = request(&listener);
            respond(
                stream,
                0,
                Some((
                    "shell",
                    json!({"command":"node interrupt.cjs","workdir":project,"timeout":10000}),
                )),
                "",
                20,
            );
        });
        let task = start_agent_project_work(app.clone(), client, None, input).await?;
        fs::write(root.join("task"), task.id).unwrap();
    }
    std::future::pending().await
}
