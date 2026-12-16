use super::*;
use crate::agent::{projects::inspection::directory, provider::store};
use serde_json::{json, Value};

struct Fixture {
    _root: tempfile::TempDir,
    directory: PathBuf,
    scope: Scope,
    client: AccountHttp,
}

impl Fixture {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let canonical = directory(root.path()).unwrap();
        let path = canonical.join("project");
        fs::create_dir(&path).unwrap();
        fs::write(path.join("number.txt"), "result=0\r\nuser edit stays\r\n").unwrap();
        fs::write(path.join("notes.txt"), "untouched user change").unwrap();
        let client = AccountHttp::new().unwrap();
        let scope = Scope {
            storage: crate::agent::provider::ChatStorage {
                db: canonical.join("agent.sqlite3"),
                owner: "guest".into(),
            },
            account: None,
            generation: client.session_generation().unwrap(),
        };
        let mut db = open(&scope).unwrap();
        let draft = serde_json::from_value(json!({
            "name":"Example", "baseUrl":"https://example.test/v1", "model":"fixture", "alias":"test"
        }))
        .unwrap();
        let provider =
            store::Provider::bind("guest", "service".into(), draft, "fixture-key").unwrap();
        store::save(&mut db, "guest", provider, None, None).unwrap();
        db.execute("UPDATE providers SET is_default=1 WHERE owner='guest'", [])
            .unwrap();
        Self {
            _root: root,
            directory: path,
            scope,
            client,
        }
    }

    fn start(&self, check: Check) -> (Work, Vec<Source>, File) {
        let db = open(&self.scope).unwrap();
        let project =
            super::super::remember(&db, "guest", self.directory.to_str().unwrap()).unwrap();
        let input = WorkInput {
            project_id: project.id,
            objective: "Correct the expected number".into(),
            paths: vec!["number.txt".into()],
            check,
        };
        let (work, sources, _, lock) = prepare(&self.scope, input).unwrap();
        (work, sources, lock)
    }

    fn decide(&self, work: &Work, decision: Decision) -> Result<Work> {
        decide(
            &self.scope,
            &self.client,
            &work.id,
            work.approval.as_deref(),
            decision,
        )
    }

    fn with_plan(&self, mut work: Work, sources: Vec<Source>, lock: File, proposal: Value) -> Work {
        let (steps, edits) = validate_plan(&proposal.to_string(), &sources).unwrap();
        work.steps = steps;
        work.edits = edits;
        let status = if work.edits.is_empty() {
            Status::AwaitingCheck
        } else {
            Status::AwaitingEdit
        };
        await_approval(&mut work, status);
        save(&open(&self.scope).unwrap(), "guest", &work).unwrap();
        drop(lock);
        work
    }
}

fn proposal() -> Value {
    json!({"steps":["Correct the expected number"],"edits":[{"path":"number.txt","before":"result=0\n","after":"result=1\n"}]})
}

fn wasm_fixture() -> Vec<u8> {
    wat::parse_str(
        r#"(module
        (memory (export "memory") 1)
        (data (i32.const 4096) "actual test executed")
        (func (export "aye_alloc") (param i32) (result i32) i32.const 0)
        (func (export "aye_check") (param i32 i32) (result i32)
            local.get 0
            i32.load8_u offset=7
            i32.const 49
            i32.ne)
        (func (export "aye_output") (result i64) i64.const 17592186044436)
    )"#,
    )
    .unwrap()
}

