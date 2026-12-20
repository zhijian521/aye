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

pub(super) fn home(storage: &ChatStorage, directory: Uuid) -> PathBuf {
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
pub(super) fn abandon(storage: &ChatStorage, directory: Uuid) -> Result<()> {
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

pub(super) fn manage(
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

pub(super) fn list(storage: &ChatStorage) -> Result<Vec<Summary>> {
    let db = open(storage)?;
    let _ = cleanup(&db, storage);
    summaries(&db, storage)
}

pub(super) fn preview(storage: &ChatStorage) -> Result<Vec<Summary>> {
    summaries(&open(storage)?, storage)
}

fn summaries(db: &Connection, storage: &ChatStorage) -> Result<Vec<Summary>> {
    let mut query = db.prepare(
        "SELECT h.id,h.title,h.updated,h.revision,h.provider,r.base_url,r.credential_id,r.model,r.effort,r.request_id,
                l.group_name,coalesce(l.archived,0),coalesce(l.version,0),f.chat_id IS NOT NULL,coalesce(f.images,0),p.chat_id IS NOT NULL,
                EXISTS (SELECT 1 FROM agent_chat_assistants a WHERE a.owner=h.owner AND a.chat_id=h.id),
                substr(h.thread,1,4)='aye:'
         FROM agent_chats h LEFT JOIN agent_chat_routes r ON r.rowid=(
           SELECT max(rowid) FROM agent_chat_routes WHERE owner=h.owner AND chat_id=h.id)
         LEFT JOIN agent_chat_labels l ON l.owner=h.owner AND l.chat_id=h.id
         LEFT JOIN agent_chat_files f ON f.owner=h.owner AND f.chat_id=h.id
         LEFT JOIN agent_chat_pins p ON p.owner=h.owner AND p.chat_id=h.id
         WHERE h.owner=?1 ORDER BY h.updated DESC,h.rowid DESC",
    )?;
    let mut rows = query.query([&storage.owner])?;
    let mut chats = Vec::new();
    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        let bytes: Vec<u8> = row.get(1)?;
        let title = dpapi(&bytes, &context(&storage.owner, &id), false)
            .and_then(|bytes| String::from_utf8(bytes).ok())
            .unwrap_or_default();
        let group = row
            .get::<_, Option<Vec<u8>>>(10)?
            .and_then(|bytes| dpapi(&bytes, &group_context(&storage.owner, &id), false))
            .and_then(|bytes| String::from_utf8(bytes).ok())
            .unwrap_or_default();
        chats.push(Summary {
            group,
            archived: row.get(11)?,
            version: row.get(12)?,
            has_attachments: row.get(13)?,
            has_images: row.get(14)?,
            pinned: row.get(15)?,
            assistant: row.get(16)?,
            shared: row.get(17)?,
            id,
            title,
            updated: row.get(2)?,
            revision: row.get(3)?,
            provider_id: row.get(4)?,
            head: row.get(9)?,
            profile: match row.get(5)? {
                Some(base_url) => Some(ChatProfile {
                    base_url,
                    credential_id: row.get(6)?,
                    model: row.get(7)?,
                    effort: row.get(8)?,
                }),
                None => None,
            },
        });
    }
    Ok(chats)
}

pub(super) fn lookup(storage: &ChatStorage, id: &str) -> Result<Option<Entry>> {
    Uuid::parse_str(id).map_err(|_| Error::HistoryMissing)?;
    let db = open(storage)?;
    let row = db
        .query_row(
            "SELECT h.directory,h.thread,h.provider,r.base_url,r.request_id,f.chat_id IS NOT NULL,coalesce(f.images,0),coalesce(l.archived,0),
                (SELECT usage FROM agent_chat_receipts s WHERE s.owner=h.owner AND s.chat_id=h.id AND s.request_id=r.request_id),
                EXISTS (SELECT 1 FROM agent_chat_assistants a WHERE a.owner=h.owner AND a.chat_id=h.id)
             FROM agent_chats h LEFT JOIN agent_chat_routes r ON r.rowid=(
                SELECT max(rowid) FROM agent_chat_routes WHERE owner=h.owner AND chat_id=h.id)
             LEFT JOIN agent_chat_files f ON f.owner=h.owner AND f.chat_id=h.id
             LEFT JOIN agent_chat_labels l ON l.owner=h.owner AND l.chat_id=h.id
             WHERE h.owner=?1 AND h.id=?2",
            params![storage.owner, id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                    row.get(6)?,
                    row.get(7)?,
                    row.get::<_, Option<String>>(8)?,
                    row.get::<_, bool>(9)?,
                ))
            },
        )
        .optional()?;
    row.map(
        |(
            directory,
            thread,
            provider,
            base_url,
            head,
            has_attachments,
            has_images,
            archived,
            usage,
            assistant,
        )| {
            Ok(Entry {
                assistant,
                directory: Uuid::parse_str(&directory).map_err(|_| Error::HistoryFailed)?,
                thread,
                cumulative: usage
                    .and_then(|s| serde_json::from_str::<Meter>(&s).ok())
                    .and_then(|m| m.cumulative),
                provider,
                base_url,
                head,
                has_attachments,
                has_images,
                archived,
            })
        },
    )
    .transpose()
}

