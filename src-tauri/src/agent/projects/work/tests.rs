use super::*;
mod native;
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
            overview: None,
            engine: EngineKind::Codex,
            enqueue: false,
            access: Access::Selected,
            permission: Permission::Ask,
            choice: None,
            parent_id: None,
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
            overview: None,
            engine: EngineKind::Codex,
            enqueue: false,
            access: Access::Selected,
            permission: Permission::Ask,
            choice: None,
            parent_id: None,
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
    prepared[0].file.as_mut().unwrap().write("partial").unwrap();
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
            overview: None,
            engine: EngineKind::Codex,
            enqueue: false,
            access: Access::Selected,
            permission: Permission::Ask,
            choice: None,
            parent_id: None,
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

fn plan_file(f: &Fixture, name: &str, permission: Permission) -> Work {
    let db = open(&f.scope).unwrap();
    let project = super::super::remember(&db, "guest", f.directory.to_str().unwrap()).unwrap();
    fs::write(f.directory.join(name), "result=0\r\n").unwrap();
    let (work, sources, _, lock) = prepare(
        &f.scope,
        WorkInput {
            overview: None,
            engine: EngineKind::Codex,
            enqueue: false,
            access: Access::Selected,
            project_id: project.id,
            permission,
            objective: "Update".into(),
            paths: vec![name.into()],
            choice: None,
            parent_id: None,
            check: Check::Written,
        },
    )
    .unwrap();
    let mut plan = proposal();
    plan["edits"][0]["path"] = json!(name);
    f.with_plan(work, sources, lock, plan)
}

fn advance(f: &Fixture, work: Work) -> Work {
    let lock = lock_task(&f.scope, &work.id).unwrap();
    permissions::advance(&f.scope, &f.client, &lock, work).unwrap()
}

#[test]
fn permissions_gate_writes_and_verification_without_replaying_history() {
    let f = Fixture::new();
    let work = plan_file(&f, "notes.txt", Permission::Ask);
    let (view, private) = encode(&work).unwrap();
    let mut legacy: Value = serde_json::from_str(&view).unwrap();
    legacy.as_object_mut().unwrap().remove("permission");
    assert_eq!(
        decode(&legacy.to_string(), &private).unwrap().permission,
        Permission::Ask
    );
    let ask = advance(&f, work);
    assert_eq!(ask.status, Status::AwaitingEdit);
    let check = f.decide(&ask, Decision::Allow).unwrap();
    assert_eq!(check.status, Status::AwaitingCheck);
    fs::write(f.directory.join("notes.txt"), "newer version").unwrap();
    let done = f.decide(&check, Decision::Allow).unwrap();
    assert_eq!(done.status, Status::Failed);
    assert_eq!(done.check_result.unwrap().output, CheckOutput::Changed);

    for path in ["example.rs", "AGENTS.md", "CMakeLists.txt"] {
        let review = advance(&f, plan_file(&f, path, Permission::Agent));
        assert_eq!(review.status, Status::AwaitingEdit);
        let done = f.decide(&review, Decision::Allow).unwrap();
        assert_eq!(done.status, Status::Completed);
        assert_eq!(done.check_result.unwrap().exit_code, 0);
    }
    for (path, permission) in [
        ("README.md", Permission::Agent),
        ("example.rs", Permission::Full),
    ] {
        let mut plan = plan_file(&f, path, permission);
        recover(&f.scope, &open(&f.scope).unwrap(), &mut plan).unwrap();
        assert_eq!(plan.status, Status::AwaitingEdit);
        assert_eq!(
            fs::read_to_string(f.directory.join(path)).unwrap(),
            "result=0\r\n"
        );
        let done = advance(&f, plan);
        assert_eq!(done.status, Status::Completed);
        assert_eq!(done.check_result.unwrap().output, CheckOutput::Passed);
        assert_eq!(
            fs::read_to_string(f.directory.join(path)).unwrap(),
            "result=1\r\n"
        );
    }
}

#[test]
fn full_access_respects_changes_expiry_service_and_json_checks() {
    let f = Fixture::new();
    let work = plan_file(&f, "sample.json", Permission::Full);
    let done = advance(&f, work);
    assert_eq!(done.status, Status::Failed);
    assert_eq!(done.check_result.unwrap().output, CheckOutput::InvalidJson);
    let work = plan_file(&f, "example.rs", Permission::Full);
    let file = f.directory.join("example.rs");
    fs::write(&file, "external").unwrap();
    assert_eq!(advance(&f, work).failure, Some(Failure::Conflict));
    assert_eq!(fs::read_to_string(&file).unwrap(), "external");
    let mut work = plan_file(&f, "example.rs", Permission::Full);
    work.expires = 0;
    let db = open(&f.scope).unwrap();
    save(&db, "guest", &work).unwrap();
    assert_eq!(advance(&f, work).status, Status::TimedOut);
    let work = plan_file(&f, "example.rs", Permission::Full);
    db.execute("UPDATE providers SET version=version+1", [])
        .unwrap();
    assert_eq!(advance(&f, work).failure, Some(Failure::Stale));
    assert_eq!(fs::read_to_string(&file).unwrap(), "result=0\r\n");
}

