use super::*;
use crate::workspace::{test_request, workspace_file};
mod execution;
mod worktrees;

pub(super) const TEAM: &str = "a46771fa-2163-4cc1-9d10-0ea5c82f74d7";
pub(super) const DEVELOPER: &str = "f874f856-44a5-42f9-bbb6-29dd82e046ea";

fn reply(summary: &str, steps: Value) -> runner::Reply {
    runner::Reply {
        steps: vec![json!({"summary":summary,"steps":steps}).to_string()],
        edits: vec![],
        usage: Some(handoff::Usage {
            model_requests: 2,
            tool_calls: 1,
            elapsed_ms: 220,
        }),
    }
}

pub(super) fn planned_step(id: &str, dependencies: &[&str]) -> Value {
    json!({
        "id":id, "memberId":DEVELOPER, "objective":"Inspect the fixture",
        "dependsOn":dependencies, "paths":["number.txt"], "acceptance":["Explain the fixture result"]
    })
}

pub(super) fn library() -> Value {
    json!({"teams":[{
        "id":TEAM,"name":"Fixture team","members":[
            {"id":"ab53eb28-ca28-4821-84bf-f3b01988037d","name":"Lead","role":"lead","model":"","instructions":"LEAD_FIXTURE_CONTEXT"},
            {"id":"f874f856-44a5-42f9-bbb6-29dd82e046ea","name":"Developer","role":"developer","model":"code","instructions":"MEMBER_PRIVATE_CONTEXT"}
        ]
    }]})
}

pub(super) fn select(f: &Fixture, mode: &str, owner: Option<&str>) -> Value {
    test_request(
        &f.scope.storage.db.with_file_name(workspace_file()),
        &json!({"op":"select","mode":mode}),
        owner,
    )
    .unwrap()
}

pub(super) fn write(f: &Fixture, lease: &Value, version: u64, data: Value) {
    assert_eq!(
        test_request(
            &f.scope.storage.db.with_file_name(workspace_file()),
            &json!({"op":"writeObject","kind":"agentTeams","lease":lease,"version":version,"data":data}),
            None,
        ),
        Ok(json!(version + 1)),
    );
}

pub(super) fn input(f: &Fixture, lease: &Value, version: u64) -> Value {
    let db = open(&f.scope).unwrap();
    let owner = &f.scope.storage.owner;
    let saved =
        crate::agent::projects::remember(&db, owner, f.directory.to_str().unwrap()).unwrap();
    let provider_version: u64 = db
        .query_row(
            "SELECT version FROM providers WHERE owner=?1 AND id='service'",
            [owner],
            |r| r.get(0),
        )
        .unwrap();
    json!({
        "projectId":saved.id,"objective":"Review the project","access":"read","permission":"ask",
        "paths":[],"check":{"type":"written"},
        "choice":{"providerId":"service","model":"fixture","version":provider_version},
        "team":{"id":TEAM,"version":version,"lease":lease}
    })
}

