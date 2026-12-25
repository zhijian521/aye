use super::{
    projects::{self, work::EngineKind},
    provider::{Binding, ChatChoice, ChatTarget, ProviderState},
    EngineSelection,
};
use crate::account::AccountHttp;
use engine::Engine;
use futures_util::future::{select, Either};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::PathBuf,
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
mod engine;
mod history;
mod shared;
pub(super) use shared::ChatReport;
#[cfg(test)]
mod tests;
pub(super) use engine::native;
pub(super) use engine::ProjectEngine;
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
    cumulative: Option<u64>,
}

impl Meter {
    fn update(&mut self, previous: Option<u64>, report: &serde_json::Value) {
        // Codex can repeat the previous breakdown under a new turn ID when a site omits usage.
        let total = report["total"]["totalTokens"]
            .as_u64()
            .filter(|n| *n < 1 << 53);
        self.last = Usage::reported(&report["last"]).filter(|usage| {
            previous.is_some_and(|start| start.checked_add(usage.total_tokens) == total)
        });
        self.cumulative = total;
    }
}

#[derive(Serialize)]
pub struct Answer {
    answer: String,
    usage: Option<Usage>,
}

#[derive(Serialize)]
pub struct Update {
    sequence: u32,
    index: usize,
    text: String,
    replace: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    engine: EngineKind,
    #[serde(default)]
    assistant: bool,
    edit_id: String,
    provider_id: String,
    revision: u32,
    choice: ChatChoice,
    chat_id: String,
    request_id: String,
    continuing: bool,
    fork_from: Option<String>,
    #[serde(default)]
    summary_only: bool,
    #[serde(default)]
    attachments: Vec<attachments::Attachment>,
    text: String,
}

struct Session {
    binding: Binding,
    selected: Option<PathBuf>,
    engine: Engine,
}

struct Slot {
    owner: String,
    provider: String,
    credential: String,
    request_id: String,
    stop: Option<oneshot::Sender<Error>>,
    cancelled: Option<Error>,
    idle: Option<Session>,
    timer: Option<tokio::task::AbortHandle>,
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

impl Drop for Slot {
    fn drop(&mut self) {
        if let Some(timer) = self.timer.take() {
            timer.abort();
        }
    }
}

#[derive(Default)]
pub struct ChatState {
    slots: Mutex<HashMap<String, Slot>>,
    directories: Mutex<HashMap<String, Weak<AsyncMutex<()>>>>,
}

impl ChatState {
    // Reads also rebuild config.toml. Serialize them with writes for this chat only.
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
        selected: &Option<PathBuf>,
        stop: oneshot::Sender<Error>,
    ) -> Result<Option<Session>> {
        let mut slots = self.slots.lock().map_err(|_| Error::Engine)?;
        if slots
            .get(&request.chat_id)
            .is_some_and(|slot| slot.idle.is_none())
            || slots
                .values()
                .any(|slot| slot.request_id == request.request_id)
        {
            return Err(Error::Busy);
        }
        let session = slots
            .remove(&request.chat_id)
            .filter(|slot| {
                request.continuing
                    && request.fork_from.is_none()
                    && slot.owner == target.storage.owner
            })
            .and_then(|mut slot| slot.idle.take())
            .filter(|session| session.binding == target.binding && &session.selected == selected);
        slots.insert(
            request.chat_id.clone(),
            Slot {
                owner: target.storage.owner.clone(),
                provider: target.binding.provider_id.clone(),
                credential: target.binding.profile.credential_id.clone(),
                request_id: request.request_id.clone(),
                stop: Some(stop),
                cancelled: None,
                idle: None,
                timer: None,
            },
        );
        Ok(session)
    }

    pub(super) fn revoke(&self, owner: &str, provider: &str, key: Option<&str>) {
        let mut slots = self.slots.lock().unwrap_or_else(|e| e.into_inner());
        slots.retain(|_, slot| {
            if slot.owner != owner
                || slot.provider != provider
                || key.is_some_and(|k| k != slot.credential)
            {
                return true;
            }
            slot.cancel(Error::Revoked);
            slot.idle.is_none()
        });
    }

    fn discard_idle(&self, chat: &str) -> Result<()> {
        let mut slots = self.slots.lock().map_err(|_| Error::Engine)?;
        if slots.get(chat).is_some_and(|s| s.idle.is_none()) {
            return Err(Error::Busy);
        }
        slots.remove(chat);
        Ok(())
    }

