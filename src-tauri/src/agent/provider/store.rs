use super::{Draft, Error, Result};
use crate::dpapi::dpapi;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::Serialize;
use std::path::Path;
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

pub fn open(path: &Path) -> Result<Connection> {
    let db = Connection::open(path)?;
    db.execute_batch(
        "PRAGMA foreign_keys = ON;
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
         );",
    )?;
    Ok(db)
}

pub fn load(db: &Connection, owner: &str) -> Result<Option<Provider>> {
    Ok(db.query_row(
        "SELECT p.id, p.revision, p.name, p.base_url, p.model, p.credential_id, c.alias, c.sealed
         FROM providers p LEFT JOIN credentials c
           ON c.owner=p.owner AND c.provider_id=p.id AND c.id=p.credential_id
         WHERE p.owner=?1 AND p.is_default=1",
        [owner],
        |row| Ok(Provider {
            id: row.get(0)?, revision: row.get(1)?,
            draft: Draft { name: row.get(2)?, base_url: row.get(3)?, model: row.get(4)?, alias: row.get(6)? },
            credential_id: row.get(5)?, sealed: row.get(7)?,
        }),
    ).optional()?)
}

pub fn save(db: &mut Connection, owner: &str, mut next: Provider) -> Result<Provider> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let current = load(&tx, owner)?;
    if current.as_ref().map_or(0, |p| p.revision) != next.revision
        || current.as_ref().is_some_and(|p| p.id != next.id)
    {
        return Err(Error::Stale);
    }
    next.revision = next.revision.checked_add(1).ok_or(Error::Storage)?;
    tx.execute(
        "INSERT INTO providers (owner, id, revision, name, base_url, model, credential_id, is_default)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1)
         ON CONFLICT(owner, id) DO UPDATE SET revision=excluded.revision, name=excluded.name,
         base_url=excluded.base_url, model=excluded.model, credential_id=excluded.credential_id",
        params![owner, next.id, next.revision, next.draft.name, next.draft.base_url, next.draft.model, next.credential_id],
    )?;
    tx.execute(
        "INSERT INTO credentials (owner, provider_id, id, alias, sealed) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(owner, provider_id, id) DO UPDATE SET alias=excluded.alias",
        params![owner, next.id, next.credential_id, next.draft.alias, next.sealed],
    )?;
    if let Some(old) = current.filter(|p| p.credential_id != next.credential_id) {
        tx.execute(
            "DELETE FROM credentials WHERE owner=?1 AND provider_id=?2 AND id=?3",
            params![owner, old.id, old.credential_id],
        )?;
    }
    tx.commit()?;
    Ok(next)
}
