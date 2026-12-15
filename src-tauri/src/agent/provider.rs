use super::key_dialog;
use crate::account::AccountHttp;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf, sync::Mutex, time::Duration};
use store::Provider;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use uuid::Uuid;

mod connection;
mod store;
#[cfg(test)]
mod tests;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Error {
    Storage,
    Stale,
    SignInRequired,
    InvalidUrl,
    InvalidInput,
    KeyDialog,
    KeyRequired,
    InvalidKey,
    Timeout,
    Network,
    Authentication,
    RateLimited,
    Redirect,
    Unavailable,
    Incompatible,
    ModelUnavailable,
    Incomplete,
}

pub(super) type Result<T> = std::result::Result<T, Error>;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Draft {
    name: String,
    base_url: String,
    model: String,
    alias: String,
}

impl Draft {
    fn validate(mut self) -> Result<Self> {
        for (field, limit) in [
            (&mut self.name, 80),
            (&mut self.model, 160),
            (&mut self.alias, 80),
        ] {
            *field = field.trim().to_owned();
            if field.is_empty()
                || field.encode_utf16().count() > limit
                || field.contains(char::is_control)
            {
                return Err(Error::InvalidInput);
            }
        }
        let raw = self.base_url.trim();
        let authority = raw
            .split_once("://")
            .and_then(|(_, rest)| rest.split('/').next())
            .ok_or(Error::InvalidUrl)?;
        if authority.is_empty()
            || authority.contains('@')
            || raw.len() > 2048
            || raw.contains(['\\', '?', '#'])
            || raw.contains(char::is_whitespace)
            || raw.contains(char::is_control)
        {
            return Err(Error::InvalidUrl);
        }
        let url = Url::parse(raw).map_err(|_| Error::InvalidUrl)?;
        let local = url.scheme() == "http" && matches!(url.host_str(), Some("127.0.0.1" | "[::1]"));
        if (!local && url.scheme() != "https")
            || url.host().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return Err(Error::InvalidUrl);
        }
        self.base_url = url.as_str().trim_end_matches('/').to_owned();
        if self.base_url.ends_with("/responses") || self.base_url.len() > 2048 {
            return Err(Error::InvalidUrl);
        }
        Ok(self)
    }
}

#[derive(Clone, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Account {
    origin: String,
    user_id: String,
}

impl Account {
    fn verified_session(&self, client: &AccountHttp) -> Result<u64> {
        client
            .verified_session(&self.origin, &self.user_id)
            .ok_or(Error::SignInRequired)
    }
}

struct Editor {
    id: String,
    path: PathBuf,
    account: Option<(Account, u64)>,
    owner: String,
    saved: Option<Provider>,
    pending: Option<Provider>,
    testing: Option<tokio::task::AbortHandle>,
}

impl Drop for Editor {
    fn drop(&mut self) {
        if let Some(test) = self.testing.take() {
            test.abort();
        }
    }
}

impl Editor {
    fn resolve(&self, draft: Draft, credential_id: &str) -> Result<Provider> {
        let draft = draft.validate()?;
        let mut provider = self
            .pending
            .iter()
            .chain(&self.saved)
            .find(|p| p.credential_id == credential_id && p.draft.base_url == draft.base_url)
            .cloned()
            .ok_or(Error::KeyRequired)?;
        provider.revision = self.saved.as_ref().map_or(0, |p| p.revision);
        provider.draft = draft;
        Ok(provider)
    }
}

#[derive(Default)]
pub struct ProviderState(Mutex<Option<Editor>>);

impl ProviderState {
    pub(super) fn chat_target(
        &self,
        id: &str,
        revision: u32,
        client: &AccountHttp,
    ) -> Result<ChatTarget> {
        self.with(id, client, |editor| {
            let saved = editor.saved.as_ref().ok_or(Error::Stale)?;
            let current =
                store::load(&store::open(&editor.path)?, &editor.owner)?.ok_or(Error::Stale)?;
            if saved.id != current.id
                || current.revision != revision
                || saved.revision != revision
                || saved.credential_id != current.credential_id
            {
                return Err(Error::Stale);
            }
            let draft = current.draft.clone().validate()?;
            Ok(ChatTarget {
                storage: ChatStorage {
                    db: editor.path.clone(),
                    owner: editor.owner.clone(),
                },
                binding: Binding {
                    account: editor.account.clone(),
                    provider_id: current.id.clone(),
                    revision,
                },
                key: current.open_key(&editor.owner)?,
                base_url: draft.base_url,
                model: draft.model,
            })
        })
    }

    pub(super) fn chat_storage(
        &self,
        id: &str,
        revision: u32,
        client: &AccountHttp,
    ) -> Result<ChatStorage> {
        self.with(id, client, |editor| {
            if editor.saved.as_ref().map(|saved| saved.revision) != Some(revision) {
                return Err(Error::Stale);
            }
            Ok(ChatStorage {
                db: editor.path.clone(),
                owner: editor.owner.clone(),
            })
        })
    }

