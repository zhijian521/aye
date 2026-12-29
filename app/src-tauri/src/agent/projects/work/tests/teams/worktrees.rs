use super::*;
use crate::agent::projects::{
    tests::git,
    work::execution::{begin, settle, settle_batch, Dispatch},
};

const SECOND: &str = "830ba3a8-0a90-4cea-b305-11e7571ded82";
const REVIEWER: &str = "85bc6b50-5113-4544-b8df-bf0f002b633d";
const TESTER: &str = "cd27c910-6275-4ac6-a006-31b102fcf2a8";

struct Task {
    fixture: Fixture,
    id: String,
}

impl Task {
    fn new(overlap: bool, setup_git: impl FnOnce(&Path)) -> Self {
        let (fixture, lease, _) = setup();
        setup_git(&fixture.directory);
        let mut roster = library();
        roster["teams"][0]["members"]
            .as_array_mut()
            .unwrap()
            .extend([
            json!({"id":SECOND,"name":"Second","role":"developer","model":"code","instructions":""}),
            json!({"id":REVIEWER,"name":"Reviewer","role":"reviewer","model":"fixture","instructions":""}),
            json!({"id":TESTER,"name":"Tester","role":"tester","model":"fixture","instructions":""}),
            ]);
        write(&fixture, &lease, 1, roster);
        let (work, _, _, _lock) = start(&fixture, input(&fixture, &lease, 2)).unwrap();
        let first = planned_step("first", &[]);
        let mut second = planned_step("second", &[]);
        second["memberId"] = json!(SECOND);
        if !overlap {
            second["paths"] = json!(["notes.txt"]);
        }
        let mut review = planned_step("review", &["first", "second"]);
        review["memberId"] = json!(REVIEWER);
        review["paths"] = json!(["number.txt", "notes.txt"]);
        let mut test = planned_step("test", &["review"]);
        test["memberId"] = json!(TESTER);
        complete_plan(
            &fixture.scope,
            &fixture.client,
            &work.id,
            Ok(reply(
                "Independent changes",
                json!([first, second, review, test]),
            )),
        )
        .unwrap();
        Self {
            fixture,
            id: work.id,
        }
    }

    fn begin(&self) -> Vec<Dispatch> {
        begin(&self.fixture.scope, &self.fixture.client, &self.id)
            .unwrap()
            .0
    }

    fn work(&self) -> Work {
        get(&open(&self.fixture.scope).unwrap(), "guest", &self.id).unwrap()
    }

    fn original(&self, path: &str) -> String {
        fs::read_to_string(self.fixture.directory.join(path)).unwrap()
    }

    fn stage(
        &self,
        key: &handoff::ReceiptRef,
        path: &str,
        before: &str,
        after: &str,
    ) -> runner::Reply {
        let work = self.work();
        let tree = work.handoff.as_ref().unwrap().tree(key).unwrap();
        let mut workspace = tree.workspace().unwrap();
        let mut file = workspace.file(path, false).unwrap();
        let (text, _) = file.text().unwrap();
        let identity = file.identity.clone();
        drop(file);
        let proposal =
            json!({"steps":["Edit"],"edits":[{"path":path,"before":before,"after":after}]});
        let (_, mut edits) = validate_scoped(
            &proposal.to_string(),
            &[Source {
                path: path.into(),
                text: text.clone(),
                identity,
            }],
            Access::Develop,
            Some(&[(path.into(), text)]),
            Some(&mut workspace),
        )
        .unwrap();
        tree.stage(&mut edits).unwrap();
        output("Prepared an edit", edits)
    }

    fn batch(&self, pair: &[Dispatch], replies: [runner::Reply; 2]) -> Result<Status> {
        assert_eq!(pair.len(), 2);
        settle_batch(
            &self.fixture.scope,
            &self.fixture.client,
            &self.id,
            [&pair[0].key, &pair[1].key],
            Ok(replies),
        )
    }

    fn receive(&self, dispatch: &Dispatch, reply: runner::Reply) -> Result<Status> {
        settle(
            &self.fixture.scope,
            &self.fixture.client,
            &self.id,
            &dispatch.key,
            Ok(reply),
        )
    }
}

fn output(summary: &str, edits: Vec<Edit>) -> runner::Reply {
    response(json!({"summary":summary}), edits)
}

fn response(value: Value, edits: Vec<Edit>) -> runner::Reply {
    runner::Reply {
        steps: vec![value.to_string()],
        edits,
        usage: Some(handoff::Usage {
            model_requests: 1,
            tool_calls: 0,
            elapsed_ms: 0,
        }),
    }
}

