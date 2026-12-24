use super::{Binding, Error, Meter, Request, Result, Usage};
use crate::{
    agent::provider::{ChatProfile, ChatStorage},
    dpapi::dpapi,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::HashMap, path::PathBuf};
use uuid::Uuid;

mod index;
#[cfg(test)]
mod tests;
mod transcript;
pub(super) use index::{annotate, list, lookup, prepare_branch, preview, record, report, Receipt};
pub(super) use transcript::{forkable, read_local, record_local, transcript, Transcript, Turn};

impl From<rusqlite::Error> for Error {
    fn from(_: rusqlite::Error) -> Self {
        Self::HistoryFailed
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    shared: bool,
    assistant: bool,
    group: String,
    archived: bool,
    pinned: bool,
    version: u32,
    has_attachments: bool,
    has_images: bool,
    provider_id: String,
    head: Option<String>,
    profile: Option<ChatProfile>,
    id: String,
    title: String,
    updated: i64,
    revision: u32,
}

pub(super) struct Entry {
    pub assistant: bool,
    pub directory: Uuid,
    pub thread: String,
    pub cumulative: Option<u64>,
    pub has_attachments: bool,
    pub has_images: bool,
    pub(super) archived: bool,
    pub(super) head: Option<String>,
    provider: String,
    base_url: Option<String>,
}

impl Entry {
    pub fn matches(&self, binding: &Binding) -> bool {
        self.provider == binding.provider_id
            && self.base_url.as_ref() == Some(&binding.profile.base_url)
    }

    pub fn validate_route(&self, binding: &Binding, fork_from: Option<&str>) -> Result<()> {
        if self.archived {
            return Err(Error::Stale);
        }
        let valid = match fork_from {
            Some(head) => {
                !self.has_attachments
                    && self.head.as_deref() == Some(head)
                    && !self.matches(binding)
            }
            None => self.matches(binding),
        };
        if valid {
            Ok(())
        } else {
            Err(Error::Stale)
        }
    }
}

pub(in crate::agent::chat) fn home(storage: &ChatStorage, directory: Uuid) -> PathBuf {
    storage
        .db
        .with_file_name("agent-chats")
        .join(directory.to_string())
}

fn open(storage: &ChatStorage) -> Result<Connection> {
    let db = Connection::open(&storage.db)?;
    schema(&db)?;
    Ok(db)
}

fn schema(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS agent_chats (
           owner TEXT NOT NULL, id TEXT NOT NULL, title BLOB NOT NULL,
           updated INTEGER NOT NULL, provider TEXT NOT NULL, revision INTEGER NOT NULL,
           directory TEXT NOT NULL UNIQUE, thread TEXT NOT NULL UNIQUE,
           PRIMARY KEY(owner, id)
         );
         CREATE INDEX IF NOT EXISTS agent_chat_activity ON agent_chats(owner, updated DESC);
         CREATE TABLE IF NOT EXISTS agent_chat_routes (
           owner TEXT NOT NULL, chat_id TEXT NOT NULL, request_id TEXT NOT NULL,
           base_url TEXT NOT NULL, credential_id TEXT NOT NULL, model TEXT NOT NULL, effort TEXT,
           PRIMARY KEY(owner,chat_id,request_id)
         );
         CREATE INDEX IF NOT EXISTS agent_route_activity ON agent_chat_routes(owner,chat_id);
         CREATE TABLE IF NOT EXISTS agent_chat_receipts (
           owner TEXT NOT NULL, chat_id TEXT NOT NULL, request_id TEXT NOT NULL, turn_id TEXT NOT NULL,
           revision INTEGER NOT NULL, updated INTEGER NOT NULL, usage TEXT, error TEXT,
           PRIMARY KEY(owner,chat_id,request_id), UNIQUE(owner,chat_id,turn_id)
         );
         CREATE TABLE IF NOT EXISTS agent_chat_labels (
           owner TEXT NOT NULL, chat_id TEXT NOT NULL, group_name BLOB, archived INTEGER NOT NULL DEFAULT 0,
           version INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(owner,chat_id)
         );
         CREATE TABLE IF NOT EXISTS agent_chat_pins (
           owner TEXT NOT NULL, chat_id TEXT NOT NULL, PRIMARY KEY(owner,chat_id)
         );
         CREATE TABLE IF NOT EXISTS agent_chat_assistants (
           owner TEXT NOT NULL, chat_id TEXT NOT NULL, PRIMARY KEY(owner,chat_id)
         );
         CREATE TABLE IF NOT EXISTS agent_chat_messages (
           owner TEXT NOT NULL, chat_id TEXT NOT NULL, request_id TEXT NOT NULL,
           body BLOB NOT NULL, boundary INTEGER NOT NULL, engine TEXT NOT NULL,
           PRIMARY KEY(owner,chat_id,request_id)
         );
         CREATE TABLE IF NOT EXISTS agent_chat_files (
           owner TEXT NOT NULL, chat_id TEXT NOT NULL, images INTEGER NOT NULL, PRIMARY KEY(owner,chat_id)
         );
         CREATE TABLE IF NOT EXISTS agent_chat_cleanup (
           owner TEXT NOT NULL, directory TEXT NOT NULL PRIMARY KEY
         );
         CREATE TABLE IF NOT EXISTS agent_chat_branches (
           owner TEXT NOT NULL, chat_id TEXT NOT NULL, request_id TEXT NOT NULL,
           source_request TEXT NOT NULL, source_thread TEXT NOT NULL, source_provider TEXT NOT NULL,
           target_thread TEXT NOT NULL UNIQUE, target_provider TEXT NOT NULL,
           PRIMARY KEY(owner,chat_id,request_id)
         );",
    )?;
    Ok(())
}