#[test]
fn verified_account_uses_its_own_team_site_and_registered_project() {
    let (mut f, guest_lease, guest_request) = setup();
    let account = json!(["https://account.test", "member"]);
    let identity = account.to_string();
    let lease = select(&f, "account", Some(&identity))["lease"].clone();
    let mut account_team = library();
    account_team["teams"][0]["members"][0]["instructions"] = json!("ACCOUNT_ONLY");
    write(&f, &lease, 0, account_team);
    f.scope.account =
        Some(serde_json::from_value(json!({"origin":account[0],"userId":account[1]})).unwrap());
    f.scope.generation = f
        .client
        .confirm_test_session(account[0].as_str().unwrap(), "member");
    f.scope.storage.owner = identity;
    let owner = &f.scope.storage.owner;
    let mut db = open(&f.scope).unwrap();
    let provider = store::Provider::bind(
        owner,
        "service".into(),
        serde_json::from_value(json!({"name":"Account site","baseUrl":"https://account-model.test/v1","alias":"test","model":"fixture","models":["code"]})).unwrap(),
        "account-fixture-key",
    ).unwrap();
    store::save(&mut db, owner, provider, None, None).unwrap();
    db.execute("UPDATE providers SET is_default=1 WHERE owner=?1", [owner])
        .unwrap();
    let mut request = input(&f, &lease, 1);
    let mut wrong_project = request.clone();
    wrong_project["projectId"] = guest_request["projectId"].clone();
    assert_eq!(start(&f, wrong_project).err(), Some(Failure::Stale));
    request["team"]["lease"] = guest_lease;
    assert_eq!(start(&f, request).err(), Some(Failure::Stale));
    let (work, _, target, _lock) = start(&f, input(&f, &lease, 1)).unwrap();
    let (bound_account, generation) = target.binding.account.as_ref().unwrap();
    assert_eq!(*generation, f.scope.generation);
    assert_eq!(
        bound_account.identity(),
        f.scope.account.as_ref().unwrap().identity()
    );
    assert_eq!(
        target.binding.profile.base_url,
        "https://account-model.test/v1"
    );
    assert_ne!(
        work.project_id,
        guest_request["projectId"].as_str().unwrap()
    );
    assert!(prompt(&work, &[], None, &[])
        .unwrap()
        .contains("ACCOUNT_ONLY"));
    assert!(get(&db, "guest", &work.id).is_err());
    complete_plan(
        &f.scope,
        &f.client,
        &work.id,
        Ok(reply("Account plan", json!([]))),
    )
    .unwrap();
    assert_eq!(get(&db, owner, &work.id).unwrap().status, Status::Completed);
}

fn setup() -> (Fixture, Value, Value) {
    let f = Fixture::new();
    let lease = select(&f, "local", None)["lease"].clone();
    write(&f, &lease, 0, library());
    open(&f.scope)
        .unwrap()
        .execute("UPDATE providers SET models='[\"code\"]'", [])
        .unwrap();
    let request = input(&f, &lease, 1);
    (f, lease, request)
}

fn start(f: &Fixture, request: Value) -> Result<(Work, Vec<Source>, ChatTarget, File)> {
    prepare(
        &f.scope,
        &f.client,
        serde_json::from_value(request).unwrap(),
    )
}

#[test]
fn background_activity_deduplicates_results_and_keeps_unread_in_its_own_space() {
    use background::{acknowledge, snapshot, ResultAction};
    let (f, _, request) = setup();
    let (work, _, _, _lock) = start(&f, request).unwrap();
    let db = open(&f.scope).unwrap();
    let owner = &f.scope.storage.owner;
    complete_plan(
        &f.scope,
        &f.client,
        &work.id,
        Ok(reply("Team plan", json!([planned_step("run", &[])]))),
    )
    .unwrap();
    let view = serde_json::to_value(snapshot(&db, owner).unwrap()).unwrap();
    assert_eq!(view[0]["id"], work.id);
    assert_eq!(view[0]["steps"][0]["id"], "run");
    assert_eq!(view[0]["unread"], false);
    assert!(!view.to_string().contains("PRIVATE_CONTEXT"));
    assert!(snapshot(&db, "other-account").unwrap().is_empty());

    let mut work = get(&db, owner, &work.id).unwrap();
    finish(&mut work, Status::Completed, None);
    save(&db, owner, &work).unwrap();
    save(&db, owner, &work).unwrap();
    let reopened = open(&f.scope).unwrap();
    let view = serde_json::to_value(snapshot(&reopened, owner).unwrap()).unwrap();
    assert_eq!(view[0]["status"], "completed");
    assert_eq!(view[0]["unread"], true);
    assert_eq!(view[0]["notify"], true);
    assert_eq!(view.as_array().unwrap().len(), 1);
    assert!(!acknowledge(&db, "other-account", &work.id, ResultAction::Notify).unwrap());
    assert!(acknowledge(&db, owner, &work.id, ResultAction::Notify).unwrap());
    assert!(!acknowledge(&reopened, owner, &work.id, ResultAction::Notify).unwrap());
    assert_eq!(snapshot(&reopened, owner).unwrap().len(), 1);
    assert!(acknowledge(&reopened, owner, &work.id, ResultAction::Read).unwrap());
    assert!(!acknowledge(&db, owner, &work.id, ResultAction::Read).unwrap());
    save(&db, owner, &work).unwrap();
    assert!(snapshot(&db, owner).unwrap().is_empty());
    assert_eq!(get(&db, owner, &work.id).unwrap().status, Status::Completed);
    clear_history(&db, owner, &work.project_id).unwrap();
    let saved: usize = db
        .query_row("SELECT count(*) FROM agent_team_results", [], |r| r.get(0))
        .unwrap();
    assert_eq!(saved, 0);
}

