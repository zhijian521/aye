use super::{project, Error, Scope};
use crate::{
    account::AccountHttp,
    agent::provider::{store::load_for_project, Binding, ChatProfile, ChatTarget},
};
use futures_util::future::{select, Either};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs::{self, File, OpenOptions},
    os::windows::fs::OpenOptionsExt,
    path::Path,
    sync::OnceLock,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager, State};
use uuid::Uuid;

pub(crate) mod background;
mod edits;
mod execution;
mod files;
pub(super) fn directory_identity(path: &Path) -> Result<String> {
    Ok(files::Workspace::open(path)?.identity)
}
mod handoff;
mod history;
mod overview;
mod permissions;
mod plan;
mod queue;
mod runner;
mod store;
mod team;
use edits::*;
use permissions::{Permission, ProjectChoice};
use plan::*;
pub(in crate::agent) use runner::server_chat;
use runner::{Access, Activity};
use store::*;
pub mod sandbox;
#[cfg(test)]
mod tests;
mod verify;
mod worktrees;

type Result<T> = std::result::Result<T, Failure>;
const APPROVAL_SECONDS: u64 = 600;
const MAX_PLAN_SECONDS: u64 = 180;

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Failure {
    InvalidInput,
    Storage,
    Stale,
    Busy,
    Boundary,
    FileUnavailable,
    NoCandidates,
    ServiceUnavailable,
    InvalidPlan,
    Conflict,
    WriteFailed,
    Engine,
    EngineExited,
    AppExited,
    Interrupted,
    TimedOut,
    Budget,
    NativeSession,
    NativeProvider,
    TeamRevoked,
    TeamUnavailable,
}

impl From<rusqlite::Error> for Failure {
    fn from(_: rusqlite::Error) -> Self {
        Self::Storage
    }
}