// Capture pre-B02 bindings before any change to the catalog. Older revisions
// without an exact match stay read-only. The empty request ID marks a legacy row.
pub(in crate::agent) fn upgrade_history(db: &mut Connection, owner: &str) -> Result<()> {
    schema(db)?;
    db.execute(
        "INSERT INTO agent_chat_routes(owner,chat_id,request_id,base_url,credential_id,model,effort)
         SELECT h.owner,h.id,'',p.base_url,p.credential_id,p.model,p.effort
         FROM agent_chats h JOIN providers p ON p.owner=h.owner AND p.id=h.provider AND p.revision=h.revision
         WHERE h.owner=?1 AND p.credential_id<>'' AND NOT EXISTS (
            SELECT 1 FROM agent_chat_routes r WHERE r.owner=h.owner AND r.chat_id=h.id)",
        [owner],
    )?;
    Ok(())
}

fn context(owner: &str, id: &str) -> String {
    format!("aye/agent/title/v1/{owner}/{id}")
}

fn group_context(owner: &str, id: &str) -> String {
    format!("aye/agent/group/v1/{owner}/{id}")
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum Change {
    Edit { title: String, group: String },
    Archive,
    Restore,
    Pin,
    Unpin,
    Delete,
}

// Uncommitted new chats (including summary transfers) have no index to delete later.
// Queue just the generated directory, never an existing thread's home.
pub(in crate::agent::chat) fn abandon(storage: &ChatStorage, directory: Uuid) -> Result<()> {
    let db = open(storage)?;
    db.execute(
        "INSERT OR IGNORE INTO agent_chat_cleanup(owner,directory)
         SELECT ?1,?2 WHERE NOT EXISTS (SELECT 1 FROM agent_chats WHERE directory=?2)",
        params![storage.owner, directory.to_string()],
    )?;
    cleanup(&db, storage)
}

// Delete the index first, then retry any interrupted directory cleanup on the next list.
fn cleanup(db: &Connection, storage: &ChatStorage) -> Result<()> {
    let mut query = db.prepare(
        "SELECT directory FROM agent_chat_cleanup c WHERE owner=?1
         AND NOT EXISTS (SELECT 1 FROM agent_chats h WHERE h.directory=c.directory)",
    )?;
    let pending = query
        .query_map([&storage.owner], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut failed = false;
    for id in pending {
        let directory = Uuid::parse_str(&id).map_err(|_| Error::HistoryFailed)?;
        let path = home(storage, directory);
        if let Err(error) = std::fs::remove_dir_all(path) {
            if error.kind() != std::io::ErrorKind::NotFound {
                failed = true;
                continue;
            }
        }
        db.execute(
            "DELETE FROM agent_chat_cleanup WHERE owner=?1 AND directory=?2",
            params![storage.owner, id],
        )?;
    }
    if failed {
        return Err(Error::CleanupFailed);
    }
    Ok(())
}

pub(in crate::agent::chat) fn manage(
    storage: &ChatStorage,
    id: &str,
    head: Option<&str>,
    version: u32,
    change: Change,
) -> Result<()> {
    Uuid::parse_str(id).map_err(|_| Error::HistoryMissing)?;
    let mut db = open(storage)?;
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let owner = &storage.owner;
    let directory: String = tx.query_row(
        "SELECT directory FROM agent_chats WHERE owner=?1 AND id=?2
         AND (SELECT request_id FROM agent_chat_routes WHERE owner=?1 AND chat_id=?2 ORDER BY rowid DESC LIMIT 1) IS ?3
         AND coalesce((SELECT version FROM agent_chat_labels WHERE owner=?1 AND chat_id=?2),0)=?4",
        params![owner,id,head,version], |row| row.get(0),
    ).optional()?.ok_or(Error::Stale)?;
    if matches!(change, Change::Delete) {
        Uuid::parse_str(&directory).map_err(|_| Error::HistoryFailed)?;
        tx.execute(
            "INSERT INTO agent_chat_cleanup(owner,directory) VALUES(?1,?2)",
            params![owner, directory],
        )?;
        for table in [
            "agent_chat_routes",
            "agent_chat_receipts",
            "agent_chat_branches",
            "agent_chat_labels",
            "agent_chat_pins",
            "agent_chat_files",
            "agent_chat_messages",
            "agent_chat_assistants",
        ] {
            tx.execute(
                &format!("DELETE FROM {table} WHERE owner=?1 AND chat_id=?2"),
                params![owner, id],
            )?;
        }
        tx.execute(
            "DELETE FROM agent_chats WHERE owner=?1 AND id=?2",
            params![owner, id],
        )?;
        tx.commit()?;
        return cleanup(&db, storage).map_err(|_| Error::CleanupFailed);
    }
    tx.execute(
        "INSERT INTO agent_chat_labels(owner,chat_id,version) VALUES(?1,?2,1)
                ON CONFLICT(owner,chat_id) DO UPDATE SET version=version+1",
        params![owner, id],
    )?;
    if let Change::Edit { title, group } = change {
        let title = title.trim();
        let group = group.trim();
        if title.is_empty()
            || title.encode_utf16().count() > 120
            || group.encode_utf16().count() > 40
            || title.contains(char::is_control)
            || group.contains(char::is_control)
        {
            return Err(Error::Stale);
        }
        let title =
            dpapi(title.as_bytes(), &context(owner, id), true).ok_or(Error::HistoryFailed)?;
        let group = if group.is_empty() {
            None
        } else {
            Some(
                dpapi(group.as_bytes(), &group_context(owner, id), true)
                    .ok_or(Error::HistoryFailed)?,
            )
        };
        tx.execute(
            "UPDATE agent_chats SET title=?3 WHERE owner=?1 AND id=?2",
            params![owner, id, title],
        )?;
        tx.execute(
            "UPDATE agent_chat_labels SET group_name=?3 WHERE owner=?1 AND chat_id=?2",
            params![owner, id, group],
        )?;
    } else if matches!(change, Change::Pin | Change::Unpin) {
        if matches!(change, Change::Pin) {
            tx.execute(
                "INSERT OR IGNORE INTO agent_chat_pins(owner,chat_id) VALUES(?1,?2)",
                params![owner, id],
            )?;
        } else {
            tx.execute(
                "DELETE FROM agent_chat_pins WHERE owner=?1 AND chat_id=?2",
                params![owner, id],
            )?;
        }
    } else {
        tx.execute(
            "UPDATE agent_chat_labels SET archived=?3 WHERE owner=?1 AND chat_id=?2",
            params![owner, id, matches!(change, Change::Archive)],
        )?;
    }
    tx.commit()?;
    Ok(())
}
