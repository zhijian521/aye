use super::*;

fn history(db: &Connection, space: &str) -> Result<Vec<Value>> {
    let mut history = Vec::new();
    let mut stmt=db.prepare("SELECT id,project,project_title,archived,restored,snapshot FROM archives WHERE space=? ORDER BY id")?;
    let mut rows = stmt.query([space])?;
    while let Some(row) = rows.next()? {
        history.push(
            json!({"id":row.get::<_,String>(0)?,"project":row.get::<_,String>(1)?,
          "title":row.get::<_,String>(2)?,"archived":row.get::<_,String>(3)?,
          "restored":row.get::<_,Option<String>>(4)?,"snapshot":decode(&row.get::<_,String>(5)?)?}),
        );
    }
    Ok(history)
}

fn export(db: &Connection, space: &str, req: &Value) -> Result<Value> {
    let modules = req
        .get("modules")
        .map(|m| m.as_array().ok_or(Error::Invalid))
        .transpose()?;
    if modules.is_some_and(|names| {
        names.is_empty()
            || names.iter().any(|k| {
                !matches!(
                    k.as_str(),
                    Some("todos" | "notes" | "habits" | "reminders" | "bookmarks")
                )
            })
    }) {
        return Err(Error::Invalid);
    }
    let include = |kind: &str| modules.is_none_or(|names| names.iter().any(|name| name == kind));
    let (board, history) = if include("todos") {
        let mut board = board::read(db, space)?;
        board.as_object_mut().unwrap().remove("lastSync");
        (board, history(db, space)?)
    } else {
        (json!({"projects":[],"revision":0}), vec![])
    };
    let mut objects = json!({});
    let mut stmt = db.prepare(
        "SELECT kind,data FROM objects WHERE space=? AND kind NOT IN ('alarms','shortcuts','agentTeams')",
    )?;
    let mut rows = stmt.query([space])?;
    while let Some(row) = rows.next()? {
        let key = row.get::<_, String>(0)?;
        if !include(&key) {
            continue;
        }
        let mut data = decode(&row.get::<_, String>(1)?)?;
        match key.as_str() {
            "notes" => {
                if req["drafts"] == false {
                    data["drafts"] = json!([]);
                }
                data["library"]
                    .as_object_mut()
                    .ok_or(Error::Invalid)?
                    .remove("baseline");
            }
            "reminders" => {
                data = json!({"rules":data["rules"]});
            }
            "bookmarks" => {
                data = flatten_bookmarks(&data)?;
            }
            "habits" => {
                data = json!({"version":data["version"],"habits":data["habits"]});
            }
            _ => (),
        }
        objects[&key] = data;
    }
    let payload = json!({"board":board,"history":history,"objects":objects});
    let mut file = json!({"format":"aye-workspace","version":1,"checksum":checksum(&payload)});
    file["payload"] = payload;
    if let Some(names) = modules {
        file["modules"] = json!(names);
    }
    let partial = include("todos") && partial(db, space)?;
    file["partial"] = json!(partial);
    Ok(file)
}

