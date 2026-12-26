use super::*;
use crate::{agent::provider::ChatTarget, dpapi::dpapi};

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Grant {
    provider_id: String,
    base_url: String,
    version: u32,
    revisions: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    revision: String,
    text: String,
    enabled: bool,
    project_id: Option<String>,
    directory: Option<String>,
    source: Option<String>,
    source_missing: bool,
}

#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Action {
    List,
    Add {
        text: String,
        project_id: Option<String>,
        source: Option<String>,
    },
    Edit {
        revision: String,
        text: String,
        enabled: bool,
    },
    Delete {
        revision: String,
    },
}

fn protect(owner: &str, revision: &str, bytes: &[u8], seal: bool) -> Result<Vec<u8>> {
    dpapi(
        bytes,
        &serde_json::json!(["aye-memory", owner, revision]).to_string(),
        seal,
    )
    .ok_or(Error::Storage)
}

fn encode(owner: &str, revision: &str, text: &str) -> Result<Vec<u8>> {
    let text = text.trim();
    if text.is_empty() || text.encode_utf16().count() > 600 || text.contains('\0') {
        return Err(Error::Stale);
    }
    protect(owner, revision, text.as_bytes(), true)
}

fn decode(owner: &str, revision: &str, body: &[u8]) -> Result<String> {
    String::from_utf8(protect(owner, revision, body, false)?).map_err(|_| Error::Storage)
}

fn source_exists(
    db: &Connection,
    owner: &str,
    project: Option<&str>,
    source: &str,
) -> Result<bool> {
    let table = if project.is_some() {
        "agent_project_work"
    } else {
        "agent_chats"
    };
    if !db.table_exists(None, table)? {
        return Ok(false);
    }
    Ok(if let Some(id) = project {
        db.query_row("SELECT EXISTS(SELECT 1 FROM agent_project_work WHERE owner=?1 AND project=?2 AND id=?3)",params![owner,id,source],|row|row.get(0))?
    } else {
        db.query_row(
            "SELECT EXISTS(SELECT 1 FROM agent_chats WHERE owner=?1 AND id=?2)",
            params![owner, source],
            |row| row.get(0),
        )?
    })
}

fn change(db: &Connection, owner: &str, action: Action) -> Result<Vec<Entry>> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS agent_memory (
        owner TEXT NOT NULL, revision TEXT NOT NULL, body BLOB NOT NULL, enabled INTEGER NOT NULL,
        project TEXT, directory TEXT, identity TEXT, source TEXT, PRIMARY KEY(owner, revision)
    );",
    )?;
    let next = Uuid::new_v4().to_string();
    let changed = match action {
        Action::List => 1,
        Action::Add {
            text,
            project_id,
            source,
        } => {
            let count: usize = db.query_row(
                "SELECT count(*) FROM agent_memory WHERE owner=?1",
                [owner],
                |r| r.get(0),
            )?;
            if count >= 200 {
                return Err(Error::Busy);
            }
            let (path, identity) = if let Some(id) = &project_id {
                let path = project(db, owner, id)?.path;
                let identity = work::directory_identity(Path::new(&path))
                    .map_err(|_| Error::InvalidDirectory)?;
                (Some(path), Some(identity))
            } else {
                (None, None)
            };
            if let Some(id) = &source {
                if !source_exists(db, owner, project_id.as_deref(), id)? {
                    return Err(Error::Stale);
                }
            }
            db.execute("INSERT INTO agent_memory(owner,revision,body,enabled,project,directory,identity,source) VALUES(?1,?2,?3,1,?4,?5,?6,?7)",
                params![owner,next,encode(owner,&next,&text)?,project_id,path,identity,source])?
        }
        Action::Edit {
            revision,
            text,
            enabled,
        } => db.execute(
            "UPDATE agent_memory SET revision=?3,body=?4,enabled=?5 WHERE owner=?1 AND revision=?2",
            params![owner, revision, next, encode(owner, &next, &text)?, enabled],
        )?,
        Action::Delete { revision } => db.execute(
            "DELETE FROM agent_memory WHERE owner=?1 AND revision=?2",
            params![owner, revision],
        )?,
    };
    if changed != 1 {
        return Err(Error::Stale);
    }
    let mut list = db.prepare("SELECT revision,body,enabled,project,directory,source FROM agent_memory WHERE owner=?1 ORDER BY rowid DESC")?;
    let mut rows = list.query([owner])?;
    let mut entries = vec![];
    while let Some(row) = rows.next()? {
        let revision: String = row.get(0)?;
        let project_id: Option<String> = row.get(3)?;
        let source: Option<String> = row.get(5)?;
        let source_missing = match &source {
            Some(id) => !source_exists(db, owner, project_id.as_deref(), id)?,
            None => false,
        };
        entries.push(Entry {
            text: decode(owner, &revision, &row.get::<_, Vec<u8>>(1)?)?,
            revision,
            enabled: row.get(2)?,
            project_id,
            directory: row.get(4)?,
            source,
            source_missing,
        });
    }
    Ok(entries)
}