// Reserve the fork before turn/start. An interrupted or failed request never moves the active pointer.
pub(super) fn prepare_branch(
    storage: &ChatStorage,
    request: &Request,
    binding: &Binding,
    source: &Entry,
    thread: &str,
) -> Result<()> {
    let head = request.fork_from.as_deref().ok_or(Error::Stale)?;
    source.validate_route(binding, Some(head))?;
    if !request.continuing || thread == source.thread {
        return Err(Error::Stale);
    }
    let changed = open(storage)?.execute(
        "INSERT INTO agent_chat_branches(owner,chat_id,request_id,source_request,source_thread,source_provider,target_thread,target_provider)
         SELECT owner,id,?3,?4,thread,provider,?5,?6 FROM agent_chats
         WHERE owner=?1 AND id=?2 AND thread=?7 AND provider=?8
           AND NOT EXISTS (SELECT 1 FROM agent_chat_labels WHERE owner=?1 AND chat_id=?2 AND archived=1)
           AND (SELECT request_id FROM agent_chat_routes WHERE owner=?1 AND chat_id=?2 ORDER BY rowid DESC LIMIT 1)=?4
           AND NOT EXISTS (SELECT 1 FROM agent_chat_routes WHERE owner=?1 AND chat_id=?2 AND request_id=?3)",
        params![storage.owner,request.chat_id,request.request_id,head,thread,binding.provider_id,source.thread,source.provider],
    )?;
    if changed != 1 {
        return Err(Error::Stale);
    }
    Ok(())
}

// Codex-native threads and shared transcripts use the same index and per-turn receipts.
pub(super) fn record(
    storage: &ChatStorage,
    request: &Request,
    binding: &Binding,
    thread: &str,
    directory: &Uuid,
    receipt: Option<Receipt>,
) -> Result<()> {
    let mut db = open(storage)?;
    let tx = db.transaction()?;
    save_route(
        &tx, storage, request, binding, thread, directory, receipt, None,
    )?;
    tx.commit()?;
    Ok(())
}

fn save_route(
    tx: &Connection,
    storage: &ChatStorage,
    request: &Request,
    binding: &Binding,
    thread: &str,
    directory: &Uuid,
    receipt: Option<Receipt>,
    previous: Option<&Entry>,
) -> Result<()> {
    let profile = &binding.profile;
    let changed = if let Some(entry) = previous {
        tx.execute(
            "UPDATE agent_chats SET updated=CAST(unixepoch('subsec')*1000 AS INTEGER), revision=?3,
                provider=?4,thread=?5 WHERE owner=?1 AND id=?2 AND thread=?6
                AND NOT EXISTS (SELECT 1 FROM agent_chat_labels WHERE owner=?1 AND chat_id=?2 AND archived=1)
                AND (SELECT request_id FROM agent_chat_routes WHERE owner=?1 AND chat_id=?2 ORDER BY rowid DESC LIMIT 1) IS ?7",
            params![storage.owner,request.chat_id,binding.revision,binding.provider_id,thread,entry.thread,entry.head],
        )?
    } else if let Some(head) = &request.fork_from {
        tx.execute(
            "UPDATE agent_chats SET updated=CAST(unixepoch('subsec')*1000 AS INTEGER),
               revision=?5, thread=?3, provider=?4
             WHERE owner=?1 AND id=?2 AND directory=?6
               AND NOT EXISTS (SELECT 1 FROM agent_chat_labels WHERE owner=?1 AND chat_id=?2 AND archived=1)
               AND (SELECT request_id FROM agent_chat_routes WHERE owner=?1 AND chat_id=?2 ORDER BY rowid DESC LIMIT 1)=?7
               AND EXISTS (SELECT 1 FROM agent_chat_branches b WHERE b.owner=?1 AND b.chat_id=?2
                 AND b.source_thread=agent_chats.thread AND b.source_provider=agent_chats.provider
                 AND b.target_thread=?3 AND b.target_provider=?4 AND b.source_request=?7 AND b.request_id=?8)",
            params![storage.owner,request.chat_id,thread,binding.provider_id,binding.revision,
                directory.to_string(),head,request.request_id],
        )?
    } else if request.continuing {
        tx.execute(
            "UPDATE agent_chats SET updated=CAST(unixepoch('subsec')*1000 AS INTEGER), revision=?5
             WHERE owner=?1 AND id=?2 AND thread=?3 AND provider=?4 AND
               NOT EXISTS (SELECT 1 FROM agent_chat_labels WHERE owner=?1 AND chat_id=?2 AND archived=1) AND
               (SELECT base_url FROM agent_chat_routes WHERE owner=?1 AND chat_id=?2 ORDER BY rowid DESC LIMIT 1)=?6",
            params![
                storage.owner,
                request.chat_id,
                thread,
                binding.provider_id,
                binding.revision,
                profile.base_url,
            ],
        )?
    } else {
        let title: String = request
            .text
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(40)
            .collect();
        let protected = dpapi(
            title.as_bytes(),
            &context(&storage.owner, &request.chat_id),
            true,
        )
        .ok_or(Error::HistoryFailed)?;
        tx.execute(
            "INSERT INTO agent_chats (owner,id,title,updated,provider,revision,directory,thread)
             VALUES (?1,?2,?3,CAST(unixepoch('subsec')*1000 AS INTEGER),?4,?5,?6,?7)",
            params![
                storage.owner,
                request.chat_id,
                protected,
                binding.provider_id,
                binding.revision,
                directory.to_string(),
                thread
            ],
        )?
    };
    if changed != 1 {
        return Err(Error::Stale);
    }
    tx.execute(
        "INSERT INTO agent_chat_routes(owner,chat_id,request_id,base_url,credential_id,model,effort)
         VALUES (?1,?2,?3,?4,?5,?6,?7)",
        params![storage.owner, request.chat_id, request.request_id, profile.base_url,
            profile.credential_id, profile.model, profile.effort],
    )?;
    if !request.continuing && request.assistant {
        tx.execute(
            "INSERT INTO agent_chat_assistants(owner,chat_id) VALUES(?1,?2)",
            params![storage.owner, request.chat_id],
        )?;
    }
    if let Some(receipt) = receipt {
        save_receipt(tx, storage, request, &receipt)?;
    }
    if !request.attachments.is_empty() {
        tx.execute(
            "INSERT INTO agent_chat_files(owner,chat_id,images) VALUES(?1,?2,?3)
            ON CONFLICT(owner,chat_id) DO UPDATE SET images=max(images,excluded.images)",
            params![storage.owner, request.chat_id, request.has_images()],
        )?;
    }
    Ok(())
}

