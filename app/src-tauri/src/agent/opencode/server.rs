use super::{probe, windows, Binary, EngineError, Result};
use futures_util::future::{select, Either};
use reqwest::{Client, Method, Response, StatusCode};
use serde::{de::DeserializeOwned, Deserialize};
use serde_json::{json, Value};
use std::{
    os::windows::io::OwnedHandle,
    path::{Path, PathBuf},
    sync::{Arc, Weak},
    time::Duration,
};
use tokio::{
    io::{self, AsyncBufRead, AsyncBufReadExt, BufReader},
    process::Child,
    sync::{oneshot, watch},
    task::JoinHandle,
    time::timeout,
};
use zeroize::Zeroizing;

pub(in crate::agent) const VERSION: &str = "2.6.7";
const STARTUP: Duration = Duration::from_secs(15);
const REQUEST: Duration = Duration::from_secs(5);
const MAX_REPLY: usize = 2 * 1024 * 1024;
const USER: &str = "opencode";
const SERVE: &[&str] = &["serve", "--hostname", "127.0.0.1", "--port", "0"];

mod model;
pub(in crate::agent) use model::{PermissionRequest, PROJECT_TOOLS};
#[cfg(test)]
mod tests;

/// Created by Rust from the task's authorization. The owner is None for guests.
/// The caller checks the current authorization and stops the server on revocation.
#[derive(Clone, PartialEq, Eq)]
pub(in crate::agent) struct TaskScope {
    pub owner: Option<String>,
    pub account_generation: u64,
    pub site: String,
    pub project: PathBuf,
    pub permission_revision: u64,
}

/// One owned instance per task. Dropping it stops the entire Job, even during startup.
pub(in crate::agent) struct Server {
    scope: TaskScope,
    connection: Weak<Connection>,
    stop: oneshot::Sender<()>,
    exited: watch::Receiver<bool>,
    process: JoinHandle<Result<()>>,
}

pub(in crate::agent) enum Source {
    Managed(Binary),
    #[cfg(any(test, feature = "agent-desktop-acceptance"))]
    Fixture(PathBuf),
}

struct ModelRelay<'a> {
    key: &'a str,
    development: bool,
    isolated_workspace: bool,
    mcp_key: Option<&'a str>,
    session_data: Option<&'a Path>,
}

impl Source {
    async fn open(self) -> Result<Binary> {
        match self {
            Self::Managed(binary) => Ok(binary),
            #[cfg(any(test, feature = "agent-desktop-acceptance"))]
            Self::Fixture(path) => fixture_binary(&path).await,
        }
    }
}

#[cfg(any(test, feature = "agent-desktop-acceptance"))]
pub(in crate::agent) async fn fixture_binary(path: &Path) -> Result<Binary> {
    let path = path.to_owned();
    let lease = super::ACTIVE.read().await;
    tokio::task::spawn_blocking(move || {
        let mut binary = super::verified(&path, super::server_release())?;
        binary.lease = Some(lease);
        Ok(binary)
    })
    .await
    .map_err(|_| EngineError::LaunchFailed)?
}

#[cfg(any(test, feature = "agent-desktop-acceptance"))]
impl From<&Path> for Source {
    fn from(path: &Path) -> Self {
        Self::Fixture(path.to_owned())
    }
}

#[cfg(any(test, feature = "agent-desktop-acceptance"))]
impl From<&PathBuf> for Source {
    fn from(path: &PathBuf) -> Self {
        Self::Fixture(path.clone())
    }
}

struct Process {
    // Drop order matters if the runtime shuts down while this process is in use.
    job: OwnedHandle,
    child: Child,
    _binary: Binary,
    home: tempfile::TempDir,
}

#[derive(Deserialize)]
struct Info {
    pid: u32,
    version: String,
    urls: Vec<String>,
    paths: InfoPaths,
}

#[derive(Deserialize)]
struct InfoPaths {
    tmp: PathBuf,
}

