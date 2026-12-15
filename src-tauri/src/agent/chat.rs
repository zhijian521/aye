use super::{
    provider::{Binding, ChatChoice, ChatTarget, ProviderState},
    EngineSelection,
};
use crate::account::AccountHttp;
use engine::Engine;
use futures_util::future::{select, Either};
use serde::{Deserialize, Serialize};
use std::{path::PathBuf, sync::Mutex, time::Duration};
use tauri::{ipc::Channel, AppHandle, Manager, State};
use tokio::{sync::oneshot, time::timeout};
use uuid::Uuid;

mod engine;
mod history;
pub(super) use history::upgrade_history;

#[derive(Debug, PartialEq, Serialize)]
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
    RateLimited,
    NoText,
    HistoryFailed,
    HistoryMissing,
    Unfinished,
}
type Result<T> = std::result::Result<T, Error>;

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
    edit_id: String,
    provider_id: String,
    revision: u32,
    choice: ChatChoice,
    chat_id: String,
    request_id: String,
    continuing: bool,
    text: String,
}

struct Session {
    binding: Binding,
    selected: Option<PathBuf>,
    engine: Engine,
}

struct Slot {
    chat_id: String,
    request_id: String,
    stop: Option<oneshot::Sender<()>>,
    idle: Option<Session>,
}

#[derive(Default)]
pub struct ChatState(Mutex<Option<Slot>>);

impl ChatState {
    fn reserve(
        &self,
        request: &Request,
        target: &ChatTarget,
        selected: &Option<PathBuf>,
        stop: oneshot::Sender<()>,
    ) -> Result<Option<Session>> {
        let mut state = self.0.lock().map_err(|_| Error::Engine)?;
        if state.as_ref().is_some_and(|slot| slot.idle.is_none()) {
            return Err(Error::Busy);
        }
        let session = state
            .take()
            .filter(|slot| request.continuing && slot.chat_id == request.chat_id)
            .and_then(|slot| slot.idle)
            .filter(|session| session.binding == target.binding && &session.selected == selected);
        *state = Some(Slot {
            chat_id: request.chat_id.clone(),
            request_id: request.request_id.clone(),
            stop: Some(stop),
            idle: None,
        });
        Ok(session)
    }
}

async fn run(
    session: Option<Session>,
    target: ChatTarget,
    selected: Option<PathBuf>,
    request: &Request,
    client: &AccountHttp,
    updates: Channel<Update>,
    stop: oneshot::Receiver<()>,
) -> Result<(Session, String)> {
    // Cancellation can arrive during signature verification, initialization or the turn itself.
    let begin = async {
        let storage = target.storage.clone();
        let existing = history::lookup(&storage, &request.chat_id)?;
        if request.continuing != existing.is_some() {
            return Err(Error::HistoryMissing);
        }
        if existing
            .as_ref()
            .is_some_and(|entry| !entry.matches(&target.binding))
        {
            return Err(Error::Stale);
        }
        let mut session = match session {
            Some(session) => session,
            None => {
                let engine = Engine::start(selected.clone(), &target, existing.as_ref()).await?;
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
        if let Some(entry) = &existing {
            if session.engine.thread != entry.thread {
                return Err(Error::Stale);
            }
        }
        history::record(
            &storage,
            request,
            &session.binding,
            &session.engine.thread,
            &session.engine.directory,
        )?;
        let turn = session.engine.begin(&request.text).await?;
        Ok((session, turn))
    };
    let start = Box::pin(timeout(Duration::from_secs(20), begin));
    let ((mut session, turn), stop) = match select(stop, start).await {
        Either::Left(_) => return Err(Error::Stopped),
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
            Either::Left(_) => Err(Error::Stopped),
            Either::Right((result, _)) => result.map_err(|_| Error::Timeout)?,
        }
    };
    if result == Err(Error::Stopped) {
        let _ = session.engine.interrupt(&turn).await;
    }
    Ok((session, result?))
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
) -> Result<String> {
    if request.text.trim().is_empty() || request.text.encode_utf16().count() > 16_000 {
        return Err(Error::TooLong);
    }
    if Uuid::parse_str(&request.request_id).is_err() || Uuid::parse_str(&request.chat_id).is_err() {
        return Err(Error::Stale);
    }
    let target = providers
        .chat_target(
            &request.edit_id,
            &request.provider_id,
            request.revision,
            &request.choice,
            &client,
        )
        .map_err(|_| Error::Stale)?;
    let selected = selection.0.lock().map_err(|_| Error::Engine)?.clone();
    let (stop, cancel) = oneshot::channel();
    let session = state.reserve(&request, &target, &selected, stop)?;
    let result = run(
        session, target, selected, &request, &client, updates, cancel,
    )
    .await;
    let mut active = state.0.lock().map_err(|_| Error::Engine)?;
    let slot = active
        .as_mut()
        .filter(|s| s.request_id == request.request_id)
        .ok_or(Error::Stopped)?;
    let (session, answer) = match result {
        Ok(value) if value.0.binding.valid(&client) => value,
        Ok(_) => {
            *active = None;
            return Err(Error::Stale);
        }
        Err(error) => {
            *active = None;
            return Err(error);
        }
    };
    slot.stop = None;
    slot.idle = Some(session);
    let request_id = request.request_id;
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(600)).await;
        let state = app.state::<ChatState>();
        if let Ok(mut slot) = state.0.lock() {
            if slot
                .as_ref()
                .is_some_and(|s| s.request_id == request_id && s.idle.is_some())
            {
                *slot = None;
            }
        };
    });
    Ok(answer)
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
pub async fn read_agent_chat(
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
    let entry = history::lookup(&storage, &chat_id)?.ok_or(Error::HistoryMissing)?;
    let selected = selection.0.lock().map_err(|_| Error::Engine)?.clone();
    let turns = timeout(
        Duration::from_secs(20),
        Engine::read_history(selected, &storage, &entry),
    )
    .await
    .map_err(|_| Error::Timeout)??;
    providers
        .chat_storage(&edit_id, revision, &client)
        .map_err(|_| Error::Stale)?;
    Ok(turns)
}

#[tauri::command]
pub fn stop_agent_turn(state: State<'_, ChatState>, request_id: String) -> Result<()> {
    let mut slot = state.0.lock().map_err(|_| Error::Engine)?;
    if let Some(active) = slot.as_mut().filter(|s| s.request_id == request_id) {
        if let Some(stop) = active.stop.take() {
            let _ = stop.send(());
        }
    }
    Ok(())
}

#[tauri::command]
pub fn close_agent_chat(state: State<'_, ChatState>, chat_id: String) -> Result<()> {
    let mut slot = state.0.lock().map_err(|_| Error::Engine)?;
    if slot.as_ref().is_some_and(|s| s.chat_id == chat_id) {
        *slot = None;
    }
    Ok(())
}
