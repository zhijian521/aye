use super::*;
use std::collections::HashSet;

fn identifier(value: &Value) -> Result<&str> {
    value["id"]
        .as_str()
        .filter(|s| crate::earnings::valid_id(s))
        .ok_or(Error::Invalid)
}

fn titled(value: &Value) -> bool {
    value["title"]
        .as_str()
        .is_some_and(|s| !s.trim().is_empty() && s.encode_utf16().count() <= 80)
}

fn date(value: &Value) -> bool {
    value.is_null() || value.as_str().is_some_and(crate::earnings::valid_day)
}

pub(super) fn validate_task(item: &Value) -> Result<()> {
    identifier(item)?;
    if !titled(item)
        || !item["completed"].is_boolean()
        || !item["description"]
            .as_str()
            .is_some_and(|s| s.encode_utf16().count() <= 1500)
        || !date(&item["dueDate"])
        || !date(&item["completedOn"])
        || (!item["completedOn"].is_null() && item["completed"] != true)
    {
        return Err(Error::Invalid);
    }
    if let Some(plan) = item.get("plan") {
        let list = plan["checklist"].as_array().ok_or(Error::Invalid)?;
        let mut seen = HashSet::new();
        if list.len() > 30
            || plan
                .as_object()
                .is_none_or(|fields| fields.len() != 2 || !fields.contains_key("link"))
            || !plan["link"].is_null()
                && !plan["link"]
                    .as_str()
                    .is_some_and(|v| crate::project_todos::task_link(v).is_some())
        {
            return Err(Error::Invalid);
        }
        for entry in list {
            if !titled(entry)
                || !entry["completed"].is_boolean()
                || !seen.insert(identifier(entry)?)
            {
                return Err(Error::Invalid);
            }
        }
    }
    Ok(())
}

pub(super) fn validate(value: &Value) -> Result<()> {
    let mut ids = HashSet::new();
    number(&value["revision"])?;
    for p in value["projects"].as_array().ok_or(Error::Invalid)? {
        if !ids.insert(identifier(p)?)
            || !titled(p)
            || !p["archived"].is_boolean()
            || !date(&p["dueDate"])
            || p.get("description")
                .is_some_and(|s| !s.as_str().is_some_and(|v| v.encode_utf16().count() <= 1500))
        {
            return Err(Error::Invalid);
        }
        let mut items = HashSet::new();
        for t in p["tasks"].as_array().ok_or(Error::Invalid)? {
            if !items.insert(identifier(t)?) {
                return Err(Error::Invalid);
            }
            validate_task(t)?;
        }
    }
    Ok(())
}

