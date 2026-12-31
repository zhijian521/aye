use super::*;
use crate::agent::projects::work::execution::{begin, settle, settle_batch, Dispatch};

const REVIEWER: &str = "a5b6ecda-e3db-4cd5-8371-77a71bd6fe20";
const TESTER: &str = "f286fd04-5543-442c-aac6-7127c90a2662";

struct Execution {
    fixture: Fixture,
    id: String,
    lease: Value,
}

impl Execution {
    fn new(review: bool, tester: bool) -> Self {
        Self::with_check(review, tester, false)
    }

    fn with_check(review: bool, tester: bool, wasm: bool) -> Self {
        Self::with_plan(review, tester, wasm, |_| {})
    }

    fn with_plan(
        review: bool,
        tester: bool,
        wasm: bool,
        update: impl FnOnce(&mut Vec<Value>),
    ) -> Self {
        let (fixture, lease, _) = setup();
        let mut roster = library();
        roster["teams"][0]["members"].as_array_mut().unwrap().extend([
            json!({"id":REVIEWER,"name":"Reviewer","role":"reviewer","model":"code","instructions":"REVIEW_FIXTURE"}),
            json!({"id":TESTER,"name":"Tester","role":"tester","model":"fixture","instructions":"TEST_FIXTURE"}),
        ]);
        write(&fixture, &lease, 1, roster);
        let mut plan = vec![planned_step("code", &[])];
        if review {
            let mut step = planned_step("review", &["code"]);
            step["memberId"] = json!(REVIEWER);
            plan.push(step);
        }
        if tester {
            let mut step = planned_step("test", &[if review { "review" } else { "code" }]);
            step["memberId"] = json!(TESTER);
            if wasm {
                fs::write(
                    fixture.directory.join("check.wasm"),
                    crate::agent::projects::work::tests::wasm_fixture(),
                )
                .unwrap();
                step["paths"] = json!(["number.txt", "check.wasm"]);
            }
            plan.push(step);
        }
        update(&mut plan);
        let (work, _, _, _lock) = start(&fixture, input(&fixture, &lease, 2)).unwrap();
        complete_plan(
            &fixture.scope,
            &fixture.client,
            &work.id,
            Ok(reply("Lead fixture", json!(plan))),
        )
        .unwrap();
        Self {
            fixture,
            lease,
            id: work.id,
        }
    }

    fn begin(&self) -> Option<Dispatch> {
        let mut dispatches = self.dispatches();
        assert!(dispatches.len() <= 1);
        dispatches.pop()
    }

    fn dispatches(&self) -> Vec<Dispatch> {
        begin(&self.fixture.scope, &self.fixture.client, &self.id)
            .unwrap()
            .0
    }

    fn read(&self, dispatch: &Dispatch, range: &str) {
        let mut work = self.work();
        work.handoff
            .as_mut()
            .unwrap()
            .record_read(&dispatch.key, &[range.into()])
            .unwrap();
        save(&open(&self.fixture.scope).unwrap(), "guest", &work).unwrap();
    }

    fn work(&self) -> Work {
        get(&open(&self.fixture.scope).unwrap(), "guest", &self.id).unwrap()
    }

    fn content(&self) -> String {
        fs::read_to_string(self.fixture.directory.join("number.txt")).unwrap()
    }

    fn settle(&self, dispatch: &Dispatch, reply: runner::Reply) -> Result<Status> {
        settle(
            &self.fixture.scope,
            &self.fixture.client,
            &self.id,
            &dispatch.key,
            Ok(reply),
        )
    }

    fn propose(&self, from: u8, to: u8) -> Dispatch {
        let dispatch = self.begin().unwrap();
        assert_eq!(dispatch.target.binding.profile.model, "code");
        let mut workspace = files::Workspace::open(&self.fixture.directory).unwrap();
        let mut file = workspace.file("number.txt", false).unwrap();
        let (text, _) = file.text().unwrap();
        let proposal = json!({"steps":["fixture"],"edits":[{"path":"number.txt","before":format!("result={from}"),"after":format!("result={to}")}]});
        let (_, edits) = validate_scoped(
            &proposal.to_string(),
            &[Source {
                path: "number.txt".into(),
                text: text.clone(),
                identity: file.identity.clone(),
            }],
            Access::Develop,
            Some(&[("number.txt".into(), text)]),
            Some(&mut workspace),
        )
        .unwrap();
        drop(file);
        let mut response = member(json!({"summary":format!("Change {from} to {to}")}));
        response.edits = edits;
        assert_eq!(self.settle(&dispatch, response), Ok(Status::AwaitingEdit));
        assert!(self.content().starts_with(&format!("result={from}\r\n")));
        dispatch
    }

