use super::{chat::ChatState, key_dialog};
use crate::account::AccountHttp;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, fs, path::PathBuf, sync::Mutex, time::Duration};
use store::Provider;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use uuid::Uuid;

mod clipboard;
pub mod cloud;
mod connection;
pub(super) mod store;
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
    Clipboard,
    KeyRequired,
    InvalidKey,
    DuplicateAlias,
    ModelsUnavailable,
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

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ModelSettings {
    #[serde(skip_serializing_if = "Option::is_none")]
    effort: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    context_window: Option<u32>,
}

impl ModelSettings {
    fn valid(&self) -> bool {
        matches!(
            self.effort.as_deref(),
            None | Some("low" | "medium" | "high" | "xhigh")
        ) && self
            .context_window
            .is_none_or(|value| (1024..=2_000_000).contains(&value))
    }
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Draft {
    pub(super) name: String,
    pub(super) base_url: String,
    pub(super) model: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(super) models: Vec<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub(super) model_settings: BTreeMap<String, ModelSettings>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) context_window: Option<u32>,
    alias: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) effort: Option<String>,
}

impl Draft {
    pub(super) fn project_window(&self, model: &str) -> Option<u32> {
        self.settings_for(model).context_window
    }

    pub(super) fn project_effort(&self, model: &str) -> Option<String> {
        self.settings_for(model).effort
    }

    fn settings_for(&self, model: &str) -> ModelSettings {
        if model == self.model {
            ModelSettings {
                effort: self.effort.clone(),
                context_window: self.context_window,
            }
        } else {
            self.model_settings.get(model).cloned().unwrap_or_default()
        }
    }

    fn validate(self) -> Result<Self> {
        self.validate_fields(false)
    }

    fn validate_fields(mut self, allow_empty_model: bool) -> Result<Self> {
        let model_optional = allow_empty_model && self.model.trim().is_empty();
        for (field, limit) in [(&mut self.name, 80), (&mut self.alias, 80)] {
            *field = field.trim().to_owned();
            if field.is_empty()
                || field.encode_utf16().count() > limit
                || field.contains(char::is_control)
            {
                return Err(Error::InvalidInput);
            }
        }
        self.model = self.model.trim().to_owned();
        if !model_optional
            && (self.model.is_empty()
                || self.model.encode_utf16().count() > 160
                || self.model.contains(char::is_control))
        {
            return Err(Error::InvalidInput);
        }
        if self.models.len() > 40
            || self
                .context_window
                .is_some_and(|value| !(1024..=2_000_000).contains(&value))
        {
            return Err(Error::InvalidInput);
        }
        let mut models = Vec::new();
        for model in self.models {
            let name = model.trim().to_owned();
            if name.is_empty()
                || name.encode_utf16().count() > 160
                || name.contains(char::is_control)
            {
                return Err(Error::InvalidInput);
            }
            if name != self.model && !models.contains(&name) {
                models.push(name);
            }
        }
        self.models = models;
        if self.model_settings.len() > 40
            || self
                .model_settings
                .iter()
                .any(|(id, settings)| !self.models.contains(id) || !settings.valid())
        {
            return Err(Error::InvalidInput);
        }
        if !matches!(
            self.effort.as_deref(),
            None | Some("low" | "medium" | "high" | "xhigh")
        ) {
            return Err(Error::InvalidInput);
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
    pub(super) fn identity(&self) -> (&str, &str) {
        (&self.origin, &self.user_id)
    }

    pub(super) fn verified_session(&self, client: &AccountHttp) -> Result<u64> {
        client
            .verified_session(&self.origin, &self.user_id)
            .ok_or(Error::SignInRequired)
    }
}

#[derive(Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Selection {
    id: String,
    version: u32,
    key_id: String,
}

#[derive(Deserialize, PartialEq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Default,
    Toggle,
    Delete,
    ToggleKey,
    DeleteKey,
}

struct Editor {
    id: String,
    path: PathBuf,
    account: Option<(Account, u64)>,
    owner: String,
    saved: Option<Provider>,
    pending: Option<(Option<Selection>, Provider)>,
    tested: Option<(String, Draft, store::TestResult)>,
    testing: Option<tokio::task::AbortHandle>,
    vision: Option<(Selection, String)>,
}

impl Drop for Editor {
    fn drop(&mut self) {
        if let Some(test) = self.testing.take() {
            test.abort();
        }
    }
}