#[test]
fn continuations_use_the_current_engine_and_only_share_context_on_the_same_route() {
    let f = Fixture::new();
    let prior = advance(&f, plan_file(&f, "example.rs", Permission::Full));
    let db = open(&f.scope).unwrap();
    let version: u64 = db
        .query_row("SELECT version FROM providers", [], |row| row.get(0))
        .unwrap();
    let draft = |version: u64, model: &str| {
        serde_json::from_value(json!({
        "projectId":prior.project_id, "objective":"Explain", "paths":[], "parentId":prior.id,
        "check":{"type":"written"}, "choice":{"providerId":"service","model":model,"version":version,"effort":"high"}
    })).unwrap()
    };
    assert_eq!(
        prepare(&f.scope, draft(version, "unknown")).err(),
        Some(Failure::InvalidInput)
    );
    assert_eq!(
        prepare(&f.scope, draft(version + 1, "fixture")).err(),
        Some(Failure::Stale)
    );
    let mut cross_engine: WorkInput = draft(version, "fixture");
    assert_eq!(cross_engine.engine, EngineKind::Codex);
    cross_engine.engine = EngineKind::Opencode;
    let (next, sources, _, guard) = prepare(&f.scope, cross_engine).unwrap();
    assert_eq!(next.engine, EngineKind::Opencode);
    assert!(prompt(&next, &sources, Some(&prior), &[])
        .unwrap()
        .contains("Correct the expected number"));
    drop(guard);
    f.decide(&next, Decision::Cancel).unwrap();
    let mut legacy = serde_json::to_value(&prior).unwrap();
    legacy.as_object_mut().unwrap().remove("engine");
    assert_eq!(
        serde_json::from_value::<Work>(legacy).unwrap().engine,
        EngineKind::Codex
    );
    let (work, files, target, lock) = prepare(&f.scope, draft(version, "fixture")).unwrap();
    assert_eq!(target.binding.profile.effort.as_deref(), Some("high"));
    assert_eq!(work.permission, Permission::Ask);
    assert!(prompt(&work, &files, Some(&prior), &[])
        .unwrap()
        .contains("Correct the expected number"));
    assert!(validate_plan(&proposal().to_string(), &files).is_err());
    drop(lock);
    f.decide(&work, Decision::Cancel).unwrap();
    db.execute("UPDATE providers SET version=version+1", [])
        .unwrap();
    let (switched, inputs, _, _guard) = prepare(&f.scope, draft(version + 1, "fixture")).unwrap();
    assert!(!prompt(&switched, &inputs, Some(&prior), &[])
        .unwrap()
        .contains("Correct the expected number"));
}

#[test]
fn project_file_index_omits_private_generated_and_nested_sources() {
    let f = Fixture::new();
    for dir in ["components", "node_modules", "dist", ".git", "nested/.git"] {
        fs::create_dir_all(f.directory.join(dir)).unwrap();
    }
    for path in [
        "components/composer.vue",
        "node_modules/lib.ts",
        "dist/index.js",
        ".git/info.txt",
        "private_key.json",
        "secrets.json",
        ".env.local",
        "nested/example.rs",
    ] {
        fs::write(f.directory.join(path), "sample").unwrap();
    }
    fs::write(f.directory.join("large.txt"), vec![1; 32769]).unwrap();
    fs::write(f.directory.join("test.wasm"), wasm_fixture()).unwrap();
    assert!(files::index(&f.directory)
        .unwrap()
        .iter()
        .all(|entry| entry.path != "test.wasm"));
    let names = files::candidates(&f.directory)
        .unwrap()
        .into_iter()
        .map(|entry| entry.path)
        .collect::<Vec<_>>();
    assert_eq!(
        names,
        [
            "components/composer.vue",
            "notes.txt",
            "number.txt",
            "test.wasm"
        ]
    );
    for path in ["com1.txt", "LPT2.md", "secrets.json", "../external.txt"] {
        assert!(files::paths(vec![path.into()]).is_err());
    }
    let mut workspace = files::Workspace::open(&f.directory).unwrap();
    assert!(workspace.file("components/composer.vue", false).is_ok());
    assert_eq!(
        workspace.file("nested/example.rs", false).err(),
        Some(Failure::Boundary)
    );
}