    fn allow(&self) -> Work {
        self.fixture.decide(&self.work(), Decision::Allow).unwrap()
    }

    fn review(&self, passed: bool) {
        let dispatch = self.begin().unwrap();
        assert_eq!(dispatch.target.binding.profile.model, "code");
        self.read(&dispatch, "number.txt:1-2");
        assert_eq!(
            self.settle(
                &dispatch,
                member(json!({
                    "summary":"Review evidence","passed":passed,"evidence":["number.txt:1-2"]
                }))
            ),
            Ok(Status::Planning)
        );
    }

    fn check(&self, expected: &str) -> Status {
        let dispatch = self.begin().unwrap();
        assert_eq!(dispatch.target.binding.profile.model, "fixture");
        self.settle(
            &dispatch,
            member(json!({
                "summary":"Check the actual file",
                "check":{"type":"contains","path":"number.txt","expected":expected}
            })),
        )
        .unwrap()
    }

    fn view(&self) -> Value {
        serde_json::to_value(self.work()).unwrap()["teamPlan"].clone()
    }
}

fn member(value: Value) -> runner::Reply {
    runner::Reply {
        steps: vec![value.to_string()],
        edits: vec![],
        usage: Some(handoff::Usage {
            model_requests: 1,
            tool_calls: 0,
            elapsed_ms: 150,
        }),
    }
}

fn parallel(wasm: bool) -> Execution {
    Execution::with_plan(true, true, wasm, |plan| {
        plan[2]["dependsOn"] = json!(["code"]);
    })
}

fn parallel_reply(expected: &str) -> [runner::Reply; 2] {
    let mut review = member(json!({
        "summary":"Read the implementation", "passed":true, "evidence":["number.txt:1-2"]
    }));
    let usage = review.usage.as_mut().unwrap();
    usage.model_requests = 2;
    usage.tool_calls = 1;
    let mut test = member(json!({
        "summary":"Check the implementation",
        "check":{"type":"contains","path":"number.txt","expected":expected}
    }));
    test.usage.as_mut().unwrap().elapsed_ms = 0;
    [review, test]
}

fn receive(
    execution: &Execution,
    pair: &[Dispatch; 2],
    replies: Result<[runner::Reply; 2]>,
) -> Result<Status> {
    settle_batch(
        &execution.fixture.scope,
        &execution.fixture.client,
        &execution.id,
        [&pair[0].key, &pair[1].key],
        replies,
    )
}