impl From<Error> for Failure {
    fn from(error: Error) -> Self {
        match error {
            Error::Stale | Error::Missing | Error::SignInRequired => Self::Stale,
            _ => Self::Storage,
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkInput {
    team: Option<team::Selection>,
    extension: Option<super::extensions::Grant>,
    memory: Option<super::memory::Grant>,
    pub project_id: String,
    pub objective: String,
    #[serde(default)]
    enqueue: bool,
    #[serde(default)]
    access: Access,
    #[serde(default)]
    permission: Permission,
    choice: Option<ProjectChoice>,
    parent_id: Option<String>,
    overview: Option<Vec<String>>,
    pub paths: Vec<String>,
    pub check: Check,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Check {
    None,
    Written,
    Json { path: String },
    Contains { path: String, expected: String },
    Wasm { path: String, module: String },
}

impl Check {
    fn validate(&mut self, paths: &[String]) -> Result<()> {
        let path = match self {
            Self::None | Self::Written => return Ok(()),
            Self::Json { path } => path,
            Self::Wasm { path, module } => {
                *module = files::paths(vec![module.clone()])?
                    .pop()
                    .ok_or(Failure::InvalidInput)?;
                if !module.to_ascii_lowercase().ends_with(".wasm") {
                    return Err(Failure::InvalidInput);
                }
                path
            }
            Self::Contains { path, expected } => {
                if expected.is_empty() || expected.len() > 2048 || expected.contains('\0') {
                    return Err(Failure::InvalidInput);
                }
                path
            }
        };
        *path = files::paths(vec![path.clone()])?
            .pop()
            .ok_or(Failure::InvalidInput)?;
        if !paths.contains(path) {
            return Err(Failure::InvalidInput);
        }
        Ok(())
    }
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Work {
    #[serde(skip)]
    team: Option<team::Snapshot>,
    #[serde(rename = "team", skip_serializing_if = "Option::is_none")]
    team_view: Option<team::View>,
    #[serde(skip)]
    handoff: Option<handoff::Plan>,
    #[serde(rename = "teamPlan", skip_serializing_if = "Option::is_none")]
    handoff_view: Option<handoff::View>,
    id: String,
    project_id: String,
    directory: String,
    objective: String,
    #[serde(default)]
    access: Access,
    #[serde(default)]
    activity: Vec<Activity>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    native_items: Vec<runner::NativeItem>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    native_progress: Option<runner::NativeProgress>,
    #[serde(skip)]
    native_thread: Option<String>,
    #[serde(skip)]
    native_version: Option<String>,
    #[serde(skip)]
    native_home: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    overview: Option<Vec<String>>,
    #[serde(default)]
    auto_read: bool,
    #[serde(skip)]
    evidence: Vec<overview::Evidence>,
    #[serde(default)]
    permission: Permission,
    #[serde(skip_serializing_if = "Option::is_none")]
    choice: Option<ProjectChoice>,
    #[serde(skip_serializing_if = "Option::is_none")]
    parent_id: Option<String>,
    paths: Vec<String>,
    service: String,
    model: String,
    status: Status,
    steps: Vec<String>,
    edits: Vec<Edit>,
    check: Check,
    check_result: Option<CheckResult>,
    approval: Option<String>,
    expires: u64,
    failure: Option<Failure>,
    #[serde(skip)]
    binding: String,
    #[serde(skip)]
    generation: u64,
    #[serde(skip)]
    root_identity: String,
    #[serde(skip)]
    runtime_id: String,
    #[serde(skip)]
    module_hash: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Status {
    Queued,
    Planning,
    AwaitingEdit,
    Editing,
    AwaitingCheck,
    Checking,
    PlanReady,
    Completed,
    Denied,
    Cancelled,
    TimedOut,
    Interrupted,
    Failed,
    Paused,
}

fn runtime() -> Uuid {
    static RUNTIME: OnceLock<Uuid> = OnceLock::new();
    *RUNTIME.get_or_init(Uuid::new_v4)
}

impl Status {
    fn slot(self) -> i32 {
        if self == Self::Queued {
            2
        } else {
            i32::from(self.live())
        }
    }

    fn live(self) -> bool {
        matches!(
            self,
            Self::Queued
                | Self::Planning
                | Self::AwaitingEdit
                | Self::Editing
                | Self::AwaitingCheck
                | Self::Checking
        )
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Edit {
    path: String,
    before: String,
    after: String,
    state: FileState,
    #[serde(skip)]
    input_hash: String,
    #[serde(skip)]
    output_hash: String,
    #[serde(skip)]
    file_identity: String,
    #[serde(skip)]
    backup: Option<String>,
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    recovery_text: Option<String>,
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum FileState {
    Pending,
    Applied,
    Original,
    Changed,
    Unavailable,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CheckResult {
    exit_code: i32,
    output: CheckOutput,
    detail: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum CheckOutput {
    Passed,
    Changed,
    TextMissing,
    InvalidJson,
    InvalidModule,
    TestFailed,
    FileUnavailable,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Proposal {
    steps: Vec<String>,
    edits: Vec<ProposedEdit>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ProposedEdit {
    path: String,
    before: String,
    after: String,
}

#[derive(Serialize)]
struct Source {
    path: String,
    text: String,
    #[serde(skip)]
    identity: String,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Decision {
    Allow,
    Deny,
    Cancel,
    Reconcile,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

struct PreparedEdit {
    file: Option<files::ProjectFile>,
    before: String,
    after: String,
}

#[tauri::command]
pub async fn list_agent_project_files(
    app: AppHandle,
    client: State<'_, AccountHttp>,
    account: Option<crate::agent::provider::Account>,
    project_id: String,
) -> Result<Vec<files::Candidate>> {
    let scope = Scope::new(&app, account, &client)?;
    let saved = project(&scope.db()?, &scope.storage.owner, &project_id)?;
    let path = saved.path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || files::candidates(Path::new(&path)))
        .await
        .map_err(|_| Failure::Storage)??;
    scope.check(&client)?;
    if project(&scope.db()?, &scope.storage.owner, &project_id)?.path != saved.path {
        return Err(Failure::Stale);
    }
    Ok(result)
}

#[tauri::command]
pub async fn start_agent_project_work(
    app: AppHandle,
    client: State<'_, AccountHttp>,
    account: Option<crate::agent::provider::Account>,
    input: WorkInput,
) -> Result<Work> {
    let scope = Scope::new(&app, account, &client)?;
    let handle = app.clone();
    let (scope, work, files, target, lock) = tauri::async_runtime::spawn_blocking(move || {
        let (work, files, target, lock) = prepare(&scope, &handle.state::<AccountHttp>(), input)?;
        Ok::<_, Failure>((scope, work, files, target, lock))
    })
    .await
    .map_err(|_| Failure::Storage)??;
    let id = work.id.clone();
    let team_task = work.team.is_some();
    let current = if team_task {
        // Let the worker settle the saved row even when the session changed after insertion.
        scope.check(&client).map_err(|_| Failure::TeamUnavailable)
    } else {
        scope.check(&client)?;
        Ok(())
    };
    let queued = work.status == Status::Queued;
    if team_task && current.is_ok() {
        let _ = app.emit_to("main", "agent-project-work-changed", ());
    }
    tauri::async_runtime::spawn(async move {
        if queued {
            loop {
                match queue::tick(&scope, &app.state::<AccountHttp>(), &id, &files) {
                    Ok(Status::Queued) => tokio::time::sleep(Duration::from_millis(900)).await,
                    Ok(Status::Planning) => break,
                    _ => {
                        let _ = app.emit_to("main", "agent-project-work-changed", ());
                        return;
                    }
                }
            }
            let _ = app.emit_to("main", "agent-project-work-changed", ());
        }
        let result = plan_in_background(&app, &scope, &id, target, files).await;
        if result.is_ok() && team_task {
            execution::run(&app, &scope, &id, &lock).await;
        } else if result.is_ok() {
            let app = app.clone();
            let _ = tauri::async_runtime::spawn_blocking(move || {
                let client = app.state::<AccountHttp>();
                permissions::advance(
                    &scope,
                    &client,
                    &lock,
                    get(&open(&scope)?, &scope.storage.owner, &id)?,
                )
            })
            .await;
        }
        let _ = app.emit_to("main", "agent-project-work-changed", ());
    });
    current?;
    Ok(work)
}

async fn plan_in_background(
    app: &AppHandle,
    scope: &Scope,
    id: &str,
    target: ChatTarget,
    files: Vec<Source>,
) -> Result<()> {
    let owner = &scope.storage.owner;
    let client = app.state::<AccountHttp>();
    let notify = || {
        let _ = app.emit_to("main", "agent-project-work-changed", ());
    };
    #[cfg(not(feature = "agent-desktop-acceptance"))]
    let model = runner::run(notify, &client, scope, id, target, files, None);
    #[cfg(feature = "agent-desktop-acceptance")]
    let fixture = app.state::<crate::agent::desktop_acceptance::Fixture>();
    #[cfg(feature = "agent-desktop-acceptance")]
    let model = runner::run_fixture(notify, &client, scope, id, target, files, None, &fixture);
    tokio::pin!(model);
    let initial = get(&open(scope)?, owner, id)?;
    let seconds = initial
        .team
        .as_ref()
        .map(|team| team.budget().seconds)
        .unwrap_or_else(|| {
            if initial.permission == Permission::Native {
                30 * 60
            } else {
                MAX_PLAN_SECONDS
            }
        });
    let started = Instant::now();
    let deadline = started + Duration::from_secs(seconds);
    let mut reply = loop {
        if Instant::now() >= deadline {
            break Err(Failure::TimedOut);
        }
        if scope.check(&client).is_err() {
            break Err(team::route_error(&initial, Failure::Stale));
        }
        let db = open(scope)?;
        let work = get(&db, owner, id)?;
        if work.status != Status::Planning {
            return Ok(());
        }
        if let Err(error) = current_workspace(&db, scope, &work) {
            break Err(error);
        }
        drop(db);
        if let Either::Left((response, _)) = select(
            &mut model,
            Box::pin(tokio::time::sleep(Duration::from_millis(600))),
        )
        .await
        {
            break response;
        }
    };
    if let Ok(reply) = &mut reply {
        if let Some(usage) = &mut reply.usage {
            usage.elapsed_ms = started.elapsed().as_millis().try_into().unwrap_or(u64::MAX);
        }
    }
    complete_plan(scope, &client, id, reply)
}

fn complete_plan(
    scope: &Scope,
    client: &AccountHttp,
    id: &str,
    reply: Result<runner::Reply>,
) -> Result<()> {
    let owner = &scope.storage.owner;
    let mut db = open(scope)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let mut work = get(&tx, owner, id)?;
    if work.status != Status::Planning || work.handoff.is_some() {
        return Ok(());
    }
    if work.team.is_some() {
        // Hold both the verified session and the workspace read lease through a successful receipt.
        let mut tx = Some(tx);
        match scope.while_current(client, || -> Result<()> {
            let tx = tx.take().ok_or(Failure::Storage)?;
            let (_hold, mut workspace) = match hold_team(scope, &work).and_then(|hold| {
                let workspace = workspace_after_team_check(&tx, scope, &work)?;
                Ok((hold, workspace))
            }) {
                Ok(hold) => hold,
                Err(error) => {
                    team::failure(&mut work, error);
                    save(&tx, owner, &work)?;
                    tx.commit()?;
                    return Ok(());
                }
            };
            let plan = reply.and_then(|reply| {
                if !reply.edits.is_empty() {
                    return Err(Failure::Boundary);
                }
                handoff::validate(
                    work.team.as_ref().ok_or(Failure::Storage)?,
                    reply.steps.last().ok_or(Failure::InvalidPlan)?,
                    reply.usage.ok_or(Failure::InvalidPlan)?,
                    &mut workspace,
                )
            });
            match plan {
                Ok((summary, plan)) => {
                    work.steps = vec![summary];
                    let status = if plan.is_empty() {
                        Status::Completed
                    } else {
                        Status::Planning
                    };
                    work.handoff = Some(plan);
                    finish(&mut work, status, None);
                }
                Err(error) => team::failure(&mut work, error),
            }
            save(&tx, owner, &work)?;
            tx.commit()?;
            Ok(())
        }) {
            Ok(result) => return result,
            Err(_) => {
                let tx = tx.take().ok_or(Failure::Storage)?;
                team::failure(&mut work, Failure::TeamUnavailable);
                save(&tx, owner, &work)?;
                tx.commit()?;
                return Ok(());
            }
        }
    }
    match reply.and_then(|reply| {
        scope.check(client)?;
        current_workspace(&tx, scope, &work)?;
        Ok(reply)
    }) {
        Ok(reply) => {
            work.steps = reply.steps;
            work.edits = reply.edits;
            if !work.edits.is_empty() {
                await_approval(&mut work, Status::AwaitingEdit);
            } else if !matches!(work.check, Check::None | Check::Written) {
                await_approval(&mut work, Status::AwaitingCheck);
            } else {
                finish(&mut work, Status::Completed, None);
            }
        }
        Err(error @ (Failure::EngineExited | Failure::Interrupted)) => {
            finish(&mut work, Status::Interrupted, Some(error));
        }
        Err(Failure::TimedOut) => finish(&mut work, Status::TimedOut, None),
        Err(error) => finish(&mut work, Status::Failed, Some(error)),
    }
    save(&tx, owner, &work)?;
    tx.commit()?;
    Ok(())
}

#[tauri::command]
pub async fn list_agent_project_work(
    app: AppHandle,
    client: State<'_, AccountHttp>,
    account: Option<crate::agent::provider::Account>,
    query: Option<history::Query>,
) -> Result<history::Page> {
    let scope = Scope::new(&app, account, &client)?;
    let (scope, page) = tauri::async_runtime::spawn_blocking(move || {
        let page = history::list(&scope, query.unwrap_or_default())?;
        Ok::<_, Failure>((scope, page))
    })
    .await
    .map_err(|_| Failure::Storage)??;
    scope.check(&client)?;
    Ok(page)
}

fn clear_history(db: &Connection, owner: &str, project_id: &str) -> Result<()> {
    let active: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM agent_project_work WHERE owner=?1 AND project=?2 AND active<>0)",
        params![owner, project_id],
        |row| row.get(0),
    )?;
    if active {
        return Err(Failure::Busy);
    }
    db.execute(
        "DELETE FROM agent_project_work WHERE owner=?1 AND project=?2 AND active=0",
        params![owner, project_id],
    )?;
    Ok(())
}

#[tauri::command]
pub fn clear_agent_project_work(
    app: AppHandle,
    client: State<'_, AccountHttp>,
    account: Option<crate::agent::provider::Account>,
    project_id: String,
) -> Result<()> {
    let scope = Scope::new(&app, account, &client)?;
    let mut db = open(&scope)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    scope.check(&client)?;
    let homes = {
        let mut statement = tx.prepare("SELECT DISTINCT private->>'native_home' FROM agent_project_work WHERE owner=?1 AND project=?2 AND private->>'native_home' IS NOT NULL")?;
        let rows = statement.query_map(params![scope.storage.owner, project_id], |row| {
            row.get::<_, String>(0)
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    clear_history(&tx, &scope.storage.owner, &project_id)?;
    tx.commit()?;
    let _ = app.emit_to("main", "agent-project-work-changed", ());
    for home in homes {
        let id = Uuid::parse_str(&home).map_err(|_| Failure::Storage)?;
        let path = scope
            .storage
            .db
            .with_file_name("agent-native")
            .join(id.to_string());
        if let Err(err) = fs::remove_dir_all(path) {
            if err.kind() != std::io::ErrorKind::NotFound {
                return Err(Failure::Storage);
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn decide_agent_project_work(
    app: AppHandle,
    client: State<'_, AccountHttp>,
    account: Option<crate::agent::provider::Account>,
    work_id: String,
    approval: Option<String>,
    decision: Decision,
) -> Result<Work> {
    let scope = Scope::new(&app, account, &client)?;
    tauri::async_runtime::spawn_blocking(move || {
        let client = app.state::<AccountHttp>();
        let (work, continuation) =
            decide_locked(&scope, &client, &work_id, approval.as_deref(), decision)?;
        let _ = app.emit_to("main", "agent-project-work-changed", ());
        if let Some(lock) = continuation {
            drop(client);
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                execution::run(&app, &scope, &work_id, &lock).await;
            });
        }
        Ok(work)
    })
    .await
    .map_err(|_| Failure::Storage)?
}

#[cfg(test)]
fn decide(
    scope: &Scope,
    client: &AccountHttp,
    id: &str,
    approval: Option<&str>,
    decision: Decision,
) -> Result<Work> {
    decide_locked(scope, client, id, approval, decision).map(|(work, _)| work)
}

fn decide_locked(
    scope: &Scope,
    client: &AccountHttp,
    id: &str,
    approval: Option<&str>,
    decision: Decision,
) -> Result<(Work, Option<File>)> {
    let mut db = open(scope)?;
    let owner = &scope.storage.owner;
    let previous = get(&db, owner, id)?;
    let can_cancel = matches!(decision, Decision::Cancel)
        && matches!(previous.status, Status::Planning | Status::Queued);
    // Planning already owns the lock. Only a cancellation can interrupt it.
    if can_cancel {
        return decide_once(scope, client, &mut db, id, approval, decision, true)
            .map(|work| (work, None));
    }
    let lock = lock_task(scope, id)?;
    let work = decide_once(scope, client, &mut db, id, approval, decision, false)?;
    if work.handoff.is_some() && work.status == Status::Planning {
        return Ok((work, Some(lock)));
    }
    permissions::advance(scope, client, &lock, work).map(|work| (work, None))
}

fn decide_once(
    scope: &Scope,
    client: &AccountHttp,
    db: &mut Connection,
    id: &str,
    approval: Option<&str>,
    decision: Decision,
    can_cancel: bool,
) -> Result<Work> {
    let owner = &scope.storage.owner;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let mut work = get(&tx, owner, id)?;
    scope.check(client)?;
    if work.status.live() && work.runtime_id != runtime().to_string() {
        return Err(Failure::Stale);
    }
    match decision {
        Decision::Reconcile if !work.status.live() => {
            let mut workspace = files::Workspace::open(Path::new(&work.directory))?;
            let saved = project(&tx, owner, &work.project_id)?;
            if saved.path != work.directory || workspace.identity != work.root_identity {
                return Err(Failure::Boundary);
            }
            for edit in &mut work.edits {
                edit.state = files::inspect_receipt(&mut workspace, edit);
            }
            if work.status == Status::Interrupted {
                work.handoff_view = None;
            }
            refresh_handoff(&mut work);
        }
        Decision::Cancel
            if can_cancel && matches!(work.status, Status::Planning | Status::Queued) =>
        {
            finish(&mut work, Status::Cancelled, None);
        }
        decision
            if matches!(work.status, Status::AwaitingEdit | Status::AwaitingCheck)
                && work.approval.is_some()
                && work.approval.as_deref() == approval =>
        {
            if work.expires <= now() {
                finish(&mut work, Status::TimedOut, None);
            } else if matches!(decision, Decision::Deny | Decision::Cancel) {
                let status = if matches!(decision, Decision::Deny) {
                    Status::Denied
                } else {
                    Status::Cancelled
                };
                finish(&mut work, status, None);
            } else if matches!(decision, Decision::Allow) {
                if work.handoff.is_some() {
                    drop(tx);
                    return execution::approve(scope, client, db, id, approval);
                }
                if work.access == Access::Read {
                    return Err(Failure::Stale);
                }
                let checking = work.status == Status::AwaitingCheck;
                finish(
                    &mut work,
                    if checking {
                        Status::Checking
                    } else {
                        Status::Editing
                    },
                    None,
                );
                let mut prepared =
                    current_workspace(&tx, scope, &work).and_then(|mut workspace| {
                        let edits = if checking {
                            vec![]
                        } else {
                            prepare_edits(&mut workspace, &work.edits)?
                        };
                        Ok((workspace, edits))
                    });
                if let Ok((_, edits)) = &prepared {
                    for (edit, file) in work.edits.iter_mut().zip(edits) {
                        if file.file.is_some() {
                            edit.backup = Some(file.before.clone());
                        }
                    }
                }
                // Record the complete originals before any handle is written.
                save(&tx, owner, &work)?;
                tx.commit()?;
                let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
                let outcome = match &mut prepared {
                    Err(error) => Err(*error),
                    Ok((workspace, edits)) => current_route(&tx, scope, &work).and_then(|()| {
                        scope.while_current(client, || {
                            if checking {
                                work.check_result = Some(if matches!(work.check, Check::Written) {
                                    verify_changes(workspace, &work.edits)?
                                } else {
                                    run_check(workspace, &work.check, work.module_hash.as_deref())?
                                });
                            } else {
                                write_edits(workspace, &mut work.edits, edits)?;
                            }
                            Ok(())
                        })?
                    }),
                };
                for edit in &mut work.edits {
                    if edit.state != FileState::Changed {
                        edit.backup = None;
                    }
                }
                let mut event = Activity::new(
                    if checking { "verify" } else { "write" },
                    work.edits.iter().map(|edit| edit.path.clone()).collect(),
                );
                event.failure = outcome.as_ref().err().copied();
                work.activity.push(event);
                match outcome {
                    Ok(()) if !checking && !matches!(work.check, Check::None) => {
                        await_approval(&mut work, Status::AwaitingCheck)
                    }
                    Ok(())
                        if work
                            .check_result
                            .as_ref()
                            .is_some_and(|check| check.exit_code != 0) =>
                    {
                        finish(&mut work, Status::Failed, None);
                    }
                    Ok(()) => finish(&mut work, Status::Completed, None),
                    Err(error) => finish(&mut work, Status::Failed, Some(error)),
                }
                save(&tx, owner, &work)?;
                tx.commit()?;
                scope.check(client)?;
                return Ok(work);
            } else {
                return Err(Failure::Stale);
            }
        }
        _ => return Err(Failure::Stale),
    }
    save(&tx, owner, &work)?;
    tx.commit()?;
    if matches!(decision, Decision::Reconcile) {
        for edit in &mut work.edits {
            if matches!(edit.state, FileState::Changed | FileState::Unavailable) {
                edit.recovery_text = edit.backup.clone();
            }
        }
    }
    scope.check(client)?;
    Ok(work)
}