    fn close(&self, chat: &str, request: Option<&str>) -> Result<()> {
        let mut slots = self.slots.lock().map_err(|_| Error::Engine)?;
        if let Some(slot) = slots
            .get_mut(chat)
            .filter(|s| request.is_none_or(|id| id == s.request_id))
        {
            if slot.idle.is_some() {
                slots.remove(chat);
            } else {
                slot.cancel(Error::Stopped);
            }
        }
        Ok(())
    }

    fn expire(&self, chat: &str, request: &str) {
        if let Ok(mut slots) = self.slots.lock() {
            if slots
                .get(chat)
                .is_some_and(|s| s.request_id == request && s.idle.is_some())
            {
                slots.remove(chat);
            }
        }
    }
}

// Dropping the start future can interrupt startup before an Engine exists.
struct NewHome {
    storage: super::provider::ChatStorage,
    directory: Uuid,
    committed: bool,
}

impl Drop for NewHome {
    fn drop(&mut self) {
        if !self.committed {
            let storage = self.storage.clone();
            let directory = self.directory;
            tauri::async_runtime::spawn_blocking(move || history::abandon(&storage, directory));
        }
    }
}

async fn run(
    directory: Uuid,
    session: Option<Session>,
    target: ChatTarget,
    selected: Option<PathBuf>,
    request: &Request,
    client: &AccountHttp,
    updates: Channel<Update>,
    stop: oneshot::Receiver<Error>,
) -> Result<(Session, String, Result<String>)> {
    // Cancellation can arrive during signature verification, initialization or the turn itself.
    let begin = async {
        let storage = target.storage.clone();
        let existing = history::lookup(&storage, &request.chat_id)?;
        if (request.has_images() || existing.as_ref().is_some_and(|entry| entry.has_images))
            && !target.images
        {
            return Err(Error::ImageUnavailable);
        }
        if request.continuing != existing.is_some() {
            return Err(Error::HistoryMissing);
        }
        if let Some(entry) = &existing {
            entry.validate_route(&target.binding, request.fork_from.as_deref())?;
        } else if request.fork_from.is_some() {
            return Err(Error::Stale);
        }
        let mut session = match session {
            Some(session) => session,
            None => {
                let engine = Engine::start(
                    directory,
                    selected.clone(),
                    &target,
                    existing.as_ref(),
                    request.fork_from.is_some(),
                )
                .await?;
                Session {
                    engine,
                    binding: target.binding,
                    selected,
                }
            }
        };
        if !session.binding.valid(client) {
            return Err(Error::Stale);
        }
        if request.fork_from.is_some() {
            history::prepare_branch(
                &storage,
                request,
                &session.binding,
                existing.as_ref().ok_or(Error::HistoryMissing)?,
                &session.engine.thread,
            )?;
        } else if !request.summary_only {
            if existing
                .as_ref()
                .is_some_and(|entry| session.engine.thread != entry.thread)
            {
                return Err(Error::Stale);
            }
            history::record(
                &storage,
                request,
                &session.binding,
                &session.engine.thread,
                &session.engine.directory,
                None,
            )?;
        }
        let turn = session
            .engine
            .begin(&request.text, &request.attachments)
            .await?;
        if request.fork_from.is_none() && !request.summary_only {
            history::report(
                &storage,
                request,
                history::Receipt {
                    turn: &turn,
                    meter: session.engine.meter,
                    error: None,
                },
            )?;
        }
        Ok((session, turn))
    };
    let start = Box::pin(timeout(Duration::from_secs(20), begin));
    let ((mut session, turn), stop) = match select(stop, start).await {
        Either::Left((reason, _)) => return Err(reason.unwrap_or(Error::Stopped)),
        Either::Right((result, stop)) => (result.map_err(|_| Error::Timeout)??, stop),
    };
    let result = {
        let stream = session.engine.stream(&turn, |update| {
            if !session.binding.valid(client) {
                return Err(Error::Stale);
            }
            updates.send(update).map_err(|_| Error::Disconnected)
        });
        match select(stop, Box::pin(timeout(Duration::from_secs(600), stream))).await {
            Either::Left((reason, _)) => Err(reason.unwrap_or(Error::Stopped)),
            Either::Right((result, _)) => result.unwrap_or(Err(Error::Timeout)),
        }
    };
    if matches!(result, Err(Error::Stopped | Error::Revoked)) {
        let _ = session.engine.interrupt(&turn).await;
    }
    Ok((session, turn, result))
}