impl Editor {
    fn resolve(
        &self,
        draft: Draft,
        credential_id: &str,
        selection: Option<&Selection>,
    ) -> Result<Provider> {
        let mut provider =
            if let Some((_, pending)) = self.pending.as_ref().filter(|(bound, p)| {
                bound.as_ref() == selection && p.credential_id == credential_id
            }) {
                if let Some(selection) = selection {
                    store::check_editable(&store::open(&self.path)?, &self.owner, selection)?;
                }
                pending.clone()
            } else {
                let selection = selection
                    .filter(|s| s.key_id == credential_id)
                    .ok_or(Error::KeyRequired)?;
                store::editable(&store::open(&self.path)?, &self.owner, selection)?
            };
        if provider.draft.base_url != draft.base_url {
            return Err(Error::KeyRequired);
        }
        provider.draft = draft;
        Ok(provider)
    }

    fn refresh(&mut self) -> Result<Opened> {
        let mut db = store::open(&self.path)?;
        super::chat::upgrade_history(&mut db, &self.owner).map_err(|_| Error::Storage)?;
        let tx = db.transaction()?;
        let provider = store::load(&tx, &self.owner)?;
        let services = store::list(&tx, &self.owner)?;
        tx.commit()?;
        self.saved = provider.clone();
        self.pending = None;
        self.tested = None;
        Ok(Opened {
            edit_id: self.id.clone(),
            provider,
            services,
        })
    }
}

#[derive(Default)]
pub struct ProviderState(Mutex<Option<Editor>>);

impl ProviderState {
    pub(super) fn chat_target<T>(
        &self,
        id: &str,
        provider_id: &str,
        revision: u32,
        choice: &ChatChoice,
        client: &AccountHttp,
        reserve: impl FnOnce(ChatTarget) -> T,
    ) -> Result<T> {
        self.with(id, client, |editor| {
            let selection = Selection {
                id: provider_id.to_owned(),
                key_id: choice.credential_id.clone(),
                version: choice.version,
            };
            let current = store::selected(&store::open(&editor.path)?, &editor.owner, &selection)?;
            if current.revision != revision {
                return Err(Error::Stale);
            }
            let model = choice.model.trim().to_owned();
            let settings = current.draft.settings_for(&model);
            // The chat may use an ad hoc model. Validate it independently of the saved catalog.
            let draft = Draft {
                model,
                effort: choice.effort.clone(),
                context_window: settings.context_window,
                models: Vec::new(),
                model_settings: BTreeMap::new(),
                ..current.draft.clone()
            }
            .validate()?;
            let key = current.open_key(&editor.owner)?;
            let images = editor
                .vision
                .as_ref()
                .is_some_and(|(checked, model)| checked == &selection && model == &draft.model);
            Ok(reserve(ChatTarget {
                extension: None,
                memory: None,
                images,
                storage: ChatStorage {
                    db: editor.path.clone(),
                    owner: editor.owner.clone(),
                },
                binding: Binding {
                    account: editor.account.clone(),
                    provider_id: current.id,
                    revision,
                    context_window: draft.context_window,
                    profile: ChatProfile {
                        credential_id: current.credential_id,
                        base_url: draft.base_url,
                        model: draft.model,
                        effort: draft.effort,
                    },
                },
                key,
            }))
        })
    }

