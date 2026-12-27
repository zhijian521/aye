use super::*;

fn cursor(db: &Connection, space: &str) -> Result<Value> {
    let raw: Option<String> = db
        .query_row(
            "SELECT data FROM sync_state WHERE space=? AND module='todos'",
            [space],
            |r| r.get(0),
        )
        .optional()?;
    let mut cursor = if let Some(data) = raw {
        decode(&data)?
    } else {
        json!({"since":0})
    };
    let recent: bool = db.query_row(
        "SELECT coalesce(json_extract(settings,'$.recentOnly'),0) FROM spaces WHERE id=?",
        [space],
        |r| r.get(0),
    )?;
    if recent {
        cursor["recent"] = json!(true);
    }
    Ok(cursor)
}

fn advance(db: &Connection, space: &str, value: &Value) -> Result<()> {
    db.execute(
        "INSERT OR REPLACE INTO sync_state VALUES(?,'todos',?)",
        params![space, value.to_string()],
    )?;
    Ok(())
}

pub(super) fn restart(db: &Connection, space: &str, full: bool) -> Result<()> {
    let state = cursor(db, space)?;
    if full || state.get("through").is_some() || state.get("phase").is_some() {
        db.execute("DELETE FROM incoming WHERE space=?", [space])?;
        advance(
            db,
            space,
            &json!({"since":if full{json!(0)}else{state["since"].clone()}}),
        )?;
    }
    Ok(())
}

fn stage(db: &Connection, space: &str, e: &Value) -> Result<()> {
    let kind = text(&e["kind"])?;
    if kind == "start" {
        return Ok(());
    }
    let project = text(&e["project"])?;
    let id = text(&e["id"])?;
    if !crate::earnings::valid_id(id) || !crate::earnings::valid_id(project) {
        return Err(Error::Invalid);
    }
    match kind {
        "project" | "task" => {
            number(&e["position"])?;
            let value = e.get("value").ok_or(Error::Invalid)?;
            if (!value.is_null() && value["id"] != id) || (kind == "project" && project != id) {
                return Err(Error::Invalid);
            }
        }
        "history" => {
            board::validate_task(&e["snapshot"])?;
            if e["snapshot"]["completed"] != true
                || text(&e["title"])?.is_empty()
                || !text(&e["archived"])?
                    .get(..10)
                    .is_some_and(crate::earnings::valid_day)
                || (!e["restored"].is_null()
                    && !text(&e["restored"])?
                        .get(..10)
                        .is_some_and(crate::earnings::valid_day))
            {
                return Err(Error::Invalid);
            }
        }
        _ => return Err(Error::Invalid),
    }
    db.execute(
        "INSERT INTO incoming VALUES(?,?,?,?,?)",
        params![space, kind, project, id, e.to_string()],
    )?;
    Ok(())
}

// Keep incomplete pages invisible. The active mirror is independent of optimistic local positions.
fn publish(db: &Connection, space: &str, initial: bool, recent: bool) -> Result<()> {
    if initial {
        db.execute("DELETE FROM replica WHERE space=?", [space])?;
        if !recent {
            db.execute("DELETE FROM archives WHERE space=?", [space])?;
        }
    }
    db.execute("DELETE FROM replica AS r WHERE space=? AND EXISTS(SELECT 1 FROM incoming i WHERE i.space=r.space AND i.kind=r.kind AND i.project=r.project AND i.id=r.id AND json_type(i.entry,'$.value')='null')",[space])?;
    db.execute("INSERT OR REPLACE INTO replica SELECT space,kind,project,id,json_extract(entry,'$.position'),json_extract(entry,'$.value') FROM incoming WHERE space=? AND kind!='history' AND json_type(entry,'$.value')='object'",[space])?;
    db.execute("INSERT OR REPLACE INTO archives SELECT space,id,project,json_extract(entry,'$.snapshot.id'),json_extract(entry,'$.title'),json_extract(entry,'$.snapshot.title'),json_extract(entry,'$.snapshot.description'),json_extract(entry,'$.snapshot.completedOn'),json_extract(entry,'$.archived'),json_extract(entry,'$.restored'),json_extract(entry,'$.snapshot') FROM incoming WHERE space=? AND kind='history'",[space])?;
    if db.query_row("SELECT EXISTS(SELECT 1 FROM replica t WHERE t.space=? AND t.kind='task' AND NOT EXISTS(SELECT 1 FROM replica p WHERE p.space=t.space AND p.kind='project' AND p.id=t.project))",[space],|r|r.get::<_,bool>(0))?{return Err(Error::Invalid)}
    db.execute("DELETE FROM projects WHERE space=?", [space])?;
    db.execute("INSERT INTO projects SELECT space,id,position,data FROM replica WHERE space=? AND kind='project'",[space])?;
    db.execute("INSERT INTO tasks SELECT space,project,id,position,data FROM replica WHERE space=? AND kind='task'",[space])?;
    let mut board = board::read(db, space)?;
    board["revision"] = json!(number(&board["revision"])? + 1);
    board.as_object_mut().unwrap().remove("lastSync");
    board::write(db, space, &board)?;
    db.execute(
        "DELETE FROM sync_state WHERE space=? AND module='archive-day'",
        [space],
    )?;
    db.execute("DELETE FROM incoming WHERE space=?", [space])?;
    Ok(())
}

