use super::{
    inspection::{directory, inspect, DirectoryBoundary},
    *,
};
use serde_json::{json, to_value};
use std::{os::windows::process::CommandExt, process::Command};
use tempfile::tempdir;

pub(super) fn git(root: &Path, args: &[&str]) {
    let output = Command::new("git")
        .args(args)
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "NUL")
        .current_dir(root)
        .creation_flags(0x0800_0000)
        .output()
        .unwrap();
    assert!(output.status.success(), "{args:?}: {:?}", output.stderr);
}

#[test]
fn reads_staged_working_and_untracked_changes_without_running_repository_filters() {
    let temp = tempdir().unwrap();
    let root = directory(temp.path()).unwrap();
    git(&root, &["init", "-q", "-b", "fixture-main"]);
    fs::write(root.join("tracked.txt"), "original\n").unwrap();
    git(&root, &["add", "tracked.txt"]);
    git(
        &root,
        &[
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.test",
            "commit",
            "-qm",
            "fixture",
        ],
    );
    assert_eq!(
        to_value(inspect(&root)).unwrap(),
        json!({"state":"changes","branch":"fixture-main","changes":[],"truncated":false})
    );

    fs::write(root.join("tracked.txt"), "staged\n").unwrap();
    git(&root, &["add", "tracked.txt"]);
    fs::write(root.join("tracked.txt"), "working copy changed\n").unwrap();
    fs::write(root.join("untracked.txt"), "local").unwrap();
    fs::write(
        root.join(".git/info/attributes"),
        "tracked.txt filter=fixture\n",
    )
    .unwrap();
    git(
        &root,
        &[
            "config",
            "filter.fixture.clean",
            "echo executed > filter-marker.txt",
        ],
    );
    let index = fs::read(root.join(".git/index")).unwrap();
    assert_eq!(
        to_value(inspect(&root)).unwrap(),
        json!({"state":"changes","branch":"fixture-main","changes":[
            {"path":"tracked.txt","staged":true,"working":true,"untracked":false},
            {"path":"untracked.txt","staged":false,"working":false,"untracked":true}
        ],"truncated":false})
    );
    assert!(!root.join("filter-marker.txt").exists());
    assert_eq!(fs::read(root.join(".git/index")).unwrap(), index);
    assert_eq!(
        fs::read_to_string(root.join("tracked.txt")).unwrap(),
        "working copy changed\n"
    );
}

#[test]
fn rejects_external_metadata_and_never_discovers_the_parent_repository() {
    let temp = tempdir().unwrap();
    let root = directory(temp.path()).unwrap();
    git(&root, &["init", "-q"]);
    let nested = root.join("nested");
    fs::create_dir(&nested).unwrap();
    assert_eq!(
        to_value(inspect(&nested)).unwrap(),
        json!({"state":"unavailable","reason":"notGit"})
    );
    fs::write(
        nested.join(".git"),
        format!("gitdir: {}\n", root.join(".git").display()),
    )
    .unwrap();
    assert_eq!(
        to_value(inspect(&nested)).unwrap(),
        json!({"state":"unavailable","reason":"boundary"})
    );
    assert_eq!(
        to_value(inspect(&root)).unwrap(),
        json!({"state":"unavailable","reason":"boundary"})
    );
    fs::remove_file(nested.join(".git")).unwrap();
    fs::write(root.join(".git/objects/info/ALTERNATES"), "external").unwrap();
    assert_eq!(
        to_value(inspect(&root)).unwrap(),
        json!({"state":"unavailable","reason":"boundary"})
    );
    assert_eq!(
        to_value(inspect(&root.join("missing"))).unwrap(),
        json!({"state":"unavailable","reason":"missing"})
    );
}

#[test]
fn ignores_repository_path_redirection_and_keeps_existing_directories_in_place() {
    let temp = tempdir().unwrap();
    let outside = tempdir().unwrap();
    let root = directory(temp.path()).unwrap();
    git(&root, &["init", "-q"]);
    fs::create_dir(root.join("source")).unwrap();
    fs::write(root.join("source/local.txt"), "local").unwrap();
    fs::write(outside.path().join("outside.txt"), "outside").unwrap();
    let excludes = outside.path().join("ignore");
    fs::write(&excludes, "source/\n").unwrap();
    let external = outside.path().to_str().unwrap();
    git(&root, &["config", "core.worktree", external]);
    git(
        &root,
        &["config", "core.excludesFile", excludes.to_str().unwrap()],
    );
    git(&root, &["config", "include.path", external]);
    let snapshot = to_value(inspect(&root)).unwrap();
    assert_eq!(snapshot["state"], "changes");
    assert_eq!(snapshot["changes"][0]["path"], "source");
    assert_eq!(snapshot["changes"].as_array().unwrap().len(), 1);

    let mut boundary = DirectoryBoundary::default();
    boundary.check_tree(&root).unwrap();
    let moved = root.join("moved");
    assert!(fs::rename(root.join("source"), &moved).is_err());
    drop(boundary);
    fs::rename(root.join("source"), &moved).unwrap();
}