impl Grant {
    pub(in crate::agent) fn resolve(
        &self,
        target: &ChatTarget,
        scope: Option<(&str, &str)>,
    ) -> Result<Vec<String>> {
        let mut db = open(&target.storage.db)?;
        let tx = db.transaction()?;
        if let Some((id, identity)) = scope {
            let saved = project(&tx, &target.storage.owner, id)?;
            if work::directory_identity(Path::new(&saved.path)).map_err(|_| Error::Stale)?
                != identity
            {
                return Err(Error::Stale);
            }
        }
        self.read(&tx, target, scope)
    }

    pub(super) fn read(
        &self,
        db: &Connection,
        target: &ChatTarget,
        scope: Option<(&str, &str)>,
    ) -> Result<Vec<String>> {
        let owner = &target.storage.owner;
        let binding = &target.binding;
        if self.provider_id != binding.provider_id
            || self.base_url != binding.profile.base_url
            || self.revisions.is_empty()
            || self.revisions.len() > 8
        {
            return Err(Error::Stale);
        }
        let active: bool = db.query_row("SELECT EXISTS(SELECT 1 FROM providers WHERE owner=?1 AND id=?2 AND base_url=?3 AND version=?4 AND revision=?5 AND credential_id=?6 AND enabled=1 AND is_default=1)",
            params![owner,self.provider_id,self.base_url,self.version,binding.revision,binding.profile.credential_id],|row|row.get(0))?;
        if !active {
            return Err(Error::Stale);
        }
        let (id, identity) = scope.unzip();
        let mut query = db.prepare("SELECT body FROM agent_memory WHERE owner=?1 AND revision=?2 AND enabled=1 AND project IS ?3 AND identity IS ?4")?;
        let mut values = vec![];
        for revision in &self.revisions {
            let body: Vec<u8> = query
                .query_row(params![owner, revision, id, identity], |row| row.get(0))
                .optional()?
                .ok_or(Error::Stale)?;
            values.push(decode(owner, revision, &body)?);
        }
        Ok(values)
    }
}

#[tauri::command]
pub async fn agent_memory(
    app: AppHandle,
    client: State<'_, AccountHttp>,
    account: Option<Account>,
    action: Action,
) -> Result<Vec<Entry>> {
    use tauri::Manager;
    let scope = Scope::new(&app, account, &client)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut db = scope.db()?;
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let result = change(&tx, &scope.storage.owner, action)?;
        scope.while_current(&app.state::<AccountHttp>(), || tx.commit())??;
        Ok(result)
    })
    .await
    .map_err(|_| Error::Storage)?
}

#[cfg(test)]
pub(in crate::agent) fn sample(db: &Connection, project_id: Option<String>) -> String {
    change(
        db,
        "guest",
        Action::Add {
            text: "TEST_ONLY_42".into(),
            project_id,
            source: None,
        },
    )
    .unwrap()
    .remove(0)
    .revision
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn encrypted_memory_survives_reopen_and_detaches_from_deleted_sources() {
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join("agent.sqlite3");
        let db = open(&file).unwrap();
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS agent_chats(owner TEXT,id TEXT);
            INSERT INTO agent_chats(owner,id) VALUES('guest','chat');",
        )
        .unwrap();
        let entry = change(
            &db,
            "guest",
            Action::Add {
                text: "local preference".into(),
                project_id: None,
                source: Some("chat".into()),
            },
        )
        .unwrap()
        .remove(0);
        assert!(!entry.source_missing);
        let blob: Vec<u8> = db
            .query_row("SELECT body FROM agent_memory", [], |r| r.get(0))
            .unwrap();
        assert!(decode("other", &entry.revision, &blob).is_err());
        assert!(!String::from_utf8_lossy(&blob).contains(&entry.text));
        drop(db);
        let db = open(&file).unwrap();
        db.execute("DELETE FROM agent_chats", []).unwrap();
        assert!(change(&db, "other", Action::List).unwrap().is_empty());
        assert!(change(
            &db,
            "other",
            Action::Delete {
                revision: entry.revision.clone()
            }
        )
        .is_err());
        let saved = change(&db, "guest", Action::List).unwrap().remove(0);
        assert!(saved.source_missing);
        assert_eq!(saved.text, entry.text);
        let disabled = change(
            &db,
            "guest",
            Action::Edit {
                revision: saved.revision.clone(),
                text: "updated".into(),
                enabled: false,
            },
        )
        .unwrap()
        .remove(0);
        assert!(!disabled.enabled);
        assert!(change(
            &db,
            "guest",
            Action::Delete {
                revision: saved.revision
            }
        )
        .is_err());
        assert!(change(
            &db,
            "guest",
            Action::Delete {
                revision: disabled.revision
            }
        )
        .unwrap()
        .is_empty());
    }
}