#[test]
fn history_keeps_roots_branches_pages_and_missing_parents_across_projects() {
    let f = Fixture::new();
    let (mut work, _, _lock) = f.start(Check::Written);
    let db = open(&f.scope).unwrap();
    let first = work.id.clone();
    let project = work.project_id.clone();
    for n in 1..=150 {
        finish(&mut work, Status::Completed, None);
        save(&db, "guest", &work).unwrap();
        let parent = work.id.clone();
        work.id = Uuid::new_v4().to_string();
        work.objective = format!("turn-{n}");
        work.parent_id = match n {
            1..=99 => Some(parent),
            100 => Some(first.clone()),
            101 => Some("missing".into()),
            _ => None,
        };
        if n > 101 {
            work.project_id = "other".into();
        }
        insert(&db, "guest", &work).unwrap();
    }
    let query = history::Query {
        search: Some("turn-53".into()),
        ..Default::default()
    };
    let found = history::page(&db, "guest", query).unwrap();
    assert_eq!(found.sessions.len(), 1);
    let page = history::page(
        &db,
        "guest",
        history::Query {
            selected: Some(found.sessions[0].id.clone()),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(page.thread.len(), 100);
    let tail = history::page(
        &db,
        "guest",
        history::Query {
            selected: Some(found.sessions[0].id.clone()),
            tail: true,
            ..Default::default()
        },
    )
    .unwrap();
    assert!(tail.tail);
    assert_eq!(tail.thread.len(), 1);
    assert_eq!(tail.thread[0].id, found.sessions[0].id);
    assert_eq!(page.thread[0].id, first);
    assert_eq!(page.thread[99].objective, "turn-99");
    assert_eq!(
        page.sessions
            .iter()
            .filter(|s| s.root_id == first && s.objective == "Correct the expected number")
            .count(),
        2
    );
    assert!(page.sessions.iter().any(|s| s.objective == "turn-101"));
    assert_eq!(page.more, vec!["other"]);
    let second = history::page(
        &db,
        "guest",
        history::Query {
            project: Some("other".into()),
            offset: 24,
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(second.sessions.len(), 24);
    assert!(history::page(
        &db,
        "other",
        history::Query {
            selected: Some(first),
            ..Default::default()
        }
    )
    .unwrap()
    .thread
    .is_empty());
    clear_history(&db, "guest", &project).unwrap();
    assert!(history::page(&db, "guest", Default::default())
        .unwrap()
        .sessions
        .iter()
        .all(|s| s.project_id == "other"));
}

#[test]
fn scoped_patches_create_once_and_apply_disjoint_edits_without_losing_crlf() {
    let f = Fixture::new();
    let (mut work, sources, lock) = f.start(Check::Written);
    let mut ws = files::Workspace::open(&f.directory).unwrap();
    let proposed = json!({"steps":["adjust"],"edits":[
        {"path":"number.txt","before":"result=","after":"value="},
        {"path":"number.txt","before":"0","after":"1"},
        {"path":"new.ts","before":"","after":"const a = 1;"}
    ]})
    .to_string();
    assert!(validate_scoped(&proposed, &sources, Access::Read, None, Some(&mut ws)).is_err());
    assert!(validate_plan(&proposed, &sources).is_err());
    let (_, edits) =
        validate_scoped(&proposed, &sources, Access::Develop, None, Some(&mut ws)).unwrap();
    assert_eq!(edits.len(), 2);
    work.access = Access::Develop;
    work.edits = edits;
    await_approval(&mut work, Status::AwaitingEdit);
    save(&open(&f.scope).unwrap(), "guest", &work).unwrap();
    drop(lock);
    assert!(!f.directory.join("new.ts").exists());
    let next = f.decide(&work, Decision::Allow).unwrap();
    assert_eq!(next.status, Status::AwaitingCheck);
    assert_eq!(
        fs::read_to_string(f.directory.join("number.txt")).unwrap(),
        "value=1\r\nuser edit stays\r\n"
    );
    assert_eq!(
        fs::read_to_string(f.directory.join("new.ts")).unwrap(),
        "const a = 1;"
    );
    assert_eq!(
        f.decide(&next, Decision::Allow)
            .unwrap()
            .check_result
            .unwrap()
            .exit_code,
        0
    );
    assert!(validate_scoped(&proposed, &sources, Access::Develop, None, Some(&mut ws)).is_err());
    assert!(ws.create("new.ts").is_err());
    for path in [
        "../other.ts",
        "node_modules/lib.ts",
        "secrets.json",
        ".git/config",
        "lost/sub.ts",
        "abc.cmd",
    ] {
        let proposed =
            json!({"steps":["create"],"edits":[{"path":path,"before":"","after":"file"}]})
                .to_string();
        assert!(
            validate_scoped(&proposed, &sources, Access::Develop, None, Some(&mut ws)).is_err()
        );
    }
}

#[test]
fn scoped_edits_require_visible_text_and_reject_overlapping_matches() {
    let f = Fixture::new();
    let (_, sources, _) = f.start(Check::Written);
    let visible = [("number.txt".into(), "user edit stays".into())];
    assert!(validate_scoped(
        &proposal().to_string(),
        &sources,
        Access::Develop,
        Some(&visible),
        None
    )
    .is_err());
    let proposed = json!({"steps":["update"],"edits":[
        {"path":"number.txt","before":"result=0","after":"test"},
        {"path":"number.txt","before":"0","after":"1"}
    ]})
    .to_string();
    assert!(validate_plan(&proposed, &sources).is_err());
}

#[test]
#[ignore = "Signed Codex App Server with an isolated fixture and a local loopback endpoint"]
fn local_codex_read_only_tools_return_only_requested_lines() {
    codex_tool_session(Access::Read);
}

#[test]
#[ignore = "Signed Codex App Server with an isolated fixture and a local loopback endpoint"]
fn local_codex_full_access_reads_writes_checks_and_continues() {
    codex_tool_session(Access::Develop);
}

fn codex_tool_session(access: Access) {
    use std::io::{BufRead, BufReader, Read, Write};
    let f = Fixture::new();
    let db = open(&f.scope).unwrap();
    let project = super::super::remember(&db, "guest", f.directory.to_str().unwrap()).unwrap();
    let version: u64 = db
        .query_row(
            "SELECT version FROM providers WHERE owner='guest'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let input=serde_json::from_value(json!({
        "projectId":project.id,"objective":"Locate the save handler","access":access,"paths":[], "permission":"full",
        "check":{"type":"written"},"choice":{"providerId":"service","model":"fixture","version":version}
    })).unwrap();
    let (work, sources, mut target, lock) = prepare(&f.scope, input).unwrap();
    fs::write(f.directory.join("README.md"), "HOST_OVERVIEW").unwrap();
    let content = format!(
        "{}\nSAVE_MARKER\nUNREQUESTED_CONTENT\n",
        "padding".repeat(6000)
    );
    fs::write(f.directory.join("flow.ts"), &content).unwrap();
    fs::write(f.directory.join("secrets.json"), "SENSITIVE_FIXTURE").unwrap();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    target.binding.profile.base_url = format!("http://{}/v1", listener.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        for (index, reply) in [
            json!({"tool":"find","query":"flow"}),
            json!({"tool":"search","query":"SAVE_MARKER"}),
            json!({"tool":"read","path":"flow.ts","start":1,"end":180}),
            json!({"tool":"read","path":"flow.ts","start":7,"end":10}),
            json!({"tool":"read","path":"flow.ts","start":2,"end":2}),
            if access == Access::Read {
                json!({"steps":["flow.ts:2"],"edits":[]})
            } else {
                json!({"steps":["flow.ts:2"],"edits":[{"path":"flow.ts","before":"SAVE_MARKER","after":"SAVED"}]})
            },
        ]
        .into_iter()
        .enumerate()
        {
            let (stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(7)))
                .unwrap();
            let mut req = BufReader::new(stream);
            let mut lines = req
                .by_ref()
                .lines()
                .map(|line| line.unwrap().to_lowercase());
            assert!(lines.next().unwrap().starts_with("post /v1/responses "));
            let len = lines
                .take_while(|h| !h.is_empty())
                .find_map(|h| {
                    h.strip_prefix("content-length: ")
                        .and_then(|v| v.parse::<usize>().ok())
                })
                .unwrap();
            // Consume the remaining headers after Content-Length.
            for line in req.by_ref().lines() {
                if line.unwrap().is_empty() {
                    break;
                }
            }
            let mut body = vec![0; len];
            req.read_exact(&mut body).unwrap();
            let request: Value = serde_json::from_slice(&body).unwrap();
            let incoming = request["input"].to_string();
            assert!(
                !incoming.contains("UNREQUESTED_CONTENT")
                    && !incoming.contains("SENSITIVE_FIXTURE")
                    && !incoming.contains("fixture-key")
            );
            if index == 0 {
                assert!(incoming.contains("HOST_OVERVIEW"));
                assert!(incoming.contains("Aye project protocol"));
                assert!(!incoming.contains("Do not call tools or access files"));
            }
            if index == 1 {
                assert!(incoming.contains("flow.ts"));
            }
            if index == 2 {
                assert!(incoming.contains("flow.ts:2"));
            }
            if index == 3 {
                assert!(incoming.contains("invalidInput"));
            }
            if index == 4 {
                assert!(incoming.contains("fileUnavailable"));
            }
            if index == 5 {
                assert!(incoming.contains("SAVE_MARKER"));
            }
            assert!(request["tools"]
                .as_array()
                .unwrap()
                .iter()
                .all(|tool| tool["name"] == "message_user"));
            let mut response = req.into_inner();
            write!(
                response,
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n"
            )
            .unwrap();
            let id = format!("turn-{index}");
            let item = json!({"type":"message","role":"assistant","id":id,"status":"completed","content":[{"type":"output_text","text":reply.to_string(),"annotations":[]} ]});
            for event in [
                json!({"type":"response.created","response":{"id":id}}),
                json!({"type":"response.output_item.done","item":item}),
                json!({"type":"response.completed","response":{"id":id,"status":"completed","output":[item]}}),
            ] {
                write!(
                    response,
                    "event: {}\ndata: {event}\n\n",
                    event["type"].as_str().unwrap()
                )
                .unwrap();
            }
        }
    });
    let (steps, edits) = tauri::async_runtime::block_on(async {
        tokio::time::timeout(
            Duration::from_secs(45),
            runner::run(|| {}, &f.client, &f.scope, &work.id, None, target, sources),
        )
        .await
    })
    .unwrap()
    .unwrap();
    server.join().unwrap();
    assert_eq!(steps, vec!["flow.ts:2"]);
    let mut task = get(&db, "guest", &work.id).unwrap();
    assert_eq!(task.activity.len(), 6);
    assert_eq!(task.activity[3].failure, Some(Failure::InvalidInput));
    assert_eq!(task.activity[4].failure, Some(Failure::FileUnavailable));
    assert_eq!(
        fs::read_to_string(f.directory.join("flow.ts")).unwrap(),
        content
    );
    if access == Access::Read {
        assert!(edits.is_empty());
        return;
    }
    task.steps = steps;
    task.edits = edits;
    await_approval(&mut task, Status::AwaitingEdit);
    save(&db, "guest", &task).unwrap();
    let done = permissions::advance(&f.scope, &f.client, &lock, task).unwrap();
    assert_eq!(done.status, Status::Completed);
    assert_eq!(
        done.check_result.as_ref().unwrap().output,
        CheckOutput::Passed
    );
    assert_eq!(
        fs::read_to_string(f.directory.join("flow.ts")).unwrap(),
        content.replace("SAVE_MARKER", "SAVED")
    );
    drop(lock);
    let next = serde_json::from_value(json!({
        "projectId":project.id,"parentId":done.id,"objective":"Explain that change","access":"develop","paths":[],"permission":"full",
        "check":{"type":"written"},"choice":{"providerId":"service","model":"fixture","version":version}
    })).unwrap();
    let (mut next, sources, _, _lock) = prepare(&f.scope, next).unwrap();
    let mut ws = files::Workspace::open(&f.directory).unwrap();
    let entries = files::index(&f.directory).unwrap();
    let (prompt, _) =
        overview::collect(&mut next, &mut ws, &entries, &sources, Some(&done)).unwrap();
    assert!(
        prompt.contains("Locate the save handler")
            && prompt.contains(r#""appliedFiles":["flow.ts"]"#)
    );
    assert!(!prompt.contains("flow.ts:2-2"));
    assert!(prompt.contains("No project tests were run by Aye"));
    fs::write(f.directory.join("flow.ts"), "external edit").unwrap();
    next.evidence.clear();
    let (prompt, _) =
        overview::collect(&mut next, &mut ws, &entries, &sources, Some(&done)).unwrap();
    assert!(!prompt.contains("Locate the save handler"));
}

#[test]
fn directory_queue_serializes_rechecks_and_never_resumes_an_orphan() {
    let f = Fixture::new();
    let (first, _, lock) = f.start(Check::Written);
    let queued = || {
        prepare(&f.scope, serde_json::from_value(json!({
        "projectId":first.project_id,"objective":"wait", "enqueue":true,"paths":["number.txt"],"check":{"type":"written"}
    })).unwrap()).unwrap()
    };
    let (second, files, _, lock2) = queued();
    let (third, _, _, lock3) = queued();
    let (fourth, _, _, lock4) = queued();
    let (last, _, _, last_lock) = queued();
    let tick = |work: &Work| queue::tick(&f.scope, &f.client, &work.id, &files).unwrap();
    assert_eq!(tick(&second), Status::Queued);
    assert_eq!(
        f.decide(&first, Decision::Cancel).unwrap().status,
        Status::Cancelled
    );
    drop(lock);
    assert_eq!(tick(&third), Status::Queued);
    assert_eq!(tick(&second), Status::Planning);
    assert_eq!(
        f.decide(&second, Decision::Cancel).unwrap().status,
        Status::Cancelled
    );
    drop(lock2);
    assert_eq!(
        f.decide(&third, Decision::Cancel).unwrap().status,
        Status::Cancelled
    );
    drop(lock3);
    fs::write(f.directory.join("number.txt"), "user changed the file").unwrap();
    assert_eq!(tick(&fourth), Status::Failed);
    drop(lock4);
    drop(last_lock);
    let db = open(&f.scope).unwrap();
    let mut stored = get(&db, "guest", &last.id).unwrap();
    recover(&f.scope, &db, &mut stored).unwrap();
    assert_eq!(stored.status, Status::Interrupted);
    assert_eq!(
        fs::read_to_string(f.directory.join("number.txt")).unwrap(),
        "user changed the file"
    );
}

#[test]
fn migrated_project_history_excludes_diffs_until_details_are_requested() {
    let f = Fixture::new();
    let (work, sources, lock) = f.start(Check::Written);
    let work = f.with_plan(work, sources, lock, proposal());
    let db = open(&f.scope).unwrap();
    db.execute_batch(
        "DROP TRIGGER agent_project_index_add;
        DROP TRIGGER agent_project_index_status;
        DROP TRIGGER agent_project_index_remove;
        DROP TABLE agent_project_index;",
    )
    .unwrap();
    db.execute(
        "UPDATE agent_project_work SET view=json_remove(view,'$.activity','$.access')",
        [],
    )
    .unwrap();
    drop(db);
    let db = open(&f.scope).unwrap();
    let list = history::page(
        &db,
        "guest",
        history::Query {
            selected: Some(work.id.clone()),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(list.sessions.len(), 1);
    assert_eq!(list.thread[0].access, Access::Selected);
    assert!(list.thread[0].edits[0].before.is_empty());
    let detail = history::page(
        &db,
        "guest",
        history::Query {
            detail: Some(work.id.clone()),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(detail.thread[0].edits[0].before, "result=0\r\n");
    assert!(history::page(
        &db,
        "other",
        history::Query {
            detail: Some(work.id),
            ..Default::default()
        }
    )
    .is_err());
}

#[test]
#[ignore = "Runs the signed local OpenCode binary against a temporary loopback model"]
fn local_opencode_project_tools() {
    opencode_scenario(Access::Develop, false);
}

#[test]
#[ignore = "Runs the signed local OpenCode binary with restricted tool sets"]
fn local_opencode_project_scopes() {
    opencode_scenario(Access::Selected, false);
    opencode_scenario(Access::Selected, true);
    opencode_scenario(Access::Read, false);
}

fn opencode_scenario(access: Access, attached: bool) {
    use std::{
        io::{BufRead, BufReader, Read, Write},
        net::TcpListener,
    };
    let f = Fixture::new();
    let db = open(&f.scope).unwrap();
    let project = super::super::remember(&db, "guest", f.directory.to_str().unwrap()).unwrap();
    let version: u64 = db
        .query_row(
            "SELECT version FROM providers WHERE owner='guest'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    fs::write(f.directory.join("README.md"), "HOST_OVERVIEW").unwrap();
    let input=serde_json::from_value(json!({"projectId":project.id,"objective":if access==Access::Read {"Explain this project"}else{"fix number"},"engine":"opencode",
        "permission":if access==Access::Read {"full"}else{"ask"},
        "choice":{"providerId":"service","version":version,"model":"fixture","effort":(access==Access::Develop).then_some("high")},"access":access,"paths":if attached{vec!["number.txt"]}else{vec![]},"check":{"type":"written"}})).unwrap();
    let (work, sources, mut target, lock) = prepare(&f.scope, input).unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    target.binding.profile.base_url = format!("http://{}/v1", listener.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        for step in (if access == Access::Develop { 0 } else { 2 })..3 {
            let (stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(10)))
                .unwrap();
            let mut request = BufReader::new(stream);
            let mut lines = request.by_ref().lines().map(|s| s.unwrap());
            assert!(lines.next().unwrap().starts_with("POST /v1/responses "));
            let headers = lines
                .take_while(|s| !s.is_empty())
                .map(|s| s.to_ascii_lowercase())
                .collect::<Vec<_>>();
            assert!(headers
                .iter()
                .any(|h| h == "authorization: bearer fixture-key"));
            let n = headers
                .iter()
                .find_map(|h| h.strip_prefix("content-length: "))
                .unwrap()
                .parse()
                .unwrap();
            let mut bytes = vec![0; n];
            request.read_exact(&mut bytes).unwrap();
            let data: Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(data["store"], false);
            assert_eq!(data["model"], "fixture");
            if access == Access::Develop {
                assert_eq!(data["reasoning"]["effort"], "high");
            } else {
                assert!(data.get("reasoning").is_none());
            }
            let names: Vec<_> = data["tools"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|t| t["name"].as_str().unwrap())
                .collect();
            assert_eq!(
                names.len(),
                match access {
                    Access::Develop => 5,
                    Access::Read => 4,
                    Access::Selected => usize::from(attached),
                }
            );
            assert_eq!(
                names.contains(&"aye_propose"),
                attached || access == Access::Develop
            );
            let body = data["input"].to_string();
            assert_eq!(body.contains("HOST_OVERVIEW"), access == Access::Read);
            assert!(
                !body.contains("fixture-key")
                    && !body.contains("aye-acp-")
                    && !body.contains("untouched user change")
            );
            if step == 1 {
                assert!(body.contains("result=0"));
            }
            if step == 2 && access == Access::Develop {
                assert!(body.contains("proposed"));
            }
            if access != Access::Develop {
                assert_eq!(body.contains("result=0"), attached);
            }
            let mut stream = request.into_inner();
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
            let mut item = if step < 2 {
                json!({"id":format!("fc_{step}"),"type":"function_call","call_id":format!("call_{step}"),
                    "name":if step==0{"aye_read"}else{"aye_propose"},"arguments":"","status":"in_progress"})
            } else {
                json!({"id":"msg_1","type":"message","role":"assistant","content":[],"status":"in_progress"})
            };
            send(json!({"type":"response.output_item.added","output_index":0,"item":item}));
            if step < 2 {
                let args = if step == 0 {
                    json!({"path":"number.txt","start":1,"end":1})
                } else {
                    json!({"edits":[{"path":"number.txt","before":"result=0","after":"result=1"}]})
                };
                item["arguments"] = json!(args.to_string());
                send(
                    json!({"type":"response.function_call_arguments.delta","output_index":0,"item_id":item["id"],"delta":item["arguments"]}),
                );
                send(
                    json!({"type":"response.function_call_arguments.done","output_index":0,"item_id":item["id"],"arguments":item["arguments"]}),
                );
            } else {
                let text = "Review **number.txt**";
                send(
                    json!({"type":"response.output_text.delta","output_index":0,"content_index":0,"item_id":item["id"],"delta":text}),
                );
                item["content"] = json!([{"type":"output_text","text":text,"annotations":[]}]);
            }
            item["status"] = json!("completed");
            send(json!({"type":"response.output_item.done","output_index":0,"item":item}));
            send(
                json!({"type":"response.completed","response":{"id":response,"created_at":0,"model":"fixture","status":"completed",
                "output":[item],"usage":{"input_tokens":10,"output_tokens":4,"total_tokens":14}}}),
            );
        }
    });
    let (steps, edits) = tauri::async_runtime::block_on(async {
        tokio::time::timeout(
            Duration::from_secs(40),
            runner::run(|| {}, &f.client, &f.scope, &work.id, None, target, sources),
        )
        .await
        .unwrap()
        .unwrap()
    });
    server.join().unwrap();
    let mut saved = get(&db, "guest", &work.id).unwrap();
    if access != Access::Develop {
        assert!(edits.is_empty());
        let events = saved
            .activity
            .iter()
            .map(|e| e.tool.as_str())
            .collect::<Vec<_>>();
        assert_eq!(
            events,
            if attached {
                vec!["attached"]
            } else if access == Access::Read {
                vec!["automatic"]
            } else {
                vec![]
            }
        );
        return;
    }
    assert_eq!(
        saved
            .activity
            .iter()
            .map(|i| i.tool.as_str())
            .collect::<Vec<_>>(),
        ["read", "propose"]
    );
    assert_eq!(steps, ["Review **number.txt**"]);
    assert_eq!(edits.len(), 1);
    assert_eq!(edits[0].after, "result=1");
    assert!(fs::read_to_string(f.directory.join("number.txt"))
        .unwrap()
        .contains("result=0"));
    saved.steps = steps;
    saved.edits = edits;
    await_approval(&mut saved, Status::AwaitingEdit);
    save(&db, "guest", &saved).unwrap();
    drop(lock);
    let saved = f.decide(&saved, Decision::Allow).unwrap();
    assert_eq!(saved.status, Status::AwaitingCheck);
    assert_eq!(
        f.decide(&saved, Decision::Allow).unwrap().status,
        Status::Completed
    );
    assert_eq!(
        fs::read_to_string(f.directory.join("number.txt")).unwrap(),
        "result=1\r\nuser edit stays\r\n"
    );
}

#[test]
fn overview_is_bounded_revalidated_and_never_grants_edit_access() {
    let f = Fixture::new();
    let (mut work, sources, _lock) = f.start(Check::Written);
    fs::create_dir_all(f.directory.join("示例/src")).unwrap();
    let path = "示例/src/main.ts";
    fs::write(f.directory.join(path), "入口\n".repeat(200)).unwrap();
    fs::write(f.directory.join("README.md"), "first\n".repeat(10000)).unwrap();
    fs::write(f.directory.join("package.json"), "x".repeat(30000)).unwrap();
    fs::write(f.directory.join("main.py"), [0, 1]).unwrap();
    fs::write(f.directory.join("secrets.json"), "SECRET_TEST").unwrap();
    let entries = files::index(&f.directory).unwrap();
    let candidates = files::candidates(&f.directory).unwrap();
    let preview = serde_json::to_value(candidates).unwrap();
    assert!(preview
        .as_array()
        .unwrap()
        .iter()
        .any(|file| file["hint"]["root"] == "示例" && file["hint"]["kind"] == "entry"));
    assert!(preview
        .as_array()
        .unwrap()
        .iter()
        .any(|file| file["path"] == "README.md"));
    let mut ws = files::Workspace::open(&f.directory).unwrap();
    work.access = Access::Develop;
    work.overview = Some(
        [
            "README.md",
            path,
            "number.txt",
            "package.json",
            "main.py",
            "secrets.json",
        ]
        .map(String::from)
        .to_vec(),
    );
    for engine in [EngineKind::Codex, EngineKind::Opencode] {
        work.engine = engine;
        work.activity.clear();
        work.evidence.clear();
        let (task, bytes) =
            overview::collect(&mut work, &mut ws, &entries, &sources, None).unwrap();
        let input: Value = serde_json::from_str(task.lines().last().unwrap()).unwrap();
        assert_eq!(input["files"].as_array().unwrap().len(), 1);
        assert_eq!(bytes, input["overview"].to_string().len());
        assert!(bytes <= 12 * 1024);
        assert_eq!(input["overview"].as_array().unwrap().len(), 2);
        assert_eq!(input["overview"][1]["end"], 120);
        assert!(
            task.contains("入口")
                && !task.contains("SECRET_TEST")
                && !task.contains("secrets.json")
        );
        assert!(work
            .activity
            .iter()
            .any(|event| event.failure == Some(Failure::Budget)));
        assert!(work
            .activity
            .iter()
            .any(|event| event.failure == Some(Failure::FileUnavailable)));
        let proposal =
            json!({"steps":["test"],"edits":[{"path":path,"before":"入口","after":"改"}]});
        assert!(validate_scoped(
            &proposal.to_string(),
            &sources,
            Access::Develop,
            Some(&[]),
            Some(&mut ws)
        )
        .is_err());
    }
}

#[test]
fn queued_overview_uses_current_content_and_thread_hints_expire_on_change() {
    let f = Fixture::new();
    let (first, _, lock) = f.start(Check::Written);
    let db = open(&f.scope).unwrap();
    let version: u64 = db
        .query_row("SELECT version FROM providers", [], |row| row.get(0))
        .unwrap();
    let input = |access: Access, overview: Value, parent: Option<&str>| {
        serde_json::from_value(json!({
        "projectId":first.project_id,"objective":"读取下当前项目","access":access,"enqueue":true,
        "overview":overview,"paths":[],"check":{"type":"written"},"parentId":parent,
        "choice":{"providerId":"service","model":"fixture","version":version}
    })).unwrap()
    };
    assert_eq!(
        prepare(
            &f.scope,
            input(Access::Selected, json!(["README.md"]), None)
        )
        .err(),
        Some(Failure::InvalidInput)
    );
    assert_eq!(
        prepare(&f.scope, input(Access::Read, json!(["../README.md"]), None)).err(),
        Some(Failure::InvalidInput)
    );
    assert_eq!(
        prepare(
            &f.scope,
            input(Access::Read, json!(vec!["README.md"; 7]), None)
        )
        .err(),
        Some(Failure::InvalidInput)
    );
    let path = f.directory.join("README.md");
    fs::write(&path, "OLD_TEXT").unwrap();
    let (queued, _, _, guard) =
        prepare(&f.scope, input(Access::Read, json!(["README.md"]), None)).unwrap();
    assert_eq!(queued.status, Status::Queued);
    fs::write(&path, "NEW_TEXT\n第二行").unwrap();
    f.decide(&first, Decision::Cancel).unwrap();
    drop(lock);
    assert_eq!(
        queue::tick(&f.scope, &f.client, &queued.id, &[]).unwrap(),
        Status::Planning
    );
    let mut work = get(&db, "guest", &queued.id).unwrap();
    let collect = |work: &mut Work, prior: Option<&Work>| {
        let mut ws = files::Workspace::open(&f.directory).unwrap();
        overview::collect(
            work,
            &mut ws,
            &files::index(&f.directory).unwrap(),
            &[],
            prior,
        )
        .unwrap()
        .0
    };
    let task = collect(&mut work, None);
    assert!(task.contains("NEW_TEXT") && !task.contains("OLD_TEXT"));
    work.steps = vec!["SUMMARY_TEST".into()];
    finish(&mut work, Status::Completed, None);
    let (view, private) = encode(&work).unwrap();
    assert!(!view.contains("NEW_TEXT") && !private.contains("NEW_TEXT"));
    save(&db, "guest", &work).unwrap();
    drop(guard);
    let prior = get(&db, "guest", &work.id).unwrap();
    let (mut next, _, _, _guard) = prepare(
        &f.scope,
        input(Access::Develop, Value::Null, Some(&work.id)),
    )
    .unwrap();
    let task = collect(&mut next, Some(&prior));
    assert!(
        task.contains("SUMMARY_TEST")
            && task.contains("README.md:1-2")
            && !task.contains("NEW_TEXT")
    );
    let (view, private) = encode(&next).unwrap();
    let mut follow = decode(&view, &private).unwrap();
    follow.evidence.clear();
    follow.activity.clear();
    finish(&mut next, Status::Completed, None);
    assert!(collect(&mut follow, Some(&next)).contains("README.md:1-2"));
    follow.evidence.clear();
    follow.activity.clear();
    fs::write(&path, "changed").unwrap();
    let task = collect(&mut follow, Some(&prior));
    assert!(!task.contains("SUMMARY_TEST") && !task.contains("README.md:1-2"));
    assert_eq!(follow.activity[0].tool, "outdated");
    finish(&mut next, Status::Cancelled, None);
    save(&db, "guest", &next).unwrap();
    clear_history(&db, "guest", &first.project_id).unwrap();
    assert!(get(&db, "guest", &prior.id).is_err());
}
#[test]
fn empty_overview_stops_before_starting_an_engine() {
    let f = Fixture::new();
    let db = open(&f.scope).unwrap();
    let project = super::super::remember(&db, "guest", f.directory.to_str().unwrap()).unwrap();
    let version: u64 = db
        .query_row("SELECT version FROM providers", [], |row| row.get(0))
        .unwrap();
    for file in ["number.txt", "notes.txt"] {
        fs::remove_file(f.directory.join(file)).unwrap();
    }
    let input=serde_json::from_value(json!({
        "projectId":project.id,"objective":"读取项目","access":"read","overview":[],"paths":[],
        "check":{"type":"written"},"choice":{"providerId":"service","model":"fixture","version":version}
    })).unwrap();
    let (work, sources, target, _lock) = prepare(&f.scope, input).unwrap();
    let result = tauri::async_runtime::block_on(runner::run(
        || {},
        &f.client,
        &f.scope,
        &work.id,
        None,
        target,
        sources,
    ));
    assert_eq!(result.err(), Some(Failure::NoCandidates));
}

#[test]
fn manifest_summary_only_keeps_known_facts_from_visible_material() {
    let f = Fixture::new();
    let (mut work, _, _lock) = f.start(Check::Written);
    let text =
        r#"{"scripts":{"dev":"PRIVATE_VALUE"},"dependencies":{"vue":"3","internal-name":"1"}}"#;
    overview::remember(
        &mut work,
        "package.json",
        "package.json:1-1".into(),
        text,
        text,
    );
    let summary = work.evidence[0].summary();
    assert_eq!(summary["facts"], json!(["vue", "script dev"]));
    assert!(!summary.to_string().contains("PRIVATE_VALUE"));
    overview::remember(
        &mut work,
        "package.json",
        "package.json:1-1".into(),
        text,
        "{",
    );
    assert_eq!(work.evidence[0].summary()["facts"], json!([]));
}

#[test]
fn full_access_automatically_reads_relevant_sources_without_a_separate_grant() {
    let f = Fixture::new();
    let db = open(&f.scope).unwrap();
    let project = super::super::remember(&db, "guest", f.directory.to_str().unwrap()).unwrap();
    let version: u64 = db
        .query_row("SELECT version FROM providers", [], |r| r.get(0))
        .unwrap();
    fs::write(f.directory.join("LoginPanel.vue"), "login flow").unwrap();
    fs::write(f.directory.join("secrets.json"), "PRIVATE_FIXTURE").unwrap();
    for (permission, access, expected) in [
        (Permission::Full, Access::Develop, true),
        (Permission::Full, Access::Read, true),
        (Permission::Full, Access::Selected, false),
        (Permission::Agent, Access::Develop, false),
        (Permission::Ask, Access::Develop, false),
    ] {
        let input=serde_json::from_value(json!({
            "projectId":project.id,"objective":"LoginPanel 的实现在哪里？","access":access,"paths":[],"permission":permission,
            "check":{"type":"written"},"choice":{"providerId":"service","model":"fixture","version":version}
        })).unwrap();
        let (mut work, sources, _, lock) = prepare(&f.scope, input).unwrap();
        assert_eq!(work.auto_read, expected);
        let entries = files::index(&f.directory).unwrap();
        let mut ws = files::Workspace::open(&f.directory).unwrap();
        let (prompt, _) = overview::collect(&mut work, &mut ws, &entries, &sources, None).unwrap();
        assert_eq!(prompt.contains("login flow"), expected);
        assert!(!prompt.contains("PRIVATE_FIXTURE"));
        assert_eq!(
            work.activity.iter().any(|event| event.tool == "automatic"),
            expected
        );
        assert!(sources.is_empty());
        f.decide(&work, Decision::Cancel).unwrap();
        drop(lock);
    }
}
