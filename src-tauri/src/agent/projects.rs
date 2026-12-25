use super::provider::{self, Account};
use crate::account::AccountHttp;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path, sync::Arc};
use tauri::{AppHandle, State, WebviewWindow};
use tokio::sync::Semaphore;
use uuid::Uuid;

mod inspection;
mod picker;
#[cfg(test)]
mod tests;
pub mod work;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Error {
    Dialog,
    OpenFolder,
    Busy,
    InvalidDirectory,
    Missing,
    Stale,
    SignInRequired,
    Storage,
    ServiceUnavailable,
}

type Result<T> = std::result::Result<T, Error>;

impl From<rusqlite::Error> for Error {
    fn from(_: rusqlite::Error) -> Self {
        Self::Storage
    }
}

impl From<provider::Error> for Error {
    fn from(error: provider::Error) -> Self {
        match error {
            provider::Error::SignInRequired => Self::SignInRequired,
            _ => Self::Storage,
        }
    }
}

pub struct ProjectState(Arc<Semaphore>);

impl Default for ProjectState {
    fn default() -> Self {
        Self(Arc::new(Semaphore::new(1)))
    }
}

pub(super) struct Scope {
    pub(super) storage: provider::ChatStorage,
    account: Option<Account>,
    generation: u64,
}

impl Scope {
    pub(super) fn new(
        app: &AppHandle,
        account: Option<Account>,
        client: &AccountHttp,
    ) -> Result<Self> {
        let generation = client.session_generation().ok_or(Error::Storage)?;
        if let Some(account) = &account {
            if account.verified_session(client)? != generation {
                return Err(Error::Stale);
            }
        }
        Ok(Self {
            storage: provider::agent_storage(app, account.as_ref())?,
            account,
            generation,
        })
    }

    pub(super) fn check(&self, client: &AccountHttp) -> Result<()> {
        if client.session_generation() != Some(self.generation)
            || self
                .account
                .as_ref()
                .is_some_and(|account| account.verified_session(client) != Ok(self.generation))
        {
            return Err(Error::Stale);
        }
        Ok(())
    }

    fn while_current<T>(&self, client: &AccountHttp, operation: impl FnOnce() -> T) -> Result<T> {
        let identity = self.account.as_ref().map(Account::identity);
        client
            .with_current_session(self.generation, identity, operation)
            .ok_or(Error::Stale)
    }

    fn db(&self) -> Result<Connection> {
        open(&self.storage.db)
    }
}

pub(super) fn open(path: &Path) -> Result<Connection> {
    let db = provider::store::open(path)?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS agent_projects (
           owner TEXT NOT NULL, id TEXT NOT NULL, directory TEXT NOT NULL, service_id TEXT,
           PRIMARY KEY (owner, id), UNIQUE (owner, directory)
         );",
    )?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS agent_project_routes (
           owner TEXT NOT NULL, project TEXT NOT NULL, revision INTEGER NOT NULL,
           PRIMARY KEY(owner,project)
         );
         CREATE TABLE IF NOT EXISTS agent_project_preferences (
           owner TEXT PRIMARY KEY, engine TEXT NOT NULL CHECK(engine IN ('opencode','codex'))
         );
         CREATE TABLE IF NOT EXISTS agent_project_pins (
           owner TEXT NOT NULL, project TEXT NOT NULL, PRIMARY KEY(owner,project)
         );",
    )?;
    Ok(db)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    id: String,
    path: String,
    service_id: Option<String>,
    pinned: bool,
}

#[derive(Serialize)]
struct Service {
    id: String,
    name: String,
    enabled: bool,
}

#[derive(Serialize)]
pub struct Catalog {
    engine: work::EngineKind,
    projects: Vec<Project>,
    services: Vec<Service>,
}

fn read_project(row: &rusqlite::Row<'_>) -> rusqlite::Result<Project> {
    Ok(Project {
        id: row.get(0)?,
        path: row.get(1)?,
        service_id: row.get(2)?,
        pinned: row.get(3)?,
    })
}

