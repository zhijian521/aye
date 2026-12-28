use super::{
    opencode, projects,
    provider::{Binding, ChatChoice, ChatTarget, ProviderState},
};
use crate::account::AccountHttp;
use futures_util::future::{select, Either};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex, Weak},
    time::Duration,
};
use tauri::{ipc::Channel, AppHandle, Manager, State};
use tokio::{
    sync::{oneshot, Mutex as AsyncMutex},
    time::timeout,
};
use uuid::Uuid;

mod attachments;
pub(crate) use attachments::{validate as validate_attachments, Attachment};
mod history;
mod shared;
pub(crate) mod workbench;
pub(super) use shared::ChatReport;
#[cfg(test)]
mod tests;
pub(super) use history::upgrade_history;

#[derive(Debug, Copy, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Error {
    Busy,
    Stale,
    TooLong,
    Engine,
    Isolation,
    Protocol,
    Disconnected,
    Stopped,
    Timeout,
    Authentication,
    Revoked,
    Incompatible,
    ModelUnavailable,
    ServiceError,
    RateLimited,
    NoText,
    HistoryFailed,
    HistoryMissing,
    Unfinished,
    InvalidAttachment,
    ImageUnavailable,
    CleanupFailed,
}
type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    input_tokens: u64,
    cached_input_tokens: u64,
    output_tokens: u64,
    reasoning_output_tokens: u64,
    total_tokens: u64,
}

impl Usage {
    fn reported(value: &serde_json::Value) -> Option<Self> {
        let counts: Self = serde_json::from_value(value.clone()).ok()?;
        (counts.cached_input_tokens <= counts.input_tokens
            && counts.reasoning_output_tokens <= counts.output_tokens
            && counts.input_tokens.checked_add(counts.output_tokens) == Some(counts.total_tokens)
            && counts.total_tokens > 0
            && counts.total_tokens <= (1 << 53) - 1)
            .then_some(counts)
    }
}

#[derive(Clone, Copy, Default, Serialize, Deserialize)]
struct Meter {
    last: Option<Usage>,
}

#[derive(Serialize)]
pub struct Answer {
    answer: String,
    usage: Option<Usage>,
}

#[derive(Serialize)]
pub struct Update {
    #[serde(skip_serializing_if = "Option::is_none")]
    tool: Option<serde_json::Value>,
    sequence: u32,
    index: usize,
    text: String,
    replace: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    extension: Option<projects::extensions::Grant>,
    memory: Option<projects::memory::Grant>,
    #[serde(default)]
    assistant: bool,
    workbench: Option<workbench::Grant>,
    edit_id: String,
    provider_id: String,
    revision: u32,
    choice: ChatChoice,
    chat_id: String,
    request_id: String,
    continuing: bool,
    #[serde(default)]
    attachments: Vec<attachments::Attachment>,
    text: String,
}

struct Slot {
    pending: Option<workbench::Pending>,
    owner: String,
    provider: String,
    credential: String,
    request_id: String,
    stop: Option<oneshot::Sender<Error>>,
    cancelled: Option<Error>,
}

impl Slot {
    fn cancel(&mut self, reason: Error) {
        if self.cancelled == Some(Error::Revoked) {
            return;
        }
        self.cancelled = Some(reason);
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(reason);
        }
    }
}

#[derive(Default)]
pub struct ChatState {
    slots: Mutex<HashMap<String, Slot>>,
    directories: Mutex<HashMap<String, Weak<AsyncMutex<()>>>>,
}

impl ChatState {
    // Serialize reads and writes per chat.
    fn directory(&self, id: &str) -> Result<Arc<AsyncMutex<()>>> {
        let mut map = self.directories.lock().map_err(|_| Error::Engine)?;
        map.retain(|_, lock| lock.strong_count() > 0);
        if let Some(lock) = map.get(id).and_then(Weak::upgrade) {
            return Ok(lock);
        }
        let lock = Arc::new(AsyncMutex::new(()));
        map.insert(id.to_owned(), Arc::downgrade(&lock));
        Ok(lock)
    }