    pub(super) fn chat_storage(
        &self,
        id: &str,
        revision: u32,
        client: &AccountHttp,
    ) -> Result<ChatStorage> {
        self.with(id, client, |editor| {
            if editor.saved.as_ref().map_or(0, |saved| saved.revision) != revision {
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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ChatChoice {
    pub version: u32,
    pub credential_id: String,
    pub model: String,
    pub effort: Option<String>,
}

#[derive(PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ChatProfile {
    pub credential_id: String,
    pub base_url: String,
    pub model: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
}

#[derive(PartialEq)]
pub(super) struct Binding {
    pub account: Option<(Account, u64)>,
    pub provider_id: String,
    pub revision: u32,
    pub context_window: Option<u32>,
    pub profile: ChatProfile,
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
    pub extension: Option<super::projects::extensions::Grant>,
    pub memory: Option<super::projects::memory::Grant>,
    pub images: bool,
    pub storage: ChatStorage,
    pub binding: Binding,
    pub key: zeroize::Zeroizing<Vec<u8>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opened {
    edit_id: String,
    provider: Option<Provider>,
    services: Vec<store::Service>,
}

pub(super) fn agent_storage(app: &AppHandle, account: Option<&Account>) -> Result<ChatStorage> {
    let owner = account.map_or_else(
        || "guest".to_owned(),
        |account| serde_json::json!([account.origin, account.user_id]).to_string(),
    );
    let directory = app
        .path()
        .app_local_data_dir()
        .map_err(|_| Error::Storage)?;
    fs::create_dir_all(&directory).map_err(|_| Error::Storage)?;
    Ok(ChatStorage {
        db: directory.join("agent.sqlite3"),
        owner,
    })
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
    let storage = agent_storage(&app, account.as_ref())?;
    let account = account
        .map(|account| -> Result<_> {
            let generation = account.verified_session(&client)?;
            Ok((account, generation))
        })
        .transpose()?;
    let mut editor = Editor {
        id: Uuid::new_v4().to_string(),
        owner: storage.owner,
        account,
        path: storage.db,
        saved: None,
        pending: None,
        tested: None,
        testing: None,
        vision: None,
    };
    let opened = editor.refresh()?;
    *active = Some(editor);
    Ok(opened)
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
    selection: Option<Selection>,
    secret: Option<String>,
) -> Result<Option<String>> {
    let secret = secret.map(zeroize::Zeroizing::new);
    let draft = draft.validate_fields(true)?;
    state.with(&edit_id, &client, |_| Ok(()))?;
    let key = if let Some(secret) = secret {
        secret
    } else {
        let address = draft.base_url.clone();
        let parent = window.hwnd().map_err(|_| Error::KeyDialog)?.0 as isize;
        let key = tauri::async_runtime::spawn_blocking(move || {
            key_dialog::ask(parent, &address, english)
        })
        .await
        .map_err(|_| Error::KeyDialog)??;
        let Some(key) = key else { return Ok(None) };
        key
    };
    state.with(&edit_id, &client, |editor| {
        let id = selection
            .as_ref()
            .map(|s| s.id.clone())
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let pending = Provider::bind(&editor.owner, id, draft, &key)?;
        let credential_id = pending.credential_id.clone();
        editor.pending = Some((selection, pending));
        editor.tested = None;
        Ok(Some(credential_id))
    })
}

#[tauri::command]
pub fn copy_agent_key(
    window: WebviewWindow,
    state: State<'_, ProviderState>,
    client: State<'_, AccountHttp>,
    edit_id: String,
    credential_id: String,
    selection: Option<Selection>,
) -> Result<()> {
    let key = state.with(&edit_id, &client, |editor| {
        if let Some((_, pending)) = editor.pending.as_ref().filter(|(bound, provider)| {
            bound.as_ref() == selection.as_ref() && provider.credential_id == credential_id
        }) {
            if let Some(selection) = selection.as_ref() {
                store::check_editable(&store::open(&editor.path)?, &editor.owner, selection)?;
            }
            return pending.open_key(&editor.owner);
        }
        let selection = selection
            .as_ref()
            .filter(|item| item.key_id == credential_id)
            .ok_or(Error::KeyRequired)?;
        store::editable(&store::open(&editor.path)?, &editor.owner, selection)?
            .open_key(&editor.owner)
    })?;
    clipboard::copy(window.hwnd().map_err(|_| Error::Clipboard)?, &key)
}

#[tauri::command]
pub async fn test_agent_provider(
    state: State<'_, ProviderState>,
    client: State<'_, AccountHttp>,
    edit_id: String,
    draft: Draft,
    credential_id: String,
    selection: Option<Selection>,
    image: Option<bool>,
) -> Result<u64> {
    let image = image.unwrap_or(false);
    let (provider, task) = state.with(&edit_id, &client, |editor| {
        if editor.testing.is_some() {
            return Err(Error::Stale);
        }
        let provider = editor.resolve(draft.validate()?, &credential_id, selection.as_ref())?;
        if image {
            let selection = selection
                .as_ref()
                .filter(|s| s.key_id == credential_id)
                .ok_or(Error::KeyRequired)?;
            store::selected(&store::open(&editor.path)?, &editor.owner, selection)?;
            editor.vision = None;
        }
        let key = provider.open_key(&editor.owner)?;
        let input = provider.draft.clone();
        let task = tokio::spawn(async move {
            if image {
                connection::test_image(&input, key).await
            } else {
                connection::test(&input, key, Duration::from_secs(20)).await
            }
        });
        editor.testing = Some(task.abort_handle());
        Ok((provider, task))
    })?;
    let result = task.await.unwrap_or(Err(Error::Stale));
    state.with(&edit_id, &client, |editor| {
        editor.testing = None;
        if image {
            let latency = result?;
            let selection = selection.ok_or(Error::Stale)?;
            store::selected(&store::open(&editor.path)?, &editor.owner, &selection)?;
            editor.vision = Some((selection, provider.draft.model));
            return Ok(latency);
        }
        let tested = store::TestResult::now(result.as_ref().ok().copied())?;
        if let Some(selection) = selection.as_ref().filter(|s| s.key_id == credential_id) {
            let db = store::open(&editor.path)?;
            let saved = store::editable(&db, &editor.owner, selection)?;
            if saved.draft == provider.draft {
                store::tested(&db, &editor.owner, &saved, &tested)?;
            }
        }
        editor.tested = Some((credential_id, provider.draft, tested));
        result
    })
}

#[tauri::command]
pub async fn list_agent_models(
    state: State<'_, ProviderState>,
    client: State<'_, AccountHttp>,
    edit_id: String,
    draft: Draft,
    credential_id: String,
    selection: Option<Selection>,
) -> Result<Vec<String>> {
    let task = state.with(&edit_id, &client, |editor| {
        if editor.testing.is_some() {
            return Err(Error::Stale);
        }
        let provider = editor.resolve(
            draft.validate_fields(true)?,
            &credential_id,
            selection.as_ref(),
        )?;
        let key = provider.open_key(&editor.owner)?;
        let task = tokio::spawn(async move { connection::models(&provider.draft, key).await });
        editor.testing = Some(task.abort_handle());
        Ok(task)
    })?;
    let result = task.await.unwrap_or(Err(Error::Stale));
    state.with(&edit_id, &client, |editor| {
        editor.testing = None;
        result
    })
}

#[derive(Serialize)]
pub struct Saved {
    #[serde(flatten)]
    saved: Provider,
    catalog: Opened,
}

#[tauri::command]
pub async fn save_agent_provider(
    chats: State<'_, ChatState>,
    state: State<'_, ProviderState>,
    client: State<'_, AccountHttp>,
    edit_id: String,
    draft: Draft,
    credential_id: String,
    selection: Option<Selection>,
) -> Result<Saved> {
    state.with(&edit_id, &client, |editor| {
        if editor.testing.is_some() {
            return Err(Error::Stale);
        }
        let provider = editor.resolve(draft.validate()?, &credential_id, selection.as_ref())?;
        provider.open_key(&editor.owner)?;
        let mut db = store::open(&editor.path)?;
        let tested = editor
            .tested
            .as_ref()
            .filter(|(id, input, _)| *id == credential_id && *input == provider.draft)
            .map(|(_, _, result)| result);
        let address_changed = selection
            .as_ref()
            .map(|previous| {
                store::check(&db, &editor.owner, previous)
                    .map(|(old, _)| old.draft.base_url != provider.draft.base_url)
            })
            .transpose()?
            .unwrap_or(false);
        let saved = store::save(&mut db, &editor.owner, provider, selection.as_ref(), tested)?;
        if let Some(previous) = selection {
            if address_changed {
                chats.revoke(&editor.owner, &saved.id, None);
            } else if !previous.key_id.is_empty() && previous.key_id != saved.credential_id {
                chats.revoke(&editor.owner, &saved.id, Some(&previous.key_id));
            }
        }
        Ok(Saved {
            saved,
            catalog: editor.refresh()?,
        })
    })
}

#[tauri::command]
pub fn manage_agent_provider(
    chats: State<'_, ChatState>,
    state: State<'_, ProviderState>,
    client: State<'_, AccountHttp>,
    edit_id: String,
    selection: Selection,
    action: Action,
) -> Result<Opened> {
    state.with(&edit_id, &client, |editor| {
        if editor.testing.is_some() {
            return Err(Error::Stale);
        }
        let disabled = store::manage(
            &mut store::open(&editor.path)?,
            &editor.owner,
            &selection,
            action,
        )?;
        match action {
            Action::Default | Action::Toggle => {
                for provider in disabled {
                    chats.revoke(&editor.owner, &provider, None);
                }
            }
            Action::Delete => chats.revoke(&editor.owner, &selection.id, None),
            Action::ToggleKey | Action::DeleteKey => {
                chats.revoke(&editor.owner, &selection.id, Some(&selection.key_id));
            }
        }
        editor.refresh()
    })
}