pub(super) fn partial(db: &Connection, space: &str) -> Result<bool> {
    Ok(db.query_row(
      "SELECT owner IS NOT NULL AND (
         json_extract(settings,'$.recentOnly') IS 1 OR
         NOT EXISTS(SELECT 1 FROM sync_state WHERE space=?1 AND module='success') OR
         EXISTS(SELECT 1 FROM sync_state WHERE space=?1 AND module='todos' AND (json_extract(data,'$.since')=0 OR json_extract(data,'$.through') IS NOT NULL))
       ) FROM spaces WHERE id=?1",[space],|r|r.get(0))?)
}

pub(super) fn run(db: &Connection, space: &str, req: &Value) -> Result<Value> {
    let op = text(&req["op"])?;
    if op == "snapshot" || op == "maintain" {
        let due:bool=db.query_row("SELECT json_extract(settings,'$.automaticBackup') IS 1 AND NOT EXISTS(SELECT 1 FROM backups WHERE space=?1 AND created>=date('now')) FROM spaces WHERE id=?1",[space],|r|r.get(0))?;
        if op == "snapshot" || due {
            snapshot(db, space)?;
        }
        return Ok(json!(true));
    }
    if op == "storedBackup" {
        let data: String = db
            .query_row(
                "SELECT data FROM backups WHERE space=? AND id=?",
                params![space, text(&req["id"])?],
                |r| r.get(0),
            )
            .optional()?
            .ok_or(Error::Denied)?;
        let mut file = decode(&data)?;
        if let Some(o) = file.as_object_mut() {
            o.remove("recovery");
        }
        return Ok(file);
    }
    if op == "export" {
        return export(db, space, req);
    }
    if op == "spaces" {
        let mut query =
            db.prepare("SELECT id,label FROM spaces WHERE owner IS NULL ORDER BY rowid")?;
        let choices = query
            .query_map([], |r| {
                Ok(json!({"id":r.get::<_,String>(0)?,"label":r.get::<_,String>(1)?}))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let (tasks,archives,pending):(i64,i64,i64)=db.query_row("SELECT (SELECT count(*) FROM tasks WHERE space=?1),(SELECT count(*) FROM archives WHERE space=?1 AND restored IS NULL),(SELECT count(*) FROM pending WHERE space=?1)",[space],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?)))?;
        let mut versions =
            db.prepare("SELECT id,created FROM backups WHERE space=? ORDER BY rowid DESC")?;
        let backups = versions
            .query_map([space], |r| {
                Ok(json!({"id":r.get::<_,String>(0)?,"created":r.get::<_,String>(1)?}))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let success: Option<String> = db
            .query_row(
                "SELECT data FROM sync_state WHERE space=? AND module='success'",
                [space],
                |r| r.get(0),
            )
            .optional()?;
        let downloaded: i64 = db.query_row(
            "SELECT count(*) FROM incoming WHERE space=?",
            [space],
            |r| r.get(0),
        )?;
        let bytes:i64=db.query_row("SELECT coalesce(sum(n),0) FROM (SELECT length(cast(data AS BLOB)) n FROM tasks WHERE space=?1 UNION ALL SELECT length(cast(data AS BLOB)) FROM projects WHERE space=?1 UNION ALL SELECT length(cast(snapshot AS BLOB)) FROM archives WHERE space=?1 UNION ALL SELECT length(cast(data AS BLOB)) FROM objects WHERE space=?1)",[space],|r|r.get(0))?;
        let mut modules = db.prepare("SELECT kind FROM objects WHERE space=? ORDER BY kind")?;
        let names = modules
            .query_map([space], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        return Ok(
            json!({"choices":choices,"tasks":tasks,"archives":archives,"pending":pending,"backups":backups,"success":success,"downloaded":downloaded,"bytes":bytes,"modules":names}),
        );
    }
    let file = &req["file"];
    if file["format"] == "aye-web-todos" && file["version"] == 1 {
        let raw = text(&file["source"])?;
        if file["checksum"] != format!("{:x}", Sha256::digest(raw.as_bytes())) {
            return Err(Error::Invalid);
        }
        let payload = json!({"board":decode(raw)?,"history":[],"objects":{}});
        let mut request = req.clone();
        request["file"] = json!({"format":"aye-workspace","version":1,"checksum":checksum(&payload),"payload":payload});
        return run(db, space, &request);
    }
    let payload = &file["payload"];
    if file["format"] != "aye-workspace"
        || file["version"] != 1
        || file["checksum"] != checksum(payload)
    {
        return Err(Error::Invalid);
    }
    let board = &payload["board"];
    board::validate(board)?;
    if board.get("lastSync").is_some() {
        return Err(Error::Invalid);
    }
    let history = payload["history"].as_array().ok_or(Error::Invalid)?;
    let objects = payload["objects"].as_object().ok_or(Error::Invalid)?;
    for (kind, data) in objects {
        if matches!(kind.as_str(), "alarms" | "shortcuts" | "agentTeams")
            || (kind == "bookmarks"
                && (data.get("conflicts").is_some()
                    || !data["pending"].as_array().is_some_and(Vec::is_empty)))
            || (kind == "notes" && data["library"].get("baseline").is_some())
            || (kind == "reminders" && data.as_object().is_some_and(|obj| obj.len() != 1))
            || (kind == "habits" && data.as_object().is_some_and(|obj| obj.len() != 2))
        {
            return Err(Error::Invalid);
        }
        objects::validate(kind, data)?;
    }
    let mut ids = std::collections::HashSet::new();
    let mut archived_tasks = std::collections::HashSet::new();
    let active = board["projects"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|p| {
            p["tasks"]
                .as_array()
                .unwrap()
                .iter()
                .map(move |t| (p["id"].as_str().unwrap(), t["id"].as_str().unwrap()))
        })
        .collect::<std::collections::HashSet<_>>();
    for entry in history {
        let task = &entry["snapshot"];
        board::validate_task(task)?;
        let key = (text(&entry["project"])?, text(&task["id"])?);
        if !ids.insert(text(&entry["id"])?)
            || !archived_tasks.insert(key)
            || entry["restored"].is_null() && active.contains(&key)
            || task["completed"] != true
            || text(&entry["title"])?.is_empty()
            || !crate::earnings::valid_id(text(&entry["id"])?)
            || !crate::earnings::valid_id(text(&entry["project"])?)
            || !text(&entry["archived"])?
                .get(..10)
                .is_some_and(crate::earnings::valid_day)
            || (!entry["restored"].is_null()
                && !text(&entry["restored"])?
                    .get(..10)
                    .is_some_and(crate::earnings::valid_day))
        {
            return Err(Error::Invalid);
        }
    }
    if op == "inspectBackup" {
        let tasks: usize = board["projects"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p["tasks"].as_array().unwrap().len())
            .sum();
        let mut modules = objects.keys().map(String::as_str).collect::<Vec<_>>();
        if !history.is_empty()
            || !board["projects"].as_array().unwrap().is_empty()
            || file.get("modules").is_none_or(|v| {
                v.as_array()
                    .is_some_and(|names| names.iter().any(|k| k == "todos"))
            })
        {
            modules.insert(0, "todos");
        }
        return Ok(
            json!({"tasks":tasks,"archives":history.iter().filter(|e|e["restored"].is_null()).count(),"modules":modules,"partial":file["partial"]==true}),
        );
    }
    let label = text(&req["label"])?;
    if label.trim().is_empty() || label.len() > 180 {
        return Err(Error::Invalid);
    }
    snapshot(db, space)?;
    let id = format!("copy-{}", text(&file["checksum"])?);
    if db.query_row(
        "SELECT EXISTS(SELECT 1 FROM spaces WHERE id=?)",
        [&id],
        |r| r.get::<_, bool>(0),
    )? {
        return Ok(json!(id));
    }
    db.execute(
        "INSERT INTO spaces(id,label) VALUES(?,?)",
        params![id, label],
    )?;
    for e in history {
        let t = &e["snapshot"];
        db.execute(
            "INSERT INTO archives VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            params![
                id,
                text(&e["id"])?,
                text(&e["project"])?,
                text(&t["id"])?,
                text(&e["title"])?,
                text(&t["title"])?,
                text(&t["description"])?,
                t["completedOn"].as_str(),
                text(&e["archived"])?,
                e["restored"].as_str(),
                t.to_string()
            ],
        )?;
    }
    for (kind, data) in objects {
        if !matches!(
            kind.as_str(),
            "notes" | "habits" | "bookmarks" | "reminders" | "alarms"
        ) {
            return Err(Error::Invalid);
        }
        db.execute(
            "INSERT INTO objects VALUES(?,?,1,?)",
            params![id, kind, data.to_string()],
        )?;
    }
    board::write(db, &id, board)?;
    if export(db, &id, &Value::Null)?["checksum"] != file["checksum"] {
        return Err(Error::Invalid);
    }
    Ok(json!(id))
}

pub(super) fn snapshot(db: &Connection, space: &str) -> Result<()> {
    let mut file = export(db, space, &Value::Null)?;
    let mut pending=db.prepare("SELECT p.operation,p.body,p.revision,c.remote FROM pending p LEFT JOIN conflicts c USING(space,operation) WHERE p.space=? ORDER BY p.seq")?;
    let queue=pending.query_map([space],|r|Ok(json!({"operation":r.get::<_,String>(0)?,"body":r.get::<_,String>(1)?,"revision":r.get::<_,i64>(2)?,"conflict":r.get::<_,Option<String>>(3)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let (settings, baseline): (String, Option<String>) = db.query_row(
        "SELECT settings,baseline FROM spaces WHERE id=?",
        [space],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let mut state = db.prepare("SELECT module,data FROM sync_state WHERE space=?")?;
    let states = state
        .query_map([space], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut modules =
        db.prepare("SELECT kind,data FROM objects WHERE space=? AND kind!='alarms'")?;
    let originals = modules
        .query_map([space], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let recovery = json!({"space":space,"queue":queue,"settings":settings,"baseline":baseline,"states":states,"objects":originals});
    file["recovery"] = json!({"checksum":checksum(&recovery),"data":recovery});
    db.execute(
        "INSERT INTO backups VALUES(?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'),?)",
        params![space, uuid(), file.to_string()],
    )?;
    db.execute("DELETE FROM backups WHERE space=?1 AND id NOT IN(SELECT id FROM backups WHERE space=?1 ORDER BY rowid DESC LIMIT (SELECT CASE WHEN json_extract(settings,'$.tenBackups') THEN 10 ELSE 5 END FROM spaces WHERE id=?1))",[space])?;
    Ok(())
}

// Portable files carry the visible list, never an executable account queue.
fn flatten_bookmarks(data: &Value) -> Result<Value> {
    let mut list = data["bookmarks"].as_array().ok_or(Error::Invalid)?.clone();
    for field in ["conflicts", "pending"] {
        for op in data[field].as_array().into_iter().flatten() {
            let kind = text(&op["type"])?;
            let id = if kind == "add" {
                text(&op["bookmark"]["id"])?
            } else {
                text(&op["id"])?
            };
            let index = list.iter().position(|b| b["id"] == id);
            match (kind, index) {
                ("add", None) => list.push(op["bookmark"].clone()),
                ("remove", Some(i)) => {
                    list.remove(i);
                }
                ("edit", Some(i)) => {
                    list[i]["title"] = op["title"].clone();
                    list[i]["url"] = op["url"].clone();
                }
                ("move", Some(i)) => {
                    let target = if op["beforeId"].is_null() {
                        Some(list.len())
                    } else {
                        list.iter().position(|b| b["id"] == op["beforeId"])
                    };
                    if let Some(j) = target {
                        let moved = list.remove(i);
                        list.insert(if i < j { j - 1 } else { j }, moved);
                    }
                }
                ("add" | "remove" | "edit" | "move", _) => (),
                _ => return Err(Error::Invalid),
            }
        }
    }
    Ok(json!({"bookmarks":list,"pending":[]}))
}
