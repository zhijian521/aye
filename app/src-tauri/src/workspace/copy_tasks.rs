use super::*;
const INBOX: &str = "00000000-0000-4000-8000-000000000001";

// A separate copy gets new identifiers, so even coincident UUIDs cannot overwrite cloud records.
pub(super) fn run(db: &Connection, space: &str, req: &Value) -> Result<Value> {
    if !outbox::account(db, space)? {
        return Err(Error::Denied);
    }
    let source: String = db.query_row("SELECT local_id FROM context", [], |r| r.get(0))?;
    if req["source"] != source || outbox::account(db, &source)? {
        return Err(Error::Changed);
    }
    let key = format!("copied:{source}");
    if db.query_row(
        "SELECT EXISTS(SELECT 1 FROM migrations WHERE space=? AND kind=?)",
        params![space, key],
        |r| r.get::<_, bool>(0),
    )? {
        return Ok(json!(false));
    }
    let board = board::read(db, &source)?;
    if board["revision"] != req["revision"] {
        return Err(Error::Changed);
    }
    snapshot_both(db, &source, space)?;
    let mut target = board::read(db, space)?;
    target["revision"] = json!(number(&target["revision"])? + 1);
    let projects = target["projects"].as_array_mut().unwrap();
    let mut commands = Vec::new();
    let mut mapping = json!({});
    for mut p in board["projects"].as_array().unwrap().iter().cloned() {
        let original = text(&p["id"])?.to_owned();
        let id = if original == INBOX {
            original.clone()
        } else {
            uuid()
        };
        mapping[&original] = json!(id);
        p["id"] = json!(id);
        if id != INBOX {
            let mut cmd = json!({"type":"project.create","id":id,"title":p["title"]});
            for k in ["description", "dueDate"] {
                if let Some(v) = p.get(k) {
                    cmd[k] = v.clone()
                }
            }
            commands.push(json!({"command":cmd,"base":null}));
        }
        let offset = projects
            .iter()
            .find(|v| v["id"] == id)
            .and_then(|p| p["tasks"].as_array())
            .map_or(0, Vec::len);
        for (index, t) in p["tasks"].as_array_mut().unwrap().iter_mut().enumerate() {
            t["id"] = json!(uuid());
            commands.push(json!({"command":{"type":"task.restore","id":t["id"],"projectId":id,"task":t,"index":index+offset},"base":null}));
        }
        if p["archived"] == true {
            commands.push(json!({"command":{"type":"project.archive","id":id,"archived":true},"base":{"id":id,"archived":false}}));
        }
        if let Some(current) = projects.iter_mut().find(|v| v["id"] == id) {
            current["tasks"]
                .as_array_mut()
                .unwrap()
                .extend(p["tasks"].as_array().unwrap().clone());
        } else {
            projects.push(p);
        }
    }
    board::write(db, space, &target)?;
    for body in commands {
        outbox::enqueue(db, space, &uuid(), &body)?;
    }
    db.execute(
        "INSERT INTO migrations VALUES(?,?,?,?)",
        params![space, key, checksum(&board), mapping.to_string()],
    )?;
    Ok(json!(true))
}
fn snapshot_both(db: &Connection, source: &str, space: &str) -> Result<()> {
    backup::snapshot(db, source)?;
    backup::snapshot(db, space)
}