fn catalog(db: &Connection, owner: &str) -> Result<Catalog> {
    let mut projects = db.prepare(
        "SELECT p.id,p.directory,p.service_id,h.project IS NOT NULL FROM agent_projects p
         LEFT JOIN agent_project_pins h ON h.owner=p.owner AND h.project=p.id
         WHERE p.owner=?1 ORDER BY p.rowid DESC",
    )?;
    let projects = projects
        .query_map([owner], read_project)?
        .collect::<rusqlite::Result<_>>()?;
    let mut services =
        db.prepare("SELECT id, name, enabled FROM providers WHERE owner=?1 ORDER BY rowid")?;
    let services = services
        .query_map([owner], |row| {
            Ok(Service {
                id: row.get(0)?,
                name: row.get(1)?,
                enabled: row.get(2)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    let engine = active_engine(db, owner)?;
    Ok(Catalog {
        projects,
        services,
        engine,
    })
}

pub(super) fn active_engine(db: &Connection, owner: &str) -> Result<work::EngineKind> {
    let value: Option<String> = db
        .query_row(
            "SELECT engine FROM agent_project_preferences WHERE owner=?1",
            [owner],
            |r| r.get(0),
        )
        .optional()?;
    let engine = match value.as_deref() {
        Some("opencode") => work::EngineKind::Opencode,
        None | Some("codex") => work::EngineKind::Codex,
        _ => return Err(Error::Storage),
    };
    Ok(engine)
}

fn project(db: &Connection, owner: &str, id: &str) -> Result<Project> {
    db.query_row(
        "SELECT p.id,p.directory,p.service_id,h.project IS NOT NULL FROM agent_projects p
         LEFT JOIN agent_project_pins h ON h.owner=p.owner AND h.project=p.id
         WHERE p.owner=?1 AND p.id=?2",
        params![owner, id],
        read_project,
    )
    .optional()?
    .ok_or(Error::Missing)
}

fn remember(db: &Connection, owner: &str, path: &str) -> Result<Project> {
    Ok(db.query_row(
        "INSERT INTO agent_projects (owner, id, directory) VALUES (?1, ?2, ?3)
         ON CONFLICT(owner, directory) DO UPDATE SET directory=excluded.directory
         RETURNING id,directory,service_id,EXISTS(SELECT 1 FROM agent_project_pins h
           WHERE h.owner=agent_projects.owner AND h.project=agent_projects.id)",
        params![owner, Uuid::new_v4().to_string(), path],
        read_project,
    )?)
}

#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum ProjectAction {
    SetService { service_id: Option<String> },
    Forget,
    Pin,
    Unpin,
}

fn manage(db: &mut Connection, owner: &str, id: &str, action: ProjectAction) -> Result<Catalog> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    project(&tx, owner, id)?;
    match &action {
        ProjectAction::SetService { service_id } => {
            if let Some(service_id) = &service_id {
                let available: bool = tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM providers WHERE owner=?1 AND id=?2 AND enabled=1)",
                    params![owner, service_id],
                    |row| row.get(0),
                )?;
                if !available {
                    return Err(Error::ServiceUnavailable);
                }
            }
            let updated = tx.execute(
                "UPDATE agent_projects SET service_id=?3 WHERE owner=?1 AND id=?2 AND service_id IS NOT ?3",
                params![owner, id, service_id],
            )?;
            if updated != 0 {
                tx.execute(
                    "INSERT INTO agent_project_routes(owner,project,revision) VALUES (?1,?2,1)
                     ON CONFLICT(owner,project) DO UPDATE SET revision=revision+1",
                    params![owner, id],
                )?;
            }
        }
        ProjectAction::Pin => {
            tx.execute(
                "INSERT OR IGNORE INTO agent_project_pins(owner,project) VALUES(?1,?2)",
                params![owner, id],
            )?;
        }
        ProjectAction::Unpin | ProjectAction::Forget => {
            tx.execute(
                "DELETE FROM agent_project_pins WHERE owner=?1 AND project=?2",
                params![owner, id],
            )?;
        }
    }
    if matches!(action, ProjectAction::Forget) {
        tx.execute(
            "DELETE FROM agent_project_routes WHERE owner=?1 AND project=?2",
            params![owner, id],
        )?;
        tx.execute(
            "DELETE FROM agent_projects WHERE owner=?1 AND id=?2",
            params![owner, id],
        )?;
    }
    let result = catalog(&tx, owner)?;
    tx.commit()?;
    Ok(result)
}

fn save_engine(db: &Connection, owner: &str, engine: work::EngineKind) -> Result<()> {
    let value = match engine {
        work::EngineKind::Opencode => "opencode",
        work::EngineKind::Codex => "codex",
    };
    db.execute(
        "INSERT INTO agent_project_preferences(owner,engine) VALUES (?1,?2)
         ON CONFLICT(owner) DO UPDATE SET engine=excluded.engine",
        params![owner, value],
    )?;
    Ok(())
}