#[test]
fn leader_and_member_bind_their_own_model_settings_and_no_personal_grants() {
    let (f, lease, _) = setup();
    let mut roster = library();
    roster["teams"][0]["members"][0]["model"] = json!("code");
    roster["teams"][0]["members"][1]["model"] = json!("");
    write(&f, &lease, 1, roster);
    let db = open(&f.scope).unwrap();
    db.execute(
        r#"UPDATE providers SET effort='low', context_window=4096,
        model_settings='{"code":{"effort":"high","contextWindow":8192}}'"#,
        [],
    )
    .unwrap();
    let mut input = input(&f, &lease, 2);
    input["choice"]["effort"] = json!("medium");
    let (work, _, lead, _lock) = start(&f, input).unwrap();
    assert_eq!(work.model, "code");
    assert_eq!(lead.binding.profile.model, work.model);
    assert_eq!(lead.binding.profile.effort.as_deref(), Some("high"));
    assert_eq!(lead.binding.context_window, Some(8192));
    let choice = work.choice.as_ref().unwrap();
    assert_eq!(choice.model, work.model);
    assert_eq!(choice.effort, lead.binding.profile.effort);
    complete_plan(
        &f.scope,
        &f.client,
        &work.id,
        Ok(reply("Plan", json!([planned_step("one", &[])]))),
    )
    .unwrap();
    let (dispatches, _) = super::super::execution::begin(&f.scope, &f.client, &work.id).unwrap();
    assert_eq!(dispatches.len(), 1);
    let member = &dispatches[0].target;
    assert_eq!(member.binding.profile.model, "fixture");
    assert_eq!(member.binding.profile.effort.as_deref(), Some("low"));
    assert_eq!(member.binding.context_window, Some(4096));
    assert_eq!(member.binding.provider_id, lead.binding.provider_id);
    assert_eq!(
        member.binding.profile.credential_id,
        lead.binding.profile.credential_id
    );
    assert_eq!(member.binding.revision, lead.binding.revision);
    for target in [&lead, member] {
        assert!(target.storage == f.scope.storage);
        assert!(target.binding.account.is_none());
        assert!(target.memory.is_none() && target.extension.is_none() && !target.images);
    }
}

#[test]
fn team_snapshot_freezes_members_models_budget_and_ignores_later_edits() {
    let (f, lease, request) = setup();
    let (work, _, target, _lock) = start(&f, request).unwrap();
    assert_eq!(work.model, "fixture");
    assert_eq!(target.binding.profile.model, "fixture");
    assert_eq!(work.access, Access::Read);
    assert!(target.extension.is_none() && target.memory.is_none());
    let mut edited = library();
    edited["teams"][0]["members"][0]["instructions"] = json!("NEW_INSTRUCTIONS");
    edited["teams"][0]["members"][0]["model"] = json!("code");
    write(&f, &lease, 1, edited);
    let db = open(&f.scope).unwrap();
    assert!(current_workspace(&db, &f.scope, &work).is_ok());
    let saved = get(&db, "guest", &work.id).unwrap();
    let message = prompt(&saved, &[], None, &[]).unwrap();
    assert!(message.contains("LEAD_FIXTURE_CONTEXT"));
    assert!(!message.contains("NEW_INSTRUCTIONS") && !message.contains("MEMBER_PRIVATE_CONTEXT"));
    let (view, private) = encode(&saved).unwrap();
    let data: Value = serde_json::from_str(&private).unwrap();
    assert_eq!(data["team"]["team"]["members"][0]["model"], "fixture");
    assert_eq!(data["team"]["team"]["members"][1]["model"], "code");
    assert_eq!(
        data["team"]["budget"],
        json!({"modelRequests":18,"toolCalls":24,"seconds":180})
    );
    assert!(!private.contains("fixture-key") && !view.contains("LEAD_FIXTURE_CONTEXT"));
    assert!(matches!(
        get(&db, "someone else", &work.id),
        Err(Failure::Stale)
    ));
    complete_plan(&f.scope, &f.client, &work.id, Ok(reply("Plan", json!([])))).unwrap();
    let saved = get(&db, "guest", &work.id).unwrap();
    assert_eq!(saved.status, Status::Completed);
    assert_eq!(saved.steps, ["Plan"]);
    let public = serde_json::to_value(&saved).unwrap();
    assert_eq!(public["teamPlan"]["steps"], json!([]));
    assert_eq!(public["teamPlan"]["report"]["hasReview"], false);
    assert_eq!(public["teamPlan"]["report"]["hasTest"], false);
}