    fn reserve(
        &self,
        request: &Request,
        target: &ChatTarget,
        stop: oneshot::Sender<Error>,
    ) -> Result<()> {
        let mut slots = self.slots.lock().map_err(|_| Error::Engine)?;
        if slots.contains_key(&request.chat_id)
            || slots
                .values()
                .any(|slot| slot.request_id == request.request_id)
        {
            return Err(Error::Busy);
        }
        slots.insert(
            request.chat_id.clone(),
            Slot {
                pending: None,
                owner: target.storage.owner.clone(),
                provider: target.binding.provider_id.clone(),
                credential: target.binding.profile.credential_id.clone(),
                request_id: request.request_id.clone(),
                stop: Some(stop),
                cancelled: None,
            },
        );
        Ok(())
    }

    pub(super) fn revoke(&self, owner: &str, provider: &str, key: Option<&str>) {
        let mut slots = self.slots.lock().unwrap_or_else(|e| e.into_inner());
        for slot in slots.values_mut() {
            if slot.owner != owner
                || slot.provider != provider
                || key.is_some_and(|k| k != slot.credential)
            {
                continue;
            }
            slot.cancel(Error::Revoked);
        }
    }

    fn ensure_idle(&self, chat: &str) -> Result<()> {
        let slots = self.slots.lock().map_err(|_| Error::Engine)?;
        if slots.contains_key(chat) {
            return Err(Error::Busy);
        }
        Ok(())
    }

    fn close(&self, chat: &str, request: Option<&str>) -> Result<()> {
        let mut slots = self.slots.lock().map_err(|_| Error::Engine)?;
        if let Some(slot) = slots
            .get_mut(chat)
            .filter(|s| request.is_none_or(|id| id == s.request_id))
        {
            slot.cancel(Error::Stopped);
        }
        Ok(())
    }
}

#[tauri::command]
pub async fn send_agent_message(
    app: AppHandle,
    state: State<'_, ChatState>,
    providers: State<'_, ProviderState>,
    client: State<'_, AccountHttp>,
    request: Request,
    updates: Channel<Update>,
) -> Result<Answer> {
    if request.text.trim().is_empty() || request.text.encode_utf16().count() > 16_000 {
        return Err(Error::TooLong);
    }
    if let Some(grant) = &request.workbench {
        if !request.assistant || !crate::workspace::current_lease(&app, &grant.lease) {
            return Err(Error::Stale);
        }
    }
    attachments::validate(&request.attachments)?;
    if Uuid::parse_str(&request.request_id).is_err() || Uuid::parse_str(&request.chat_id).is_err() {
        return Err(Error::Stale);
    }
    let _directory = state
        .directory(&request.chat_id)?
        .try_lock_owned()
        .map_err(|_| Error::Busy)?;
    let (stop, cancel) = oneshot::channel();
    #[cfg(feature = "agent-desktop-acceptance")]
    let fixture = { app.state::<super::desktop_acceptance::Fixture>() };
    #[cfg(feature = "agent-desktop-acceptance")]
    let fixture_engine = fixture.candidate.clone().map(shared::Engine::Candidate);
    #[cfg(not(feature = "agent-desktop-acceptance"))]
    let fixture_engine = None;
    let engine = if let Some(engine) = fixture_engine {
        engine
    } else {
        let root = app.path().app_local_data_dir().map_err(|_| Error::Engine)?;
        shared::Engine::Server(opencode::discover(&root).await.map_err(|_| Error::Engine)?)
    };
    // Register the request under the same provider lock as key changes.
    let (mut target, existing) = providers
        .chat_target(
            &request.edit_id,
            &request.provider_id,
            request.revision,
            &request.choice,
            &client,
            |target| -> Result<_> {
                #[cfg(feature = "agent-desktop-acceptance")]
                if !fixture.accepts(&target) {
                    return Err(Error::Isolation);
                }
                let existing = shared::validate(&request, &target)?;
                state.reserve(&request, &target, stop)?;
                Ok((target, existing))
            },
        )
        .map_err(|_| Error::Stale)??;
    shared::send_with_engine(
        &|lease| crate::workspace::current_lease(&app, lease),
        &state,
        &client,
        &mut target,
        &request,
        existing,
        updates,
        cancel,
        engine,
    )
    .await
}