pub(super) struct Receipt<'a> {
    pub turn: &'a str,
    pub meter: Meter,
    pub error: Option<Error>,
}

fn save_receipt(
    db: &Connection,
    storage: &ChatStorage,
    request: &Request,
    receipt: &Receipt,
) -> Result<()> {
    let usage = serde_json::to_string(&receipt.meter).map_err(|_| Error::HistoryFailed)?;
    let error = receipt
        .error
        .map(|e| serde_json::to_string(&e))
        .transpose()
        .map_err(|_| Error::HistoryFailed)?;
    let changed = db.execute(
        "INSERT INTO agent_chat_receipts(owner,chat_id,request_id,turn_id,revision,updated,usage,error)
         SELECT owner,chat_id,request_id,?4,?5,unixepoch(),?6,?7 FROM agent_chat_routes
         WHERE owner=?1 AND chat_id=?2 AND request_id=?3
         ON CONFLICT(owner,chat_id,request_id) DO UPDATE SET updated=excluded.updated,usage=excluded.usage,error=excluded.error
         WHERE turn_id=excluded.turn_id",
        params![storage.owner,request.chat_id,request.request_id,receipt.turn,request.revision,usage,error],
    )?;
    if changed != 1 {
        return Err(Error::Stale);
    }
    Ok(())
}

pub(super) fn report(storage: &ChatStorage, request: &Request, receipt: Receipt) -> Result<()> {
    save_receipt(&open(storage)?, storage, request, &receipt)
}

#[derive(Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Route {
    base_url: String,
    model: String,
    usage: Option<Usage>,
}

// Forked threads retain the original turn IDs. Never infer a legacy turn's route from its position.
pub(super) fn annotate(storage: &ChatStorage, chat: &str, turns: &mut [Turn]) -> Result<()> {
    let db = open(storage)?;
    let mut query = db.prepare(
        "SELECT s.turn_id,r.base_url,r.model,s.usage,s.error FROM agent_chat_receipts s
         JOIN agent_chat_routes r USING(owner,chat_id,request_id) WHERE s.owner=?1 AND s.chat_id=?2",
    )?;
    let mut rows = query.query(params![storage.owner, chat])?;
    let mut by_id: HashMap<_, _> = turns.iter_mut().map(|t| (t.id.clone(), t)).collect();
    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        let Some(turn) = by_id.remove(&id) else {
            continue;
        };
        let usage: Option<String> = row.get(3)?;
        let error: Option<String> = row.get(4)?;
        turn.route = Some(Route {
            base_url: row.get(1)?,
            model: row.get(2)?,
            usage: usage
                .and_then(|s| serde_json::from_str::<Meter>(&s).ok())
                .and_then(|m| m.last),
        });
        if let Some(code) = error {
            turn.error = Some(serde_json::from_str(&code).unwrap_or(Error::Unfinished));
            if matches!(turn.error, Some(Error::Revoked | Error::Stale)) {
                turn.answer.clear();
            }
        }
    }
    Ok(())
}

#[derive(Serialize, Deserialize, PartialEq)]
pub struct Turn {
    pub(super) id: String,
    pub(super) question: String,
    pub(super) images: usize,
    pub(super) answer: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) error: Option<Error>,
    #[serde(skip_serializing_if = "Option::is_none")]
    route: Option<Route>,
}