    fn with<T>(
        &self,
        id: &str,
        client: &AccountHttp,
        work: impl FnOnce(&mut Editor) -> Result<T>,
    ) -> Result<T> {
        let mut active = self.0.lock().map_err(|_| Error::Storage)?;
        let editor = active.as_mut().filter(|e| e.id == id).ok_or(Error::Stale)?;
        if let Some((account, generation)) = &editor.account {
            if account.verified_session(client)? != *generation {
                return Err(Error::Stale);
            }
        }
        work(editor)
    }
}

#[derive(PartialEq)]
pub(super) struct Binding {
    pub account: Option<(Account, u64)>,
    pub provider_id: String,
    pub revision: u32,
}

impl Binding {
    pub fn valid(&self, client: &AccountHttp) -> bool {
        self.account
            .as_ref()
            .is_none_or(|(account, generation)| account.verified_session(client) == Ok(*generation))
    }
}

#[derive(Clone, PartialEq)]
pub(super) struct ChatStorage {
    pub db: PathBuf,
    pub owner: String,
}

pub(super) struct ChatTarget {
    pub storage: ChatStorage,
    pub binding: Binding,
    pub key: zeroize::Zeroizing<Vec<u8>>,
    pub base_url: String,
    pub model: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opened {
    edit_id: String,
    provider: Option<Provider>,
}

#[tauri::command]
pub fn open_agent_provider(
    app: AppHandle,
    state: State<'_, ProviderState>,
    client: State<'_, AccountHttp>,
    account: Option<Account>,
) -> Result<Opened> {
    let mut active = state.0.lock().map_err(|_| Error::Storage)?;
    *active = None;
    let (owner, account) = match account {
        Some(account) => {
            let generation = account.verified_session(&client)?;
            let owner = serde_json::json!([account.origin, account.user_id]).to_string();
            (owner, Some((account, generation)))
        }
        None => ("guest".to_owned(), None),
    };
    let directory = app
        .path()
        .app_local_data_dir()
        .map_err(|_| Error::Storage)?;
    fs::create_dir_all(&directory).map_err(|_| Error::Storage)?;
    let path = directory.join("agent.sqlite3");
    let provider = store::load(&store::open(&path)?, &owner)?;
    let edit_id = Uuid::new_v4().to_string();
    *active = Some(Editor {
        id: edit_id.clone(),
        owner,
        account,
        path,
        saved: provider.clone(),
        pending: None,
        testing: None,
    });
    Ok(Opened { edit_id, provider })
}

#[tauri::command]
pub fn close_agent_provider(state: State<'_, ProviderState>, edit_id: String) -> Result<()> {
    let mut active = state.0.lock().map_err(|_| Error::Storage)?;
    if active.as_ref().is_some_and(|e| e.id == edit_id) {
        *active = None;
    }
    Ok(())
}

#[tauri::command]
pub async fn enter_agent_key(
    window: WebviewWindow,
    state: State<'_, ProviderState>,
    client: State<'_, AccountHttp>,
    edit_id: String,
    draft: Draft,
    english: bool,
) -> Result<Option<String>> {
    let draft = draft.validate()?;
    let address = draft.base_url.clone();
    state.with(&edit_id, &client, |_| Ok(()))?;
    let parent = window.hwnd().map_err(|_| Error::KeyDialog)?.0 as isize;
    let key =
        tauri::async_runtime::spawn_blocking(move || key_dialog::ask(parent, &address, english))
            .await
            .map_err(|_| Error::KeyDialog)??;
    let Some(key) = key else { return Ok(None) };
    state.with(&edit_id, &client, |editor| {
        let id = editor
            .saved
            .as_ref()
            .map(|p| p.id.clone())
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let pending = Provider::bind(&editor.owner, id, draft, &key)?;
        let credential_id = pending.credential_id.clone();
        editor.pending = Some(pending);
        Ok(Some(credential_id))
    })
}

#[tauri::command]
pub async fn test_agent_provider(
    state: State<'_, ProviderState>,
    client: State<'_, AccountHttp>,
    edit_id: String,
    draft: Draft,
    credential_id: String,
) -> Result<u64> {
    let task = state.with(&edit_id, &client, |editor| {
        if editor.testing.is_some() {
            return Err(Error::Stale);
        }
        let provider = editor.resolve(draft, &credential_id)?;
        let key = provider.open_key(&editor.owner)?;
        let task = tokio::spawn(async move {
            connection::test(&provider.draft, key, Duration::from_secs(20)).await
        });
        editor.testing = Some(task.abort_handle());
        Ok(task)
    })?;
    let result = task.await.unwrap_or(Err(Error::Stale));
    state.with(&edit_id, &client, |editor| {
        editor.testing = None;
        result
    })
}

#[tauri::command]
pub async fn save_agent_provider(
    state: State<'_, ProviderState>,
    client: State<'_, AccountHttp>,
    edit_id: String,
    draft: Draft,
    credential_id: String,
) -> Result<Provider> {
    state.with(&edit_id, &client, |editor| {
        let provider = editor.resolve(draft, &credential_id)?;
        provider.open_key(&editor.owner)?;
        let saved = store::save(&mut store::open(&editor.path)?, &editor.owner, provider)?;
        editor.saved = Some(saved.clone());
        editor.pending = None;
        Ok(saved)
    })
}