// 浮层只预览当前空间的本机列表，不打开供应商编辑器或清理会话目录。
#[tauri::command]
pub async fn preview_agent_chats(
    app: AppHandle,
    client: State<'_, AccountHttp>,
    account: Option<super::provider::Account>,
) -> Result<Vec<history::Summary>> {
    let scope = projects::Scope::new(&app, account, &client).map_err(|_| Error::Stale)?;
    let (scope, summaries) = tauri::async_runtime::spawn_blocking(move || {
        let result = history::preview(&scope.storage);
        (scope, result)
    })
    .await
    .map_err(|_| Error::HistoryFailed)?;
    scope.check(&client).map_err(|_| Error::Stale)?;
    summaries
}

#[tauri::command]
pub async fn list_agent_chats(
    providers: State<'_, ProviderState>,
    client: State<'_, AccountHttp>,
    edit_id: String,
    revision: u32,
) -> Result<Vec<history::Summary>> {
    let storage = providers
        .chat_storage(&edit_id, revision, &client)
        .map_err(|_| Error::Stale)?;
    let summaries = tauri::async_runtime::spawn_blocking(move || history::list(&storage))
        .await
        .map_err(|_| Error::HistoryFailed)??;
    providers
        .chat_storage(&edit_id, revision, &client)
        .map_err(|_| Error::Stale)?;
    Ok(summaries)
}

#[tauri::command]
pub async fn manage_agent_chat(
    providers: State<'_, ProviderState>,
    client: State<'_, AccountHttp>,
    state: State<'_, ChatState>,
    edit_id: String,
    revision: u32,
    chat_id: String,
    head: Option<String>,
    version: u32,
    change: history::Change,
) -> Result<()> {
    let storage = providers
        .chat_storage(&edit_id, revision, &client)
        .map_err(|_| Error::Stale)?;
    let _directory = state
        .directory(&chat_id)?
        .try_lock_owned()
        .map_err(|_| Error::Busy)?;
    state.ensure_idle(&chat_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        history::manage(&storage, &chat_id, head.as_deref(), version, change)
    })
    .await
    .map_err(|_| Error::HistoryFailed)??;
    providers
        .chat_storage(&edit_id, revision, &client)
        .map_err(|_| Error::Stale)?;
    Ok(())
}

#[tauri::command]
pub async fn read_agent_chat(
    state: State<'_, ChatState>,
    providers: State<'_, ProviderState>,
    client: State<'_, AccountHttp>,
    edit_id: String,
    revision: u32,
    chat_id: String,
) -> Result<Vec<history::Turn>> {
    let storage = providers
        .chat_storage(&edit_id, revision, &client)
        .map_err(|_| Error::Stale)?;
    let _directory = state.directory(&chat_id)?.lock_owned().await;
    state.ensure_idle(&chat_id)?;
    let entry = history::lookup(&storage, &chat_id)?.ok_or(Error::HistoryMissing)?;
    let mut turns = if entry.thread.starts_with("aye:") {
        history::read_local(&storage, &chat_id)?.turns
    } else {
        history::archived_turns(&storage, &entry)?
    };
    providers
        .chat_storage(&edit_id, revision, &client)
        .map_err(|_| Error::Stale)?;
    history::annotate(&storage, &chat_id, &mut turns)?;
    Ok(turns)
}

#[tauri::command]
pub fn stop_agent_turn(state: State<'_, ChatState>, request_id: String) -> Result<()> {
    let mut slots = state.slots.lock().map_err(|_| Error::Engine)?;
    if let Some(slot) = slots
        .values_mut()
        .find(|s| s.request_id == request_id && s.stop.is_some())
    {
        slot.cancel(Error::Stopped);
    }
    Ok(())
}

#[tauri::command]
pub fn close_agent_chat(
    state: State<'_, ChatState>,
    chat_id: String,
    request_id: Option<String>,
) -> Result<()> {
    state.close(&chat_id, request_id.as_deref())
}