// Import a legacy Codex transcript only on the first successful portable reply.
// A provider change starts a new context without removing earlier messages from the UI.
pub(super) struct Transcript {
    pub turns: Vec<Turn>,
    pub start: usize,
}

fn message_context(storage: &ChatStorage, chat: &str, request: &str) -> String {
    format!("aye/agent/messages/v1/{}/{chat}/{request}", storage.owner)
}

pub(super) fn read_local(storage: &ChatStorage, chat: &str) -> Result<Transcript> {
    let db = open(storage)?;
    let mut query = db.prepare(
        "SELECT request_id,body,boundary FROM agent_chat_messages WHERE owner=?1 AND chat_id=?2 ORDER BY rowid")?;
    let mut rows = query.query(params![storage.owner, chat])?;
    let mut turns = vec![];
    let mut start = 0;
    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        let bytes: Vec<u8> = row.get(1)?;
        let data = dpapi(&bytes, &message_context(storage, chat, &id), false)
            .ok_or(Error::HistoryFailed)?;
        let batch: Vec<Turn> = serde_json::from_slice(&data).map_err(|_| Error::HistoryFailed)?;
        if row.get::<_, bool>(2)? {
            start = turns.len();
        }
        turns.extend(batch);
    }
    if turns.is_empty() {
        return Err(Error::HistoryMissing);
    }
    Ok(Transcript { turns, start })
}

pub(super) fn record_local(
    storage: &ChatStorage,
    request: &Request,
    binding: &Binding,
    existing: Option<&Entry>,
    imported: &[Turn],
    answer: &str,
    meter: Meter,
) -> Result<()> {
    let mut db = open(storage)?;
    let tx = db.transaction()?;
    let chat = &request.chat_id;
    let boundary = existing.is_some_and(|e| !e.matches(binding));
    if boundary {
        tx.execute(
            "DELETE FROM agent_chat_files WHERE owner=?1 AND chat_id=?2",
            params![storage.owner, chat],
        )?;
    }
    let directory = existing.map(|e| e.directory).unwrap_or_else(Uuid::new_v4);
    let receipt = Receipt {
        turn: &request.request_id,
        meter,
        error: None,
    };
    save_route(
        &tx,
        storage,
        request,
        binding,
        &format!("aye:{chat}"),
        &directory,
        Some(receipt),
        existing,
    )?;
    let save = |id: &str, messages: &[Turn], reset: bool, engine: &str| -> Result<()> {
        let data = serde_json::to_vec(messages).map_err(|_| Error::HistoryFailed)?;
        let body =
            dpapi(&data, &message_context(storage, chat, id), true).ok_or(Error::HistoryFailed)?;
        tx.execute(
            "INSERT INTO agent_chat_messages(owner,chat_id,request_id,body,boundary,engine)
            VALUES(?1,?2,?3,?4,?5,?6)",
            params![storage.owner, chat, id, body, reset, engine],
        )?;
        Ok(())
    };
    if !imported.is_empty() {
        save("", imported, false, "codex")?;
    }
    let parts = super::attachments::input(&request.text, &request.attachments);
    let turn = Turn {
        id: request.request_id.clone(),
        answer: answer.to_owned(),
        error: None,
        route: None,
        question: parts
            .iter()
            .filter_map(|p| p["text"].as_str())
            .collect::<String>(),
        images: parts.iter().filter(|p| p["type"] == "image").count(),
    };
    let engine = match request.engine {
        crate::agent::projects::work::EngineKind::Codex => "codex",
        crate::agent::projects::work::EngineKind::Opencode => "opencode",
    };
    save(&request.request_id, &[turn], boundary, engine)?;
    tx.commit()?;
    Ok(())
}

pub(super) fn forkable(thread: &Value, expected: &str) -> Result<Vec<Turn>> {
    if !matches!(
        thread["status"]["type"].as_str(),
        Some("idle" | "notLoaded")
    ) {
        return Err(Error::Unfinished);
    }
    let turns = transcript(thread, expected)?;
    if turns.len()
        != thread["turns"]
            .as_array()
            .ok_or(Error::HistoryMissing)?
            .len()
        || turns.iter().any(|turn| {
            turn.error.is_some()
                || turn.images > 0
                || turn.question.is_empty()
                || turn.answer.is_empty()
        })
    {
        return Err(Error::Unfinished);
    }
    Ok(turns)
}