#[test]
fn independent_verifiers_share_the_budget_and_rerun_after_an_approved_repair() {
    let execution = parallel(false);
    execution.propose(0, 1);
    assert_eq!(execution.allow().status, Status::Planning);
    let before = usage(&execution);
    let budget = execution.work().team.unwrap().budget();
    let pair: [Dispatch; 2] = execution.dispatches().try_into().ok().unwrap();
    assert_eq!(pair[0].target.binding.profile.model, "code");
    assert_eq!(pair[1].target.binding.profile.model, "fixture");
    assert_eq!(
        pair[0].budget.model_requests + pair[1].budget.model_requests,
        budget.model_requests - before["modelRequests"].as_u64().unwrap() as usize
    );
    assert_eq!(
        pair[0].budget.tool_calls + pair[1].budget.tool_calls,
        budget.tool_calls - before["toolCalls"].as_u64().unwrap() as usize
    );
    assert_eq!(execution.view()["steps"][1]["status"], "planning");
    assert_eq!(execution.view()["steps"][2]["status"], "planning");
    assert!(execution.dispatches().is_empty());
    assert_eq!(
        execution.settle(&pair[0], member(json!({"summary":"early"}))),
        Err(Failure::Stale)
    );
    execution.read(&pair[0], "number.txt:1-2");
    assert_eq!(
        receive(&execution, &pair, Ok(parallel_reply("result=2"))),
        Ok(Status::Planning)
    );
    let after = usage(&execution);
    assert_eq!(
        after["modelRequests"].as_u64(),
        Some(before["modelRequests"].as_u64().unwrap() + 3)
    );
    assert_eq!(
        after["toolCalls"].as_u64(),
        Some(before["toolCalls"].as_u64().unwrap() + 1)
    );
    assert_eq!(
        after["elapsedMs"].as_u64(),
        Some(before["elapsedMs"].as_u64().unwrap() + 150)
    );
    assert_eq!(
        execution.view()["steps"][2]["receipts"][0][1]["check"][1]["exitCode"],
        1
    );
    assert_eq!(
        receive(&execution, &pair, Ok(parallel_reply("result=1"))),
        Err(Failure::Stale)
    );
    execution.propose(1, 2);
    assert_eq!(execution.allow().status, Status::Planning);
    let next: [Dispatch; 2] = execution.dispatches().try_into().ok().unwrap();
    assert_ne!(pair[0].key, next[0].key);
    assert_ne!(pair[1].key, next[1].key);
    execution.read(&next[0], "number.txt:1-2");
    assert_eq!(
        receive(&execution, &next, Ok(parallel_reply("result=2"))),
        Ok(Status::Planning)
    );
    assert!(execution.begin().is_none());
    assert_eq!(execution.work().status, Status::Completed);
    let report = &execution.view()["report"];
    assert_eq!(report["reviews"], json!([{"stepId":"review","attempt":2}]));
    assert_eq!(report["checks"], json!([{"stepId":"test","attempt":2}]));
}

fn usage(execution: &Execution) -> Value {
    let (_, private) = encode(&execution.work()).unwrap();
    serde_json::from_str::<Value>(&private).unwrap()["handoff"]["usage"].clone()
}