fn clean(root: &Path) {
    git(root, &["init", "--quiet"]);
    git(
        root,
        &[
            "-c",
            "core.autocrlf=false",
            "add",
            "--",
            "number.txt",
            "notes.txt",
        ],
    );
    commit(root);
}

fn commit(root: &Path) {
    git(
        root,
        &[
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "commit",
            "--quiet",
            "--no-gpg-sign",
            "-m",
            "Fixture",
        ],
    );
}

#[test]
fn approved_integration_preserves_git_and_rechecks_both_edits() {
    let task = Task::new(false, clean);
    let head = fs::read(task.fixture.directory.join(".git/HEAD")).unwrap();
    let index = fs::read(task.fixture.directory.join(".git/index")).unwrap();
    let pair = task.begin();
    assert_eq!(pair.len(), 2, "{:?}", task.work());
    let first = task.stage(&pair[0].key, "number.txt", "result=0", "result=1");
    let second = task.stage(&pair[1].key, "notes.txt", "untouched", "verified");
    let work = task.work();
    let trees = &work.handoff.as_ref().unwrap().writer_batch().unwrap().trees;
    assert_ne!(trees[0].directory, trees[1].directory);
    assert!(trees[0].directory.join(".git").is_file());
    assert!(trees[1].directory.join(".git").is_file());
    assert!(fs::read_to_string(trees[1].directory.join("number.txt"))
        .unwrap()
        .starts_with("result=0"));
    assert_eq!(task.batch(&pair, [first, second]), Ok(Status::AwaitingEdit));
    let pending = task.work();
    assert_eq!(pending.edits.len(), 2);
    assert_eq!(pending.edits[0].state, FileState::Pending);
    assert!(task.original("number.txt").starts_with("result=0"));
    assert_eq!(task.original("notes.txt"), "untouched user change");
    assert_eq!(
        serde_json::to_value(&pending).unwrap()["teamPlan"]["integrating"],
        true
    );
    let result = task.fixture.decide(&pending, Decision::Allow).unwrap();
    assert_eq!(result.status, Status::Planning, "{:?}", result.failure);
    assert!(task.original("number.txt").starts_with("result=1"));
    assert_eq!(task.original("notes.txt"), "verified user change");
    assert_eq!(
        fs::read(task.fixture.directory.join(".git/HEAD")).unwrap(),
        head
    );
    assert_eq!(
        fs::read(task.fixture.directory.join(".git/index")).unwrap(),
        index
    );
    assert!(!task.fixture.directory.join(".git/worktrees").exists());
    let sibling = trees[0]
        .directory
        .parent()
        .unwrap()
        .with_file_name("unrelated-task");
    fs::create_dir(&sibling).unwrap();
    fs::write(sibling.join("keep.txt"), "unrelated work").unwrap();
    finish_checks(&task);
    assert!(task.begin().is_empty());
    let visible = serde_json::to_value(task.work()).unwrap();
    assert_eq!(visible["status"], "completed");
    assert_eq!(
        visible["teamPlan"]["report"]["written"],
        json!(["notes.txt", "number.txt"])
    );
    assert_eq!(visible["teamPlan"]["report"]["checks"][0]["stepId"], "test");
    assert!(visible["teamPlan"].get("worktrees").is_none());
    assert!(!trees[0].directory.parent().unwrap().exists());
    assert!(task.begin().is_empty());
    assert_eq!(
        fs::read_to_string(sibling.join("keep.txt")).unwrap(),
        "unrelated work"
    );
}

fn finish_checks(task: &Task) {
    let review = task.begin().pop().unwrap();
    let mut work = task.work();
    work.handoff
        .as_mut()
        .unwrap()
        .record_read(
            &review.key,
            &["number.txt:1-2".into(), "notes.txt:1-1".into()],
        )
        .unwrap();
    save(&open(&task.fixture.scope).unwrap(), "guest", &work).unwrap();
    assert_eq!(
        task.receive(&review, response(json!({"summary":"Both reviewed","passed":true,"evidence":["number.txt:1-2","notes.txt:1-1"]}), vec![])),
        Ok(Status::Planning),
    );
    let test = task.begin().pop().unwrap();
    assert_eq!(
        task.receive(&test, response(json!({"summary":"Integrated result","check":{"type":"contains","path":"number.txt","expected":"result=1"}}), vec![])),
        Ok(Status::Planning),
    );
}

