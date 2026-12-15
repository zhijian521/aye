use super::{Binding, Error, Request, Result};
use crate::{
    agent::provider::{ChatProfile, ChatStorage},
    dpapi::dpapi,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::Value;
use std::path::PathBuf;
use uuid::Uuid;

impl From<rusqlite::Error> for Error {
    fn from(_: rusqlite::Error) -> Self {
        Self::HistoryFailed
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    provider_id: String,
    profile: Option<ChatProfile>,
    id: String,
    title: String,
    updated: i64,
    revision: u32,
}

pub(super) struct Entry {
    pub directory: Uuid,
    pub thread: String,
    provider: String,
    base_url: Option<String>,
}

impl Entry {
    pub fn matches(&self, binding: &Binding) -> bool {
        self.provider == binding.provider_id
            && self.base_url.as_ref() == Some(&binding.profile.base_url)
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
         CREATE INDEX IF NOT EXISTS agent_route_activity ON agent_chat_routes(owner,chat_id);",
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

pub(super) fn list(storage: &ChatStorage) -> Result<Vec<Summary>> {
    let db = open(storage)?;
    let mut query = db.prepare(
        "SELECT h.id,h.title,h.updated,h.revision,h.provider,r.base_url,r.credential_id,r.model,r.effort
         FROM agent_chats h LEFT JOIN agent_chat_routes r ON r.rowid=(
           SELECT max(rowid) FROM agent_chat_routes WHERE owner=h.owner AND chat_id=h.id)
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
        chats.push(Summary {
            id,
            title,
            updated: row.get(2)?,
            revision: row.get(3)?,
            provider_id: row.get(4)?,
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
            "SELECT directory,thread,provider,
                (SELECT base_url FROM agent_chat_routes WHERE owner=?1 AND chat_id=?2 ORDER BY rowid DESC LIMIT 1)
             FROM agent_chats WHERE owner=?1 AND id=?2",
            params![storage.owner, id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                ))
            },
        )
        .optional()?;
    row.map(|(directory, thread, provider, base_url)| {
        Ok(Entry {
            directory: Uuid::parse_str(&directory).map_err(|_| Error::HistoryFailed)?,
            thread,
            provider,
            base_url,
        })
    })
    .transpose()
}

// Record the non-secret route with each submitted request. Codex owns the transcript.
pub(super) fn record(
    storage: &ChatStorage,
    request: &Request,
    binding: &Binding,
    thread: &str,
    directory: &Uuid,
) -> Result<()> {
    let mut db = open(storage)?;
    let tx = db.transaction()?;
    let profile = &binding.profile;
    let changed = if request.continuing {
        tx.execute(
            "UPDATE agent_chats SET updated=CAST(unixepoch('subsec')*1000 AS INTEGER), revision=?5
             WHERE owner=?1 AND id=?2 AND thread=?3 AND provider=?4 AND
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
    tx.commit()?;
    Ok(())
}

#[derive(Serialize)]
pub struct Turn {
    id: String,
    question: String,
    answer: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<Error>,
}

pub(super) fn transcript(thread: &Value, entry: &Entry) -> Result<Vec<Turn>> {
    if thread["id"] != entry.thread
        || thread["modelProvider"] != "aye"
        || thread["ephemeral"] != false
    {
        return Err(Error::HistoryMissing);
    }
    let mut turns = Vec::new();
    for turn in thread["turns"].as_array().ok_or(Error::HistoryMissing)? {
        let id = turn["id"].as_str().ok_or(Error::Protocol)?.to_owned();
        let mut question = Vec::new();
        let mut answer = Vec::new();
        for item in turn["items"].as_array().ok_or(Error::HistoryMissing)? {
            match item["type"].as_str() {
                Some("userMessage") => {
                    for part in item["content"].as_array().ok_or(Error::Protocol)? {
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

    #[test]
    fn history_is_scoped_by_owner_and_continuation_requires_the_saved_binding() {
        let root = tempfile::tempdir().unwrap();
        let storage = ChatStorage {
            db: root.path().join("agent.sqlite3"),
            owner: json!(["https://one.example", "user"]).to_string(),
        };
        let mut request = Request {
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
            text: "first   message\n标题".into(),
        };
        let mut binding = Binding {
            account: None,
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
        record(&storage, &request, &binding, "thread", &directory).unwrap();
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
        record(&storage, &request, &binding, "thread", &directory).unwrap();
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
            assert!(lookup(&other, &request.chat_id).unwrap().is_none());
            assert!(dpapi(&encrypted, &context(&other.owner, &request.chat_id), false).is_none());
            assert_eq!(
                record(&other, &request, &binding, "thread", &directory),
                Err(Error::Stale)
            );
        }
        binding.profile.base_url = "https://b.example".into();
        assert!(!entry.matches(&binding));
        assert_eq!(
            record(&storage, &request, &binding, "thread", &directory),
            Err(Error::Stale)
        );
        assert!(matches!(
            lookup(&storage, "../another"),
            Err(Error::HistoryMissing)
        ));
    }

    #[test]
    fn restores_only_visible_text_and_marks_partial_turns() {
        let entry = Entry {
            directory: Uuid::new_v4(),
            thread: "thread".into(),
            provider: "demo".into(),
            base_url: None,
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
        let turns = transcript(&thread, &entry).unwrap();
        assert_eq!(turns[0].question, "question");
        assert_eq!(turns[0].answer, "answer");
        assert_eq!(turns[0].error, None);
        assert_eq!(turns[1].error, Some(Error::Stopped));
        assert_eq!(turns[2].error, Some(Error::Unfinished));
        assert!(!serde_json::to_string(&turns).unwrap().contains("private"));
        thread["turns"][0]["items"][0]["type"] = json!("fileChange");
        assert!(matches!(transcript(&thread, &entry), Err(Error::Isolation)));
        thread["id"] = json!("other");
        assert!(matches!(
            transcript(&thread, &entry),
            Err(Error::HistoryMissing)
        ));
        thread["id"] = json!("thread");
        thread["turns"] = json!([]);
        assert!(matches!(
            transcript(&thread, &entry),
            Err(Error::HistoryMissing)
        ));
    }
}