#[test]
fn team_admission_rejects_stale_version_missing_models_and_scope_escalation() {
    let (f, lease, request) = setup();
    for (field, value) in [
        ("permission", json!("native")),
        ("access", json!("develop")),
        ("parentId", json!("old session")),
        ("overview", json!([])),
        ("check", json!({"type":"none"})),
    ] {
        let mut invalid = request.clone();
        invalid[field] = value;
        assert_eq!(start(&f, invalid).err(), Some(Failure::InvalidInput));
    }
    let mut missing = library();
    missing["teams"][0]["members"][1]["model"] = json!("missing");
    write(&f, &lease, 1, missing);
    assert_eq!(start(&f, request).err(), Some(Failure::Stale));
    assert_eq!(
        start(&f, input(&f, &lease, 2)).err(),
        Some(Failure::TeamUnavailable)
    );
}

#[test]
fn team_history_projects_public_members_and_rejects_solo_continuation() {
    let (f, lease, mut request) = setup();
    let (work, _, _, _lock) = start(&f, request.clone()).unwrap();
    let db = open(&f.scope).unwrap();
    complete_plan(&f.scope, &f.client, &work.id, Ok(reply("Plan", json!([])))).unwrap();
    let expected = json!({
        "name": "Fixture team",
        "members": [
            {"id":"ab53eb28-ca28-4821-84bf-f3b01988037d","name":"Lead","role":"lead","model":"fixture"},
            {"id":"f874f856-44a5-42f9-bbb6-29dd82e046ea","name":"Developer","role":"developer","model":"code"}
        ]
    });
    assert_eq!(serde_json::to_value(&work).unwrap()["team"], expected);
    for legacy in [false, true] {
        if legacy {
            db.execute(
                "UPDATE agent_project_work SET view=json_remove(view,'$.team') WHERE id=?1",
                [&work.id],
            )
            .unwrap();
        }
        for query in [
            json!({"selected":work.id,"tail":true}),
            json!({"detail":work.id}),
        ] {
            let page = history::page(&db, "guest", serde_json::from_value(query).unwrap()).unwrap();
            let receipt = serde_json::to_value(&page.thread[0]).unwrap();
            assert_eq!(receipt["team"], expected);
            let body = receipt.to_string();
            for secret in [
                "LEAD_FIXTURE_CONTEXT",
                "MEMBER_PRIVATE_CONTEXT",
                "fixture-key",
                lease.as_str().unwrap(),
            ] {
                assert!(!body.contains(secret));
            }
        }
    }
    request.as_object_mut().unwrap().remove("team");
    request["parentId"] = json!(work.id);
    assert_eq!(start(&f, request).err(), Some(Failure::Stale));
}

