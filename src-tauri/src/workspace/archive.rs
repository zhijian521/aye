use super::*;
const INBOX: &str = "00000000-0000-4000-8000-000000000001";

fn cutoff(db: &Connection, day: &str, months: i32) -> Result<String> {
    // The last day includes anniversaries clamped to this shorter month.
    let shift = format!("-{months} months");
    Ok(db.query_row("SELECT CASE WHEN date(?1,'+1 day','start of month')=date(?1,'+1 day')
      THEN date(?1,'start of month',?2,'+1 month','-1 day')
      ELSE min(date(?1,'start of month',?2,'+1 month','-1 day'),date(?1,'start of month',?2,printf('+%d days',cast(strftime('%d',?1) AS integer)-1))) END",
      params![day,shift],|r|r.get(0))?)
}

pub(super) fn move_completed(
    db: &Connection,
    space: &str,
    scope: &str,
    now: &str,
) -> Result<Value> {
    let today = now.get(..10).ok_or(Error::Invalid)?;
    let bound = match scope {
        "automatic" => Some(cutoff(db, today, 3)?),
        "olderThanMonth" => Some(cutoff(db, today, 1)?),
        "olderThanWeek" => Some(db.query_row("SELECT date(?,'-7 days')", [today], |r| r.get(0))?),
        "all" => None,
        _ => return Err(Error::Invalid),
    };
    let mut insert=db.prepare("INSERT INTO archives(space,id,project,task,project_title,title,description,completed,archived,snapshot)
       VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(space,project,task) DO UPDATE SET project_title=excluded.project_title,title=excluded.title,
       description=excluded.description,completed=excluded.completed,archived=excluded.archived,restored=NULL,snapshot=excluded.snapshot WHERE restored IS NOT NULL")?;
    let mut query=db.prepare("SELECT t.project,t.id,json_extract(p.data,'$.title'),t.data FROM tasks t
      JOIN projects p ON t.space=p.space AND t.project=p.id WHERE t.space=?1 AND json_extract(t.data,'$.completed')=1
      AND (?2 IS NULL OR json_extract(t.data,'$.completedOn')<=?2)
      AND (?3=0 OR NOT EXISTS(SELECT 1 FROM archives a WHERE a.space=t.space AND a.task=t.id AND a.restored>=date(?2,'+1 day'))) LIMIT CASE WHEN ?3 THEN 100 ELSE -1 END")?;
    let items = query
        .query_map(params![space, bound, scope == "automatic"], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut changes = Vec::new();
    for (pid, id, project, raw) in items {
        let task = decode(&raw)?;
        let aid = uuid();
        if insert.execute(params![
            space,
            aid,
            pid,
            id,
            project,
            text(&task["title"])?,
            text(&task["description"])?,
            task["completedOn"].as_str(),
            now,
            raw
        ])? != 1
        {
            return Err(Error::Conflict);
        }
        let key: String = db.query_row(
            "SELECT id FROM archives WHERE space=? AND project=? AND task=?",
            params![space, pid, id],
            |r| r.get(0),
        )?;
        db.execute(
            "DELETE FROM tasks WHERE space=? AND project=? AND id=?",
            params![space, pid, id],
        )?;
        changes.push(json!({"projectId":pid,"id":id,"archiveId":key,"snapshot":task}));
    }
    if !changes.is_empty() {
        db.execute("DELETE FROM projects WHERE space=?1 AND id=?2 AND NOT EXISTS(SELECT 1 FROM tasks WHERE space=?1 AND project=?2)",params![space,INBOX])?;
        db.execute("UPDATE spaces SET revision=revision+1 WHERE id=?", [space])?;
    }
    Ok(json!({"archived":changes.len(),"changes":changes}))
}

fn restore(db: &Connection, space: &str, id: &str, now: &str) -> Result<Value> {
    let (pid, raw): (String, String) = db
        .query_row(
            "SELECT project,snapshot FROM archives WHERE space=? AND id=? AND restored IS NULL",
            params![space, id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .ok_or(Error::Conflict)?;
    let task = decode(&raw)?;
    board::validate_task(&task)?;
    let usable:bool=db.query_row("SELECT EXISTS(SELECT 1 FROM projects WHERE space=? AND id=? AND json_extract(data,'$.archived')=0)",params![space,pid],|r|r.get(0))?;
    let target = if usable { pid.as_str() } else { INBOX };
    if !usable {
        let project = json!({"id":INBOX,"title":"收件箱","archived":false});
        db.execute("INSERT OR IGNORE INTO projects SELECT ?1,?2,coalesce(max(position),-1)+1,?3 FROM projects WHERE space=?1",params![space,INBOX,project.to_string()])?;
    }
    let task_id = text(&task["id"])?;
    if target!=pid && db.query_row("SELECT EXISTS(SELECT 1 FROM archives WHERE space=? AND project=? AND task=? AND restored IS NULL)",params![space,target,task_id],|r|r.get::<_,bool>(0))?{return Err(Error::Conflict)}
    db.execute("INSERT INTO tasks SELECT ?1,?2,?3,coalesce(max(position),-1)+1,?4 FROM tasks WHERE space=?1 AND project=?2",params![space,target,task_id,raw])?;
    db.execute(
        "UPDATE archives SET restored=? WHERE space=? AND id=?",
        params![now, space, id],
    )?;
    db.execute("UPDATE spaces SET revision=revision+1 WHERE id=?", [space])?;
    Ok(json!({"projectId":target,"id":task_id,"archiveId":id,"snapshot":task}))
}

fn list(db: &Connection, space: &str, q: &Value) -> Result<Value> {
    let page = number(&q["page"])?;
    let term = text(&q["search"])?.trim();
    let project = q["projectId"].as_str();
    let month = q["month"].as_str();
    if term.encode_utf16().count() > 100
        || month.is_some_and(|s| crate::earnings::month_parts(s).is_none())
    {
        return Err(Error::Invalid);
    }
    let mut filter = "space=? AND restored IS NULL".to_owned();
    let mut args: Vec<rusqlite::types::Value> = vec![space.to_string().into()];
    if let Some(id) = project {
        filter.push_str(" AND project=?");
        args.push(id.to_owned().into());
    }
    if let Some(ym) = month {
        filter.push_str(" AND completed BETWEEN ? AND ?");
        args.push(format!("{ym}-01").into());
        args.push(format!("{ym}-31").into());
    }
    // History is ordered by completion, not disk location. Scan rows sequentially for
    // substring search to avoid random reads through the completion index.
    let source = if term.is_empty() || project.is_some() || month.is_some() {
        "archives"
    } else {
        "archives NOT INDEXED"
    };
    if !term.is_empty() {
        if term.bytes().any(|b| b.is_ascii_alphabetic()) {
            filter.push_str(" AND (instr(lower(title),lower(?)) OR instr(lower(description),lower(?)) OR instr(lower(project_title),lower(?)))");
        } else {
            filter.push_str(
                " AND (instr(title,?) OR instr(description,?) OR instr(project_title,?))",
            );
        }
        for _ in 0..3 {
            args.push(term.to_string().into())
        }
    }
    let total: i64 = db.query_row(
        &format!("SELECT count(*) FROM {source} WHERE {filter}"),
        rusqlite::params_from_iter(&args),
        |r| r.get(0),
    )?;
    let page = page.min((total - 1).max(0) / 25);
    args.push((page * 25).into());
    let mut stmt = db.prepare(&format!(
        "SELECT id,project,project_title,title,completed,archived FROM {source} WHERE {filter}
      ORDER BY completed DESC,archived DESC,id LIMIT 25 OFFSET ?"
    ))?;
    let items=stmt.query_map(rusqlite::params_from_iter(&args),|r|{
        let mut item=json!({"id":r.get::<_,String>(0)?,"projectId":r.get::<_,String>(1)?,"projectTitle":r.get::<_,String>(2)?,
          "title":r.get::<_,String>(3)?,"archivedAt":r.get::<_,String>(5)?});
        if let Some(day)=r.get::<_,Option<String>>(4)?{item["completedOn"]=json!(day)}
        Ok(item)
    })?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(json!({"page":page,"pageSize":25,"total":total,"items":items}))
}

fn stats(db: &Connection, space: &str) -> Result<Value> {
    let total: i64 = db.query_row(
        "SELECT count(*) FROM archives WHERE space=? AND restored IS NULL",
        [space],
        |r| r.get(0),
    )?;
    let mut stmt=db.prepare("SELECT substr(completed,1,7),count(*) FROM archives INDEXED BY history_month WHERE space=? AND restored IS NULL AND completed IS NOT NULL GROUP BY 1 ORDER BY 1 DESC LIMIT 12")?;
    let months = stmt
        .query_map([space], |r| {
            Ok(json!({"month":r.get::<_,String>(0)?,"count":r.get::<_,i64>(1)?}))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut stmt=db.prepare("SELECT project,max(project_title),count(*) FROM archives INDEXED BY history_groups WHERE space=? AND restored IS NULL GROUP BY project ORDER BY 3 DESC,2,1 LIMIT 8")?;
    let projects=stmt.query_map([space],|r|Ok(json!({"id":r.get::<_,String>(0)?,"title":r.get::<_,String>(1)?,"count":r.get::<_,i64>(2)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(json!({"total":total,"months":months,"projects":projects}))
}
pub(super) fn run(db: &Connection, space: &str, req: &Value) -> Result<Value> {
    match text(&req["op"])? {
        "history" => list(db, space, &req["query"]),
        "stats" => stats(db, space),
        "detail" => {
            let row: Option<String> = db
                .query_row(
                    "SELECT snapshot FROM archives WHERE space=? AND id=? AND restored IS NULL",
                    params![space, text(&req["id"])?],
                    |r| r.get(0),
                )
                .optional()?;
            decode(&row.ok_or(Error::Conflict)?)
        }
        op => {
            let now: String =
                db.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')", [], |r| {
                    r.get(0)
                })?;
            if op == "restore" {
                return restore(db, space, text(&req["id"])?, &now);
            }
            let automatic = req["scope"] == "automatic";
            if automatic && db.query_row("SELECT EXISTS(SELECT 1 FROM sync_state WHERE space=? AND module='archive-day' AND data=date('now'))",[space],|r|r.get::<_,bool>(0))? {
                return Ok(json!({"archived":0,"changes":[]}))
            }
            let result = move_completed(db, space, text(&req["scope"])?, &now)?;
            if automatic && number(&result["archived"])? < 100 {
                db.execute(
                    "INSERT OR REPLACE INTO sync_state VALUES(?,'archive-day',date('now'))",
                    [space],
                )?;
            }
            Ok(result)
        }
    }
}