#[tauri::command]
pub fn set_agent_project_engine(
    app: AppHandle,
    client: State<'_, AccountHttp>,
    account: Option<Account>,
    engine: work::EngineKind,
) -> Result<()> {
    let scope = Scope::new(&app, account, &client)?;
    let db = scope.db()?;
    scope.while_current(&client, || save_engine(&db, &scope.storage.owner, engine))?
}

#[tauri::command]
pub fn list_agent_projects(
    app: AppHandle,
    client: State<'_, AccountHttp>,
    account: Option<Account>,
) -> Result<Catalog> {
    let scope = Scope::new(&app, account, &client)?;
    let db = scope.db()?;
    let result = catalog(&db, &scope.storage.owner)?;
    scope.check(&client)?;
    Ok(result)
}

#[tauri::command]
pub async fn choose_agent_project(
    app: AppHandle,
    window: WebviewWindow,
    client: State<'_, AccountHttp>,
    state: State<'_, ProjectState>,
    account: Option<Account>,
) -> Result<Option<Project>> {
    let scope = Scope::new(&app, account, &client)?;
    let permit = state
        .0
        .clone()
        .try_acquire_owned()
        .map_err(|_| Error::Busy)?;
    let owner = window.hwnd().map_err(|_| Error::Dialog)?.0 as isize;
    let path = tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let Some(path) = picker::choose(owner).map_err(|_| Error::Dialog)? else {
            return Ok(None);
        };
        let path = inspection::directory(&path).map_err(|_| Error::InvalidDirectory)?;
        Ok::<_, Error>(Some(
            path.into_os_string()
                .into_string()
                .map_err(|_| Error::InvalidDirectory)?,
        ))
    })
    .await
    .map_err(|_| Error::Dialog)??;
    let Some(path) = path else { return Ok(None) };
    scope.check(&client)?;
    let db = scope.db()?;
    Ok(Some(remember(&db, &scope.storage.owner, &path)?))
}

#[tauri::command]
pub async fn read_agent_project(
    app: AppHandle,
    state: State<'_, ProjectState>,
    client: State<'_, AccountHttp>,
    account: Option<Account>,
    project_id: String,
) -> Result<inspection::Snapshot> {
    let permit = state
        .0
        .clone()
        .try_acquire_owned()
        .map_err(|_| Error::Busy)?;
    let scope = Scope::new(&app, account, &client)?;
    let saved = project(&scope.db()?, &scope.storage.owner, &project_id)?;
    let result = tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        inspection::inspect(Path::new(&saved.path))
    })
    .await
    .map_err(|_| Error::Storage)?;
    scope.check(&client)?;
    project(&scope.db()?, &scope.storage.owner, &project_id)?;
    Ok(result)
}

#[tauri::command]
pub fn open_agent_project_folder(
    app: AppHandle,
    client: State<'_, AccountHttp>,
    account: Option<Account>,
    project_id: String,
) -> Result<()> {
    use windows::{
        core::{w, PCWSTR},
        Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
    };
    let scope = Scope::new(&app, account, &client)?;
    let saved = project(&scope.db()?, &scope.storage.owner, &project_id)?;
    let mut boundary = inspection::DirectoryBoundary::default();
    let directory = boundary
        .local_path(Path::new(&saved.path))
        .map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                Error::Missing
            } else {
                Error::InvalidDirectory
            }
        })?;
    let path = directory.to_str().ok_or(Error::InvalidDirectory)?;
    let path = path.strip_prefix(r"\\?\").unwrap_or(path);
    let path: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
    let result = scope.while_current(&client, || unsafe {
        ShellExecuteW(
            None,
            w!("explore"),
            PCWSTR(path.as_ptr()),
            None,
            None,
            SW_SHOWNORMAL,
        )
    })?;
    drop(boundary);
    if result.0 as isize > 32 {
        Ok(())
    } else {
        Err(Error::OpenFolder)
    }
}

#[tauri::command]
pub fn manage_agent_project(
    app: AppHandle,
    client: State<'_, AccountHttp>,
    account: Option<Account>,
    project_id: String,
    action: ProjectAction,
) -> Result<Catalog> {
    let scope = Scope::new(&app, account, &client)?;
    let mut db = scope.db()?;
    scope.check(&client)?;
    manage(&mut db, &scope.storage.owner, &project_id, action)
}

fn is_link(metadata: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    metadata.file_attributes() & 0x400 != 0
}