#[test]
fn conflicts_denials_and_cancellation_retain_staged_results() {
    for case in [
        "overlap",
        "external",
        "denied",
        "cancelled",
        "index",
        "stagedOutput",
        "head",
    ] {
        let task = Task::new(case == "overlap", clean);
        let pair = task.begin();
        assert_eq!(pair.len(), 2, "{case}");
        let work = task.work();
        let first = task.stage(&pair[0].key, "number.txt", "result=0", "result=1");
        let path = if case == "overlap" {
            "number.txt"
        } else {
            "notes.txt"
        };
        let (before, after) = if case == "overlap" {
            ("result=0", "result=2")
        } else {
            ("untouched", "second edit")
        };
        let second = task.stage(&pair[1].key, path, before, after);
        let trees = &work.handoff.as_ref().unwrap().writer_batch().unwrap().trees;
        let expected = match case {
            "overlap" => {
                assert_eq!(task.batch(&pair, [first, second]), Ok(Status::Paused));
                Status::Paused
            }
            "cancelled" => {
                task.fixture.decide(&task.work(), Decision::Cancel).unwrap();
                assert_eq!(task.batch(&pair, [first, second]), Err(Failure::Stale));
                Status::Cancelled
            }
            _ => {
                assert_eq!(task.batch(&pair, [first, second]), Ok(Status::AwaitingEdit));
                if case == "denied" {
                    task.fixture.decide(&task.work(), Decision::Deny).unwrap();
                    Status::Denied
                } else {
                    match case {
                        "external" => {
                            fs::write(task.fixture.directory.join("notes.txt"), "user edit")
                                .unwrap()
                        }
                        "index" => {
                            fs::write(
                                task.fixture.directory.join("user-edit.txt"),
                                "user staged this",
                            )
                            .unwrap();
                            git(&task.fixture.directory, &["add", "--", "user-edit.txt"]);
                        }
                        "stagedOutput" => {
                            fs::write(trees[1].directory.join(path), "second edit plus user data")
                                .unwrap()
                        }
                        "head" => git(
                            &task.fixture.directory,
                            &[
                                "-c",
                                "user.name=Test",
                                "-c",
                                "user.email=test@example.invalid",
                                "commit",
                                "--allow-empty",
                                "--no-gpg-sign",
                                "-qm",
                                "New baseline",
                            ],
                        ),
                        _ => unreachable!(),
                    }
                    let index = fs::read(task.fixture.directory.join(".git/index")).unwrap();
                    task.fixture.decide(&task.work(), Decision::Allow).unwrap();
                    let original = if case == "external" {
                        "user edit"
                    } else {
                        "untouched user change"
                    };
                    assert_eq!(task.original("notes.txt"), original);
                    assert_eq!(
                        fs::read(task.fixture.directory.join(".git/index")).unwrap(),
                        index
                    );
                    Status::Paused
                }
            }
        };
        assert_eq!(task.work().status, expected, "{case}");
        assert!(task.original("number.txt").starts_with("result=0"));
        assert!(fs::read_to_string(trees[0].directory.join("number.txt"))
            .unwrap()
            .starts_with("result=1"));
        assert!(fs::read_to_string(trees[1].directory.join(path))
            .unwrap()
            .contains(after));
        assert!(task.work().approval.is_none());
    }
}

