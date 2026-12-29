use reqwest::{header, redirect, Client, Method, Url};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Duration;

#[cfg(windows)]
mod credential;

#[cfg(windows)]
#[derive(Default)]
struct VerifiedSession {
    generation: u64,
    identity: Option<(String, String)>,
}

#[cfg(windows)]
impl VerifiedSession {
    fn invalidate(&mut self) {
        self.generation = self.generation.wrapping_add(1);
        self.identity = None;
    }

    fn confirm(&mut self, generation: u64, origin: String, data: &Value) {
        if generation == self.generation {
            self.identity = data["user"]["id"]
                .as_str()
                .filter(|id| !id.is_empty())
                .map(|id| (origin, id.to_owned()));
        }
    }
}

pub struct AccountHttp {
    client: Client,
    #[cfg(windows)]
    session: std::sync::Mutex<VerifiedSession>,
}

impl AccountHttp {
    pub fn new() -> Result<Self, reqwest::Error> {
        Client::builder()
            .use_native_tls()
            .no_proxy()
            .redirect(redirect::Policy::none())
            .timeout(Duration::from_secs(15))
            .build()
            .map(|client| Self {
                client,
                #[cfg(windows)]
                session: Default::default(),
            })
    }

    #[cfg(windows)]
    pub fn session_generation(&self) -> Option<u64> {
        Some(self.session.lock().ok()?.generation)
    }

    #[cfg(all(windows, test))]
    pub(crate) fn invalidate_test_session(&self) {
        self.session.lock().unwrap().invalidate();
    }

    #[cfg(all(windows, test))]
    pub(crate) fn confirm_test_session(&self, origin: &str, user_id: &str) -> u64 {
        let mut session = self.session.lock().unwrap();
        session.invalidate();
        let generation = session.generation;
        session.confirm(
            generation,
            origin.to_owned(),
            &serde_json::json!({"user":{"id":user_id}}),
        );
        generation
    }

    #[cfg(windows)]
    pub(crate) fn with_current_session<T>(
        &self,
        generation: u64,
        identity: Option<(&str, &str)>,
        operation: impl FnOnce() -> T,
    ) -> Option<T> {
        let session = self.session.lock().ok()?;
        if generation != session.generation
            || identity.is_some_and(|expected| {
                session
                    .identity
                    .as_ref()
                    .map(|(origin, user)| (origin.as_str(), user.as_str()))
                    != Some(expected)
            })
        {
            return None;
        }
        Some(operation())
    }