#[test]
fn clearing_history_checks_owner_and_project_and_refuses_live_work() {
    let fixture = Fixture::new();
    let (mut work, _, lock) = fixture.start(Check::None);
    let db = open(&fixture.scope).unwrap();
    let owner = &fixture.scope.storage.owner;
    assert_eq!(
        clear_history(&db, owner, &work.project_id),
        Err(Failure::Busy)
    );
    drop(lock);
    finish(&mut work, Status::Completed, None);
    save(&db, owner, &work).unwrap();
    clear_history(&db, "other-owner", &work.project_id).unwrap();
    clear_history(&db, owner, "other-project").unwrap();
    assert_eq!(get(&db, owner, &work.id).unwrap().status, Status::Completed);
    clear_history(&db, owner, &work.project_id).unwrap();
    assert!(matches!(get(&db, owner, &work.id), Err(Failure::Stale)));
    assert!(project(&db, owner, &work.project_id).is_ok());
    assert!(fixture.directory.join("number.txt").is_file());
}

#[test]
fn denies_then_approves_real_tests_and_preserves_preexisting_project_edits() {
    let f = Fixture::new();
    let git = super::super::tests::git;
    let number = f.directory.join("number.txt");
    git(&f.directory, &["init", "-q"]);
    fs::write(&number, "result=0\r\n").unwrap();
    git(&f.directory, &["add", "number.txt"]);
    git(
        &f.directory,
        &[
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.test",
            "commit",
            "-qm",
            "initial",
        ],
    );
    fs::write(&number, "result=0\r\nuser edit stays\r\n").unwrap();
    let index = fs::read(f.directory.join(".git/index")).unwrap();
    let module = wasm_fixture();
    fs::write(f.directory.join("test.wasm"), &module).unwrap();
    let check = Check::Wasm {
        path: "number.txt".into(),
        module: "test.wasm".into(),
    };
    let mut workspace = files::Workspace::open(&f.directory).unwrap();
    let hash = files::digest(&module);
    assert_eq!(
        run_check(&mut workspace, &check, Some(&hash))
            .unwrap()
            .exit_code,
        1
    );
    drop(workspace);
    let (work, sources, lock) = f.start(check.clone());
    let denied = f.with_plan(
        work,
        sources,
        lock,
        json!({"steps":["Run the test"],"edits":[]}),
    );
    assert_eq!(
        f.decide(&denied, Decision::Deny).unwrap().status,
        Status::Denied
    );
    assert_eq!(
        f.decide(&denied, Decision::Allow).unwrap_err(),
        Failure::Stale
    );
    assert_eq!(
        fs::read_to_string(f.directory.join("number.txt")).unwrap(),
        "result=0\r\nuser edit stays\r\n"
    );

    let (work, sources, lock) = f.start(check);
    let edit = f.with_plan(work, sources, lock, proposal());
    assert!(serde_json::to_value(&edit).unwrap()["binding"].is_null());
    let test = f.decide(&edit, Decision::Allow).unwrap();
    assert_eq!(test.status, Status::AwaitingCheck);
    assert_eq!(test.edits[0].state, FileState::Applied);
    assert_eq!(
        f.decide(&edit, Decision::Allow).unwrap_err(),
        Failure::Stale
    );
    let done = f.decide(&test, Decision::Allow).unwrap();
    assert_eq!(done.status, Status::Completed);
    assert_eq!(done.check_result.as_ref().unwrap().exit_code, 0);
    assert_eq!(
        done.check_result.as_ref().unwrap().detail.as_deref(),
        Some("actual test executed")
    );
    assert_eq!(
        fs::read_to_string(f.directory.join("number.txt")).unwrap(),
        "result=1\r\nuser edit stays\r\n"
    );
    assert_eq!(
        fs::read_to_string(f.directory.join("notes.txt")).unwrap(),
        "untouched user change"
    );
    assert_eq!(fs::read(f.directory.join(".git/index")).unwrap(), index);
}

