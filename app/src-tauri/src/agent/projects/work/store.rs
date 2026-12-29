// 工程任务的存储：建表、编解码、读写、目录占用与任务锁、状态收尾和中断恢复。
use super::plan::current_route;
use super::*;

pub(super) fn open(scope: &Scope) -> Result<Connection> {
    let db = scope.db()?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS agent_project_work (
           owner TEXT NOT NULL, id TEXT NOT NULL, project TEXT NOT NULL, directory_id TEXT NOT NULL,
           active INTEGER NOT NULL, view TEXT NOT NULL, private TEXT NOT NULL, PRIMARY KEY (owner,id)
         );
         CREATE UNIQUE INDEX IF NOT EXISTS agent_project_active_directory
           ON agent_project_work(directory_id) WHERE active=1;",
    )?;
    history::install(&db)?;
    background::install(&db)?;
    Ok(db)
}

#[derive(Serialize, Deserialize)]
struct Private {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    team: Option<team::Snapshot>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    handoff: Option<handoff::Plan>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    native_home: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    native_thread: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    native_version: Option<String>,
    binding: String,
    generation: u64,
    root_identity: String,
    runtime_id: String,
    module_hash: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    evidence: Vec<overview::Evidence>,
    files: Vec<(String, String, String)>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    backups: Vec<Option<String>>,
}

pub(super) fn encode(work: &Work) -> Result<(String, String)> {
    let private = Private {
        team: work.team.clone(),
        handoff: work.handoff.clone(),
        native_home: work.native_home.clone(),
        native_thread: work.native_thread.clone(),
        native_version: work.native_version.clone(),
        binding: work.binding.clone(),
        evidence: work.evidence.clone(),
        generation: work.generation,
        root_identity: work.root_identity.clone(),
        runtime_id: work.runtime_id.clone(),
        module_hash: work.module_hash.clone(),
        backups: if work.edits.iter().any(|edit| edit.backup.is_some()) {
            work.edits.iter().map(|edit| edit.backup.clone()).collect()
        } else {
            vec![]
        },
        files: work
            .edits
            .iter()
            .map(|edit| {
                (
                    edit.input_hash.clone(),
                    edit.output_hash.clone(),
                    edit.file_identity.clone(),
                )
            })
            .collect(),
    };
    Ok((
        serde_json::to_string(work).map_err(|_| Failure::Storage)?,
        serde_json::to_string(&private).map_err(|_| Failure::Storage)?,
    ))
}

pub(super) fn decode(view: &str, private: &str) -> Result<Work> {
    let mut work: Work = serde_json::from_str(view).map_err(|_| Failure::Storage)?;
    let private: Private = serde_json::from_str(private).map_err(|_| Failure::Storage)?;
    if work.edits.len() != private.files.len()
        || (!private.backups.is_empty() && private.backups.len() != work.edits.len())
    {
        return Err(Failure::Storage);
    }
    work.binding = private.binding;
    work.team = private.team;
    work.team_view = work.team.as_ref().map(team::Snapshot::view);
    work.handoff = private.handoff;
    refresh_handoff(&mut work);
    work.native_home = private.native_home;
    work.native_thread = private.native_thread;
    work.native_version = private.native_version;
    work.evidence = private.evidence;
    work.generation = private.generation;
    work.root_identity = private.root_identity;
    work.runtime_id = private.runtime_id;
    work.module_hash = private.module_hash;
    for (edit, (before, after, identity)) in work.edits.iter_mut().zip(private.files) {
        edit.input_hash = before;
        edit.output_hash = after;
        edit.file_identity = identity;
    }
    for (edit, backup) in work.edits.iter_mut().zip(private.backups) {
        edit.backup = backup;
    }
    Ok(work)
}

