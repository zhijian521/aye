use super::*;

fn read_entity(db: &Connection, space: &str, cmd: &Value) -> Result<Value> {
    let id = text(&cmd["id"])?;
    let raw: Option<String> = if let Some(project) = cmd["projectId"].as_str() {
        db.query_row(
            "SELECT data FROM tasks WHERE space=? AND project=? AND id=?",
            params![space, project, id],
            |r| r.get(0),
        )
        .optional()?
    } else {
        db.query_row(
            "SELECT data FROM projects WHERE space=? AND id=?",
            params![space, id],
            |r| r.get(0),
        )
        .optional()?
    };
    raw.map(|s| decode(&s))
        .transpose()
        .map(|v| v.unwrap_or(Value::Null))
}
pub(super) fn prepare(db: &Connection, space: &str, req: &Value) -> Result<Value> {
    let cmd = &req["command"];
    let mut base = read_entity(db, space, cmd)?;
    if cmd["type"] == "project.delete" && !base.is_null() {
        let mut records = Vec::new();
        let mut stmt =
            db.prepare("SELECT data FROM tasks WHERE space=? AND project=? ORDER BY position")?;
        let mut rows = stmt.query(params![space, text(&cmd["id"])?])?;
        while let Some(row) = rows.next()? {
            records.push(decode(&row.get::<_, String>(0)?)?)
        }
        base["taskDigest"] = json!(checksum(&Value::Array(records)));
    }
    let mut body = json!({"command":cmd,"base":base});
    if matches!(
        cmd["type"].as_str(),
        Some("project.reorder" | "task.reorder" | "task.move")
    ) {
        let mut stmt = db.prepare(if cmd.get("projectId").is_some() {
            "SELECT id FROM tasks WHERE space=?1 AND project=?2 ORDER BY position"
        } else {
            "SELECT id FROM projects WHERE space=?1 AND ?2 IS NULL ORDER BY position"
        })?;
        body["order"] = json!(stmt
            .query_map(params![space, cmd["projectId"].as_str()], |row| row
                .get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?);
        body["order"] = json!(checksum(&body["order"]));
    }
    Ok(body)
}
pub(super) fn account(db: &Connection, space: &str) -> Result<bool> {
    Ok(db.query_row(
        "SELECT owner IS NOT NULL FROM spaces WHERE id=?",
        [space],
        |r| r.get(0),
    )?)
}
pub(super) fn enqueue(db: &Connection, space: &str, op: &str, body: &Value) -> Result<()> {
    if Uuid::parse_str(op).is_err() {
        return Err(Error::Invalid);
    }
    receive::restart(db, space, false)?;
    db.execute("INSERT INTO pending(space,operation,revision,body) SELECT id,?,revision,? FROM spaces WHERE id=?",params![op,body.to_string(),space])?;
    Ok(())
}
pub(super) fn apply(db: &Connection, space: &str, req: &Value) -> Result<Value> {
    let account = account(db, space)?;
    let op = req["operation"]
        .as_str()
        .map(str::to_owned)
        .unwrap_or_else(uuid);
    // The lease authenticates this attempt. A retry after reselecting the same space
    // must still match the original operation, which is scoped by space in SQLite.
    let mut payload = req.clone();
    payload
        .as_object_mut()
        .ok_or(Error::Invalid)?
        .remove("lease");
    let signature = checksum(&payload);
    if let Some((digest, result)) = db
        .query_row(
            "SELECT digest,result FROM operation_results WHERE space=? AND operation=?",
            params![space, op],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()?
    {
        if digest != signature {
            return Err(Error::Conflict);
        }
        return decode(&result);
    }
    let before = if account && req["op"] == "save" {
        Some(prepare(db, space, req)?)
    } else {
        None
    };
    let result = super::mutate(db, space, req)?;
    let mut visible = result.clone();
    if let Some(body) = before {
        enqueue(db, space, &op, &body)?;
    } else if req["op"] == "archive" {
        visible = result["archived"].clone();
        if account {
            for item in result["changes"].as_array().ok_or(Error::Invalid)? {
                enqueue(
                    db,
                    space,
                    &uuid(),
                    &json!({"command":{"type":"history.archive","id":item["id"],"projectId":item["projectId"],"archiveId":item["archiveId"],"automatic":req["scope"]=="automatic"},"base":item["snapshot"]}),
                )?;
            }
        }
    } else if account && req["op"] == "restore" {
        enqueue(
            db,
            space,
            &op,
            &json!({"command":{"type":"history.restore","archiveId":req["id"]},"base":result["snapshot"]}),
        )?;
    }
    let idle_check = req["op"] == "archive" && req["scope"] == "automatic" && visible == 0;
    if req.get("operation").is_some() && !idle_check {
        db.execute(
            "INSERT INTO operation_results VALUES(?,?,?,?)",
            params![space, op, signature, visible.to_string()],
        )?;
    }
    Ok(visible)
}
pub(super) fn run(db: &Connection, space: &str, req: &Value) -> Result<Value> {
    let op = text(&req["op"])?;
    if op == "preferences" {
        let preferences = &req["settings"];
        let fields = preferences.as_object().ok_or(Error::Invalid)?;
        if fields.iter().any(|(key, v)| {
            !matches!(
                key.as_str(),
                "todos"
                    | "habits"
                    | "fantasy"
                    | "reminders"
                    | "notes"
                    | "bookmarks"
                    | "paused"
                    | "automaticBackup"
                    | "tenBackups"
                    | "recentOnly"
            ) || !v.is_boolean()
        }) {
            return Err(Error::Invalid);
        }
        let old: String = db.query_row("SELECT settings FROM spaces WHERE id=?", [space], |r| {
            r.get(0)
        })?;
        if (decode(&old)?["recentOnly"] == true) != (preferences["recentOnly"] == true) {
            receive::restart(db, space, true)?;
        }
        db.execute(
            "UPDATE spaces SET settings=? WHERE id=?",
            params![preferences.to_string(), space],
        )?;
        return Ok(preferences.clone());
    }
    if !account(db, space)? {
        return Err(Error::Denied);
    }
    if op == "resolve" {
        let operation = text(&req["operation"])?;
        let (raw,remote):(String,String)=db.query_row("SELECT p.body,c.remote FROM pending p JOIN conflicts c USING(space,operation) WHERE p.space=? AND p.operation=?",params![space,operation],|r|Ok((r.get(0)?,r.get(1)?))).optional()?.ok_or(Error::Conflict)?;
        let mut body = decode(&raw)?;
        let current = decode(&remote)?;
        backup::snapshot(db, space)?;
        receive::restart(db, space, true)?;
        if req["choice"] == "cloud" {
            db.execute(
                "DELETE FROM pending WHERE space=? AND operation=?",
                params![space, operation],
            )?;
        } else if req["choice"] == "local"
            && current.is_object()
            && matches!(
                body["command"]["type"].as_str(),
                Some("project.edit" | "task.edit" | "task.complete" | "project.archive")
            )
        {
            body["base"] = current;
            if let Some(title) = req["title"].as_str() {
                if title.trim().is_empty()
                    || title.encode_utf16().count() > 80
                    || body["command"].get("title").is_none()
                {
                    return Err(Error::Invalid);
                }
                body["command"]["title"] = json!(title.trim());
            }
            db.execute(
                "DELETE FROM conflicts WHERE space=? AND operation=?",
                params![space, operation],
            )?;
            db.execute(
                "UPDATE pending SET body=?, operation=? WHERE space=? AND operation=?",
                params![body.to_string(), uuid(), space, operation],
            )?;
        } else {
            return Err(Error::Invalid);
        }
        return Ok(json!(true));
    }
    let item = next(db, space)?;
    if op == "queue" {
        return Ok(item);
    }
    let operation = text(&req["operation"])?;
    if item["operation"] != operation
        || item["revision"] != req["revision"]
        || item.get("conflict").is_some()
    {
        return Err(Error::Conflict);
    }
    if op == "block" {
        db.execute(
            "INSERT INTO conflicts VALUES(?,?,?)",
            params![space, operation, req["current"].to_string()],
        )?;
        return Ok(json!(true));
    }
    if let Some(id) = req["archiveId"].as_str() {
        let old = text(&item["body"]["command"]["archiveId"])?;
        if !crate::earnings::valid_id(id) {
            return Err(Error::Invalid);
        }
        if id != old {
            db.execute(
                "UPDATE archives SET id=? WHERE space=? AND id=?",
                params![id, space, old],
            )?;
            db.execute("UPDATE pending SET body=json_set(body,'$.command.archiveId',?) WHERE space=? AND json_extract(body,'$.command.archiveId')=?",params![id,space,old])?;
        }
    }
    db.execute(
        "DELETE FROM pending WHERE space=? AND operation=?",
        params![space, operation],
    )?;
    Ok(json!(true))
}

// Unrelated records can still upload while a decision on another task is pending.
fn next(db: &Connection, space: &str) -> Result<Value> {
    let mut q=db.prepare("SELECT p.operation,p.body,p.revision,c.remote FROM pending p LEFT JOIN conflicts c USING(space,operation) WHERE p.space=? ORDER BY p.seq")?;
    let mut rows = q.query([space])?;
    let mut blocked = std::collections::HashSet::new();
    let mut structural = std::collections::HashSet::new();
    let mut first = Value::Null;
    while let Some(row) = rows.next()? {
        let body = decode(&row.get::<_, String>(1)?)?;
        let cmd = &body["command"];
        // A restore carries only the archive ID on the wire. Later edits use the task ID.
        let restored_task = (cmd["type"] == "history.restore")
            .then(|| body["base"]["id"].as_str())
            .flatten();
        let keys = ["id", "projectId", "archiveId", "destinationProjectId"]
            .into_iter()
            .filter_map(|k| cmd[k].as_str())
            .chain(restored_task);
        // Only in-place edits and completion depend solely on one task. A blocked
        // move, reorder or project change fences both sides for all later writes.
        let single = match (
            cmd["type"].as_str(),
            cmd["id"].as_str(),
            cmd["projectId"].as_str(),
        ) {
            (Some("task.edit" | "task.complete"), Some(id), Some(project))
                if cmd
                    .get("destinationProjectId")
                    .is_none_or(|to| to == project) =>
            {
                Some((id, project))
            }
            _ => None,
        };
        let waiting = match single {
            Some((id, project)) => blocked.contains(id) || structural.contains(project),
            None => keys.clone().any(|key| blocked.contains(key)),
        };
        let item = || -> Result<Value> {
            Ok(
                json!({"operation":row.get::<_,String>(0)?,"body":body,"revision":row.get::<_,i64>(2)?}),
            )
        };
        if let Some(remote) = row.get::<_, Option<String>>(3)? {
            if first.is_null() {
                first = item()?;
                first["conflict"] = decode(&remote)?;
            }
        } else if !waiting {
            return item();
        }
        if single.is_none() {
            structural.extend(keys.clone().map(str::to_owned));
        }
        blocked.extend(keys.map(str::to_owned));
    }
    Ok(first)
}