    #[cfg(windows)]
    pub fn verified_session(&self, origin: &str, user_id: &str) -> Option<u64> {
        let session = self.session.lock().ok()?;
        let (service, user) = session.identity.as_ref()?;
        (service == origin && user == user_id).then_some(session.generation)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AccountOperation {
    Health,
    Login,
    Register,
    Logout,
    Me,
    SaveProfile,
    Overview,
    Sessions,
    Batches,
    RevokeSession,
    Users,
    Invites,
    Workspaces,
    Audit,
    CreateInvite,
    RevokeInvite,
    UpdateUser,
    ReadProjectTodos,
    UpdateProjectTodos,
    ExchangeTodos,
    TimelineFantasy,
    ExchangeFantasy,
    WatchFantasy,
    ReadTodoArchive,
    ReadTodoArchiveDetail,
    ReadTodoArchiveStats,
    ArchiveCompletedTodos,
    RestoreArchivedTodo,
    ReadHabitChanges,
    UpdateHabitChanges,
    CreateNoteRecovery,
    OpenNoteRecovery,
    ReadNotesCatalog,
    ReadNoteBody,
    StoreNoteBody,
    UpdateNotesCatalog,
    ReadAgentProviders,
    UpdateAgentProviders,
    ReadReminders,
    UpdateReminders,
    ReadBookmarks,
    UpdateBookmarks,
    ReadHomeShortcuts,
    UpdateHomeShortcuts,
    ReadBookmarkIcon,
}

impl AccountOperation {
    fn route(&self) -> (Method, &'static str, bool) {
        use AccountOperation::*;
        match self {
            Health => (Method::GET, "health", false),
            Login => (Method::POST, "login", false),
            Register => (Method::POST, "register", false),
            Logout => (Method::POST, "logout", true),
            Me => (Method::GET, "me", true),
            SaveProfile => (Method::PATCH, "me", true),
            Overview => (Method::GET, "admin/overview", true),
            Sessions => (Method::GET, "admin/sessions", true),
            Batches => (Method::GET, "admin/batches", true),
            RevokeSession => (Method::POST, "admin/revoke-session", true),
            Users => (Method::GET, "admin/users", true),
            Invites => (Method::GET, "admin/invites", true),
            Workspaces => (Method::GET, "admin/workspaces", true),
            Audit => (Method::GET, "admin/audit", true),
            CreateInvite => (Method::POST, "admin/invites", true),
            RevokeInvite => (Method::POST, "admin/revoke-invite", true),
            UpdateUser => (Method::POST, "admin/update-user", true),
            ReadProjectTodos => (Method::GET, "project-todos", true),
            WatchFantasy => (Method::GET, "fantasy/events", true),
            TimelineFantasy => (Method::POST, "fantasy/timeline", true),
            ExchangeFantasy => (Method::POST, "fantasy/changes", true),
            ExchangeTodos => (Method::POST, "project-todos/changes", true),
            UpdateProjectTodos => (Method::POST, "project-todos", true),
            ReadTodoArchive => (Method::GET, "project-todos/archive", true),
            ReadTodoArchiveDetail => (Method::GET, "project-todos/archive/detail", true),
            ReadTodoArchiveStats => (Method::GET, "project-todos/archive/stats", true),
            ArchiveCompletedTodos => (Method::POST, "project-todos/archive", true),
            RestoreArchivedTodo => (Method::POST, "project-todos/archive/restore", true),
            ReadHabitChanges => (Method::GET, "habits/changes", true),
            UpdateHabitChanges => (Method::POST, "habits/changes", true),
            CreateNoteRecovery => (Method::POST, "notes/recovery/create", true),
            OpenNoteRecovery => (Method::POST, "notes/recovery/open", true),
            ReadNotesCatalog => (Method::GET, "notes/catalog", true),
            ReadNoteBody => (Method::GET, "notes/body", true),
            StoreNoteBody => (Method::POST, "notes/body", true),
            UpdateNotesCatalog => (Method::POST, "notes/catalog", true),
            ReadAgentProviders => (Method::GET, "agent/providers", true),
            UpdateAgentProviders => (Method::POST, "agent/providers", true),
            ReadReminders => (Method::GET, "reminders", true),
            UpdateReminders => (Method::POST, "reminders", true),
            ReadBookmarks => (Method::GET, "bookmarks", true),
            UpdateBookmarks => (Method::POST, "bookmarks", true),
            ReadHomeShortcuts => (Method::GET, "home-shortcuts", true),
            UpdateHomeShortcuts => (Method::POST, "home-shortcuts", true),
            ReadBookmarkIcon => (Method::GET, "bookmark-icon", false),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AdminFilters {
    #[serde(rename = "match")]
    match_mode: Option<String>,
    status: Option<String>,
    from: Option<String>,
    to: Option<String>,
    batch: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountRequest {
    admin_filters: Option<AdminFilters>,
    origin: String,
    operation: AccountOperation,
    token: Option<String>,
    protected_token: Option<Vec<u8>>,
    #[serde(default)]
    active: bool,
    body: Option<Value>,
    page: Option<u32>,
    limit: Option<u32>,
    search: Option<String>,
    month: Option<String>,
    project_id: Option<String>,
    archive_id: Option<String>,
    action: Option<String>,
    hash: Option<String>,
    since: Option<u32>,
    through: Option<u32>,
    offset: Option<u32>,
    host: Option<String>,
}

#[derive(Serialize)]
pub struct AccountResponse {
    status: u16,
    data: Value,
}

fn endpoint(origin: &str, path: &str) -> Result<Url, &'static str> {
    let url = Url::parse(origin).map_err(|_| "invalid_origin")?;
    let local_http =
        url.scheme() == "http" && matches!(url.host_str(), Some("127.0.0.1" | "[::1]"));
    if (!local_http && url.scheme() != "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("https_required");
    }
    url.join(&format!("/api/v1/{path}"))
        .map_err(|_| "invalid_origin")
}

fn account_url(request: &AccountRequest, path: &str) -> Result<Url, &'static str> {
    let mut url = endpoint(&request.origin, path)?;
    if matches!(request.operation, AccountOperation::ReadBookmarkIcon) {
        let host = request
            .host
            .as_deref()
            .filter(|host| host.len() <= 253)
            .ok_or("bookmark_host_invalid")?;
        url.query_pairs_mut().append_pair("host", host);
        return Ok(url);
    }
    if matches!(request.operation, AccountOperation::ReadNoteBody) {
        let hash = request
            .hash
            .as_deref()
            .filter(|value| {
                value.len() == 64
                    && value
                        .bytes()
                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            })
            .ok_or("note_hash_invalid")?;
        url.query_pairs_mut().append_pair("hash", hash);
        return Ok(url);
    }
    if matches!(request.operation, AccountOperation::WatchFantasy) {
        let since = request.since.ok_or("invalid_request")?;
        url.query_pairs_mut()
            .append_pair("since", &since.to_string());
        return Ok(url);
    }
    if matches!(request.operation, AccountOperation::ReadHabitChanges) {
        for (key, value) in [
            ("since", request.since),
            ("through", request.through),
            ("offset", request.offset),
        ] {
            if let Some(value) = value {
                url.query_pairs_mut().append_pair(key, &value.to_string());
            }
        }
        return Ok(url);
    }
    if matches!(request.operation, AccountOperation::ReadTodoArchive) {
        let mut query = url.query_pairs_mut();
        if let Some(page) = request.page {
            query.append_pair("page", &page.to_string());
        }
        if let Some(limit) = request.limit {
            query.append_pair("limit", &limit.to_string());
        }
        for (key, value) in [
            ("search", &request.search),
            ("month", &request.month),
            ("projectId", &request.project_id),
        ] {
            if let Some(value) = value {
                query.append_pair(key, value);
            }
        }
    }
    if matches!(request.operation, AccountOperation::ReadTodoArchiveDetail) {
        let id = request.archive_id.as_deref().ok_or("invalid_input")?;
        url.query_pairs_mut().append_pair("archiveId", id);
        return Ok(url);
    }
    if let Some(page) = request.page.filter(|_| {
        matches!(
            request.operation,
            AccountOperation::Sessions
                | AccountOperation::Batches
                | AccountOperation::Users
                | AccountOperation::Invites
                | AccountOperation::Workspaces
                | AccountOperation::Audit
        )
    }) {
        let mut query = url.query_pairs_mut();
        query
            .append_pair("page", &page.to_string())
            .append_pair("search", request.search.as_deref().unwrap_or(""));
        if let Some(filters) = &request.admin_filters {
            for (key, value) in [
                ("status", &filters.status),
                ("from", &filters.from),
                ("to", &filters.to),
                ("batch", &filters.batch),
                ("match", &filters.match_mode),
            ] {
                if let Some(value) = value.as_deref().filter(|s| !s.is_empty()) {
                    query.append_pair(key, value);
                }
            }
        }
        if let (AccountOperation::Audit, Some(action)) = (&request.operation, &request.action) {
            query.append_pair("action", action);
        }
    }
    Ok(url)
}

#[derive(Serialize)]
pub struct AccountRequestError {
    code: &'static str,
}

impl From<&'static str> for AccountRequestError {
    fn from(code: &'static str) -> Self {
        Self { code }
    }
}

fn valid_token(value: &str) -> bool {
    value.len() == 43
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
}

#[cfg(windows)]
fn protect_login(data: &mut Value, origin: &str) -> Result<(), &'static str> {
    let token = data
        .get("token")
        .and_then(Value::as_str)
        .filter(|token| valid_token(token))
        .ok_or("invalid_response")?;
    let protected = credential::protect(token, origin).ok_or("request_failed")?;
    data.as_object_mut().unwrap().remove("token");
    data["protectedToken"] = Value::from(protected);
    Ok(())
}

#[tauri::command]
pub async fn request_aye_account(
    client: tauri::State<'_, AccountHttp>,
    request: AccountRequest,
) -> Result<AccountResponse, AccountRequestError> {
    let (method, path, authenticated) = request.operation.route();
    let url = account_url(&request, path)?;
    #[cfg(windows)]
    let generation = {
        let mut session = client.session.lock().map_err(|_| "request_failed")?;
        if matches!(
            request.operation,
            AccountOperation::Login | AccountOperation::Logout
        ) {
            session.invalidate();
        }
        session.generation
    };
    let watch_fantasy = matches!(request.operation, AccountOperation::WatchFantasy);
    let response_limit = match request.operation {
        AccountOperation::WatchFantasy => 1024,
        AccountOperation::ExchangeFantasy => 5 * 1024 * 1024,
        AccountOperation::Users => 1024 * 1024,
        AccountOperation::ReadNoteBody => 640 * 1024,
        AccountOperation::ReadReminders | AccountOperation::UpdateReminders => 1024 * 1024,
        AccountOperation::ReadBookmarks | AccountOperation::UpdateBookmarks => 4 * 1024 * 1024,
        AccountOperation::ReadAgentProviders | AccountOperation::UpdateAgentProviders => {
            2 * 1024 * 1024
        }
        _ => 256 * 1024,
    };
    let mut outgoing = client.client.request(method, url).header(
        header::ACCEPT,
        if watch_fantasy {
            "text/event-stream"
        } else {
            "application/json"
        },
    );
    if authenticated {
        let token = match request.protected_token {
            #[cfg(windows)]
            Some(bytes) => credential::unprotect(&bytes, &request.origin),
            #[cfg(not(windows))]
            Some(_) => None,
            None => request.token,
        };
        let Some(token) = token.filter(|value| valid_token(value)) else {
            return Ok(AccountResponse {
                status: 401,
                data: serde_json::json!({"code": "sign_in_required"}),
            });
        };
        outgoing = outgoing.bearer_auth(token);
        if request.active {
            outgoing = outgoing.header("X-Aye-Activity", "active");
        }
    }
    if let Some(body) = request.body {
        let body = body.to_string();
        let limit = match request.operation {
            AccountOperation::ExchangeFantasy => 4 * 1024 * 1024,
            AccountOperation::StoreNoteBody => 640 * 1024,
            AccountOperation::UpdateReminders => 1024 * 1024,
            AccountOperation::UpdateBookmarks => 512 * 1024,
            AccountOperation::UpdateAgentProviders => 2 * 1024 * 1024,
            AccountOperation::UpdateProjectTodos
            | AccountOperation::ExchangeTodos
            | AccountOperation::UpdateHabitChanges
            | AccountOperation::UpdateNotesCatalog => 256 * 1024,
            _ => 42_000,
        };
        if body.len() > limit {
            return Err("payload_too_large".into());
        }
        outgoing = outgoing
            .header(header::CONTENT_TYPE, "application/json")
            .body(body);
    }
    let network_error = |_| AccountRequestError::from("network");
    let mut response = outgoing.send().await.map_err(network_error)?;
    let status = response.status();
    #[cfg(windows)]
    if authenticated && status == 401 {
        let mut session = client.session.lock().map_err(|_| "request_failed")?;
        if session.generation == generation
            && session
                .identity
                .as_ref()
                .is_none_or(|(service, _)| service == &request.origin)
        {
            session.invalidate();
        }
    }
    let invalid_response = |code| {
        if status.is_client_error() || status.is_server_error() {
            Ok(AccountResponse {
                status: status.as_u16(),
                data: serde_json::json!({ "code": code }),
            })
        } else {
            Err(AccountRequestError::from(code))
        }
    };
    let event = watch_fantasy && status.is_success();
    if status.is_redirection()
        || !response
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .is_some_and(|value| {
                value.starts_with(if event {
                    "text/event-stream"
                } else {
                    "application/json"
                })
            })
    {
        return invalid_response("not_aye");
    }
    let mut bytes = Vec::new();
    loop {
        match response.chunk().await {
            Ok(None) => break,
            Ok(Some(chunk)) if bytes.len() + chunk.len() <= response_limit => {
                bytes.extend_from_slice(&chunk);
            }
            Ok(Some(_)) => return invalid_response("response_too_large"),
            Err(_) => return invalid_response("response_unreadable"),
        }
    }
    if event {
        let changed = match bytes.as_slice() {
            b"data: 1\n\n" => true,
            b"data: 0\n\n" => false,
            _ => return invalid_response("invalid_response"),
        };
        return Ok(AccountResponse {
            status: status.as_u16(),
            data: serde_json::json!({"changed":changed}),
        });
    }
    let Ok(mut data) = serde_json::from_slice::<Value>(&bytes) else {
        return invalid_response("invalid_response");
    };
    #[cfg(windows)]
    if matches!(request.operation, AccountOperation::Login) && status.is_success() {
        protect_login(&mut data, &request.origin)?;
    }
    #[cfg(windows)]
    if status.is_success()
        && matches!(
            request.operation,
            AccountOperation::Login | AccountOperation::Me
        )
    {
        client
            .session
            .lock()
            .map_err(|_| "request_failed")?
            .confirm(generation, request.origin, &data);
    }
    Ok(AccountResponse {
        status: status.as_u16(),
        data,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn verified_identity_is_bound_to_service_and_session_generation() {
        let client = AccountHttp::new().unwrap();
        let origin = "https://aye.example";
        let me = serde_json::json!({ "user": { "id": "one" } });
        client
            .session
            .lock()
            .unwrap()
            .confirm(0, origin.into(), &me);
        assert_eq!(client.verified_session(origin, "one"), Some(0));
        assert_eq!(client.verified_session(origin, "two"), None);
        assert_eq!(
            client.verified_session("https://other.example", "one"),
            None
        );
        client.session.lock().unwrap().invalidate();
        client
            .session
            .lock()
            .unwrap()
            .confirm(0, origin.into(), &me);
        assert_eq!(client.verified_session(origin, "one"), None);
        client
            .session
            .lock()
            .unwrap()
            .confirm(1, origin.into(), &me);
        assert_eq!(client.verified_session(origin, "one"), Some(1));
        assert_eq!(
            client.with_current_session(1, Some((origin, "one")), || 42),
            Some(42)
        );
        assert_eq!(
            client.with_current_session(0, Some((origin, "one")), || panic!("expired")),
            None::<()>
        );
        assert_eq!(
            client.with_current_session(1, Some((origin, "two")), || panic!("wrong account")),
            None::<()>
        );
    }

    #[cfg(windows)]
    #[test]
    fn login_only_returns_a_protected_credential_for_session_restoration() {
        let origin = "https://aye.example.org";
        let mut data = serde_json::json!({"token": "s".repeat(43), "rolling": true});
        protect_login(&mut data, origin).unwrap();
        assert!(data.get("token").is_none());
        let request: AccountRequest = serde_json::from_value(serde_json::json!({
            "origin": origin, "operation": "me", "active": true, "protectedToken": data["protectedToken"]
        })).unwrap();
        assert_eq!(request.operation.route(), (Method::GET, "me", true));
        assert!(request.active);
        assert_eq!(
            credential::unprotect(&request.protected_token.unwrap(), origin),
            Some("s".repeat(43))
        );
        assert!(protect_login(&mut data, origin).is_err());
    }

    #[test]
    fn admin_filters_are_encoded_and_scoped_to_lists() {
        let mut request: AccountRequest = serde_json::from_value(serde_json::json!({
            "origin":"https://aye.example.org","operation":"invites","page":1,
            "adminFilters":{"status":"available","batch":"A&B"}
        }))
        .unwrap();
        assert_eq!(
            account_url(&request, "admin/invites").unwrap().query(),
            Some("page=1&search=&status=available&batch=A%26B")
        );
        request.operation = AccountOperation::Overview;
        assert_eq!(
            account_url(&request, "admin/overview").unwrap().query(),
            None
        );
    }

    #[test]
    fn only_audit_requests_forward_the_action_filter() {
        let mut request = AccountRequest {
            origin: "https://aye.example.org".into(),
            operation: AccountOperation::Audit,
            token: None,
            protected_token: None,
            active: false,
            body: None,
            page: Some(2),
            limit: None,
            search: Some("reader & member".into()),
            month: None,
            project_id: None,
            archive_id: None,
            admin_filters: None,
            action: Some("invite.redeem".into()),
            hash: None,
            since: None,
            through: None,
            offset: None,
            host: None,
        };
        assert_eq!(
            account_url(&request, "admin/audit").unwrap().as_str(),
            "https://aye.example.org/api/v1/admin/audit?page=2&search=reader+%26+member&action=invite.redeem"
        );
        request.operation = AccountOperation::Users;
        assert_eq!(
            account_url(&request, "admin/users").unwrap().as_str(),
            "https://aye.example.org/api/v1/admin/users?page=2&search=reader+%26+member"
        );
    }

    #[test]
    fn agent_providers_use_authenticated_account_routes() {
        assert_eq!(
            AccountOperation::ReadAgentProviders.route(),
            (Method::GET, "agent/providers", true)
        );
        assert_eq!(
            AccountOperation::UpdateAgentProviders.route(),
            (Method::POST, "agent/providers", true)
        );
    }

    #[test]
    fn bookmarks_use_authenticated_account_routes() {
        assert_eq!(
            AccountOperation::ReadBookmarks.route(),
            (Method::GET, "bookmarks", true)
        );
        assert_eq!(
            AccountOperation::UpdateBookmarks.route(),
            (Method::POST, "bookmarks", true)
        );
    }

    #[test]
    fn todo_archive_routes_are_authenticated_and_keep_paging_on_their_endpoint() {
        let request: AccountRequest = serde_json::from_value(serde_json::json!({
            "origin": "https://aye.example.org", "operation": "readTodoArchive",
            "page": 3, "limit": 25, "search": "整理周报"
        }))
        .unwrap();
        let (method, path, authenticated) = request.operation.route();
        assert_eq!(
            (method, path, authenticated),
            (Method::GET, "project-todos/archive", true)
        );
        assert_eq!(account_url(&request, path).unwrap().as_str(),
            "https://aye.example.org/api/v1/project-todos/archive?page=3&limit=25&search=%E6%95%B4%E7%90%86%E5%91%A8%E6%8A%A5");
        let detail: AccountRequest = serde_json::from_value(serde_json::json!({
            "origin": "https://aye.example.org", "operation": "readTodoArchiveDetail",
            "archiveId": "407920ef-ad83-45e5-bbc4-e275b7da9139"
        }))
        .unwrap();
        let (method, path, authenticated) = detail.operation.route();
        assert_eq!(
            (method, path, authenticated),
            (Method::GET, "project-todos/archive/detail", true)
        );
        assert_eq!(
            account_url(&detail, path).unwrap().query(),
            Some("archiveId=407920ef-ad83-45e5-bbc4-e275b7da9139")
        );
        for (operation, expected) in [
            (
                AccountOperation::ReadTodoArchiveStats,
                (Method::GET, "project-todos/archive/stats", true),
            ),
            (
                AccountOperation::ArchiveCompletedTodos,
                (Method::POST, "project-todos/archive", true),
            ),
            (
                AccountOperation::RestoreArchivedTodo,
                (Method::POST, "project-todos/archive/restore", true),
            ),
        ] {
            assert_eq!(operation.route(), expected);
        }
    }

    #[test]
    fn fantasy_events_carry_only_the_cursor_and_require_login() {
        let request: AccountRequest = serde_json::from_value(serde_json::json!({
            "origin":"http://127.0.0.1:3100","operation":"watchFantasy","since":14,
            "through":25,"search":"ignored"
        }))
        .unwrap();
        let (method, path, authenticated) = request.operation.route();
        assert_eq!(
            (method, path, authenticated),
            (Method::GET, "fantasy/events", true)
        );
        assert_eq!(
            account_url(&request, path).unwrap().query(),
            Some("since=14")
        );
        assert_eq!(
            AccountOperation::ExchangeFantasy.route(),
            (Method::POST, "fantasy/changes", true)
        );
    }

    #[test]
    fn habit_change_queries_are_scoped_to_the_delta_read() {
        let request: AccountRequest = serde_json::from_value(serde_json::json!({
            "origin": "http://127.0.0.1:3100", "operation": "readHabitChanges",
            "since": 0, "through": 7, "offset": 200, "page": 8, "search": "ignored"
        }))
        .unwrap();
        let (method, path, authenticated) = request.operation.route();
        assert_eq!(
            (method, path, authenticated),
            (Method::GET, "habits/changes", true)
        );
        assert_eq!(
            account_url(&request, path).unwrap().as_str(),
            "http://127.0.0.1:3100/api/v1/habits/changes?since=0&through=7&offset=200"
        );
        let request = AccountRequest {
            operation: AccountOperation::UpdateHabitChanges,
            ..request
        };
        let (method, path, authenticated) = request.operation.route();
        assert_eq!(
            (method, path, authenticated),
            (Method::POST, "habits/changes", true)
        );
        assert_eq!(account_url(&request, path).unwrap().query(), None);
    }

    #[test]
    fn note_recovery_operations_require_an_authenticated_post() {
        for (operation, path) in [
            ("createNoteRecovery", "notes/recovery/create"),
            ("openNoteRecovery", "notes/recovery/open"),
        ] {
            let op: AccountOperation =
                serde_json::from_value(serde_json::json!(operation)).unwrap();
            assert_eq!(op.route(), (Method::POST, path, true));
        }
    }

    #[test]
    fn note_body_reads_use_the_scoped_hash_query() {
        let mut request = AccountRequest {
            origin: "http://127.0.0.1:3100".into(),
            operation: AccountOperation::ReadNoteBody,
            token: None,
            protected_token: None,
            active: false,
            body: None,
            page: Some(2),
            limit: None,
            search: Some("ignored".into()),
            month: None,
            project_id: None,
            archive_id: None,
            admin_filters: None,
            action: None,
            hash: Some("a1".repeat(32)),
            since: None,
            through: None,
            offset: None,
            host: None,
        };
        let (method, path, authenticated) = request.operation.route();
        assert_eq!(
            (method, path, authenticated),
            (Method::GET, "notes/body", true)
        );
        assert_eq!(
            account_url(&request, path).unwrap().as_str(),
            format!(
                "http://127.0.0.1:3100/api/v1/notes/body?hash={}",
                "a1".repeat(32)
            )
        );
        for invalid in [
            None,
            Some("a".repeat(63)),
            Some("A".repeat(64)),
            Some("&key=x".into()),
        ] {
            request.hash = invalid;
            assert!(account_url(&request, path).is_err());
        }
    }

    #[test]
    fn account_endpoints_remain_on_the_selected_origin() {
        assert_eq!(
            endpoint("https://aye.example.org:8443", "health")
                .unwrap()
                .as_str(),
            "https://aye.example.org:8443/api/v1/health"
        );
        assert!(endpoint("http://127.0.0.1:3100", "health").is_ok());
        assert!(endpoint("http://[::1]:3100", "health").is_ok());
        for invalid in [
            "http://aye.example.org",
            "file:///",
            "https://user@aye.example.org",
            "https://aye.example.org/other",
            "https://aye.example.org/?a=b",
            "https://aye.example.org/#other",
        ] {
            assert!(endpoint(invalid, "health").is_err(), "{invalid}");
        }
    }
}
