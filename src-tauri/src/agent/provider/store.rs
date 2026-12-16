use super::{Action, Draft, Error, Result, Selection};
use crate::dpapi::dpapi;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::Serialize;
use std::path::Path;
use std::time::SystemTime;
use uuid::Uuid;
use zeroize::Zeroizing;

impl From<rusqlite::Error> for Error {
    fn from(_: rusqlite::Error) -> Self {
        Self::Storage
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Provider {
    pub id: String,
    pub revision: u32,
    pub credential_id: String,
    #[serde(flatten)]
    pub draft: Draft,
    #[serde(skip)]
    pub sealed: Vec<u8>,
}

impl Provider {
    fn binding(&self, owner: &str) -> String {
        let scope = serde_json::json!([owner, self.id, self.credential_id, self.draft.base_url]);
        format!("aye/agent/key/v1/{scope}")
    }

    pub fn open_key(&self, owner: &str) -> Result<Zeroizing<Vec<u8>>> {
        let bytes = dpapi(&self.sealed, &self.binding(owner), false).ok_or(Error::KeyRequired)?;
        Ok(Zeroizing::new(bytes))
    }

    pub fn bind(owner: &str, id: String, draft: Draft, key: &str) -> Result<Self> {
        if key.is_empty() || key.len() > 4096 || !key.bytes().all(|byte| byte.is_ascii_graphic()) {
            return Err(Error::InvalidKey);
        }
        let mut pending = Self {
            id,
            revision: 0,
            credential_id: Uuid::new_v4().to_string(),
            draft,
            sealed: Vec::new(),
        };
        pending.sealed =
            dpapi(key.as_bytes(), &pending.binding(owner), true).ok_or(Error::Storage)?;
        Ok(pending)
    }
}

// The original providers and credentials tables already support multiple rows.
// Extend them in place so existing DPAPI bindings and chat revisions stay valid.
pub(super) const SCHEMA: &str = "PRAGMA foreign_keys = ON;
         CREATE TABLE IF NOT EXISTS providers (
           owner TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL,
           name TEXT NOT NULL, base_url TEXT NOT NULL, model TEXT NOT NULL,
           credential_id TEXT NOT NULL, is_default INTEGER NOT NULL,
           PRIMARY KEY (owner, id)
         );
         CREATE UNIQUE INDEX IF NOT EXISTS default_provider ON providers(owner) WHERE is_default=1;
         CREATE TABLE IF NOT EXISTS credentials (
           owner TEXT NOT NULL, provider_id TEXT NOT NULL, id TEXT NOT NULL,
           alias TEXT NOT NULL, sealed BLOB NOT NULL,
           PRIMARY KEY (owner, provider_id, id),
           FOREIGN KEY (owner, provider_id) REFERENCES providers(owner, id) ON DELETE CASCADE
         );";

fn has_column(db: &Connection, column: &str) -> rusqlite::Result<bool> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('providers') WHERE name=?1)",
        [column],
        |row| row.get(0),
    )
}

