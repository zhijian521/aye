use super::{Binding, Error, Request, Result};
use crate::{agent::provider::ChatStorage, dpapi::dpapi};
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
pub struct Summary {
    id: String,
    title: String,
    updated: i64,
    revision: u32,
}

pub(super) struct Entry {
    pub directory: Uuid,
    pub thread: String,
    provider: String,
    revision: u32,
}

impl Entry {
    pub fn matches(&self, binding: &Binding) -> bool {
        self.provider == binding.provider_id && self.revision == binding.revision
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
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS agent_chats (
           owner TEXT NOT NULL, id TEXT NOT NULL, title BLOB NOT NULL,
           updated INTEGER NOT NULL, provider TEXT NOT NULL, revision INTEGER NOT NULL,
           directory TEXT NOT NULL UNIQUE, thread TEXT NOT NULL UNIQUE,
           PRIMARY KEY(owner, id)
         );
         CREATE INDEX IF NOT EXISTS agent_chat_activity ON agent_chats(owner, updated DESC);",
    )?;
    Ok(db)
}

fn context(owner: &str, id: &str) -> String {
    format!("aye/agent/title/v1/{owner}/{id}")
}

pub(super) fn list(storage: &ChatStorage) -> Result<Vec<Summary>> {
    let db = open(storage)?;
    let mut query = db.prepare("SELECT id,title,updated,revision FROM agent_chats WHERE owner=?1 ORDER BY updated DESC,rowid DESC")?;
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
        });
    }
    Ok(chats)
}

pub(super) fn lookup(storage: &ChatStorage, id: &str) -> Result<Option<Entry>> {
    Uuid::parse_str(id).map_err(|_| Error::HistoryMissing)?;
    let db = open(storage)?;
    let row = db
        .query_row(
            "SELECT directory,thread,provider,revision FROM agent_chats WHERE owner=?1 AND id=?2",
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
    row.map(|(directory, thread, provider, revision)| {
        Ok(Entry {
            directory: Uuid::parse_str(&directory).map_err(|_| Error::HistoryFailed)?,
            thread,
            provider,
            revision,
        })
    })
    .transpose()
}

// Keep just the thread reference and a protected title. Codex owns the transcript.
pub(super) fn record(
    storage: &ChatStorage,
    request: &Request,
    binding: &Binding,
    thread: &str,
    directory: &Uuid,
) -> Result<()> {
    let db = open(storage)?;
    let changed = if request.continuing {
        db.execute(
            "UPDATE agent_chats SET updated=CAST(unixepoch('subsec')*1000 AS INTEGER)
             WHERE owner=?1 AND id=?2 AND thread=?3 AND provider=?4 AND revision=?5",
            params![
                storage.owner,
                request.chat_id,
                thread,
                binding.provider_id,
                binding.revision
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
        db.execute(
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
            revision: 1,
            chat_id: Uuid::new_v4().to_string(),
            request_id: Uuid::new_v4().to_string(),
            continuing: false,
            text: "first   message\n标题".into(),
        };
        let mut binding = Binding {
            account: None,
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
        request.text = "follow up".into();
        record(&storage, &request, &binding, "thread", &directory).unwrap();
        let entries = list(&storage).unwrap();
        assert_eq!(entries.len(), 1);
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
        binding.revision += 1;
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
            revision: 1,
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