pub(super) fn get(db: &Connection, owner: &str, id: &str) -> Result<Work> {
    let (view, private): (String, String) = db
        .query_row(
            "SELECT view,private FROM agent_project_work WHERE owner=?1 AND id=?2",
            params![owner, id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?
        .ok_or(Failure::Stale)?;
    decode(&view, &private)
}

pub(super) fn save(db: &Connection, owner: &str, work: &Work) -> Result<()> {
    let (view, private) = encode(work)?;
    db.execute(
        "UPDATE agent_project_work SET active=?3,view=?4,private=?5 WHERE owner=?1 AND id=?2",
        params![owner, work.id, work.status.slot(), view, private],
    )?;
    Ok(())
}

pub(super) fn insert(db: &Connection, owner: &str, work: &Work) -> Result<()> {
    let (view, private) = encode(work)?;
    let inserted = db.execute(
        "INSERT OR IGNORE INTO agent_project_work(owner,id,project,directory_id,active,view,private)
         VALUES(?1,?2,?3,?4,?7,?5,?6)",
        params![owner,work.id,work.project_id,work.root_identity,view,private,work.status.slot()],
    )?;
    if inserted == 0 {
        return Err(Failure::Busy);
    }
    Ok(())
}

pub(super) fn release_inactive_directory(
    scope: &Scope,
    db: &Connection,
    identity: &str,
) -> Result<()> {
    let row: Option<(String, String, String)> = db
        .query_row(
            "SELECT owner,view,private FROM agent_project_work WHERE directory_id=?1 AND active=1",
            [identity],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?;
    let Some((owner, view, private)) = row else {
        return Ok(());
    };
    let mut work = decode(&view, &private)?;
    let _lock = lock_task(scope, &work.id)?;
    work = get(db, &owner, &work.id)?;
    if !work.status.live() {
        return Ok(());
    }
    if work.runtime_id != runtime().to_string() {
        finish(&mut work, Status::Interrupted, Some(Failure::AppExited));
    } else if work.generation != scope.generation
        || matches!(
            work.status,
            Status::Queued | Status::Planning | Status::Editing | Status::Checking
        )
    {
        finish(&mut work, Status::Interrupted, Some(Failure::Interrupted));
    } else if work.expires <= now() {
        finish(&mut work, Status::TimedOut, None);
    } else {
        return Err(Failure::Busy);
    }
    save(db, &owner, &work)
}

pub(super) fn lock_task(scope: &Scope, id: &str) -> Result<File> {
    let id = Uuid::parse_str(id).map_err(|_| Failure::Stale)?;
    let folder = scope.storage.db.with_file_name("agent-project-locks");
    fs::create_dir_all(&folder).map_err(|_| Failure::Storage)?;
    OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .share_mode(0)
        .open(folder.join(id.to_string()))
        .map_err(|error| {
            if error.raw_os_error() == Some(32) {
                Failure::Busy
            } else {
                Failure::Storage
            }
        })
}

pub(super) fn finish(work: &mut Work, status: Status, failure: Option<Failure>) {
    work.status = status;
    work.approval = None;
    work.expires = 0;
    work.failure = failure;
    refresh_handoff(work);
}

pub(super) fn refresh_handoff(work: &mut Work) {
    work.handoff_view = handoff::View::for_work(work);
}

pub(super) fn await_approval(work: &mut Work, status: Status) {
    work.status = status;
    work.approval = Some(Uuid::new_v4().to_string());
    work.expires = now() + APPROVAL_SECONDS;
    refresh_handoff(work);
}

pub(super) fn recover(scope: &Scope, db: &Connection, work: &mut Work) -> Result<()> {
    if !work.status.live() {
        return Ok(());
    }
    let _lock = match lock_task(scope, &work.id) {
        Ok(lock) => lock,
        Err(Failure::Busy) => return Ok(()),
        Err(error) => return Err(error),
    };
    let mut current = get(db, &scope.storage.owner, &work.id)?;
    let original_status = current.status;
    if !current.status.live() {
        *work = current;
        return Ok(());
    }
    if current.runtime_id != runtime().to_string() {
        finish(&mut current, Status::Interrupted, Some(Failure::AppExited));
    } else if matches!(
        current.status,
        Status::Queued | Status::Planning | Status::Editing | Status::Checking
    ) {
        finish(
            &mut current,
            Status::Interrupted,
            Some(Failure::Interrupted),
        );
    } else if current.expires <= now() {
        finish(&mut current, Status::TimedOut, None);
    } else if let Err(error) = verify_waiting(scope, db, &current) {
        team::failure(&mut current, error);
    }
    if current.status != original_status {
        save(db, &scope.storage.owner, &current)?;
    }
    *work = current;
    Ok(())
}

fn verify_waiting(scope: &Scope, db: &Connection, work: &Work) -> Result<()> {
    if let Some(plan) = &work.handoff {
        let mut workspace = current_workspace(db, scope, work)?;
        plan.verify_versions(&mut workspace)?;
        Ok(())
    } else {
        current_route(db, scope, work)
    }
}