#[derive(Deserialize)]
struct Data<T> {
    data: T,
}

#[derive(Deserialize, Debug)]
pub(in crate::agent) struct SessionState {
    pub id: String,
    #[serde(rename = "parentID")]
    pub parent_id: Option<String>,
    pub outcome: Option<Outcome>,
    #[serde(default)]
    pub tokens: Option<TokenUsage>,
}

#[derive(Clone, Copy, Deserialize, Debug, Default, PartialEq, Eq)]
pub(in crate::agent) struct TokenUsage {
    pub input: u64,
    pub output: u64,
    pub reasoning: u64,
}

#[derive(Deserialize)]
pub(in crate::agent) struct SessionPage {
    pub data: Vec<SessionState>,
    pub cursor: SessionCursor,
}

#[derive(Deserialize)]
pub(in crate::agent) struct SessionCursor {
    pub next: Option<String>,
}

#[derive(Clone, Copy, Deserialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub(in crate::agent) enum Outcome {
    Succeeded,
    Failed,
    Interrupted,
}

#[derive(Deserialize)]
struct Interruption {
    interrupted: bool,
}

#[derive(Deserialize)]
struct ActiveSession {
    #[serde(rename = "type")]
    state: Running,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Running {
    Running,
}

fn protocol<T>(_: T) -> EngineError {
    EngineError::Protocol
}

fn session_id(id: &str) -> Result<&str> {
    if id.starts_with("ses")
        && id.len() <= 128
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
    {
        Ok(id)
    } else {
        Err(EngineError::Protocol)
    }
}

fn port(line: &str) -> Option<u16> {
    let tail = line
        .trim_end()
        .strip_prefix("server listening on http://127.0.0.1:")?;
    tail.bytes()
        .all(|b| b.is_ascii_digit())
        .then(|| tail.parse::<u16>().ok())
        .flatten()
        .filter(|&p| p > 0)
}

async fn listen_address(stdout: &mut (impl AsyncBufRead + Unpin)) -> Result<u16> {
    let mut line = Vec::new();
    let mut total = 0;
    loop {
        let available = stdout.fill_buf().await.map_err(protocol)?;
        if available.is_empty() {
            return Err(EngineError::LaunchFailed);
        }
        let end = available.iter().position(|&b| b == b'\n');
        let count = end.map_or(available.len(), |i| i + 1);
        total += count;
        if total > 64 * 1024 {
            return Err(EngineError::Protocol);
        }
        line.extend_from_slice(&available[..count]);
        stdout.consume(count);
        if end.is_some() {
            if let Some(port) = std::str::from_utf8(&line).ok().and_then(port) {
                return Ok(port);
            }
            line.clear();
        }
    }
}

struct Connection {
    base: String,
    client: Client,
    password: Zeroizing<String>,
}

impl Connection {
    fn new(port: u16, password: Zeroizing<String>) -> Result<Self> {
        let client = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .connect_timeout(REQUEST)
            .build()
            .map_err(protocol)?;
        Ok(Self {
            base: format!("http://127.0.0.1:{port}"),
            client,
            password,
        })
    }

    fn request(&self, method: Method, path: &str) -> reqwest::RequestBuilder {
        self.client
            .request(method, format!("{}{path}", self.base))
            .basic_auth(USER, Some(self.password.as_str()))
    }

    async fn json<T: DeserializeOwned>(&self, request: reqwest::RequestBuilder) -> Result<T> {
        self.json_with_timeout(request, REQUEST).await
    }

    async fn json_with_timeout<T: DeserializeOwned>(
        &self,
        request: reqwest::RequestBuilder,
        limit: Duration,
    ) -> Result<T> {
        let mut response = request.timeout(limit).send().await.map_err(protocol)?;
        if response.status() != StatusCode::OK {
            return Err(EngineError::Protocol);
        }
        let mut data = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(protocol)? {
            if data.len() + chunk.len() > MAX_REPLY {
                return Err(EngineError::Protocol);
            }
            data.extend_from_slice(&chunk);
        }
        serde_json::from_slice(&data).map_err(protocol)
    }