pub(super) fn run(db: &Connection, space: &str, req: &Value) -> Result<Value> {
    if !outbox::account(db, space)? {
        return Err(Error::Denied);
    }
    let mut state = cursor(db, space)?;
    if req["op"] == "cursor" {
        // Publish a usable board as soon as possible on a new device. Existing
        // replicas only change once a complete resync is ready.
        if req["prioritizeActive"]==true && state["since"]==0 && state.get("through").is_none() &&
            db.query_row("SELECT revision=0 AND NOT EXISTS(SELECT 1 FROM sync_state WHERE space=?1 AND module='success')
              AND NOT EXISTS(SELECT 1 FROM projects WHERE space=?1)
              AND NOT EXISTS(SELECT 1 FROM archives WHERE space=?1)
              AND NOT EXISTS(SELECT 1 FROM pending WHERE space=?1) FROM spaces WHERE id=?1",[space],|r|r.get::<_,bool>(0))? {
            state["phase"]=json!("active");
            advance(db,space,&state)?;
        }
        return Ok(state);
    }
    if state != req["cursor"]
        || db.query_row(
            "SELECT EXISTS(SELECT 1 FROM pending WHERE space=?)",
            [space],
            |r| r.get::<_, bool>(0),
        )?
    {
        return Ok(json!({"retry":true,"changed":false}));
    }
    let page = &req["page"];
    let since = number(&state["since"])?;
    if page["status"] == "reset" && (since != 0 || state.get("through").is_some()) {
        backup::snapshot(db, space)?;
        restart(db, space, true)?;
        return Ok(json!({"retry":true,"changed":false}));
    }
    let end = number(&page["through"])?;
    let entries = page["entries"].as_array().ok_or(Error::Invalid)?;
    if page["status"] != "ready"
        || end < since
        || entries.len() > 100
        || (state.get("through").is_some() && state["through"] != end)
    {
        return Err(Error::Invalid);
    }
    for e in entries {
        let archived = e["kind"] == "history" && e["restored"].is_null();
        if state["phase"] == "active" && archived || state["phase"] == "history" && !archived {
            return Err(Error::Invalid);
        }
        stage(db, space, e)?;
    }
    let mut changed = false;
    match page.get("next") {
        Some(Value::Null) => {
            changed = end != since;
            if changed {
                publish(
                    db,
                    space,
                    since == 0 && state["phase"] != "history",
                    state["recent"] == true,
                )?;
            }
            if state["phase"] == "active" {
                advance(
                    db,
                    space,
                    &json!({"since":0,"through":end,"phase":"history"}),
                )?;
                return Ok(json!({"changed":changed,"retry":false,"cursor":cursor(db,space)?}));
            }
            advance(db, space, &json!({"since":end}))?;
            db.execute("INSERT OR REPLACE INTO sync_state VALUES(?,'success',CAST(unixepoch()*1000 AS TEXT))",[space])?;
        }
        Some(Value::String(next)) => {
            let after = next.parse::<i64>().map_err(|_| Error::Invalid)?;
            if entries.is_empty()
                || after > end
                || after
                    <= state["after"]
                        .as_str()
                        .and_then(|n| n.parse().ok())
                        .unwrap_or(since)
            {
                return Err(Error::Invalid);
            }
            state["through"] = json!(end);
            state["after"] = json!(next);
            advance(db, space, &state)?;
        }
        _ => return Err(Error::Invalid),
    }
    Ok(json!({"changed":changed,"retry":false,"cursor":cursor(db,space)?}))
}