pub fn open(path: &Path) -> Result<Connection> {
    let mut db = Connection::open(path)?;
    db.execute_batch(SCHEMA)?;
    if !has_column(&db, "version")? {
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if !has_column(&tx, "version")? {
            tx.execute_batch(
                "ALTER TABLE providers ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
                ALTER TABLE providers ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1;
                ALTER TABLE providers ADD COLUMN effort TEXT;
                ALTER TABLE credentials ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1;
                ALTER TABLE credentials ADD COLUMN tested_at INTEGER;
                ALTER TABLE credentials ADD COLUMN latency INTEGER;",
            )?;
        }
        tx.commit()?;
    }
    if !has_column(&db, "context_window")? {
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if !has_column(&tx, "context_window")? {
            tx.execute_batch(
                "ALTER TABLE providers ADD COLUMN models TEXT NOT NULL DEFAULT '[]';
                 ALTER TABLE providers ADD COLUMN context_window INTEGER;",
            )?;
        }
        tx.commit()?;
    }
    if !has_column(&db, "model_settings")? {
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if !has_column(&tx, "model_settings")? {
            tx.execute_batch(
                "ALTER TABLE providers ADD COLUMN model_settings TEXT NOT NULL DEFAULT '{}'",
            )?;
        }
        tx.commit()?;
    }
    Ok(db)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyInfo {
    id: String,
    alias: String,
    enabled: bool,
    tested_at: Option<i64>,
    latency: Option<u64>,
}

#[derive(Serialize)]
pub struct Service {
    #[serde(flatten)]
    pub provider: Provider,
    pub version: u32,
    pub enabled: bool,
    pub keys: Vec<KeyInfo>,
}

fn read_provider(row: &rusqlite::Row<'_>) -> rusqlite::Result<Provider> {
    Ok(Provider {
        id: row.get(0)?,
        revision: row.get(1)?,
        draft: Draft {
            name: row.get(2)?,
            base_url: row.get(3)?,
            model: row.get(4)?,
            alias: row.get(6)?,
            effort: row.get(8)?,
            models: serde_json::from_str(&row.get::<_, String>(9)?).map_err(|error| {
                rusqlite::Error::FromSqlConversionFailure(
                    9,
                    rusqlite::types::Type::Text,
                    Box::new(error),
                )
            })?,
            context_window: row.get(10)?,
            model_settings: serde_json::from_str(&row.get::<_, String>(11)?).map_err(|error| {
                rusqlite::Error::FromSqlConversionFailure(
                    11,
                    rusqlite::types::Type::Text,
                    Box::new(error),
                )
            })?,
        },
        credential_id: row.get(5)?,
        sealed: row.get(7)?,
    })
}

pub fn load(db: &Connection, owner: &str) -> Result<Option<Provider>> {
    load_for_project(db, owner, None)
}

pub(in crate::agent) fn load_for_project(
    db: &Connection,
    owner: &str,
    id: Option<&str>,
) -> Result<Option<Provider>> {
    Ok(db.query_row(
        "SELECT p.id,p.revision,p.name,p.base_url,p.model,c.id,c.alias,c.sealed,p.effort,p.models,p.context_window,p.model_settings
         FROM providers p JOIN credentials c ON c.owner=p.owner AND c.provider_id=p.id AND c.id=p.credential_id
         WHERE p.owner=?1 AND ((?2 IS NULL AND p.is_default=1) OR p.id=?2)
         AND p.enabled=1 AND c.enabled=1",
        params![owner, id], read_provider,
    ).optional()?)
}

pub fn list(db: &Connection, owner: &str) -> Result<Vec<Service>> {
    let mut services = db.prepare(
        "SELECT p.id,p.revision,p.name,p.base_url,p.model,p.credential_id,coalesce(c.alias,''),x'',p.effort,p.models,p.context_window,p.model_settings,p.version,p.enabled
         FROM providers p LEFT JOIN credentials c ON c.owner=p.owner AND c.provider_id=p.id AND c.id=p.credential_id
         WHERE p.owner=?1 ORDER BY p.rowid")?;
    let mut keys = db.prepare(
        "SELECT id,alias,enabled,tested_at,latency FROM credentials
        WHERE owner=?1 AND provider_id=?2 ORDER BY rowid",
    )?;
    let rows = services.query_map([owner], |row| {
        let provider = read_provider(row)?;
        let keys = keys
            .query_map(params![owner, provider.id], |key| {
                Ok(KeyInfo {
                    id: key.get(0)?,
                    alias: key.get(1)?,
                    enabled: key.get(2)?,
                    tested_at: key.get(3)?,
                    latency: key.get(4)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(Service {
            provider,
            keys,
            version: row.get(12)?,
            enabled: row.get(13)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

// Version tracks edits to the catalog. Revision only changes when the actual
// conversation target changes, so renaming a service or adding a spare key is safe.
pub(super) fn check(
    db: &Connection,
    owner: &str,
    selection: &Selection,
) -> Result<(Provider, bool)> {
    let row = db.query_row(
        "SELECT id,revision,name,base_url,model,credential_id,'',x'',effort,models,context_window,model_settings,enabled FROM providers
         WHERE owner=?1 AND id=?2 AND version=?3",
        params![owner, selection.id, selection.version],
        |row| Ok((read_provider(row)?, row.get(12)?)),
    ).optional()?.ok_or(Error::Stale)?;
    if !selection.key_id.is_empty() {
        let exists: bool = db.query_row(
            "SELECT EXISTS(SELECT 1 FROM credentials WHERE owner=?1 AND provider_id=?2 AND id=?3)",
            params![owner, selection.id, selection.key_id],
            |r| r.get(0),
        )?;
        if !exists {
            return Err(Error::Stale);
        }
    }
    Ok(row)
}

pub fn check_editable(db: &Connection, owner: &str, selection: &Selection) -> Result<()> {
    if selection.key_id.is_empty() {
        check(db, owner, selection)?;
    } else {
        editable(db, owner, selection)?;
    }
    Ok(())
}

pub fn selected(db: &Connection, owner: &str, selection: &Selection) -> Result<Provider> {
    credential(db, owner, selection, true)
}

pub(super) fn editable(db: &Connection, owner: &str, selection: &Selection) -> Result<Provider> {
    credential(db, owner, selection, false)
}

fn credential(
    db: &Connection,
    owner: &str,
    selection: &Selection,
    require_enabled: bool,
) -> Result<Provider> {
    db.query_row(
        "SELECT p.id,p.revision,p.name,p.base_url,p.model,c.id,c.alias,c.sealed,p.effort,p.models,p.context_window,p.model_settings
        FROM providers p JOIN credentials c ON c.owner=p.owner AND c.provider_id=p.id
        WHERE p.owner=?1 AND p.id=?2 AND p.version=?3 AND c.id=?4 AND (?5=0 OR p.enabled=1) AND c.enabled=1",
        params![owner, selection.id, selection.version, selection.key_id, require_enabled],
        read_provider,
    )
    .optional()?
    .ok_or(Error::Stale)
}

pub fn save(
    db: &mut Connection,
    owner: &str,
    mut next: Provider,
    selection: Option<&Selection>,
    test: Option<&TestResult>,
) -> Result<Provider> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let draft = &next.draft;
    let models = serde_json::to_string(&draft.models).map_err(|_| Error::Storage)?;
    let model_settings =
        serde_json::to_string(&draft.model_settings).map_err(|_| Error::Storage)?;
    if let Some(selection) = selection {
        let (old, _) = check(&tx, owner, selection)?;
        if old.id != next.id {
            return Err(Error::Stale);
        }
        let address_changed = old.draft.base_url != draft.base_url;
        let settings_changed = address_changed
            || old.draft.model != draft.model
            || old.draft.effort != draft.effort
            || old.draft.context_window != draft.context_window
            || old.draft.model_settings != draft.model_settings;
        let replace_default = address_changed
            || old.credential_id.is_empty()
            || selection.key_id == old.credential_id;
        let default_key = if replace_default {
            &next.credential_id
        } else {
            &old.credential_id
        };
        let changed = settings_changed || *default_key != old.credential_id;
        next.revision = old
            .revision
            .checked_add(u32::from(changed))
            .ok_or(Error::Storage)?;
        tx.execute(
            "UPDATE providers SET version=version+1, revision=?3, name=?4, base_url=?5,
             model=?6, effort=?7, credential_id=?8, models=?9, context_window=?10, model_settings=?11 WHERE owner=?1 AND id=?2",
            params![
                owner,
                next.id,
                next.revision,
                draft.name,
                draft.base_url,
                draft.model,
                draft.effort,
                default_key, models, draft.context_window, model_settings
            ],
        )?;
        if address_changed {
            tx.execute(
                "DELETE FROM credentials WHERE owner=?1 AND provider_id=?2",
                params![owner, next.id],
            )?;
        } else if !selection.key_id.is_empty() && selection.key_id != next.credential_id {
            tx.execute(
                "DELETE FROM credentials WHERE owner=?1 AND provider_id=?2 AND id=?3",
                params![owner, next.id, selection.key_id],
            )?;
        }
        if settings_changed {
            tx.execute(
                "UPDATE credentials SET tested_at=NULL, latency=NULL WHERE owner=?1 AND provider_id=?2",
                params![owner, next.id],
            )?;
        }
    } else {
        if next.revision != 0 {
            return Err(Error::Stale);
        }
        next.revision = 1;
        tx.execute(
            "INSERT INTO providers(owner,id,revision,name,base_url,model,credential_id,effort,models,context_window,model_settings,is_default,enabled)
             SELECT ?1,?2,1,?3,?4,?5,?6,?7,?8,?9,?10,first_provider,first_provider
             FROM (SELECT NOT EXISTS(SELECT 1 FROM providers WHERE owner=?1) AS first_provider)",
            params![owner, next.id, draft.name, draft.base_url, draft.model, next.credential_id, draft.effort, models, draft.context_window, model_settings],
        )?;
    }
    let duplicate: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM credentials
         WHERE owner=?1 AND provider_id=?2 AND id<>?3 AND alias=?4)",
        params![owner, next.id, next.credential_id, draft.alias],
        |row| row.get(0),
    )?;
    if duplicate {
        return Err(Error::DuplicateAlias);
    }
    tx.execute(
        "INSERT INTO credentials(owner,provider_id,id,alias,sealed) VALUES(?1,?2,?3,?4,?5)
        ON CONFLICT(owner,provider_id,id) DO UPDATE SET alias=excluded.alias",
        params![owner, next.id, next.credential_id, draft.alias, next.sealed],
    )?;
    if let Some(result) = test {
        tested(&tx, owner, &next, result)?;
    }
    tx.commit()?;
    Ok(next)
}

pub fn manage(
    db: &mut Connection,
    owner: &str,
    selection: &Selection,
    action: Action,
) -> Result<Vec<String>> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let (old, enabled) = check(&tx, owner, selection)?;
    let id = &selection.id;
    let key = &selection.key_id;
    let mut disabled = Vec::new();
    match action {
        Action::Default => {
            editable(&tx, owner, selection)?.open_key(owner)?;
            let mut update = tx.prepare(
                "UPDATE providers SET enabled=0, is_default=0, version=version+1
                 WHERE owner=?1 AND id<>?2 AND (enabled=1 OR is_default=1) RETURNING id",
            )?;
            disabled = update
                .query_map(params![owner, id], |row| row.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            tx.execute(
                "UPDATE providers SET enabled=1, is_default=1, version=version+1,
                 revision=revision+(credential_id<>?3), credential_id=?3 WHERE owner=?1 AND id=?2",
                params![owner, id, key],
            )?;
        }
        Action::Delete => {
            tx.execute(
                "DELETE FROM providers WHERE owner=?1 AND id=?2",
                params![owner, id],
            )?;
        }
        Action::Toggle if enabled => {
            tx.execute(
                "UPDATE providers SET enabled=0, is_default=0, version=version+1 WHERE owner=?1 AND id=?2",
                params![owner, id],
            )?;
            disabled.push(id.clone());
        }
        Action::Toggle => {
            editable(&tx, owner, selection)?.open_key(owner)?;
            let mut update = tx.prepare(
                "UPDATE providers SET enabled=0, is_default=0, version=version+1
                 WHERE owner=?1 AND id<>?2 AND (enabled=1 OR is_default=1) RETURNING id",
            )?;
            disabled = update
                .query_map(params![owner, id], |row| row.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            tx.execute(
                "UPDATE providers SET enabled=1, is_default=1, version=version+1,
                 revision=revision+(credential_id<>?3), credential_id=?3 WHERE owner=?1 AND id=?2",
                params![owner, id, key],
            )?;
        }
        Action::DeleteKey | Action::ToggleKey => {
            if key.is_empty() {
                return Err(Error::InvalidInput);
            }
            if action == Action::DeleteKey {
                tx.execute(
                    "DELETE FROM credentials WHERE owner=?1 AND provider_id=?2 AND id=?3",
                    params![owner, id, key],
                )?;
            } else {
                tx.execute(
                    "UPDATE credentials SET enabled=1-enabled WHERE owner=?1 AND provider_id=?2 AND id=?3",
                    params![owner, id, key],
                )?;
            }
            if *key == old.credential_id {
                tx.execute(
                    "UPDATE providers SET credential_id='', revision=revision+1, is_default=0 WHERE owner=?1 AND id=?2",
                    params![owner, id],
                )?;
            }
            tx.execute(
                "UPDATE providers SET version=version+1 WHERE owner=?1 AND id=?2",
                params![owner, id],
            )?;
        }
    }
    tx.commit()?;
    Ok(disabled)
}

pub struct TestResult {
    timestamp: i64,
    latency: Option<u64>,
}

impl TestResult {
    pub fn now(latency: Option<u64>) -> Result<Self> {
        let time = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .map_err(|_| Error::Storage)?;
        Ok(Self {
            timestamp: time.as_millis() as i64,
            latency,
        })
    }
}

pub fn tested(
    db: &Connection,
    owner: &str,
    provider: &Provider,
    result: &TestResult,
) -> Result<()> {
    let n = db.execute(
        "UPDATE credentials SET tested_at=?6,latency=?4
        WHERE owner=?1 AND provider_id=?2 AND id=?3 AND enabled=1 AND EXISTS(
          SELECT 1 FROM providers WHERE owner=?1 AND id=?2 AND revision=?5)",
        params![
            owner,
            provider.id,
            provider.credential_id,
            result.latency,
            provider.revision,
            result.timestamp
        ],
    )?;
    if n != 1 {
        return Err(Error::Stale);
    }
    Ok(())
}