    async fn check(&self, pid: u32, home: &Path) -> Result<()> {
        let info: Info = self.json(self.request(Method::GET, "/api/info")).await?;
        if info.version != VERSION {
            return Err(EngineError::Incompatible);
        }
        if info.pid != pid
            || info.urls.as_slice() != [self.base.as_str()]
            || !info.paths.tmp.starts_with(home)
        {
            return Err(EngineError::Protocol);
        }
        let url = format!("{}/api/session", self.base);
        for password in [None, Some("invalid")] {
            let mut request = self.client.get(&url).timeout(REQUEST);
            if let Some(password) = password {
                request = request.basic_auth(USER, Some(password));
            }
            if request.send().await.map_err(protocol)?.status() != StatusCode::UNAUTHORIZED {
                return Err(EngineError::Protocol);
            }
        }
        if !self.active().await?.is_empty() {
            return Err(EngineError::Protocol);
        }
        Ok(())
    }

    async fn active(&self) -> Result<Vec<String>> {
        let response: Data<std::collections::BTreeMap<String, ActiveSession>> = self
            .json(self.request(Method::GET, "/api/session/active"))
            .await?;
        response
            .data
            .into_iter()
            .map(|(id, activity)| {
                let Running::Running = activity.state;
                session_id(&id)?;
                Ok(id)
            })
            .collect()
    }

    async fn interrupt(&self, id: &str) -> Result<bool> {
        let path = format!("/api/session/{}/interrupt", session_id(id)?);
        let response: Interruption = self.json(self.request(Method::POST, &path)).await?;
        Ok(response.interrupted)
    }
}

async fn supervise(
    process: Process,
    password: Zeroizing<String>,
    stop: oneshot::Receiver<()>,
    ready: oneshot::Sender<Result<Weak<Connection>>>,
    exited: watch::Sender<bool>,
    limit: Duration,
) -> Result<()> {
    let Process {
        job,
        mut child,
        _binary,
        home,
    } = process;
    let mut stdout = BufReader::new(child.stdout.take().expect("piped by isolated_command"));
    let pid = child.id();
    let startup = async {
        let connection = Connection::new(listen_address(&mut stdout).await?, password)?;
        connection
            .check(pid.ok_or(EngineError::LaunchFailed)?, home.path())
            .await?;
        Ok(Arc::new(connection))
    };
    let (result, stop) = match select(stop, Box::pin(timeout(limit, startup))).await {
        Either::Left(_) => (Err(EngineError::Cancelled), None),
        Either::Right((result, stop)) => (result.unwrap_or(Err(EngineError::Timeout)), Some(stop)),
    };
    let error = match result {
        Ok(connection) => {
            if let Some(stop) = stop.filter(|_| ready.send(Ok(Arc::downgrade(&connection))).is_ok())
            {
                let mut sink = io::sink();
                let ended = select(
                    Box::pin(child.wait()),
                    Box::pin(io::copy(&mut stdout, &mut sink)),
                );
                let _ = select(stop, Box::pin(ended)).await;
            }
            drop(connection);
            None
        }
        Err(error) => Some((ready, error)),
    };
    let _ = exited.send(true);
    let stopped = windows::stop_server(job).await;
    let exited = timeout(REQUEST, child.wait())
        .await
        .map_err(|_| EngineError::Timeout)
        .and_then(|status| status.map_err(protocol));
    drop(child);
    drop(stdout);
    drop(_binary);
    probe::clean_home(home).await;
    if let Some((ready, error)) = error {
        let _ = ready.send(Err(error));
    }
    stopped.and(exited).map(|_| ())
}

fn isolated_settings() -> Value {
    json!({
        "autoupdate": false, "share": "disabled", "instructions": [],
        "permission": {"*": "deny"}, "lsp": false, "formatter": false,
        "agent": {"title": {"disable": true}, "summary": {"disable": true}},
        "compaction": {"auto": false, "prune": false}
    })
}

impl Server {
    #[cfg(feature = "agent-desktop-acceptance")]
    pub(in crate::agent) async fn fixture_info(path: &Path) -> Result<super::EngineInfo> {
        super::check(fixture_binary(path).await?).await
    }

