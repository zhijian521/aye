use super::*;

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Query {
    pub(super) selected: Option<String>,
    pub(super) detail: Option<String>,
    #[serde(default)]
    pub(super) tail: bool,
    pub(super) project: Option<String>,
    pub(super) search: Option<String>,
    #[serde(default)]
    pub(super) offset: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub(super) id: String,
    pub(super) root_id: String,
    pub(super) project_id: String,
    directory: String,
    pub(super) objective: String,
    status: String,
}

#[derive(Default, Serialize)]
pub struct Page {
    pub(super) sessions: Vec<Summary>,
    pub(super) thread: Vec<Work>,
    pub(super) more: Vec<String>,
    pub(super) tail: bool,
}

// Derived, local metadata only. Existing receipts and private recovery data are untouched.
pub(super) fn install(db: &Connection) -> Result<()> {
    let installed:bool=db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='agent_project_index')",
        [], |row|row.get(0))?;
    if installed {
        return Ok(());
    }
    let tx = db.unchecked_transaction()?;
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS agent_project_index(
          owner TEXT NOT NULL, id TEXT NOT NULL, project TEXT NOT NULL, parent TEXT,
          objective TEXT NOT NULL, directory TEXT NOT NULL, status TEXT NOT NULL,
          PRIMARY KEY(owner,id));
         CREATE INDEX IF NOT EXISTS agent_project_children ON agent_project_index(owner,project,parent);
         INSERT OR IGNORE INTO agent_project_index
          SELECT owner,id,project,view->>'parentId',view->>'objective',view->>'directory',view->>'status'
          FROM agent_project_work ORDER BY rowid;
         CREATE TRIGGER IF NOT EXISTS agent_project_index_add AFTER INSERT ON agent_project_work BEGIN
          INSERT INTO agent_project_index VALUES(new.owner,new.id,new.project,new.view->>'parentId',
            new.view->>'objective',new.view->>'directory',new.view->>'status');
         END;
         CREATE TRIGGER IF NOT EXISTS agent_project_index_status AFTER UPDATE OF view ON agent_project_work BEGIN
          UPDATE agent_project_index SET status=new.view->>'status' WHERE owner=new.owner AND id=new.id;
         END;
         CREATE TRIGGER IF NOT EXISTS agent_project_index_remove AFTER DELETE ON agent_project_work BEGIN
          DELETE FROM agent_project_index WHERE owner=old.owner AND id=old.id;
         END;",
    )?;
    tx.commit()?;
    Ok(())
}

const SIZE: u32 = 24;

pub(super) fn page(db: &Connection, owner: &str, query: Query) -> Result<Page> {
    let mut result = Page::default();
    if let Some(id) = query.detail {
        result.thread.push(get(db, owner, &id)?);
        return Ok(result);
    }
    let search = query.search.unwrap_or_default();
    if search.len() > 2048 {
        return Err(Failure::InvalidInput);
    }
    // Each leaf represents one continuation. A missing parent starts a readable fragment.
    let mut statement = db.prepare(
        "WITH RECURSIVE tree(id,project,root,matched) AS (
           SELECT i.id,i.project,i.id,instr(lower(i.directory||char(10)||i.objective),lower(?2))>0
           FROM agent_project_index i
           WHERE i.owner=?1 AND (?3 IS NULL OR i.project=?3)
           AND NOT EXISTS (SELECT 1 FROM agent_project_index p WHERE p.owner=i.owner AND p.id=i.parent AND p.project=i.project)
           UNION ALL
           SELECT c.id,c.project,t.root,t.matched OR instr(lower(c.objective),lower(?2))>0
           FROM tree t JOIN agent_project_index c ON c.owner=?1 AND c.project=t.project AND c.parent=t.id
         ), leaves AS (
           SELECT i.id,t.root,i.project,i.directory,r.objective,i.status,i.rowid AS seq,
             row_number() OVER (PARTITION BY i.project ORDER BY i.rowid DESC) AS rank
           FROM tree t JOIN agent_project_index i ON i.owner=?1 AND i.id=t.id
           JOIN agent_project_index r ON r.owner=i.owner AND r.id=t.root
           WHERE t.matched AND NOT EXISTS(
             SELECT 1 FROM agent_project_index c WHERE c.owner=i.owner AND c.project=i.project AND c.parent=i.id)
         )
         SELECT id,root,project,directory,objective,status,rank FROM leaves
         WHERE (rank>?4 AND rank<=?5) OR id=?6 OR (?4=0 AND ?2='' AND status IN ('queued','planning','awaitingEdit','awaitingCheck','checking','editing'))
         ORDER BY seq DESC")?;
    let mut rows = statement.query(params![
        owner,
        search,
        query.project,
        query.offset,
        u64::from(query.offset) + u64::from(SIZE) + 1,
        query.selected
    ])?;
    while let Some(row) = rows.next()? {
        let item = Summary {
            id: row.get(0)?,
            root_id: row.get(1)?,
            project_id: row.get(2)?,
            directory: row.get(3)?,
            objective: row.get(4)?,
            status: row.get(5)?,
        };
        if row.get::<_, u64>(6)? == u64::from(query.offset) + u64::from(SIZE) + 1 {
            result.more.push(item.project_id.clone());
            if Some(&item.id) != query.selected.as_ref()
                && !matches!(
                    item.status.as_str(),
                    "queued"
                        | "planning"
                        | "awaitingEdit"
                        | "awaitingCheck"
                        | "checking"
                        | "editing"
                )
            {
                continue;
            }
        }
        result.sessions.push(item);
    }

    if let Some(selected) = query.selected {
        // Never expose private backups or resend large diffs when polling.
        result.tail = query.tail;
        let mut chain = db.prepare(
            "WITH RECURSIVE chain(id,project,parent) AS (
               SELECT id,project,parent FROM agent_project_index WHERE owner=?1 AND id=?2
               UNION
               SELECT p.id,p.project,p.parent FROM agent_project_index p JOIN chain c
                 ON p.id=c.parent AND p.project=c.project AND p.owner=?1 AND ?3=0
             )
             SELECT w.view,
               CASE WHEN w.view->>'access'='read' AND w.view->>'team' IS NULL THEN w.private->'team' END
             FROM chain c JOIN agent_project_work w ON w.id=c.id AND w.owner=?1 ORDER BY w.rowid")?;
        let mut rows = chain.query(params![owner, selected, query.tail])?;
        while let Some(row) = rows.next()? {
            let mut item: Work =
                serde_json::from_str(&row.get::<_, String>(0)?).map_err(|_| Failure::Storage)?;
            // Recover the public team receipt for tasks recorded before the engineering UI.
            if let Some(snapshot) = row.get::<_, Option<String>>(1)? {
                let snapshot: team::Snapshot =
                    serde_json::from_str(&snapshot).map_err(|_| Failure::Storage)?;
                item.team_view = Some(snapshot.view());
            }
            for edit in &mut item.edits {
                edit.before = String::new();
                edit.after = String::new();
            }
            result.thread.push(item);
        }
    }
    Ok(result)
}

pub(super) fn list(scope: &Scope, query: Query) -> Result<Page> {
    let db = open(scope)?;
    let mut active =
        db.prepare("SELECT id FROM agent_project_work WHERE owner=?1 AND active<>0")?;
    let ids = active
        .query_map([&scope.storage.owner], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for id in ids {
        recover(scope, &db, &mut get(&db, &scope.storage.owner, &id)?)?;
    }
    page(&db, &scope.storage.owner, query)
}
