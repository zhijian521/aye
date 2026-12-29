use super::*;

// active=1 owns the unique directory slot. Queued rows use 2 and never
// acquire a second lease. A running process must retain the task lock.
pub(super) fn reserve(
    scope: &Scope,
    db: &Connection,
    identity: &str,
    enqueue: bool,
) -> Result<Status> {
    // An old workspace may have no active window to trigger history recovery.
    let mut statement =
        db.prepare("SELECT owner,id FROM agent_project_work WHERE directory_id=?1 AND active=2")?;
    let rows = statement
        .query_map([identity], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for (owner, id) in rows {
        match lock_task(scope, &id) {
            Ok(_lock) => {
                let mut orphan = get(db, &owner, &id)?;
                if orphan.status == Status::Queued {
                    let failure = if orphan.runtime_id != runtime().to_string() {
                        Failure::AppExited
                    } else {
                        Failure::Interrupted
                    };
                    finish(&mut orphan, Status::Interrupted, Some(failure));
                    save(db, &owner, &orphan)?;
                }
            }
            Err(Failure::Busy) => {}
            Err(error) => return Err(error),
        }
    }
    let (count, foreign): (u32, bool) = db.query_row(
        "SELECT count(*),
         EXISTS(SELECT 1 FROM agent_project_work WHERE directory_id=?1 AND active<>0 AND owner<>?2)
         FROM agent_project_work WHERE directory_id=?1 AND active=2",
        params![identity, scope.storage.owner],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    if enqueue {
        if count >= 4 || foreign {
            return Err(Failure::Busy);
        }
        return Ok(Status::Queued);
    }
    let pending: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM agent_project_work WHERE directory_id=?1 AND active=2)",
        [identity],
        |r| r.get(0),
    )?;
    if pending {
        return Err(Failure::Busy);
    }
    release_inactive_directory(scope, db, identity)?;
    Ok(Status::Planning)
}

pub(super) fn tick(
    scope: &Scope,
    client: &AccountHttp,
    id: &str,
    files: &[Source],
) -> Result<Status> {
    let mut db = open(scope)?;
    let owner = &scope.storage.owner;
    let mut work = get(&db, owner, id)?;
    if work.status != Status::Queued {
        return Ok(work.status);
    }
    // Expire an abandoned approval or an orphaned worker before looking for a free slot.
    let active: Option<String> = db
        .query_row(
            "SELECT id FROM agent_project_work WHERE directory_id=?1 AND owner=?2 AND active=1",
            params![work.root_identity, owner],
            |row| row.get(0),
        )
        .optional()?;
    if let Some(active) = active {
        recover(scope, &db, &mut get(&db, owner, &active)?)?;
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    work = get(&tx, owner, id)?;
    if work.status != Status::Queued {
        return Ok(work.status);
    }
    let ready = (|| -> Result<bool> {
        scope
            .check(client)
            .map_err(|_| team::route_error(&work, Failure::Stale))?;
        let mut workspace = current_workspace(&tx, scope, &work)?;
        let next:String=tx.query_row("SELECT id FROM agent_project_work WHERE directory_id=?1 AND active<>0 ORDER BY active,rowid LIMIT 1",
            [&work.root_identity],|r|r.get(0))?;
        if next != id {
            return Ok(false);
        }
        // Never send a stale attachment captured before the preceding edit.
        for original in files {
            let mut current = workspace.file(&original.path, false)?;
            if current.identity != original.identity || current.text()?.0 != original.text {
                return Err(Failure::Conflict);
            }
        }
        Ok(true)
    })();
    if work.expires <= now() {
        finish(&mut work, Status::TimedOut, None);
    } else {
        match ready {
            Ok(false) => return Ok(Status::Queued),
            Ok(true) => finish(&mut work, Status::Planning, None),
            Err(error) => team::failure(&mut work, error),
        }
    }
    save(&tx, owner, &work)?;
    tx.commit()?;
    Ok(work.status)
}
