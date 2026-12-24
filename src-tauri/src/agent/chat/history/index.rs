// 会话索引与回执：列表、查找、分支预留、路由与逐轮回执的写入和标注。
use super::transcript::Turn;
use super::*;

pub(in crate::agent::chat) fn list(storage: &ChatStorage) -> Result<Vec<Summary>> {
    let db = open(storage)?;
    let _ = cleanup(&db, storage);
    summaries(&db, storage)
}

pub(in crate::agent::chat) fn preview(storage: &ChatStorage) -> Result<Vec<Summary>> {
    summaries(&open(storage)?, storage)
}

pub(super) fn summaries(db: &Connection, storage: &ChatStorage) -> Result<Vec<Summary>> {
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

pub(in crate::agent::chat) fn lookup(storage: &ChatStorage, id: &str) -> Result<Option<Entry>> {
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
pub(in crate::agent::chat) fn prepare_branch(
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
pub(in crate::agent::chat) fn record(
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

pub(in crate::agent::chat) fn save_route(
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

pub(in crate::agent::chat) struct Receipt<'a> {
    pub turn: &'a str,
    pub meter: Meter,
    pub error: Option<Error>,
}

pub(super) fn save_receipt(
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

pub(in crate::agent::chat) fn report(
    storage: &ChatStorage,
    request: &Request,
    receipt: Receipt,
) -> Result<()> {
    save_receipt(&open(storage)?, storage, request, &receipt)
}

#[derive(Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(in crate::agent::chat) struct Route {
    pub(super) base_url: String,
    pub(super) model: String,
    pub(super) usage: Option<Usage>,
}

// Forked threads retain the original turn IDs. Never infer a legacy turn's route from its position.
pub(in crate::agent::chat) fn annotate(
    storage: &ChatStorage,
    chat: &str,
    turns: &mut [Turn],
) -> Result<()> {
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