#[test]
fn rejects_stale_file_and_module_and_ignores_a_second_approval() {
    let f = Fixture::new();
    let (work, sources, lock) = f.start(Check::None);
    let edit = f.with_plan(work, sources, lock, proposal());
    fs::write(f.directory.join("number.txt"), "result=0\r\nlate edit\r\n").unwrap();
    assert_eq!(
        f.decide(&edit, Decision::Allow).unwrap().failure,
        Some(Failure::Conflict)
    );
    assert_eq!(
        fs::read_to_string(f.directory.join("number.txt")).unwrap(),
        "result=0\r\nlate edit\r\n"
    );
    assert_eq!(
        f.decide(&edit, Decision::Allow).unwrap_err(),
        Failure::Stale
    );

    fs::write(f.directory.join("test.wasm"), wasm_fixture()).unwrap();
    let (work, sources, lock) = f.start(Check::Wasm {
        path: "number.txt".into(),
        module: "test.wasm".into(),
    });
    let check = f.with_plan(
        work,
        sources,
        lock,
        json!({"steps":["Run the test"],"edits":[]}),
    );
    fs::write(f.directory.join("test.wasm"), b"changed").unwrap();
    assert_eq!(
        f.decide(&check, Decision::Allow).unwrap().failure,
        Some(Failure::Conflict)
    );
}

#[test]
fn blocks_external_paths_links_and_unapproved_model_edits() {
    let f = Fixture::new();
    for path in [
        "../other.txt",
        "C:/sample.txt",
        "nested/../other",
        ".git/config",
        "other.txt:stream",
        ".env",
    ] {
        assert!(files::paths(vec![path.into()]).is_err(), "{path}");
    }
    let (work, sources, lock) = f.start(Check::None);
    assert!(validate_plan(
        &json!({"steps":["Other files"],"edits":[{"path":"notes.txt","before":"x","after":"y"}]})
            .to_string(),
        &sources
    )
    .is_err());
    assert!(validate_plan(
        &json!({"steps":["Run"],"command":"ignored","edits":[]}).to_string(),
        &sources
    )
    .is_err());
    drop((work, lock));
    let outside = f.directory.parent().unwrap().join("outside.txt");
    fs::write(&outside, "outside").unwrap();
    fs::hard_link(&outside, f.directory.join("linked.txt")).unwrap();
    let mut workspace = files::Workspace::open(&f.directory).unwrap();
    assert_eq!(
        workspace.file("linked.txt", true).err(),
        Some(Failure::Boundary)
    );
    assert_eq!(fs::read_to_string(outside).unwrap(), "outside");
}

#[test]
fn serializes_directory_ownership_and_recovers_missing_receipts_without_replay() {
    let f = Fixture::new();
    let (mut work, sources, lock) = f.start(Check::None);
    let db = open(&f.scope).unwrap();
    let second_project =
        super::super::remember(&db, "guest", f.directory.to_str().unwrap()).unwrap();
    let same = prepare(
        &f.scope,
        WorkInput {
            project_id: second_project.id,
            objective: "same project".into(),
            paths: vec!["notes.txt".into()],
            check: Check::None,
        },
    );
    assert_eq!(same.err(), Some(Failure::Busy));
    assert_eq!(
        get(&db, "another account", &work.id).unwrap_err(),
        Failure::Stale
    );
    recover(&f.scope, &db, &mut work).unwrap();
    assert_eq!(work.status, Status::Planning);
    let mut work = f.with_plan(work, sources, lock, proposal());
    work.status = Status::Editing;
    save(&db, "guest", &work).unwrap();
    fs::write(
        f.directory.join("number.txt"),
        "result=1\r\nuser edit stays\r\n",
    )
    .unwrap();
    recover(&f.scope, &db, &mut work).unwrap();
    assert_eq!(work.status, Status::Interrupted);
    let work = f.decide(&work, Decision::Reconcile).unwrap();
    assert_eq!(work.edits[0].state, FileState::Applied);
    assert_eq!(work.status, Status::Interrupted);
}

