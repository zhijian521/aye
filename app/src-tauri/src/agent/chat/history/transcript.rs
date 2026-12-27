use super::index::{save_route, Route};
use super::*;

#[derive(Serialize, Deserialize, PartialEq)]
pub struct Turn {
    pub(in crate::agent::chat) id: String,
    pub(in crate::agent::chat) question: String,
    pub(in crate::agent::chat) images: usize,
    pub(in crate::agent::chat) answer: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(in crate::agent::chat) error: Option<Error>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) route: Option<Route>,
}

// Import archived messages with the first successful reply.
// A provider change starts a new context without removing earlier messages from the UI.
pub(in crate::agent::chat) struct Transcript {
    pub turns: Vec<Turn>,
    pub start: usize,
}

pub(super) fn message_context(storage: &ChatStorage, chat: &str, request: &str) -> String {
    format!("aye/agent/messages/v1/{}/{chat}/{request}", storage.owner)
}

pub(in crate::agent::chat) fn read_local(storage: &ChatStorage, chat: &str) -> Result<Transcript> {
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

pub(in crate::agent::chat) fn record_local(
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
        save("", imported, false, "archive")?;
    }
    let parts = super::super::attachments::input(&request.text, &request.attachments);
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
    save(&request.request_id, &[turn], boundary, "opencode")?;
    tx.commit()?;
    Ok(())
}

// Read only visible message events from the indexed, local pre-ACP archive.
// Never replay system instructions, reasoning, image bytes or tool calls.
pub(in crate::agent::chat) fn archived_turns(
    storage: &ChatStorage,
    entry: &Entry,
) -> Result<Vec<Turn>> {
    use std::fs;
    let thread = Uuid::parse_str(&entry.thread).map_err(|_| Error::HistoryMissing)?;
    let suffix = format!("-{thread}.jsonl");
    let mut dirs = vec![home(storage, entry.directory).join("sessions")];
    for depth in 0..=3 {
        let mut next = vec![];
        for dir in dirs {
            let meta = dir.symlink_metadata().map_err(|_| Error::HistoryMissing)?;
            if !meta.is_dir() || crate::agent::projects::is_link(&meta) {
                return Err(Error::Isolation);
            }
            for file in fs::read_dir(dir).map_err(|_| Error::HistoryMissing)? {
                let file = file.map_err(|_| Error::HistoryFailed)?;
                let name = file.file_name();
                let name = name.to_string_lossy();
                if depth < 3 && name.len() <= 4 && name.bytes().all(|b| b.is_ascii_digit()) {
                    next.push(file.path());
                } else if depth == 3 && name.ends_with(&suffix) {
                    let meta = file
                        .path()
                        .symlink_metadata()
                        .map_err(|_| Error::HistoryMissing)?;
                    if !meta.is_file()
                        || crate::agent::projects::is_link(&meta)
                        || meta.len() > 64 * 1024 * 1024
                    {
                        return Err(Error::Isolation);
                    }
                    let contents =
                        fs::read_to_string(file.path()).map_err(|_| Error::HistoryFailed)?;
                    return parse_archive(&contents, &entry.thread);
                }
            }
        }
        dirs = next;
    }
    Err(Error::HistoryMissing)
}

fn parse_archive(contents: &str, thread: &str) -> Result<Vec<Turn>> {
    let mut turns: Vec<Turn> = vec![];
    for (index, line) in contents.lines().enumerate() {
        let row: Value = serde_json::from_str(line).map_err(|_| Error::HistoryFailed)?;
        let p = &row["payload"];
        if index == 0
            && (row["type"] != "session_meta" || p["id"] != thread || p["model_provider"] != "aye")
        {
            return Err(Error::Isolation);
        }
        if row["type"] != "event_msg" {
            continue;
        }
        let Some(id) = p["turn_id"].as_str() else {
            continue;
        };
        if p["type"] == "task_started" {
            turns.push(Turn {
                id: id.into(),
                question: String::new(),
                answer: String::new(),
                images: 0,
                error: Some(Error::Unfinished),
                route: None,
            });
            continue;
        }
        let Some(turn) = turns.last_mut().filter(|t| t.id == id) else {
            continue;
        };
        match p["type"].as_str() {
            Some("task_complete") if !turn.answer.is_empty() => turn.error = None,
            Some("turn_aborted") => turn.error = Some(Error::Stopped),
            Some("item_completed") => {
                let item = &p["item"];
                let dest = match item["type"].as_str() {
                    Some("UserMessage") => &mut turn.question,
                    Some("AgentMessage") => &mut turn.answer,
                    _ => continue,
                };
                for part in item["content"].as_array().ok_or(Error::HistoryFailed)? {
                    match part["type"].as_str() {
                        Some("Text" | "text") => {
                            if !dest.is_empty() {
                                dest.push('\n');
                            }
                            dest.push_str(part["text"].as_str().ok_or(Error::HistoryFailed)?);
                        }
                        Some("image" | "Image") => turn.images += 1,
                        _ => return Err(Error::Isolation),
                    }
                }
            }
            _ => (),
        }
    }
    turns.retain(|t| !t.question.is_empty() || t.images > 0);
    if turns.is_empty() {
        return Err(Error::HistoryMissing);
    }
    Ok(turns)
}

#[test]
fn archive_filters_private_events_and_checks_thread() {
    let data = r#"{"type":"session_meta","payload":{"id":"sample","model_provider":"aye"}}
{"type":"event_msg","payload":{"type":"task_started","turn_id":"a"}}
{"type":"event_msg","payload":{"type":"item_completed","turn_id":"a","item":{"type":"UserMessage","content":[{"type":"text","text":"question"},{"type":"image","url":"private"}]}}}
{"type":"event_msg","payload":{"type":"item_completed","turn_id":"a","item":{"type":"Reasoning","content":[{"type":"Text","text":"private"}]}}}
{"type":"event_msg","payload":{"type":"item_completed","turn_id":"a","item":{"type":"AgentMessage","content":[{"type":"Text","text":"answer"}]}}}
{"type":"event_msg","payload":{"type":"task_complete","turn_id":"a"}}"#;
    assert!(parse_archive(data, "other").is_err());
    let turns = parse_archive(data, "sample").unwrap();
    assert_eq!(turns[0].images, 1);
    assert_eq!(turns[0].answer, "answer");
    assert!(turns[0].error.is_none());
    assert!(!serde_json::to_string(&turns).unwrap().contains("private"));
}