pub(super) fn read(db: &Connection, space: &str) -> Result<Value> {
    let (rev, baseline): (i64, Option<String>) = db.query_row(
        "SELECT revision,baseline FROM spaces WHERE id=?",
        [space],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let mut board = json!({"revision":rev});
    if let Some(raw) = baseline {
        board["lastSync"] = decode(&raw)?;
    }
    let mut records = Vec::new();
    let mut projects =
        db.prepare("SELECT id,data FROM projects WHERE space=? ORDER BY position")?;
    let mut tasks =
        db.prepare("SELECT data FROM tasks WHERE space=? AND project=? ORDER BY position")?;
    let mut rows = projects.query([space])?;
    while let Some(row) = rows.next()? {
        let mut p = decode(&row.get::<_, String>(1)?)?;
        let mut children = tasks.query(params![space, row.get::<_, String>(0)?])?;
        let mut items = Vec::new();
        while let Some(item) = children.next()? {
            items.push(decode(&item.get::<_, String>(0)?)?);
        }
        p["tasks"] = Value::Array(items);
        records.push(p);
    }
    board["projects"] = Value::Array(records);
    Ok(board)
}

fn check_fields(command: &Value, allowed: &[&str]) -> Result<()> {
    for key in command.as_object().ok_or(Error::Invalid)?.keys() {
        let name = key.as_str();
        if !matches!(name, "type" | "projectId" | "id") && !allowed.contains(&name) {
            return Err(Error::Invalid);
        }
    }
    Ok(())
}

fn complete(task: &mut Value, command: &Value) -> Result<()> {
    check_fields(command, &["completed", "completedOn"])?;
    let done = command["completed"].as_bool().ok_or(Error::Invalid)?;
    if done != command.get("completedOn").is_some()
        || done && !crate::earnings::valid_day(text(&command["completedOn"])?)
    {
        return Err(Error::Invalid);
    }
    if task["completed"].as_bool().ok_or(Error::Invalid)? == done {
        return Err(Error::Conflict);
    }
    task["completed"] = json!(done);
    if done {
        task["completedOn"] = command["completedOn"].clone();
    } else {
        task.as_object_mut()
            .ok_or(Error::Invalid)?
            .remove("completedOn");
    }
    Ok(())
}

fn edit(task: &mut Value, command: &Value) -> Result<()> {
    check_fields(
        command,
        &[
            "title",
            "description",
            "dueDate",
            "plan",
            "destinationProjectId",
        ],
    )?;
    if command
        .get("destinationProjectId")
        .is_some_and(|id| id != &command["projectId"])
    {
        return Err(Error::Invalid);
    }
    let mut changed = false;
    for key in ["title", "description", "dueDate"] {
        let value = command.get(key).ok_or(Error::Invalid)?;
        if &task[key] != value {
            task[key] = value.clone();
            changed = true;
        }
    }
    // Omitted keeps the plan, explicit null clears both the checklist and link.
    if let Some(plan) = command.get("plan") {
        if plan.is_null() {
            changed |= task
                .as_object_mut()
                .ok_or(Error::Invalid)?
                .remove("plan")
                .is_some();
        } else {
            let entries = plan["checklist"].as_array().ok_or(Error::Invalid)?;
            if entries.len() > 30
                || entries
                    .iter()
                    .any(|item| item.as_object().is_none_or(|fields| fields.len() != 3))
            {
                return Err(Error::Invalid);
            }
            changed |= &task["plan"] != plan;
            task["plan"] = plan.clone();
        }
    }
    if !changed {
        return Err(Error::Conflict);
    }
    Ok(())
}

// Only commands that leave membership and ordering intact can omit the board.
pub(super) fn update_task(db: &Connection, space: &str, command: &Value, rev: i64) -> Result<()> {
    let id = identifier(command)?;
    let project = text(&command["projectId"])?;
    let revision = number(&json!(rev + 1))?;
    let raw: String = db.query_row(
        "SELECT t.data FROM tasks t JOIN projects p ON p.space=t.space AND p.id=t.project
         WHERE t.space=?1 AND t.project=?2 AND t.id=?3 AND json_extract(p.data,'$.archived')=0
         AND NOT EXISTS (SELECT 1 FROM archives WHERE space=?1 AND project=?2 AND task=?3 AND restored IS NULL)",
        params![space, project, id], |row| row.get(0)
    ).optional()?.ok_or(Error::Conflict)?;
    let mut task = decode(&raw)?;
    if identifier(&task)? != id {
        return Err(Error::Conflict);
    }
    match text(&command["type"])? {
        "task.complete" => complete(&mut task, command)?,
        "task.edit" => edit(&mut task, command)?,
        _ => return Err(Error::Invalid),
    }
    validate_task(&task)?;
    db.execute(
        "UPDATE tasks SET data=? WHERE space=? AND project=? AND id=?",
        params![task.to_string(), space, project, id],
    )?;
    db.execute(
        "UPDATE spaces SET revision=? WHERE id=?",
        params![revision, space],
    )?;
    Ok(())
}

// Replace only changed records. The enclosing transaction also commits the revision and outbox.
pub(super) fn write(db: &Connection, space: &str, board: &Value) -> Result<()> {
    validate(board)?;
    let mut projects=db.prepare_cached("INSERT INTO projects VALUES(?,?,?,?) ON CONFLICT(space,id) DO UPDATE SET position=excluded.position,data=excluded.data WHERE position!=excluded.position OR data!=excluded.data")?;
    let mut insert=db.prepare_cached("INSERT INTO tasks VALUES(?,?,?,?,?) ON CONFLICT(space,project,id) DO UPDATE SET position=excluded.position,data=excluded.data WHERE position!=excluded.position OR data!=excluded.data")?;
    let mut remaining = HashSet::new();
    let mut pairs = HashSet::new();
    for (i, p) in board["projects"].as_array().unwrap().iter().enumerate() {
        let pid = identifier(p)?;
        remaining.insert(pid.to_string());
        let mut project = p.clone();
        project.as_object_mut().unwrap().remove("tasks");
        projects.execute(params![space, pid, i, project.to_string()])?;
        for (j, t) in p["tasks"].as_array().unwrap().iter().enumerate() {
            let id = identifier(t)?;
            pairs.insert((pid.to_string(), id.to_string()));
            insert.execute(params![space, pid, id, j, t.to_string()])?;
        }
    }
    let mut check = db.prepare("SELECT project,id FROM tasks WHERE space=?")?;
    let old = check
        .query_map([space], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for pair in old {
        if !pairs.contains(&pair) {
            db.execute(
                "DELETE FROM tasks WHERE space=? AND project=? AND id=?",
                params![space, pair.0, pair.1],
            )?;
        }
    }
    let mut check = db.prepare("SELECT id FROM projects WHERE space=?")?;
    let old = check
        .query_map([space], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for id in old {
        if !remaining.contains(&id) {
            db.execute(
                "DELETE FROM projects WHERE space=? AND id=?",
                params![space, id],
            )?;
        }
    }
    if db.query_row("SELECT EXISTS(SELECT 1 FROM tasks t WHERE t.space=? AND EXISTS(SELECT 1 FROM archives a WHERE a.space=t.space AND a.project=t.project AND a.task=t.id AND a.restored IS NULL))",[space],|r|r.get::<_,bool>(0))? {return Err(Error::Conflict)}
    db.execute(
        "UPDATE spaces SET revision=?,baseline=? WHERE id=?",
        params![
            number(&board["revision"])?,
            board.get("lastSync").map(Value::to_string),
            space
        ],
    )?;
    Ok(())
}
