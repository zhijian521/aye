use super::*;
use crate::workspace::{test_request, workspace_file};

pub(super) const TEAM: &str = "a46771fa-2163-4cc1-9d10-0ea5c82f74d7";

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
        Ok((vec!["Account plan".into()], vec![])),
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
    complete_plan(
        &f.scope,
        &f.client,
        &work.id,
        Ok((vec!["Plan".into()], vec![])),
    )
    .unwrap();
    let saved = get(&db, "guest", &work.id).unwrap();
    assert_eq!(saved.status, Status::Completed);
    assert_eq!(saved.steps, ["Plan"]);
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
        Ok((vec!["Late".into()], vec![])),
    )
    .unwrap();
    let db = open(&f.scope).unwrap();
    for task in [&work, &queued] {
        let saved = get(&db, "guest", &task.id).unwrap();
        assert_eq!(saved.status, Status::Cancelled);
        assert_eq!(saved.failure, Some(Failure::TeamRevoked));
        assert!(saved.steps.is_empty());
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
            Ok((vec!["Late".into()], vec![])),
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
        assert!(saved.team.is_some(), "{change}");
    }
}