#[test]
fn team_disabling_and_reenabling_revokes_inflight_and_queued_tasks() {
    let (f, lease, request) = setup();
    let (work, _, _, _lock) = start(&f, request.clone()).unwrap();
    let mut queued = request;
    queued["enqueue"] = json!(true);
    let (queued, files, _, _queue_lock) = start(&f, queued).unwrap();
    let mut disabled = library();
    disabled["teams"][0]["enabled"] = json!(false);
    write(&f, &lease, 1, disabled);
    assert_eq!(
        start(&f, input(&f, &lease, 2)).err(),
        Some(Failure::TeamRevoked)
    );
    write(&f, &lease, 2, library());
    assert_eq!(
        queue::tick(&f.scope, &f.client, &queued.id, &files).unwrap(),
        Status::Cancelled
    );
    complete_plan(
        &f.scope,
        &f.client,
        &work.id,
        Ok(reply("Late", json!([planned_step("late", &[])]))),
    )
    .unwrap();
    let db = open(&f.scope).unwrap();
    for task in [&work, &queued] {
        let saved = get(&db, "guest", &task.id).unwrap();
        assert_eq!(saved.status, Status::Cancelled);
        assert_eq!(saved.failure, Some(Failure::TeamRevoked));
        assert!(saved.steps.is_empty());
        assert!(saved.handoff.is_none());
        assert!(saved.team.is_some());
    }
    assert!(start(&f, input(&f, &lease, 3)).is_ok());
}