pub(super) fn transcript(thread: &Value, expected: &str) -> Result<Vec<Turn>> {
    if thread["id"] != expected || thread["modelProvider"] != "aye" || thread["ephemeral"] != false
    {
        return Err(Error::HistoryMissing);
    }
    let mut turns = Vec::new();
    for turn in thread["turns"].as_array().ok_or(Error::HistoryMissing)? {
        let id = turn["id"].as_str().ok_or(Error::Protocol)?.to_owned();
        let mut question = Vec::new();
        let mut images = 0;
        let mut answer = Vec::new();
        for item in turn["items"].as_array().ok_or(Error::HistoryMissing)? {
            match item["type"].as_str() {
                Some("userMessage") => {
                    for part in item["content"].as_array().ok_or(Error::Protocol)? {
                        if part["type"] == "image" {
                            images += 1;
                            continue;
                        }
                        if part["type"] != "text" {
                            return Err(Error::Isolation);
                        }
                        question.push(part["text"].as_str().ok_or(Error::Protocol)?);
                    }
                }
                Some("agentMessage") => answer.push(item["text"].as_str().ok_or(Error::Protocol)?),
                Some("reasoning" | "contextCompaction") => (),
                _ => return Err(Error::Isolation),
            }
        }
        if question.is_empty() && answer.is_empty() {
            continue;
        }
        let error = match turn["status"].as_str() {
            Some("completed") if !answer.is_empty() => None,
            Some("interrupted") => Some(Error::Stopped),
            _ => Some(Error::Unfinished),
        };
        turns.push(Turn {
            id,
            question: question.join("\n"),
            images,
            route: None,
            answer: answer.join("\n\n"),
            error,
        });
    }
    if turns.is_empty() {
        return Err(Error::HistoryMissing);
    }
    Ok(turns)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn saved_chat() -> (tempfile::TempDir, ChatStorage, Request, Binding, Uuid) {
        let root = tempfile::tempdir().unwrap();
        let storage = ChatStorage {
            db: root.path().join("agent.sqlite3"),
            owner: json!(["https://one.example", "user"]).to_string(),
        };
        let request = Request {
            engine: crate::agent::projects::work::EngineKind::Codex,
            assistant: false,
            edit_id: "editor".into(),
            choice: crate::agent::provider::ChatChoice {
                version: 1,
                credential_id: "first".into(),
                model: "model".into(),
                effort: None,
            },
            provider_id: "demo".into(),
            revision: 1,
            chat_id: Uuid::new_v4().to_string(),
            request_id: Uuid::new_v4().to_string(),
            continuing: false,
            fork_from: None,
            summary_only: false,
            attachments: vec![],
            text: "first   message\n标题".into(),
        };
        let binding = Binding {
            account: None,
            context_window: None,
            profile: ChatProfile {
                base_url: "https://a.example".into(),
                credential_id: "first".into(),
                model: "model".into(),
                effort: None,
            },
            provider_id: "demo".into(),
            revision: 1,
        };
        let directory = Uuid::new_v4();
        record(&storage, &request, &binding, "thread", &directory, None).unwrap();
        (root, storage, request, binding, directory)
    }

    #[test]
    fn local_transcript_imports_codex_isolates_providers_and_preserves_receipts() {
        let (_root, storage, mut request, mut binding, _) = saved_chat();
        let legacy = lookup(&storage, &request.chat_id).unwrap().unwrap();
        request.engine = crate::agent::projects::work::EngineKind::Opencode;
        request.continuing = true;
        request.request_id = Uuid::new_v4().to_string();
        let previous = Turn {
            id: "old".into(),
            question: "old question".into(),
            images: 0,
            answer: "old answer".into(),
            route: None,
            error: None,
        };
        record_local(
            &storage,
            &request,
            &binding,
            Some(&legacy),
            &[previous],
            "reply",
            Meter::default(),
        )
        .unwrap();
        assert_eq!(
            record_local(
                &storage,
                &request,
                &binding,
                Some(&legacy),
                &[],
                "duplicate",
                Meter::default()
            ),
            Err(Error::Stale)
        );
        let next = lookup(&storage, &request.chat_id).unwrap().unwrap();
        assert!(next.thread.starts_with("aye:"));
        assert!(list(&storage).unwrap()[0].shared);
        binding.provider_id = "other".into();
        binding.profile.base_url = "https://other.example".into();
        request.request_id = Uuid::new_v4().to_string();
        request.text = "next site".into();
        record_local(
            &storage,
            &request,
            &binding,
            Some(&next),
            &[],
            "other answer",
            Meter::default(),
        )
        .unwrap();
        let mut history = read_local(&storage, &request.chat_id).unwrap();
        assert_eq!(history.start, 2);
        assert_eq!(history.turns.len(), 3);
        annotate(&storage, &request.chat_id, &mut history.turns).unwrap();
        assert_eq!(history.turns[0].answer, "old answer");
        assert_eq!(
            history.turns[1].route.as_ref().unwrap().base_url,
            "https://a.example"
        );
        assert_eq!(
            history.turns[2].route.as_ref().unwrap().base_url,
            "https://other.example"
        );
        let other = ChatStorage {
            owner: "guest".into(),
            db: storage.db.clone(),
        };
        assert!(read_local(&other, &request.chat_id).is_err());
        manage(
            &storage,
            &request.chat_id,
            Some(&request.request_id),
            0,
            Change::Delete,
        )
        .unwrap();
        assert!(read_local(&storage, &request.chat_id).is_err());
    }

    #[test]
    fn assistant_is_separate_from_existing_chats_and_survives_reopen() {
        let (_root, storage, mut request, binding, _) = saved_chat();
        request.assistant = true;
        request.chat_id = Uuid::new_v4().to_string();
        request.request_id = Uuid::new_v4().to_string();
        record_local(
            &storage,
            &request,
            &binding,
            None,
            &[],
            "assistant",
            Meter::default(),
        )
        .unwrap();
        let reopened = list(&storage).unwrap();
        assert_eq!(reopened.len(), 2);
        assert_eq!(reopened.iter().filter(|e| e.assistant).count(), 1);
        assert!(
            lookup(&storage, &request.chat_id)
                .unwrap()
                .unwrap()
                .assistant
        );
        manage(
            &storage,
            &request.chat_id,
            Some(&request.request_id),
            0,
            Change::Delete,
        )
        .unwrap();
        assert!(!list(&storage).unwrap()[0].assistant);
    }

    #[test]
    fn abandoned_summary_is_cleaned_without_touching_an_indexed_thread() {
        let (_root, storage, _, _, saved) = saved_chat();
        let pending = Uuid::new_v4();
        for id in [saved, pending] {
            std::fs::create_dir_all(home(&storage, id)).unwrap();
            abandon(&storage, id).unwrap();
        }
        assert!(home(&storage, saved).is_dir());
        assert!(!home(&storage, pending).exists());
    }

    #[test]
    fn receipts_survive_reopen_without_guessing_legacy_routes_or_reviving_revoked_content() {
        let (_root, storage, request, _, _) = saved_chat();
        let sample = json!({"id":"thread","ephemeral":false,"modelProvider":"aye","turns":[
            {"id":"legacy","status":"completed","items":[{"type":"agentMessage","text":"old"}]},
            {"id":"current","status":"completed","items":[{"type":"agentMessage","text":"late"}]}
        ]});
        let other = ChatStorage {
            db: storage.db.clone(),
            owner: "guest".into(),
        };
        let receipt = |turn| Receipt {
            turn,
            meter: Meter::default(),
            error: Some(Error::Revoked),
        };
        report(&storage, &request, receipt("current")).unwrap();
        assert_eq!(
            report(&storage, &request, receipt("legacy")),
            Err(Error::Stale)
        );
        assert_eq!(
            report(&other, &request, receipt("current")),
            Err(Error::Stale)
        );
        let mut turns = transcript(&sample, "thread").unwrap();
        annotate(&other, &request.chat_id, &mut turns).unwrap();
        assert!(turns.iter().all(|t| t.route.is_none()));
        annotate(&storage, &request.chat_id, &mut turns).unwrap();
        assert!(turns[0].route.is_none());
        assert_eq!(turns[0].answer, "old");
        assert_eq!(turns[1].error, Some(Error::Revoked));
        assert!(turns[1].answer.is_empty());
        assert_eq!(turns[1].route.as_ref().unwrap().model, "model");
        manage(
            &storage,
            &request.chat_id,
            Some(&request.request_id),
            0,
            Change::Delete,
        )
        .unwrap();
        assert_eq!(
            report(&storage, &request, receipt("current")),
            Err(Error::Stale)
        );
        assert_eq!(
            open(&storage)
                .unwrap()
                .query_row("SELECT count(*) FROM agent_chat_receipts", [], |r| r
                    .get::<_, u32>(0))
                .unwrap(),
            0
        );
    }

    #[test]
    fn pins_persist_without_changing_activity_and_require_the_current_owner_and_version() {
        let (_root, storage, request, _, _) = saved_chat();
        let id = &request.chat_id;
        let head = Some(request.request_id.as_str());
        let original = list(&storage).unwrap().remove(0);
        assert!(!original.pinned);
        let other = ChatStorage {
            owner: "another-owner".into(),
            ..storage.clone()
        };
        assert_eq!(manage(&other, id, head, 0, Change::Pin), Err(Error::Stale));
        manage(&storage, id, head, 0, Change::Pin).unwrap();
        let pinned = list(&storage).unwrap().remove(0);
        assert!(pinned.pinned);
        assert_eq!(pinned.updated, original.updated);
        assert_eq!(
            manage(&storage, id, head, 0, Change::Unpin),
            Err(Error::Stale)
        );
        manage(&storage, id, head, 1, Change::Unpin).unwrap();
        assert!(!list(&storage).unwrap()[0].pinned);
        manage(&storage, id, head, 2, Change::Pin).unwrap();
        manage(&storage, id, head, 3, Change::Delete).unwrap();
        let db = open(&storage).unwrap();
        assert_eq!(
            db.query_row("SELECT count(*) FROM agent_chat_pins", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }

    #[test]
    fn groups_archive_and_deletion_check_owner_version_and_clean_only_the_chosen_chat() {
        let (_root, storage, mut request, binding, directory) = saved_chat();
        let id = &request.chat_id;
        let head = Some(request.request_id.as_str());
        let other = ChatStorage {
            db: storage.db.clone(),
            owner: "guest".into(),
        };
        let path = home(&storage, directory);
        std::fs::create_dir_all(&path).unwrap();
        std::fs::write(path.join("sample"), "fixture").unwrap();
        let sibling = home(&storage, Uuid::new_v4());
        std::fs::create_dir_all(&sibling).unwrap();
        assert_eq!(
            manage(&other, id, head, 0, Change::Delete),
            Err(Error::Stale)
        );
        manage(
            &storage,
            id,
            head,
            0,
            Change::Edit {
                title: "测试标题".into(),
                group: "分组".into(),
            },
        )
        .unwrap();
        assert_eq!(
            manage(&storage, id, head, 0, Change::Archive),
            Err(Error::Stale)
        );
        manage(&storage, id, head, 1, Change::Archive).unwrap();
        let archived = lookup(&storage, id).unwrap().unwrap();
        assert_eq!(archived.validate_route(&binding, None), Err(Error::Stale));
        let items = list(&storage).unwrap();
        assert!(items[0].archived && items[0].title == "测试标题" && items[0].group == "分组");
        manage(&storage, id, head, 2, Change::Restore).unwrap();
        assert!(!list(&storage).unwrap()[0].archived);
        request.request_id = Uuid::new_v4().to_string();
        request.continuing = true;
        request
            .attachments
            .push(super::super::attachments::Attachment::Text {
                name: "text.md".into(),
                data: "content".into(),
            });
        record(&storage, &request, &binding, "thread", &directory, None).unwrap();
        let source = lookup(&storage, id).unwrap().unwrap();
        assert!(source.has_attachments && !source.has_images);
        assert_eq!(
            manage(&storage, id, items[0].head.as_deref(), 3, Change::Delete),
            Err(Error::Stale)
        );
        manage(&storage, id, source.head.as_deref(), 3, Change::Delete).unwrap();
        assert!(list(&storage).unwrap().is_empty());
        assert!(!path.exists() && sibling.is_dir());
        let db = open(&storage).unwrap();
        for table in [
            "agent_chat_labels",
            "agent_chat_pins",
            "agent_chat_files",
            "agent_chat_routes",
            "agent_chat_receipts",
            "agent_chat_cleanup",
        ] {
            let count: u32 = db
                .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
                .unwrap();
            assert_eq!(count, 0);
        }
    }

    #[test]
    fn branch_commit_checks_the_source_and_rolls_back_if_the_route_cannot_be_saved() {
        let (_root, storage, mut request, mut target, directory) = saved_chat();
        let source = lookup(&storage, &request.chat_id).unwrap().unwrap();
        request.continuing = true;
        request.fork_from = Some(request.request_id.clone());
        request.request_id = Uuid::new_v4().to_string();
        target.provider_id = "other".into();
        target.profile.base_url = "https://b.example".into();
        request.provider_id = target.provider_id.clone();
        assert_eq!(source.validate_route(&target, None), Err(Error::Stale));
        assert_eq!(
            source.validate_route(&target, Some("outdated")),
            Err(Error::Stale)
        );
        assert_eq!(
            record(&storage, &request, &target, "fork", &directory, None),
            Err(Error::Stale)
        );
        prepare_branch(&storage, &request, &target, &source, "fork").unwrap();
        assert!(prepare_branch(&storage, &request, &target, &source, "retry").is_err());
        // Reopening after a crash between preparation and completion still selects the source.
        let original = lookup(&storage, &request.chat_id).unwrap().unwrap();
        assert_eq!(original.thread, source.thread);
        assert_eq!(original.head, request.fork_from);
        let db = open(&storage).unwrap();
        db.execute_batch(
            "CREATE TRIGGER fail_route BEFORE INSERT ON agent_chat_routes
            BEGIN SELECT RAISE(ABORT, 'test write failure'); END;",
        )
        .unwrap();
        assert_eq!(
            record(&storage, &request, &target, "fork", &directory, None),
            Err(Error::HistoryFailed)
        );
        assert_eq!(
            lookup(&storage, &request.chat_id).unwrap().unwrap().thread,
            source.thread
        );
        db.execute_batch("DROP TRIGGER fail_route").unwrap();
        record(&storage, &request, &target, "fork", &directory, None).unwrap();
        assert_eq!(
            lookup(&storage, &request.chat_id).unwrap().unwrap().thread,
            "fork"
        );
        let entries = list(&storage).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].head.as_ref(), Some(&request.request_id));
        assert_eq!(entries[0].id, request.chat_id);
        assert_eq!(entries[0].provider_id, "other");
        request.request_id = Uuid::new_v4().to_string();
        assert_eq!(
            prepare_branch(&storage, &request, &target, &source, "late"),
            Err(Error::Stale)
        );
    }

    #[test]
    fn history_is_scoped_by_owner_and_continuation_requires_the_saved_binding() {
        let (_root, storage, mut request, mut binding, directory) = saved_chat();
        let entry = lookup(&storage, &request.chat_id).unwrap().unwrap();
        assert!(entry.matches(&binding));
        assert_eq!(entry.directory, directory);
        let encrypted: Vec<u8> = open(&storage)
            .unwrap()
            .query_row("SELECT title FROM agent_chats", [], |row| row.get(0))
            .unwrap();
        assert!(!encrypted.windows(5).any(|chunk| chunk == b"first"));
        request.continuing = true;
        request.request_id = Uuid::new_v4().to_string();
        binding.revision += 1;
        binding.profile.credential_id = "second".into();
        binding.profile.model = "next".into();
        binding.profile.effort = Some("medium".into());
        assert!(entry.matches(&binding));
        request.text = "follow up".into();
        record(&storage, &request, &binding, "thread", &directory, None).unwrap();
        let entries = list(&storage).unwrap();
        assert_eq!(entries.len(), 1);
        assert!(entries[0].profile.as_ref() == Some(&binding.profile));
        let db = open(&storage).unwrap();
        let first: String = db
            .query_row(
                "SELECT credential_id FROM agent_chat_routes ORDER BY rowid LIMIT 1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(first, "first");
        assert_eq!(entries[0].provider_id, binding.provider_id);
        assert_eq!(entries[0].title, "first message 标题");
        assert_eq!(preview(&storage).unwrap()[0].title, entries[0].title);
        assert!(entries[0].updated > 0);
        for owner in [
            "guest".into(),
            json!(["https://two.example", "user"]).to_string(),
            json!(["https://one.example", "other"]).to_string(),
        ] {
            let other = ChatStorage {
                db: storage.db.clone(),
                owner,
            };
            assert!(list(&other).unwrap().is_empty());
            assert!(preview(&other).unwrap().is_empty());
            assert!(lookup(&other, &request.chat_id).unwrap().is_none());
            assert!(dpapi(&encrypted, &context(&other.owner, &request.chat_id), false).is_none());
            assert_eq!(
                record(&other, &request, &binding, "thread", &directory, None),
                Err(Error::Stale)
            );
        }
        binding.profile.base_url = "https://b.example".into();
        assert!(!entry.matches(&binding));
        assert_eq!(
            record(&storage, &request, &binding, "thread", &directory, None),
            Err(Error::Stale)
        );
        assert!(matches!(
            lookup(&storage, "../another"),
            Err(Error::HistoryMissing)
        ));
    }

    #[test]
    fn only_completed_text_turns_can_cross_providers() {
        let mut thread = json!({"id":"a","modelProvider":"aye","ephemeral":false,"status":{"type":"idle"},"turns":[
            {"id":"one","status":"completed","items":[
                {"type":"userMessage","content":[{"type":"text","text":"one"}]},
                {"type":"agentMessage","text":"answer"}
            ]}
        ]});
        assert!(forkable(&thread, "a").is_ok());
        thread["status"] = json!({"type":"active", "activeFlags":["waitingOnApproval"]});
        assert!(matches!(forkable(&thread, "a"), Err(Error::Unfinished)));
        thread["status"] = json!({"type":"notLoaded"});
        for status in ["interrupted", "inProgress", "failed"] {
            thread["turns"][0]["status"] = json!(status);
            assert!(matches!(forkable(&thread, "a"), Err(Error::Unfinished)));
        }
        thread["turns"][0]["status"] = json!("completed");
        for kind in [
            "requestApproval",
            "commandExecution",
            "mcpToolCall",
            "fileChange",
        ] {
            thread["turns"][0]["items"][1]["type"] = json!(kind);
            assert!(matches!(forkable(&thread, "a"), Err(Error::Isolation)));
        }
    }

    #[test]
    fn restores_only_visible_text_and_marks_partial_turns() {
        let entry = Entry {
            assistant: false,
            directory: Uuid::new_v4(),
            thread: "thread".into(),
            cumulative: None,
            provider: "demo".into(),
            base_url: None,
            head: None,
            has_attachments: false,
            has_images: false,
            archived: false,
        };
        let mut thread = json!({
            "id":"thread", "ephemeral":false, "modelProvider":"aye", "turns":[
                {"id":"a","status":"completed","items":[
                    {"type":"userMessage","content":[{"type":"text","text":"question"}]},
                    {"type":"reasoning","text":"private"},
                    {"type":"agentMessage","text":"answer"}
                ]},
                {"id":"b","status":"interrupted","items":[{"type":"agentMessage","text":"partial"}]},
                {"id":"c","status":"failed","error":"private","items":[
                    {"type":"userMessage","content":[{"type":"text","text":"last"}]}
                ]}
            ]
        });
        let turns = transcript(&thread, &entry.thread).unwrap();
        assert_eq!(turns[0].question, "question");
        assert_eq!(turns[0].answer, "answer");
        assert_eq!(turns[0].error, None);
        assert_eq!(turns[1].error, Some(Error::Stopped));
        assert_eq!(turns[2].error, Some(Error::Unfinished));
        assert!(!serde_json::to_string(&turns).unwrap().contains("private"));
        thread["turns"][0]["items"][0]["type"] = json!("fileChange");
        assert!(matches!(
            transcript(&thread, &entry.thread),
            Err(Error::Isolation)
        ));
        thread["id"] = json!("other");
        assert!(matches!(
            transcript(&thread, &entry.thread),
            Err(Error::HistoryMissing)
        ));
        thread["id"] = json!("thread");
        thread["turns"] = json!([]);
        assert!(matches!(
            transcript(&thread, &entry.thread),
            Err(Error::HistoryMissing)
        ));
    }
}
