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
    const PAGE_SIZE: i64 = 25;
    let requested_page = number(&q["page"])?;
    let term = text(&q["search"])?.trim();
    let project = q["projectId"].as_str();
    let month = q["month"].as_str();
    if term.encode_utf16().count() > 100
        || month.is_some_and(|s| crate::earnings::month_parts(s).is_none())
    {
        return Err(Error::Invalid);
    }
    let mut filter = "space=?1 AND restored IS NULL".to_owned();
    if project.is_some() {
        filter.push_str(" AND project=?2");
    }
    if month.is_some() {
        filter.push_str(" AND completed BETWEEN (?3 || '-01') AND (?3 || '-31')");
    }

    // Only keyword searches need a temporary set. Match each record once,
    // keeping just row IDs. The outer query can still use the paging indexes.
    let (hits, membership) = if term.is_empty() {
        (
            format!("NOT MATERIALIZED (SELECT rowid FROM archives WHERE {filter})"),
            "",
        )
    } else {
        let source = if project.is_some() || month.is_some() {
            "archives"
        } else {
            "archives NOT INDEXED"
        };
        let matches = if term.bytes().any(|b| b.is_ascii_alphabetic()) {
            "instr(lower(title),lower(?4)) OR instr(lower(description),lower(?4)) OR instr(lower(project_title),lower(?4))"
        } else {
            "instr(title,?4) OR instr(description,?4) OR instr(project_title,?4)"
        };
        (
            format!("MATERIALIZED (SELECT rowid FROM {source} WHERE {filter} AND ({matches}))"),
            "AND rowid IN hits",
        )
    };
    let mut stmt = db.prepare(&format!(
        "WITH hits AS {hits},
              tally AS MATERIALIZED (
                SELECT count(*) AS n, min(?5, (count(*)-1)/{PAGE_SIZE}) AS page FROM hits
              )
         SELECT id,project,project_title,title,completed,archived,
                (SELECT n FROM tally),(SELECT page FROM tally)
         FROM archives WHERE {filter} {membership}
         ORDER BY completed DESC,archived DESC,id
         LIMIT (SELECT min({PAGE_SIZE},n) FROM tally) OFFSET (SELECT page*{PAGE_SIZE} FROM tally)"
    ))?;
    let mut rows = stmt.query(params![space, project, month, term, requested_page])?;
    let (mut total, mut page) = (0i64, 0i64);
    let mut items = Vec::new();
    while let Some(row) = rows.next()? {
        if items.is_empty() {
            total = row.get(6)?;
            page = row.get(7)?;
        }
        let mut item = json!({
            "id": row.get::<_, String>(0)?,
            "projectId": row.get::<_, String>(1)?,
            "projectTitle": row.get::<_, String>(2)?,
            "title": row.get::<_, String>(3)?,
            "archivedAt": row.get::<_, String>(5)?,
        });
        if let Some(day) = row.get::<_, Option<String>>(4)? {
            item["completedOn"] = json!(day);
        }
        items.push(item);
    }
    Ok(
        json!({"revision":revision(db,space)?,"page":page,"pageSize":PAGE_SIZE,"total":total,"items":items}),
    )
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
