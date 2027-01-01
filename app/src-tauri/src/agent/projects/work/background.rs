use super::*;

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Step {
    id: String,
    objective: String,
    status: Status,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    id: String,
    project_id: String,
    objective: String,
    status: Status,
    unread: bool,
    notify: bool,
    steps: Vec<Step>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ResultAction {
    Read,
    Notify,
}

pub(super) fn install(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS agent_team_results (
           owner TEXT NOT NULL, id TEXT NOT NULL, unread INTEGER NOT NULL DEFAULT 1,
           notified INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(owner,id)
         );
         CREATE TRIGGER IF NOT EXISTS agent_team_result_record AFTER UPDATE OF view ON agent_project_work
         WHEN old.active<>0 AND new.active=0 AND json_type(new.private,'$.team')='object'
              AND new.view->>'status' IN ('completed','paused','failed','timedOut','interrupted')
         BEGIN
           INSERT OR IGNORE INTO agent_team_results(owner,id) VALUES(new.owner,new.id);
         END;
         CREATE TRIGGER IF NOT EXISTS agent_team_result_remove AFTER DELETE ON agent_project_work
         BEGIN
           DELETE FROM agent_team_results WHERE owner=old.owner AND id=old.id;
         END;",
    )?;
    Ok(())
}

fn list(scope: &Scope) -> Result<Vec<Task>> {
    let db = open(scope)?;
    let owner = &scope.storage.owner;
    let ids = {
        let mut statement = db.prepare(
            "SELECT id FROM agent_project_work WHERE owner=?1 AND active<>0
             AND json_type(private,'$.team')='object'",
        )?;
        let rows = statement.query_map([owner], |row| row.get::<_, String>(0))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    for id in ids {
        recover(scope, &db, &mut get(&db, owner, &id)?)?;
    }
    snapshot(&db, owner)
}

pub(super) fn snapshot(db: &Connection, owner: &str) -> Result<Vec<Task>> {
    let mut statement = db.prepare(
        "SELECT w.id,w.project,i.objective,i.status,coalesce(r.unread,0),
                coalesce(r.unread AND NOT r.notified,0),w.view->'teamPlan'->'steps'
         FROM agent_project_work w
         JOIN agent_project_index i ON i.owner=w.owner AND i.id=w.id
         LEFT JOIN agent_team_results r ON r.owner=w.owner AND r.id=w.id
         WHERE w.owner=?1 AND (r.unread=1 OR (w.active<>0 AND json_type(w.private,'$.team')='object'))
         ORDER BY w.active<>0 DESC,w.rowid DESC",
    )?;
    let mut rows = statement.query([owner])?;
    let mut tasks = Vec::new();
    while let Some(row) = rows.next()? {
        tasks.push(Task {
            id: row.get(0)?,
            project_id: row.get(1)?,
            objective: row.get(2)?,
            status: serde_json::from_value(serde_json::Value::String(row.get(3)?))
                .map_err(|_| Failure::Storage)?,
            unread: row.get(4)?,
            notify: row.get(5)?,
            steps: row
                .get::<_, Option<String>>(6)?
                .map(|value| serde_json::from_str(&value))
                .transpose()
                .map_err(|_| Failure::Storage)?
                .unwrap_or_default(),
        });
    }
    Ok(tasks)
}

pub(super) fn acknowledge(
    db: &Connection,
    owner: &str,
    id: &str,
    action: ResultAction,
) -> Result<bool> {
    if Uuid::parse_str(id).is_err() {
        return Err(Failure::Stale);
    }
    let sql = match action {
        ResultAction::Read => "UPDATE agent_team_results SET unread=0,notified=1 WHERE owner=?1 AND id=?2 AND unread=1",
        ResultAction::Notify => "UPDATE agent_team_results SET notified=1 WHERE owner=?1 AND id=?2 AND unread=1 AND notified=0",
    };
    Ok(db.execute(sql, params![owner, id])? == 1)
}

#[tauri::command]
pub async fn list_agent_team_activity(
    app: AppHandle,
    client: State<'_, AccountHttp>,
    account: Option<crate::agent::provider::Account>,
) -> Result<Vec<Task>> {
    let scope = Scope::new(&app, account, &client)?;
    let (scope, tasks) = tauri::async_runtime::spawn_blocking(move || {
        let tasks = list(&scope)?;
        Ok::<_, Failure>((scope, tasks))
    })
    .await
    .map_err(|_| Failure::Storage)??;
    scope.check(&client)?;
    Ok(tasks)
}

#[tauri::command]
pub async fn acknowledge_agent_team_result(
    app: AppHandle,
    client: State<'_, AccountHttp>,
    account: Option<crate::agent::provider::Account>,
    work_id: String,
    action: ResultAction,
) -> Result<bool> {
    let scope = Scope::new(&app, account, &client)?;
    tauri::async_runtime::spawn_blocking(move || {
        use windows::Win32::UI::WindowsAndMessaging::{
            GetForegroundWindow, IsIconic, IsWindowVisible,
        };

        let main = app.get_webview_window("main").ok_or(Failure::Stale)?;
        let hwnd = main.hwnd().map_err(|_| Failure::Stale)?;
        let mut db = open(&scope)?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        scope.while_current(&app.state::<AccountHttp>(), || {
            // The WebView can still report focus after minimize. Check the live window after
            // waiting for SQLite, without asking the UI thread while holding either lock.
            if unsafe {
                IsIconic(hwnd).as_bool()
                    || !IsWindowVisible(hwnd).as_bool()
                    || GetForegroundWindow() != hwnd
            } {
                return Ok(false);
            }
            let changed = acknowledge(&tx, &scope.storage.owner, &work_id, action)?;
            tx.commit()?;
            Ok(changed)
        })?
    })
    .await
    .map_err(|_| Failure::Storage)?
}
