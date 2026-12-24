// 本机转录：旧 Codex 线程与共享历史按轮读取、导入和切分。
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

// Import a legacy Codex transcript only on the first successful portable reply.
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
        save("", imported, false, "codex")?;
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
    let engine = match request.engine {
        crate::agent::projects::work::EngineKind::Codex => "codex",
        crate::agent::projects::work::EngineKind::Opencode => "opencode",
    };
    save(&request.request_id, &[turn], boundary, engine)?;
    tx.commit()?;
    Ok(())
}

pub(in crate::agent::chat) fn forkable(thread: &Value, expected: &str) -> Result<Vec<Turn>> {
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

pub(in crate::agent::chat) fn transcript(thread: &Value, expected: &str) -> Result<Vec<Turn>> {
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