#[tauri::command]
pub async fn send_agent_message(
    app: AppHandle,
    state: State<'_, ChatState>,
    providers: State<'_, ProviderState>,
    client: State<'_, AccountHttp>,
    selection: State<'_, EngineSelection>,
    request: Request,
    updates: Channel<Update>,
) -> Result<Answer> {
    if request.text.trim().is_empty() || request.text.encode_utf16().count() > 16_000 {
        return Err(Error::TooLong);
    }
    attachments::validate(&request.attachments)?;
    if (request.summary_only || request.fork_from.is_some()) && !request.attachments.is_empty() {
        return Err(Error::InvalidAttachment);
    }
    if Uuid::parse_str(&request.request_id).is_err()
        || Uuid::parse_str(&request.chat_id).is_err()
        || (request.summary_only && (request.continuing || request.fork_from.is_some()))
    {
        return Err(Error::Stale);
    }
    let _directory = state
        .directory(&request.chat_id)?
        .try_lock_owned()
        .map_err(|_| Error::Busy)?;
    let selected = selection.0.lock().map_err(|_| Error::Engine)?.clone();
    let (stop, cancel) = oneshot::channel();
    // Register the request under the same provider lock as key changes.
    let (mut target, session, existing) = providers
        .chat_target(
            &request.edit_id,
            &request.provider_id,
            request.revision,
            &request.choice,
            &client,
            |target| -> Result<_> {
                let existing = shared::validate(&request, &target)?;
                let session = state.reserve(&request, &target, &selected, stop)?;
                Ok((target, session, existing))
            },
        )
        .map_err(|_| Error::Stale)??;
    if request.engine == EngineKind::Opencode
        || existing.as_ref().is_some_and(|entry| {
            entry.thread.starts_with("aye:") || !entry.matches(&target.binding)
        })
    {
        drop(session);
        return shared::send(
            &state,
            &client,
            &mut target,
            selected,
            &request,
            existing,
            updates,
            cancel,
        )
        .await;
    }
    let storage = target.storage.clone();
    let mut home = NewHome {
        storage: storage.clone(),
        directory: Uuid::new_v4(),
        committed: request.continuing,
    };
    let result = run(
        home.directory,
        session,
        target,
        selected,
        &request,
        &client,
        updates,
        cancel,
    )
    .await;
    let mut slots = state.slots.lock().map_err(|_| Error::Engine)?;
    let mut slot = slots.remove(&request.chat_id).ok_or(Error::Stopped)?;
    let (session, turn, mut reply) = result?;
    if !session.binding.valid(&client) {
        reply = Err(Error::Stale);
    } else if let Some(reason) = slot.cancelled {
        reply = Err(reason);
    }
    let usage = session.engine.meter.last;
    let receipt = history::Receipt {
        turn: &turn,
        meter: session.engine.meter,
        error: reply.as_ref().err().copied(),
    };
    if request.fork_from.is_some() || request.summary_only {
        if reply.is_ok() {
            history::record(
                &storage,
                &request,
                &session.binding,
                &session.engine.thread,
                &session.engine.directory,
                Some(receipt),
            )?;
        }
    } else {
        history::report(&storage, &request, receipt)?;
    }
    let answer = reply?;
    home.committed = true;
    slot.stop = None;
    slot.idle = Some(session);
    let chat = request.chat_id.clone();
    let request_id = request.request_id;
    slot.timer = Some(
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(600)).await;
            app.state::<ChatState>().expire(&chat, &request_id);
        })
        .abort_handle(),
    );
    slots.insert(request.chat_id, slot);
    Ok(Answer { answer, usage })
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
    state.discard_idle(&chat_id)?;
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
    selection: State<'_, EngineSelection>,
    edit_id: String,
    revision: u32,
    chat_id: String,
) -> Result<Vec<history::Turn>> {
    let storage = providers
        .chat_storage(&edit_id, revision, &client)
        .map_err(|_| Error::Stale)?;
    let _directory = state.directory(&chat_id)?.lock_owned().await;
    state.discard_idle(&chat_id)?;
    let entry = history::lookup(&storage, &chat_id)?.ok_or(Error::HistoryMissing)?;
    let selected = selection.0.lock().map_err(|_| Error::Engine)?.clone();
    let mut turns = if entry.thread.starts_with("aye:") {
        history::read_local(&storage, &chat_id)?.turns
    } else {
        timeout(
            Duration::from_secs(20),
            Engine::read_history(selected, &storage, &entry),
        )
        .await
        .map_err(|_| Error::Timeout)??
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