#[test]
fn completed_tasks_keep_any_worktree_with_user_data_or_uncertain_ownership() {
    for case in ["extra", "modified", "stream", "replaced", "busy", "linked"] {
        let task = Task::new(false, clean);
        let pair = task.begin();
        let work = task.work();
        let trees = &work.handoff.as_ref().unwrap().writer_batch().unwrap().trees;
        let root = trees[0].directory.parent().unwrap();
        let staged = trees[0].directory.join("number.txt");
        let first = task.stage(&pair[0].key, "number.txt", "result=0", "result=1");
        let second = task.stage(&pair[1].key, "notes.txt", "untouched", "verified");
        assert_eq!(task.batch(&pair, [first, second]), Ok(Status::AwaitingEdit));
        assert_eq!(
            task.fixture
                .decide(&task.work(), Decision::Allow)
                .unwrap()
                .status,
            Status::Planning
        );
        finish_checks(&task);
        let outside = task.fixture.directory.join("external-keep.txt");
        let mut busy = None;
        let keep = match case {
            "extra" => root.join("snapshot/.git/keep-untracked"),
            "modified" => staged.clone(),
            "stream" => staged.with_file_name("number.txt:user-note"),
            "replaced" => {
                let removed = root.join("old-member");
                fs::rename(&trees[0].directory, removed).unwrap();
                fs::create_dir(&trees[0].directory).unwrap();
                staged.clone()
            }
            "busy" => {
                busy = Some(
                    OpenOptions::new()
                        .read(true)
                        .share_mode(1)
                        .open(&staged)
                        .unwrap(),
                );
                staged.clone()
            }
            "linked" => {
                fs::write(&outside, "keep user data").unwrap();
                fs::remove_file(&staged).unwrap();
                fs::hard_link(&outside, &staged).unwrap();
                staged.clone()
            }
            _ => unreachable!(),
        };
        if !matches!(case, "busy" | "linked") {
            fs::write(&keep, "keep user data").unwrap();
        }
        assert!(task.begin().is_empty());
        drop(busy);
        let visible = serde_json::to_value(task.work()).unwrap();
        assert_eq!(visible["status"], "completed", "{case}");
        assert_eq!(
            visible["teamPlan"]["worktrees"].as_array().unwrap().len(),
            2,
            "{case}"
        );
        assert!(trees[1].directory.join("notes.txt").exists(), "{case}");
        let content = fs::read_to_string(keep).unwrap();
        if case == "busy" {
            assert!(content.starts_with("result=1"));
        } else {
            assert_eq!(content, "keep user data", "{case}");
        }
        if case == "linked" {
            assert_eq!(fs::read_to_string(outside).unwrap(), "keep user data");
        }
        assert!(
            task.original("number.txt").starts_with("result=1"),
            "{case}"
        );
    }
}

#[test]
fn cancellation_after_integration_retains_the_batch_and_confirmed_writes() {
    let task = Task::new(false, clean);
    let pair = task.begin();
    let current = task.work();
    let trees = &current
        .handoff
        .as_ref()
        .unwrap()
        .writer_batch()
        .unwrap()
        .trees;
    let first = task.stage(&pair[0].key, "number.txt", "result=0", "result=1");
    let second = task.stage(&pair[1].key, "notes.txt", "untouched", "verified");
    assert_eq!(task.batch(&pair, [first, second]), Ok(Status::AwaitingEdit));
    assert_eq!(
        task.fixture
            .decide(&task.work(), Decision::Allow)
            .unwrap()
            .status,
        Status::Planning
    );
    task.fixture.decide(&task.work(), Decision::Cancel).unwrap();
    assert!(task.begin().is_empty());
    assert!(trees
        .iter()
        .all(|tree| tree.directory.join(".git").exists()));
    let view = serde_json::to_value(task.work()).unwrap();
    assert_eq!(view["status"], "cancelled");
    assert_eq!(
        view["teamPlan"]["report"]["written"],
        json!(["notes.txt", "number.txt"])
    );
    assert_eq!(view["teamPlan"]["worktrees"].as_array().unwrap().len(), 2);
}

#[test]
fn uncertain_or_non_git_projects_keep_serial_approval() {
    for case in [
        "nonGit",
        "untracked",
        "staged",
        "assumeValid",
        "inProgress",
        "ignoredInput",
    ] {
        let task = Task::new(false, |root| {
            if case == "ignoredInput" {
                git(root, &["init", "--quiet"]);
                fs::write(root.join(".git/info/exclude"), "notes.txt\n").unwrap();
                git(
                    root,
                    &["-c", "core.autocrlf=false", "add", "--", "number.txt"],
                );
                commit(root);
            } else if case != "nonGit" {
                clean(root);
            }
            match case {
                "untracked" => {
                    fs::write(root.join("user-draft.txt"), "keep my untracked draft").unwrap()
                }
                "staged" => {
                    fs::write(root.join("notes.txt"), "keep staged").unwrap();
                    git(root, &["add", "--", "notes.txt"]);
                }
                "assumeValid" => git(root, &["update-index", "--assume-unchanged", "notes.txt"]),
                "inProgress" => {
                    fs::write(
                        root.join(".git/MERGE_HEAD"),
                        fs::read_to_string(root.join(".git/HEAD")).unwrap(),
                    )
                    .unwrap();
                }
                _ => {}
            }
        });
        let dispatch = task.begin();
        assert_eq!(dispatch.len(), 1, "{case}");
        assert!(task.work().handoff.unwrap().writer_batch().is_none());
        if case == "untracked" {
            assert_eq!(task.original("user-draft.txt"), "keep my untracked draft");
        }
    }
}