#[test]
fn team_late_results_are_rejected_after_scope_route_or_project_changes() {
    for change in [
        "space",
        "session",
        "site",
        "model",
        "key",
        "project",
        "cancel",
        "delete team",
    ] {
        let (f, lease, request) = setup();
        let (work, _, _, _lock) = start(&f, request.clone()).unwrap();
        let db = open(&f.scope).unwrap();
        match change {
            "space" => {
                let account = select(&f, "account", Some(r#"["https://example.test","user"]"#));
                write(&f, &account["lease"], 0, library());
                let mut wrong_owner = request.clone();
                wrong_owner["team"]["lease"] = account["lease"].clone();
                assert_eq!(start(&f, wrong_owner).err(), Some(Failure::TeamUnavailable));
                let local = select(&f, "local", None);
                assert_ne!(local["lease"], lease);
            }
            "session" => f.client.invalidate_test_session(),
            "site" => {
                db.execute("UPDATE providers SET base_url='https://other.test/v1'", [])
                    .unwrap();
            }
            "model" => {
                db.execute("UPDATE providers SET models='[]'", []).unwrap();
            }
            "key" => {
                db.execute("UPDATE credentials SET enabled=0", []).unwrap();
            }
            "project" => {
                db.execute("DELETE FROM agent_projects", []).unwrap();
            }
            "delete team" => write(&f, &lease, 1, json!({"teams":[]})),
            "cancel" => {
                assert_eq!(
                    f.decide(&work, Decision::Cancel).unwrap().status,
                    Status::Cancelled
                );
            }
            _ => unreachable!(),
        }
        complete_plan(
            &f.scope,
            &f.client,
            &work.id,
            Ok(reply("Late", json!([planned_step("late", &[])]))),
        )
        .unwrap();
        let saved = get(&db, "guest", &work.id).unwrap();
        let status = if matches!(change, "cancel" | "delete team") {
            Status::Cancelled
        } else {
            Status::Paused
        };
        assert_eq!(saved.status, status, "{change}");
        assert!(saved.steps.is_empty(), "{change}");
        assert!(saved.handoff.is_none(), "{change}");
        assert!(saved.team.is_some(), "{change}");
    }
}

#[test]
fn plan_handoff_orders_steps_persists_baselines_and_ignores_duplicate_completion() {
    let (f, _, request) = setup();
    let (work, _, _, _lock) = start(&f, request).unwrap();
    let db = open(&f.scope).unwrap();
    let original = fs::read(f.directory.join("number.txt")).unwrap();
    let mut first = planned_step("first", &[]);
    first["paths"] = json!(["number.txt", "new-note.md"]);
    let plan = json!([planned_step("second", &["first"]), first]);
    let mut output = reply("Plan summary", plan);
    output.steps[0] = format!("```json\n{}\n```", output.steps[0]);
    complete_plan(&f.scope, &f.client, &work.id, Ok(output)).unwrap();
    let saved = get(&db, "guest", &work.id).unwrap();
    assert_eq!(saved.status, Status::Planning);
    assert_eq!(saved.steps, ["Plan summary"]);
    assert!(saved.edits.is_empty());
    let (view, private) = encode(&saved).unwrap();
    let data: Value = serde_json::from_str(&private).unwrap();
    let steps = data["handoff"]["steps"].as_array().unwrap();
    assert_eq!(steps[0]["proposal"]["id"], "first");
    assert_eq!(steps[1]["proposal"]["id"], "second");
    assert_eq!(steps[1]["proposal"]["dependsOn"], json!(["first"]));
    assert_eq!(steps[0]["baselines"][0]["digest"], files::digest(&original));
    assert_eq!(steps[0]["baselines"][1]["state"], "absent");
    assert_eq!(steps[0]["inputs"], json!([]));
    assert_eq!(steps[0]["attempt"], 0);
    assert!(steps[0]["receipt"].is_null());
    assert_eq!(data["handoff"]["usage"]["modelRequests"], 2);
    assert!(!view.contains("baselines") && !view.contains("elapsedMs"));
    assert_eq!(fs::read(f.directory.join("number.txt")).unwrap(), original);
    assert!(!f.directory.join("new-note.md").exists());
    let history = history::page(
        &db,
        "guest",
        serde_json::from_value(json!({"selected": work.id})).unwrap(),
    )
    .unwrap();
    assert_eq!(
        serde_json::to_value(&history.thread[0]).unwrap()["teamPlan"]["steps"][0]["id"],
        "first"
    );
    complete_plan(
        &f.scope,
        &f.client,
        &work.id,
        Ok(reply("Late repeat", json!([]))),
    )
    .unwrap();
    assert_eq!(
        encode(&get(&db, "guest", &work.id).unwrap()).unwrap(),
        (view, private)
    );
}

#[test]
fn plan_handoff_rejects_untrusted_steps_scope_and_excess_budget() {
    let (f, _, request) = setup();
    let (work, _, _, _lock) = start(&f, request).unwrap();
    let team = work.team.as_ref().unwrap();
    let mut workspace = files::Workspace::open(Path::new(&work.directory)).unwrap();
    let valid = planned_step("one", &[]);
    for (field, value) in [
        ("memberId", json!(Uuid::new_v4())),
        (
            "memberId",
            library()["teams"][0]["members"][0]["id"].clone(),
        ),
        ("dependsOn", json!(["other"])),
        ("dependsOn", json!(["one"])),
        ("paths", json!(["../outside.txt"])),
        ("paths", json!(["C:/outside.txt"])),
        ("paths", json!(["node_modules/cache.js"])),
        ("paths", json!([".env"])),
        ("paths", json!(["missing-parent/new.md"])),
        ("acceptance", json!([])),
        ("command", json!("echo fixture")),
    ] {
        let mut bad = valid.clone();
        bad[field] = value;
        let bad = reply("Invalid", json!([bad]));
        assert!(
            matches!(
                handoff::validate(team, &bad.steps[0], bad.usage.unwrap(), &mut workspace),
                Err(Failure::InvalidPlan)
            ),
            "{field}"
        );
    }
    for invalid in [
        json!([valid.clone(), planned_step("one", &[])]),
        json!([planned_step("one", &["two"]), planned_step("two", &["one"])]),
        json!([
            planned_step("one", &["two", "two"]),
            planned_step("two", &[])
        ]),
    ] {
        let bad = reply("Invalid", invalid);
        assert!(matches!(
            handoff::validate(team, &bad.steps[0], bad.usage.unwrap(), &mut workspace),
            Err(Failure::InvalidPlan)
        ));
    }
    let mut exhausted = reply("Over budget", json!([valid]));
    exhausted.usage.as_mut().unwrap().model_requests = team.budget().model_requests;
    complete_plan(&f.scope, &f.client, &work.id, Ok(exhausted)).unwrap();
    let saved = get(&open(&f.scope).unwrap(), "guest", &work.id).unwrap();
    assert_eq!(saved.status, Status::Failed);
    assert_eq!(saved.failure, Some(Failure::Budget));
    assert!(saved.steps.is_empty() && saved.handoff.is_none());
}