#[test]
fn rejected_batches_never_publish_partial_receipts() {
    for case in [
        "wrongReader",
        "budget",
        "cancel",
        "edit",
        "model",
        "interrupted",
    ] {
        let execution = parallel(false);
        execution.propose(0, 1);
        execution.allow();
        let pair: [Dispatch; 2] = execution.dispatches().try_into().ok().unwrap();
        let mut replies = parallel_reply("result=1");
        execution.read(&pair[usize::from(case == "wrongReader")], "number.txt:1-2");
        let expected = match case {
            "cancel" => {
                execution
                    .fixture
                    .decide(&execution.work(), Decision::Cancel)
                    .unwrap();
                Err(Failure::Stale)
            }
            "edit" => {
                fs::write(
                    execution.fixture.directory.join("number.txt"),
                    "outside edit",
                )
                .unwrap();
                Ok(Status::Paused)
            }
            "model" => {
                open(&execution.fixture.scope)
                    .unwrap()
                    .execute(r#"UPDATE providers SET models='["fixture"]'"#, [])
                    .unwrap();
                Ok(Status::Paused)
            }
            "budget" => {
                replies[1].usage.as_mut().unwrap().model_requests =
                    pair[1].budget.model_requests + 1;
                Ok(Status::Failed)
            }
            "interrupted" => Ok(Status::Interrupted),
            _ => Ok(Status::Failed),
        };
        let result = if case == "interrupted" {
            Err(Failure::Interrupted)
        } else {
            Ok(replies)
        };
        assert_eq!(receive(&execution, &pair, result), expected, "{case}");
        let view = execution.view();
        assert_eq!(view["report"]["reviews"], json!([]), "{case}");
        assert_eq!(view["report"]["checks"], json!([]), "{case}");
        assert!(view["steps"][1]["receipts"].is_null(), "{case}");
        assert!(view["steps"][2]["receipts"].is_null(), "{case}");
        assert_eq!(
            receive(&execution, &pair, Ok(parallel_reply("result=1"))),
            Err(Failure::Stale)
        );
    }
}

#[test]
fn wasm_still_waits_for_approval_after_serial_review() {
    let execution = parallel(true);
    execution.propose(0, 1);
    execution.allow();
    execution.review(true);
    let check = execution.begin().unwrap();
    assert_eq!(
        execution.settle(
            &check,
            member(json!({
                "summary": "Check with the sandbox",
                "check": {"type":"wasm","path":"number.txt","module":"check.wasm"}
            }))
        ),
        Ok(Status::AwaitingCheck)
    );
}

#[test]
fn serial_rework_repeats_review_and_test_with_new_versions() {
    let execution = Execution::new(true, true);
    let original = execution.propose(0, 1);
    assert_eq!(execution.allow().status, Status::Planning);
    execution.review(true);
    assert_eq!(execution.check("result=2"), Status::Planning);
    assert_eq!(
        execution.view()["steps"][2]["receipts"][0][1]["check"][1]["exitCode"],
        1
    );
    let repair = execution.propose(1, 2);
    assert_ne!(original.key, repair.key);
    assert_eq!(
        execution.settle(&original, member(json!({"summary":"late"}))),
        Err(Failure::Stale)
    );
    assert_eq!(execution.allow().status, Status::Planning);
    execution.review(true);
    assert_eq!(execution.check("result=2"), Status::Planning);
    assert!(execution.begin().is_none());
    assert_eq!(execution.work().status, Status::Completed);
    assert_eq!(execution.content(), "result=2\r\nuser edit stays\r\n");
    let view = execution.view();
    let (_, private) = encode(&execution.work()).unwrap();
    let state: Value = serde_json::from_str(&private).unwrap();
    assert_eq!(state["handoff"]["reworks"], 1);
    assert_eq!(state["handoff"]["steps"][2]["inputs"][0]["attempt"], 2);
    assert_eq!(state["handoff"]["usage"]["modelRequests"], 8);
    assert_eq!(
        view["steps"][2]["receipts"][1][1]["check"][1]["exitCode"],
        0
    );
    assert!(!view.to_string().contains("baselines"));
    let report = &view["report"];
    assert_eq!(report["written"], json!(["number.txt"]));
    assert_eq!(report["checks"], json!([{"stepId":"test","attempt":2}]));
    assert_eq!(report["reviews"], json!([{"stepId":"review","attempt":2}]));
    assert_eq!(report["uncovered"], json!([]));
    assert_eq!(report["unreviewed"], json!([]));
    assert_eq!(report["untested"], json!([]));
    assert!(execution.begin().is_none());
    for tail in [true, false] {
        let page = history::list(
            &execution.fixture.scope,
            history::Query {
                selected: Some(execution.id.clone()),
                tail,
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(
            serde_json::to_value(page).unwrap()["thread"][0]["teamPlan"]["report"],
            *report
        );
    }
}

#[test]
fn a_later_developer_write_replays_checks_or_reports_expired_verification() {
    for outside in [false, true] {
        let execution = Execution::with_plan(true, true, false, |plan| {
            plan.push(planned_step("follow-up", &["test"]));
        });
        execution.propose(0, 1);
        execution.allow();
        execution.review(true);
        assert_eq!(execution.check("user edit stays"), Status::Planning);
        execution.propose(1, 2);
        execution.allow();
        assert_eq!(execution.view()["steps"][1]["status"], "queued");
        assert_eq!(execution.view()["steps"][2]["status"], "queued");
        if outside {
            fs::write(
                execution.fixture.directory.join("number.txt"),
                "outside change",
            )
            .unwrap();
            assert!(execution.begin().is_none());
            assert_eq!(execution.work().status, Status::Paused);
            let view = execution.view();
            assert_eq!(view["report"]["checks"], json!([]));
            assert_eq!(view["report"]["reviews"], json!([]));
            assert_eq!(
                view["report"]["uncovered"],
                json!([{"stepId":"review","reason":"stale"},{"stepId":"test","reason":"stale"}])
            );
            assert_eq!(view["report"]["stoppedStep"], "review");
            assert_eq!(view["report"]["unreviewed"], json!(["number.txt"]));
            assert_eq!(view["report"]["untested"], json!(["number.txt"]));
        } else {
            execution.review(true);
            assert_eq!(execution.check("user edit stays"), Status::Planning);
            assert!(execution.begin().is_none());
            assert_eq!(execution.work().status, Status::Completed);
            let view = execution.view();
            assert_eq!(
                view["report"]["checks"],
                json!([{"stepId":"test","attempt":2}])
            );
            assert_eq!(view["report"]["written"], json!(["number.txt"]));
            assert_eq!(view["steps"][3]["attempt"], 1);
        }
    }
}

#[test]
fn restart_reports_confirmed_partial_writes_and_uncertain_files() {
    let execution = Execution::with_plan(true, false, false, |plan| {
        plan[0]["paths"] = json!(["number.txt", "second.txt"]);
    });
    execution.propose(0, 1);
    let mut work = execution.work();
    work.handoff.as_mut().unwrap().start_write();
    let mut workspace = files::Workspace::open(&execution.fixture.directory).unwrap();
    let mut prepared = prepare_edits(&mut workspace, &work.edits).unwrap();
    write_edits(&mut workspace, &mut work.edits, &mut prepared).unwrap();
    drop(prepared);
    let pending = Edit {
        path: "second.txt".into(),
        before: String::new(),
        after: "proposed only".into(),
        state: FileState::Pending,
        input_hash: String::new(),
        output_hash: files::digest(b"proposed only"),
        file_identity: String::new(),
        backup: None,
        recovery_text: None,
    };
    work.edits.push(pending);
    finish(&mut work, Status::Editing, None);
    let db = open(&execution.fixture.scope).unwrap();
    save(&db, "guest", &work).unwrap();
    recover(&execution.fixture.scope, &db, &mut work).unwrap();
    assert_eq!(work.status, Status::Interrupted);
    let report = execution.view()["report"].clone();
    assert_eq!(report["written"], json!(["number.txt"]));
    assert_eq!(report["unconfirmed"], json!(["second.txt"]));
    assert_eq!(report["stoppedStep"], "code");
    assert_eq!(
        report["uncovered"][1],
        json!({"stepId":"review","reason":"notRun"})
    );
    assert_eq!(report["hasTest"], false);
    assert_eq!(execution.content(), "result=1\r\nuser edit stays\r\n");
    assert!(!execution.fixture.directory.join("second.txt").exists());
}

#[test]
fn review_failure_can_return_to_the_original_developer() {
    let execution = Execution::new(true, false);
    execution.propose(0, 1);
    execution.allow();
    execution.review(false);
    execution.propose(1, 2);
    execution.allow();
    execution.review(true);
    assert!(execution.begin().is_none());
    assert_eq!(execution.work().status, Status::Completed);
    assert_eq!(
        execution.view()["steps"][1]["receipts"][0][1]["passed"],
        false
    );
}

#[test]
fn team_member_cannot_finish_after_space_switch_or_model_removal() {
    for change in ["space", "model"] {
        let execution = Execution::new(true, true);
        execution.propose(0, 1);
        execution.allow();
        let review = execution.begin().unwrap();
        assert_eq!(review.target.binding.profile.model, "code");
        let fixture = &execution.fixture;
        let db = open(&fixture.scope).unwrap();
        execution.read(&review, "number.txt:1-2");
        if change == "space" {
            let other = select(
                fixture,
                "account",
                Some(r#"["https://example.test","other"]"#),
            );
            assert_ne!(other["lease"], execution.lease);
        } else {
            // The default and lead model remain available.
            db.execute(r#"UPDATE providers SET models='["fixture"]'"#, [])
                .unwrap();
        }
        let late = || {
            member(json!({
                "summary":"Late review",
                "passed":true,
                "evidence":["number.txt:1-2"]
            }))
        };
        assert_eq!(execution.settle(&review, late()), Ok(Status::Paused));
        assert_eq!(execution.settle(&review, late()), Err(Failure::Stale));
        assert!(execution.begin().is_none());
        let view = execution.view();
        assert_eq!(view["report"]["stoppedStep"], "review");
        assert_eq!(view["report"]["reviews"], json!([]));
        assert_eq!(view["report"]["written"], json!(["number.txt"]));
        assert_eq!(view["steps"][2]["attempt"], 0);
        assert_eq!(execution.content(), "result=1\r\nuser edit stays\r\n");
    }
}

#[test]
fn rework_limit_and_unchanged_test_requirements() {
    let execution = Execution::new(false, true);
    execution.propose(0, 1);
    execution.allow();
    for value in 1..=2 {
        assert_eq!(execution.check("result=9"), Status::Planning);
        execution.propose(value, value + 1);
        execution.allow();
    }
    assert_eq!(execution.check("result=9"), Status::Failed);
    assert!(execution.begin().is_none());
    assert_eq!(execution.view()["steps"][0]["attempt"], 3);
    assert_eq!(execution.view()["steps"][1]["attempt"], 3);

    let execution = Execution::new(false, true);
    execution.propose(0, 1);
    execution.allow();
    execution.check("result=2");
    execution.propose(1, 2);
    execution.allow();
    assert_eq!(execution.check("result=3"), Status::Failed);
    assert_eq!(execution.work().failure, Some(Failure::InvalidPlan));
}

#[test]
fn recovery_keeps_current_approval_but_rejects_a_changed_baseline() {
    let execution = Execution::new(false, false);
    execution.propose(0, 1);
    let fixture = &execution.fixture;
    let db = open(&fixture.scope).unwrap();
    let mut work = execution.work();
    let approval = work.approval.clone();
    recover(&fixture.scope, &db, &mut work).unwrap();
    assert_eq!(work.status, Status::AwaitingEdit);
    assert_eq!(work.approval, approval);
    fs::write(fixture.directory.join("number.txt"), "user's newer file").unwrap();
    recover(&fixture.scope, &db, &mut work).unwrap();
    assert_eq!(work.status, Status::Paused);
    assert_eq!(work.failure, Some(Failure::Conflict));
    assert!(work.approval.is_none());
    assert_eq!(execution.content(), "user's newer file");
}

#[test]
fn recovery_reconciles_a_partially_recorded_write_without_replaying_it() {
    let execution = Execution::new(false, false);
    execution.propose(0, 1);
    let fixture = &execution.fixture;
    let db = open(&fixture.scope).unwrap();
    let mut work = execution.work();
    work.handoff.as_mut().unwrap().start_write();
    finish(&mut work, Status::Editing, None);
    work.runtime_id = "previous-runtime".into();
    save(&db, "guest", &work).unwrap();
    let observed = "result=1\r\nuser edit stays\r\n";
    fs::write(fixture.directory.join("number.txt"), observed).unwrap();
    recover(&fixture.scope, &db, &mut work).unwrap();
    assert_eq!(work.failure, Some(Failure::AppExited));
    assert_eq!(
        execution.view()["report"]["unconfirmed"],
        json!(["number.txt"])
    );
    let reconciled = fixture.decide(&work, Decision::Reconcile).unwrap();
    assert_eq!(reconciled.status, Status::Interrupted);
    assert!(reconciled.approval.is_none());
    assert_eq!(reconciled.edits[0].state, FileState::Applied);
    let receipt = serde_json::to_value(reconciled).unwrap();
    assert_eq!(
        receipt["teamPlan"]["report"]["written"],
        json!(["number.txt"])
    );
    assert_eq!(execution.content(), observed);
    assert_eq!(execution.view()["report"]["written"], json!(["number.txt"]));
    let newer = "user changed the file after recovery";
    fs::write(fixture.directory.join("number.txt"), newer).unwrap();
    let reconciled = fixture.decide(&work, Decision::Reconcile).unwrap();
    assert_eq!(reconciled.edits[0].state, FileState::Changed);
    assert_eq!(
        execution.view()["report"]["unconfirmed"],
        json!(["number.txt"])
    );
    assert_eq!(execution.content(), newer);
}

#[test]
fn recovery_retains_past_reviews_without_counting_them_as_current() {
    let execution = Execution::new(true, true);
    execution.propose(0, 1);
    execution.allow();
    execution.review(true);
    let dispatch = execution.begin().unwrap();
    let fixture = &execution.fixture;
    assert_eq!(
        settle(
            &fixture.scope,
            &fixture.client,
            &execution.id,
            &dispatch.key,
            Err(Failure::EngineExited)
        ),
        Ok(Status::Interrupted)
    );
    let work = execution.work();
    fixture.decide(&work, Decision::Reconcile).unwrap();
    let view = execution.view();
    assert_eq!(view["report"]["reviews"], json!([]));
    assert!(view["report"]["uncovered"]
        .as_array()
        .unwrap()
        .contains(&json!({"stepId":"review","reason":"stale"})));
    assert_eq!(
        view["steps"][1]["receipts"][0][1]["summary"],
        "Review evidence"
    );
    assert!(execution.begin().is_none());
}

#[test]
fn denial_cancel_revocation_and_external_edits_do_not_write() {
    for reason in [
        "deny", "cancel", "revoke", "outside", "model", "restart", "space",
    ] {
        let execution = Execution::new(false, false);
        let dispatch = execution.propose(0, 1);
        let work = execution.work();
        let fixture = &execution.fixture;
        let db = open(&fixture.scope).unwrap();
        let stored = match reason {
            "deny" => fixture.decide(&work, Decision::Deny).unwrap(),
            "cancel" => fixture.decide(&work, Decision::Cancel).unwrap(),
            "revoke" => {
                write(fixture, &execution.lease, 2, json!({"teams":[]}));
                execution.allow()
            }
            "outside" => {
                fs::write(fixture.directory.join("number.txt"), "outside change").unwrap();
                execution.allow()
            }
            "model" => {
                db.execute("UPDATE providers SET models='[]'", []).unwrap();
                execution.allow()
            }
            "restart" => {
                db.execute("UPDATE agent_project_work SET private=json_set(private,'$.runtime_id','old') WHERE id=?1", [&work.id]).unwrap();
                assert!(matches!(
                    fixture.decide(&work, Decision::Allow),
                    Err(Failure::Stale)
                ));
                let mut stored = execution.work();
                recover(&fixture.scope, &db, &mut stored).unwrap();
                assert_eq!(stored.failure, Some(Failure::AppExited));
                stored
            }
            "space" => {
                select(
                    fixture,
                    "account",
                    Some(r#"["https://example.test","other"]"#),
                );
                execution.allow()
            }
            _ => unreachable!(),
        };
        let expected = match reason {
            "deny" => Status::Denied,
            "cancel" | "revoke" => Status::Cancelled,
            "restart" => Status::Interrupted,
            _ => Status::Paused,
        };
        assert_eq!(stored.status, expected, "{reason}");
        let view = serde_json::to_value(&stored).unwrap();
        let report = &view["teamPlan"]["report"];
        assert_eq!(report["written"], json!([]), "{reason}");
        assert_eq!(report["unconfirmed"], json!([]), "{reason}");
        assert_eq!(report["stoppedStep"], "code", "{reason}");
        assert_eq!(report["hasTest"], false, "{reason}");
        assert_eq!(
            execution.content(),
            if reason == "outside" {
                "outside change"
            } else {
                "result=0\r\nuser edit stays\r\n"
            }
        );
        assert!(fixture.decide(&work, Decision::Allow).is_err());
        assert_eq!(
            execution.settle(&dispatch, member(json!({"summary":"late"}))),
            Err(Failure::Stale)
        );
    }
}

#[test]
fn wasm_check_shares_approval_and_records_the_actual_runtime_result() {
    let execution = Execution::with_check(false, true, true);
    execution.propose(0, 1);
    execution.allow();
    let dispatch = execution.begin().unwrap();
    assert_eq!(
        execution.settle(
            &dispatch,
            member(json!({
                "summary":"Run the fixture Wasm validator",
                "check":{"type":"wasm","path":"number.txt","module":"check.wasm"}
            }))
        ),
        Ok(Status::AwaitingCheck)
    );
    assert!(execution.view()["steps"][1]["receipts"].is_null());
    assert_eq!(execution.allow().status, Status::Planning);
    assert!(execution.begin().is_none());
    let result = &execution.view()["steps"][1]["receipts"][0][1]["check"][1];
    assert_eq!(result["detail"], "actual test executed");
    assert!(result["exitCode"].is_number());
}

#[test]
fn member_budget_and_late_review_citations_are_checked() {
    let execution = Execution::new(false, false);
    let dispatch = execution.begin().unwrap();
    let mut response = member(json!({"summary":"too many"}));
    response.usage.as_mut().unwrap().model_requests = 17;
    assert_eq!(execution.settle(&dispatch, response), Ok(Status::Failed));
    assert_eq!(execution.work().failure, Some(Failure::Budget));
    assert!(execution.begin().is_none());

    let execution = Execution::new(true, false);
    execution.propose(0, 1);
    execution.allow();
    let dispatch = execution.begin().unwrap();
    assert_eq!(
        execution.settle(
            &dispatch,
            member(json!({
                "summary":"Unverified claim","passed":true,"evidence":["number.txt:1-2"]
            }))
        ),
        Ok(Status::Failed)
    );
    assert_eq!(execution.work().failure, Some(Failure::Boundary));
}