    pub(in crate::agent::opencode) async fn self_check(binary: Binary) -> Result<()> {
        let scratch = tempfile::tempdir().map_err(|_| EngineError::LaunchFailed)?;
        let task = TaskScope {
            owner: None,
            account_generation: 0,
            site: String::new(),
            project: scratch.path().to_owned(),
            permission_revision: 0,
        };
        let instance = Self::start_binary(binary, task.clone()).await?;
        let session = format!("ses_{}", uuid::Uuid::new_v4().simple());
        let check = instance.create(&task, &session).await;
        let closed = instance.close().await;
        check.and(closed)
    }

    #[cfg(test)]
    pub(in crate::agent) async fn start(path: &Path, scope: TaskScope) -> Result<Self> {
        Self::start_binary(fixture_binary(path).await?, scope).await
    }

    async fn start_binary(binary: Binary, scope: TaskScope) -> Result<Self> {
        Self::launch(binary, scope, isolated_settings(), STARTUP, SERVE, None).await
    }

    async fn launch(
        binary: Binary,
        scope: TaskScope,
        settings: Value,
        limit: Duration,
        args: &[&str],
        relay: Option<ModelRelay<'_>>,
    ) -> Result<Self> {
        if binary.version() != VERSION {
            return Err(EngineError::Incompatible);
        }
        let root = scope
            .project
            .canonicalize()
            .map_err(|_| EngineError::InvalidFile)?;
        if !windows::local_executable(&root.join(super::EXE), super::EXE) || !root.is_dir() {
            return Err(EngineError::InvalidFile);
        }
        let root = root.to_str().ok_or(EngineError::InvalidFile)?;
        let home = tempfile::Builder::new()
            .prefix("aye-opencode-server-")
            .tempdir()
            .map_err(|_| EngineError::LaunchFailed)?;
        let scratch = home.path().join("workspace");
        let restricted = relay.as_ref().is_some_and(|relay| relay.isolated_workspace);
        let cwd = if restricted {
            std::fs::create_dir(&scratch).map_err(|_| EngineError::LaunchFailed)?;
            scratch.as_path()
        } else {
            Path::new(root.strip_prefix(r"\\?\").unwrap_or(root))
        };
        let mut random = Zeroizing::new([0u8; 32]);
        ring::rand::SecureRandom::fill(&ring::rand::SystemRandom::new(), &mut *random)
            .map_err(|_| EngineError::LaunchFailed)?;
        let password = Zeroizing::new(base64::Engine::encode(
            &base64::engine::general_purpose::URL_SAFE_NO_PAD,
            &*random,
        ));
        let mut cmd = probe::isolated_command(&binary.path, home.path());
        cmd.current_dir(cwd)
            .args(args)
            .env("OPENCODE_CONFIG_CONTENT", settings.to_string())
            .env("OPENCODE_SERVER_USERNAME", USER)
            .env("OPENCODE_SERVER_PASSWORD", password.as_str());
        let development = relay.as_ref().is_some_and(|relay| relay.development);
        if let Some(relay) = &relay {
            cmd.env("AYE_MODEL_KEY", relay.key);
            if let Some(key) = relay.mcp_key {
                cmd.env("AYE_TOOL_KEY", key);
            }
        }
        if development {
            for key in ["PATH", "PATHEXT"] {
                if let Some(value) = std::env::var_os(key) {
                    cmd.env(key, value);
                }
            }
        }
        for key in [
            "HOME",
            "XDG_CONFIG_HOME",
            "XDG_DATA_HOME",
            "XDG_STATE_HOME",
            "XDG_CACHE_HOME",
        ] {
            cmd.env(key, home.path());
        }
        if let Some(data) = relay.and_then(|relay| relay.session_data) {
            cmd.env("XDG_DATA_HOME", data);
        }
        for name in [
            "MODELS_FETCH",
            "AUTOUPDATE",
            "PROJECT_CONFIG",
            "DEFAULT_PLUGINS",
            "EXTERNAL_SKILLS",
            "AUTOLOAD_SKILLS",
            "CLAUDE_CODE_SKILLS",
            "CLAUDE_CODE_PROMPT",
            "CLAUDE_CODE",
            "LSP_DOWNLOAD",
            "AUTOCOMPACT",
        ] {
            cmd.env(format!("OPENCODE_DISABLE_{name}"), "true");
        }
        let (child, job) = windows::start_server(&mut cmd, development)?;
        drop(cmd);
        let (stop, cancelled) = oneshot::channel();
        let (ready, result) = oneshot::channel();
        let (exit_signal, exited) = watch::channel(false);
        let process = tokio::spawn(supervise(
            Process {
                job,
                child,
                _binary: binary,
                home,
            },
            password,
            cancelled,
            ready,
            exit_signal,
            limit,
        ));
        let connection = result.await.map_err(|_| EngineError::LaunchFailed)??;
        Ok(Self {
            scope,
            connection,
            stop,
            exited,
            process,
        })
    }

    pub(in crate::agent) async fn exited(&self) {
        let _ = self.exited.clone().wait_for(|exited| *exited).await;
    }

    pub(in crate::agent) fn has_exited(&self) -> bool {
        *self.exited.borrow()
    }

    fn connection(&self, current: &TaskScope) -> Result<Arc<Connection>> {
        if &self.scope != current {
            return Err(EngineError::Cancelled);
        }
        self.connection.upgrade().ok_or(EngineError::LaunchFailed)
    }

    pub(in crate::agent) async fn active(&self, current: &TaskScope) -> Result<Vec<String>> {
        self.connection(current)?.active().await
    }

    pub(in crate::agent) async fn session(
        &self,
        current: &TaskScope,
        id: &str,
    ) -> Result<SessionState> {
        let connection = self.connection(current)?;
        let path = format!("/api/session/{}", session_id(id)?);
        let response: Data<SessionState> = connection
            .json(connection.request(Method::GET, &path))
            .await?;
        if response.data.id != id {
            return Err(EngineError::Protocol);
        }
        Ok(response.data)
    }

    pub(in crate::agent) async fn children(
        &self,
        current: &TaskScope,
        parent: &str,
        cursor: Option<&str>,
    ) -> Result<SessionPage> {
        let connection = self.connection(current)?;
        let parent = session_id(parent)?;
        let mut url =
            reqwest::Url::parse(&format!("{}/api/session", connection.base)).map_err(protocol)?;
        if let Some(cursor) = cursor {
            url.query_pairs_mut().append_pair("cursor", cursor);
        } else {
            url.query_pairs_mut().append_pair("parentID", parent);
        }
        let page: SessionPage = connection
            .json(
                connection
                    .client
                    .get(url)
                    .basic_auth(USER, Some(connection.password.as_str())),
            )
            .await?;
        for child in &page.data {
            session_id(&child.id)?;
            if child.parent_id.as_deref() != Some(parent) {
                return Err(EngineError::Protocol);
            }
        }
        Ok(page)
    }

    pub(in crate::agent) async fn subscribe(&self, current: &TaskScope) -> Result<EventStream> {
        let connection = self.connection(current)?;
        let response = timeout(
            STARTUP,
            connection.request(Method::GET, "/api/event").send(),
        )
        .await
        .map_err(|_| EngineError::Timeout)?
        .map_err(protocol)?;
        if response.status() != StatusCode::OK
            || !response
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .is_some_and(|v| v.split(';').next() == Some("text/event-stream"))
        {
            return Err(EngineError::Protocol);
        }
        Ok(EventStream {
            response,
            pending: Vec::new(),
            offset: 0,
            decoder: Sse::default(),
            connection: self.connection.clone(),
        })
    }

    pub(in crate::agent) async fn interrupt(&self, current: &TaskScope, id: &str) -> Result<bool> {
        self.connection(current)?.interrupt(id).await
    }

    /// Abort the task even if its parent is idle or OpenCode cannot answer.
    /// No new prompts can be issued through this owned instance while it closes.
    pub(in crate::agent) async fn cancel(self) -> Result<()> {
        let result = timeout(REQUEST, async {
            let connection = self.connection.upgrade().ok_or(EngineError::LaunchFailed)?;
            for id in connection.active().await? {
                connection.interrupt(&id).await?;
            }
            Ok(())
        })
        .await
        .unwrap_or(Err(EngineError::Timeout));
        self.close().await?;
        result
    }

    pub(in crate::agent) async fn close(self) -> Result<()> {
        let _ = self.stop.send(());
        self.process.await.map_err(|_| EngineError::LaunchFailed)?
    }
}

pub(in crate::agent) struct EventStream {
    response: Response,
    pending: Vec<u8>,
    offset: usize,
    decoder: Sse,
    connection: Weak<Connection>,
}

impl EventStream {
    pub(in crate::agent) async fn next(&mut self) -> Result<Value> {
        loop {
            if self.connection.strong_count() == 0 {
                return Err(EngineError::LaunchFailed);
            }
            if self.offset == self.pending.len() {
                self.pending = self
                    .response
                    .chunk()
                    .await
                    .map_err(protocol)?
                    .ok_or(EngineError::Protocol)?
                    .to_vec();
                self.offset = 0;
            }
            let remaining = &self.pending[self.offset..];
            let end = remaining.iter().position(|&b| b == b'\n');
            let count = end.map_or(remaining.len(), |i| i + 1);
            self.offset += count;
            if let Some(event) = self.decoder.read(&remaining[..count], end.is_some())? {
                if self.connection.strong_count() == 0 {
                    return Err(EngineError::LaunchFailed);
                }
                return Ok(event);
            }
        }
    }
}

#[derive(Default)]
struct Sse {
    line: Vec<u8>,
    data: Vec<u8>,
}

impl Sse {
    fn read(&mut self, bytes: &[u8], complete: bool) -> Result<Option<Value>> {
        if self.line.len() + self.data.len() + bytes.len() > MAX_REPLY {
            return Err(EngineError::Protocol);
        }
        self.line.extend_from_slice(bytes);
        if !complete {
            return Ok(None);
        }
        let line = self.line.strip_suffix(b"\n").ok_or(EngineError::Protocol)?;
        let line = line.strip_suffix(b"\r").unwrap_or(line);
        let event = if line.is_empty() && !self.data.is_empty() {
            let event: Value = serde_json::from_slice(&self.data).map_err(protocol)?;
            self.data.clear();
            if event["type"].as_str().is_none() {
                return Err(EngineError::Protocol);
            }
            Some(event)
        } else {
            if let Some(kind) = line.strip_prefix(b"event:") {
                if kind.strip_prefix(b" ").unwrap_or(kind) == b"effect/http-api/stream/failure" {
                    return Err(EngineError::Protocol);
                }
            }
            if let Some(data) = line.strip_prefix(b"data:") {
                self.data
                    .extend_from_slice(data.strip_prefix(b" ").unwrap_or(data));
                self.data.push(b'\n');
            }
            None
        };
        self.line.clear();
        Ok(event)
    }
}