#[test]
fn interrupted_partial_write_exposes_full_original_only_when_rechecked() {
    let f = Fixture::new();
    let (work, sources, lock) = f.start(Check::None);
    let mut work = f.with_plan(work, sources, lock, proposal());
    let db = open(&f.scope).unwrap();
    let mut workspace = files::Workspace::open(&f.directory).unwrap();
    let mut prepared = prepare_edits(&mut workspace, &work.edits).unwrap();
    assert_eq!(prepared[0].before, "result=0\r\nuser edit stays\r\n");
    work.edits[0].backup = Some(prepared[0].before.clone());
    finish(&mut work, Status::Editing, None);
    save(&db, "guest", &work).unwrap();
    prepared[0].file.write("partial").unwrap();
    drop(prepared);
    drop(workspace);
    let mut work = get(&db, "guest", &work.id).unwrap();
    recover(&f.scope, &db, &mut work).unwrap();
    assert_eq!(work.status, Status::Interrupted);
    assert!(serde_json::to_value(&work).unwrap()["edits"][0]["recoveryText"].is_null());
    let result = f.decide(&work, Decision::Reconcile).unwrap();
    assert_eq!(result.edits[0].state, FileState::Changed);
    assert_eq!(
        result.edits[0].recovery_text.as_deref(),
        Some("result=0\r\nuser edit stays\r\n")
    );
    assert_eq!(
        fs::read_to_string(f.directory.join("number.txt")).unwrap(),
        "partial"
    );
}

#[test]
fn verifier_enforces_import_memory_and_execution_limits() {
    for source in [
        r#"(module (import "wasi_snapshot_preview1" "clock_time_get" (func)))"#,
        r#"(module (memory (export "memory") 160))"#,
        r#"(module (func $loop (loop br 0)) (start $loop))"#,
    ] {
        let module = wat::parse_str(source).unwrap();
        assert_eq!(
            verify::wasm(&module, b"input").output,
            CheckOutput::InvalidModule
        );
    }
}

#[test]
fn expires_reviews_and_revokes_a_service_change_even_when_switched_back() {
    let f = Fixture::new();
    let (work, sources, lock) = f.start(Check::None);
    let mut work = f.with_plan(work, sources, lock, proposal());
    work.expires = 0;
    let mut db = open(&f.scope).unwrap();
    save(&db, "guest", &work).unwrap();
    assert_eq!(
        f.decide(&work, Decision::Allow).unwrap().status,
        Status::TimedOut
    );

    let (work, sources, lock) = f.start(Check::None);
    let work = f.with_plan(work, sources, lock, proposal());
    for service_id in [Some("service".to_owned()), None] {
        super::super::manage(
            &mut db,
            "guest",
            &work.project_id,
            super::super::ProjectAction::SetService { service_id },
        )
        .unwrap();
    }
    assert_eq!(
        f.decide(&work, Decision::Allow).unwrap().failure,
        Some(Failure::Stale)
    );
    assert_eq!(
        fs::read_to_string(f.directory.join("number.txt")).unwrap(),
        "result=0\r\nuser edit stays\r\n"
    );
}

#[test]
fn reopens_interrupted_work_and_runs_different_directories_independently() {
    let f = Fixture::new();
    let (mut old, sources, lock) = f.start(Check::None);
    let db = open(&f.scope).unwrap();
    let second = f.directory.parent().unwrap().join("second");
    fs::create_dir(&second).unwrap();
    fs::write(second.join("number.txt"), "result=0\n").unwrap();
    let project = super::super::remember(&db, "guest", second.to_str().unwrap()).unwrap();
    let (other, _, _, other_lock) = prepare(
        &f.scope,
        WorkInput {
            project_id: project.id,
            objective: "Run independently".into(),
            paths: vec!["number.txt".into()],
            check: Check::None,
        },
    )
    .unwrap();
    assert_ne!(other.root_identity, old.root_identity);
    old = f.with_plan(old, sources, lock, proposal());
    old.runtime_id = "previous-process".into();
    save(&db, "guest", &old).unwrap();
    assert_eq!(
        f.decide(&old, Decision::Allow).unwrap().failure,
        Some(Failure::Stale)
    );
    assert_eq!(
        get(&db, "guest", &other.id).unwrap().status,
        Status::Planning
    );
    drop(other_lock);
}