#[test]
fn refuses_a_windows_directory_junction_in_the_selection_or_working_tree() {
    let temp = tempdir().unwrap();
    let outside = tempdir().unwrap();
    let root = directory(temp.path()).unwrap();
    git(&root, &["init", "-q"]);
    let link = temp.path().join("external");
    fs::create_dir(outside.path().join("child")).unwrap();
    let output = Command::new("cmd.exe")
        .args(["/d", "/c", "mklink", "/J"])
        .arg(&link)
        .arg(outside.path())
        .creation_flags(0x0800_0000)
        .output()
        .unwrap();
    assert!(output.status.success(), "{:?}", output.stderr);
    assert!(directory(&link.join("child")).is_err());
    assert_eq!(
        to_value(inspect(&root)).unwrap(),
        json!({"state":"unavailable","reason":"boundary"})
    );
    fs::remove_dir(link).unwrap();
    assert!(outside.path().join("child").is_dir());
}

#[test]
fn project_pins_survive_reopen_and_are_removed_with_the_saved_project() {
    let temp = tempdir().unwrap();
    let path = temp.path().join("agent.sqlite3");
    let mut db = open(&path).unwrap();
    let saved = remember(&db, "owner", "C:/Sample").unwrap();
    assert!(!saved.pinned);
    assert!(matches!(
        manage(&mut db, "guest", &saved.id, ProjectAction::Pin),
        Err(Error::Missing)
    ));
    manage(&mut db, "owner", &saved.id, ProjectAction::Pin).unwrap();
    drop(db);
    let mut db = open(&path).unwrap();
    assert!(project(&db, "owner", &saved.id).unwrap().pinned);
    assert!(remember(&db, "owner", "C:/Sample").unwrap().pinned);
    manage(&mut db, "owner", &saved.id, ProjectAction::Unpin).unwrap();
    assert!(!project(&db, "owner", &saved.id).unwrap().pinned);
    manage(&mut db, "owner", &saved.id, ProjectAction::Pin).unwrap();
    manage(&mut db, "owner", &saved.id, ProjectAction::Forget).unwrap();
    assert_eq!(
        db.query_row("SELECT count(*) FROM agent_project_pins", [], |row| row
            .get::<_, i64>(0))
            .unwrap(),
        0
    );
}

#[test]
fn remembers_only_current_owners_projects_and_validates_service_on_save() {
    let temp = tempdir().unwrap();
    let path = temp.path().join("agent.sqlite3");
    let mut db = open(&path).unwrap();
    db.execute(
        "INSERT INTO providers (owner,id,revision,name,base_url,model,credential_id,is_default)
         VALUES ('owner','service',1,'Service','https://example.test','model','unused',0)",
        [],
    )
    .unwrap();
    let project_one = remember(&db, "owner", "C:/Sample").unwrap();
    let other = remember(&db, "guest", "C:/Sample").unwrap();
    assert_eq!(
        remember(&db, "owner", "C:/Sample").unwrap().id,
        project_one.id
    );
    assert_ne!(other.id, project_one.id);
    assert_eq!(
        project(&db, "guest", &project_one.id).unwrap_err(),
        Error::Missing
    );
    assert!(matches!(
        manage(
            &mut db,
            "guest",
            &other.id,
            ProjectAction::SetService {
                service_id: Some("service".into())
            }
        ),
        Err(Error::ServiceUnavailable)
    ));
    manage(
        &mut db,
        "owner",
        &project_one.id,
        ProjectAction::SetService {
            service_id: Some("service".into()),
        },
    )
    .unwrap();
    drop(db);
    let mut db = open(&path).unwrap();
    assert_eq!(
        project(&db, "owner", &project_one.id)
            .unwrap()
            .service_id
            .as_deref(),
        Some("service")
    );
    db.execute("UPDATE providers SET enabled=0 WHERE id='service'", [])
        .unwrap();
    assert!(!catalog(&db, "owner").unwrap().services[0].enabled);
    assert!(matches!(
        manage(
            &mut db,
            "owner",
            &project_one.id,
            ProjectAction::SetService {
                service_id: Some("service".into())
            }
        ),
        Err(Error::ServiceUnavailable)
    ));
    assert!(
        manage(&mut db, "owner", &project_one.id, ProjectAction::Forget)
            .unwrap()
            .projects
            .is_empty()
    );
    assert_eq!(catalog(&db, "guest").unwrap().projects.len(), 1);
}

#[test]
fn new_project_engine_is_local_to_the_owner_and_survives_reopen() {
    let root = tempfile::tempdir().unwrap();
    let file = root.path().join("agent.sqlite3");
    {
        let db = open(&file).unwrap();
        assert_eq!(
            catalog(&db, "alice").unwrap().engine,
            work::EngineKind::Opencode
        );
        save_engine(&db, "alice", work::EngineKind::Codex).unwrap();
    }
    let db = open(&file).unwrap();
    assert_eq!(
        catalog(&db, "alice").unwrap().engine,
        work::EngineKind::Codex
    );
    assert_eq!(
        catalog(&db, "guest").unwrap().engine,
        work::EngineKind::Opencode
    );
    save_engine(&db, "alice", work::EngineKind::Opencode).unwrap();
    assert_eq!(
        catalog(&db, "alice").unwrap().engine,
        work::EngineKind::Opencode
    );
    assert!(serde_json::from_str::<work::EngineKind>("\"unknown\"").is_err());
}
