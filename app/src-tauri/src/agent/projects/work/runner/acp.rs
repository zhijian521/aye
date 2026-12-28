use super::*;
use crate::agent::{
    opencode::{self, Endpoint, Session},
    EngineError,
};
use futures_util::{stream::FuturesUnordered, StreamExt};
use hyper::{server::conn::http1, service::service_fn};
use hyper_util::rt::TokioIo;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use tokio::{net::TcpListener, sync::Mutex};

use crate::agent::chat::workbench::Endpoint as WorkbenchEndpoint;
mod http;
mod mcp;

type Report = std::sync::Arc<std::sync::Mutex<crate::agent::chat::ChatReport>>;

#[derive(Clone, Copy)]
#[cfg_attr(not(test), allow(dead_code))]
pub(super) enum CandidateTools {
    Native(&'static [&'static str]),
    Scoped(&'static [&'static str]),
}

impl CandidateTools {
    fn allows(self, name: &str) -> bool {
        match self {
            Self::Native(names) => names.contains(&name),
            Self::Scoped(names) => name
                .strip_prefix("aye_")
                .is_some_and(|name| names.contains(&name)),
        }
    }
}

struct Candidate {
    tools: CandidateTools,
    permission: Option<Permission>,
    rejected: std::sync::Arc<AtomicBool>,
}

enum Context<'a> {
    Project {
        scope: &'a Scope,
        id: &'a str,
        notify: &'a (dyn Fn() + Sync),
    },
    Chat {
        generation: Option<u64>,
        endpoint: Option<&'a WorkbenchEndpoint>,
        input: &'a Value,
        report: &'a Report,
        update: &'a (dyn Fn(&str) -> Result<()> + Sync),
    },
}

pub(super) struct Bridge<'a> {
    native: bool,
    candidate: Option<Candidate>,
    context: Context<'a>,
    client: &'a AccountHttp,
    access: Access,
    attached: bool,
    target: &'a ChatTarget,
    http: reqwest::Client,
    host: String,
    model_key: String,
    tool_key: String,
    calls: AtomicUsize,
    requests: AtomicUsize,
    provider_failed: AtomicBool,
    latest: std::sync::Mutex<Option<Report>>,
    compacting: std::sync::Mutex<Option<Report>>,
    state: Mutex<State>,
}

struct State {
    tools: Option<Tools>,
    edits: Vec<Edit>,
    rejected: bool,
}

impl Bridge<'_> {
    pub(super) fn internal_chunk(&self, event: &Value) -> bool {
        if event["sessionUpdate"] != "agent_message_chunk" {
            return false;
        }
        let Some(text) = event["content"]["text"].as_str() else {
            return false;
        };
        let Ok(compacting) = self.compacting.lock() else {
            return false;
        };
        compacting
            .as_ref()
            .is_some_and(|report| report.lock().is_ok_and(|mut r| r.consume_summary(text)))
    }

    pub(super) fn input_tokens(&self) -> Option<u64> {
        let report = self.latest.lock().ok()?;
        let tokens = report.as_ref()?.lock().ok()?.input_tokens();
        tokens
    }

    pub(super) fn native_error(&self) -> Failure {
        if self.requests.load(Ordering::Relaxed) > 128 {
            Failure::Budget
        } else if self.provider_failed.load(Ordering::Relaxed) {
            Failure::NativeProvider
        } else {
            Failure::Engine
        }
    }

    fn current(&self) -> Result<Work> {
        let Context::Project { scope, id, .. } = self.context else {
            return Err(Failure::Boundary);
        };
        live(scope, self.client, id)
    }

    pub(super) fn record(&self, f: impl FnOnce(&mut Work)) -> Result<()> {
        let Context::Project { scope, id, notify } = self.context else {
            return Err(Failure::Boundary);
        };
        record_checked(
            scope,
            self.client,
            id,
            |work| self.check_permission(work),
            f,
        )?;
        notify();
        Ok(())
    }

    fn check_candidate(&self) -> Result<()> {
        if self
            .candidate
            .as_ref()
            .is_some_and(|c| c.rejected.load(Ordering::Acquire))
        {
            return Err(Failure::Boundary);
        }
        Ok(())
    }

    fn check_permission(&self, work: &Work) -> Result<()> {
        self.check_candidate()?;
        if let Some(candidate) = &self.candidate {
            if work.access != self.access || Some(work.permission) != candidate.permission {
                return Err(Failure::Stale);
            }
        }
        Ok(())
    }

    pub(super) fn check(&self) -> Result<()> {
        match self.context {
            Context::Project { .. } => self.check_permission(&self.current()?),
            Context::Chat { generation, .. } => {
                if !self.target.binding.valid(self.client)
                    || generation.is_some_and(|g| self.client.session_generation() != Some(g))
                {
                    return Err(Failure::Stale);
                }
                self.check_candidate()
            }
        }
    }

    #[cfg(any(test, feature = "agent-desktop-acceptance"))]
    pub(super) fn for_server(
        mut self,
        tools: CandidateTools,
        permission: Option<Permission>,
    ) -> Self {
        self.candidate = Some(Candidate {
            tools,
            permission,
            rejected: std::sync::Arc::new(AtomicBool::new(false)),
        });
        self
    }

    #[cfg(any(test, feature = "agent-desktop-acceptance"))]
    pub(super) fn scoped_tools(&self) -> Option<&'static [&'static str]> {
        match self.candidate.as_ref()?.tools {
            CandidateTools::Scoped(names) => Some(names),
            CandidateTools::Native(_) => None,
        }
    }

    #[cfg(any(test, feature = "agent-desktop-acceptance"))]
    pub(super) fn tool_key(&self) -> &str {
        &self.tool_key
    }

    pub(super) fn into_edits(self) -> Result<Vec<Edit>> {
        let state = self.state.into_inner();
        if state.rejected && state.edits.is_empty() {
            return Err(Failure::InvalidPlan);
        }
        Ok(state.edits)
    }

    // Poll connections within this task. Dropping it cancels every in-flight request.
    pub(super) async fn serve(&self, listener: TcpListener) -> Result<()> {
        let mut connections = FuturesUnordered::new();
        loop {
            let accept = Box::pin(listener.accept());
            let incoming = if connections.is_empty() {
                accept.await
            } else if connections.len() >= 8 {
                connections.next().await;
                continue;
            } else {
                match select(accept, connections.next()).await {
                    Either::Left((incoming, _)) => incoming,
                    Either::Right(_) => continue,
                }
            };
            let (stream, _) = incoming.map_err(|_| Failure::Engine)?;
            connections.push(async move {
                let connection = http1::Builder::new()
                    .keep_alive(false)
                    .max_buf_size(32 * 1024)
                    .serve_connection(TokioIo::new(stream), service_fn(|req| self.handle(req)));
                let _ = tokio::time::timeout(Duration::from_secs(100), connection).await;
            });
        }
    }

    async fn ask(&self, session: &mut Session, prompt: &str) -> Result<String> {
        let tools = if let Context::Chat {
            endpoint: Some(e), ..
        } = self.context
        {
            json!([{"name":"aye","type":"http","url":e.url,"headers":[{"name":"Authorization","value":format!("Bearer {}",e.key)}]}])
        } else if self.names().is_empty() {
            json!([])
        } else {
            json!([{"name":"aye","type":"http","url":format!("http://{}/mcp",self.host),
                "headers":[{"name":"Authorization","value":format!("Bearer {}",self.tool_key)}]}])
        };
        let mut last = None;
        let answer = session
            .ask(
                prompt,
                self.target.binding.profile.effort.as_deref(),
                tools,
                |text| {
                    if let Context::Chat { update, .. } = self.context {
                        return update(text).map_err(|_| EngineError::Protocol);
                    }
                    if last.is_none_or(|time: Instant| time.elapsed() >= Duration::from_millis(220))
                    {
                        self.record(|item| item.steps = vec![text.into()])
                            .map_err(|_| EngineError::Protocol)?;
                        last = Some(Instant::now());
                    }
                    Ok(())
                },
            )
            .await;
        self.check()?;
        if self.calls.load(Ordering::Relaxed) > 24 || self.requests.load(Ordering::Relaxed) > 18 {
            return Err(Failure::Budget);
        }
        answer.map_err(|_| Failure::Engine)
    }
}

pub(super) async fn run(
    notify: &(dyn Fn() + Sync),
    client: &AccountHttp,
    scope: &Scope,
    work: Work,
    target: ChatTarget,
    prompt: String,
    tools: Tools,
) -> Result<(Vec<String>, Vec<Edit>)> {
    let access = work.access;
    exchange(
        Context::Project {
            scope,
            id: &work.id,
            notify,
        },
        client,
        &target,
        &prompt,
        access,
        !work.paths.is_empty(),
        Some(tools),
    )
    .await
}

pub(in crate::agent) async fn chat(
    client: &AccountHttp,
    target: &ChatTarget,
    prompt: &str,
    input: &Value,
    report: &Report,
    endpoint: Option<&WorkbenchEndpoint>,
    update: impl Fn(&str) -> Result<()> + Sync,
) -> Result<String> {
    let (mut answers, _) = exchange(
        Context::Chat {
            generation: None,
            endpoint,
            input,
            report,
            update: &update,
        },
        client,
        target,
        prompt,
        Access::Selected,
        false,
        None,
    )
    .await?;
    answers.pop().ok_or(Failure::Engine)
}

#[cfg(any(test, feature = "agent-desktop-acceptance"))]
pub(super) fn chat_relay<'a>(
    generation: u64,
    client: &'a AccountHttp,
    target: &'a ChatTarget,
    input: &'a Value,
    report: &'a Report,
    endpoint: Option<&'a WorkbenchEndpoint>,
    host: String,
    model_key: String,
) -> Result<Bridge<'a>> {
    Ok(bridge(
        Context::Chat {
            generation: Some(generation),
            endpoint,
            input,
            report,
            update: &|_| Ok(()),
        },
        client,
        target,
        host,
        model_key,
        Access::Selected,
        false,
        None,
        false,
    )?
    .for_server(
        endpoint.map_or(CandidateTools::Native(&[]), |e| {
            CandidateTools::Scoped(e.names)
        }),
        None,
    ))
}

async fn exchange(
    context: Context<'_>,
    client: &AccountHttp,
    target: &ChatTarget,
    prompt: &str,
    access: Access,
    attached: bool,
    tools: Option<Tools>,
) -> Result<(Vec<String>, Vec<Edit>)> {
    let binary = opencode::discover(target.storage.db.parent().ok_or(Failure::Storage)?)
        .await
        .map_err(|_| Failure::Engine)?;
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|_| Failure::Engine)?;
    let host = listener
        .local_addr()
        .map_err(|_| Failure::Engine)?
        .to_string();
    let endpoint = Endpoint {
        url: format!("http://{host}/v1"),
        key: Uuid::new_v4().to_string(),
        window: target.binding.context_window.unwrap_or(64000),
    };
    let mut session = Session::start(binary, Some(&endpoint))
        .await
        .map_err(|_| Failure::Engine)?;
    let bridge = bridge(
        context,
        client,
        target,
        host,
        endpoint.key,
        access,
        attached,
        tools,
        false,
    )?;
    bridge.check()?;
    let reply = match select(
        Box::pin(bridge.ask(&mut session, prompt)),
        Box::pin(bridge.serve(listener)),
    )
    .await
    {
        Either::Left((reply, _)) => reply,
        Either::Right(_) => Err(Failure::Engine),
    };
    session.close().await;
    let answer = reply?;
    Ok((vec![answer], bridge.into_edits()?))
}
fn bridge<'a>(
    context: Context<'a>,
    client: &'a AccountHttp,
    target: &'a ChatTarget,
    host: String,
    model_key: String,
    access: Access,
    attached: bool,
    tools: Option<Tools>,
    native: bool,
) -> Result<Bridge<'a>> {
    Ok(Bridge {
        native,
        candidate: None,
        context,
        client,
        access,
        attached,
        target,
        host,
        model_key,
        tool_key: Uuid::new_v4().to_string(),
        calls: AtomicUsize::new(0),
        requests: AtomicUsize::new(0),
        provider_failed: AtomicBool::new(false),
        latest: std::sync::Mutex::new(None),
        compacting: std::sync::Mutex::new(None),
        http: reqwest::Client::builder()
            .use_native_tls()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .timeout(Duration::from_secs(90))
            .build()
            .map_err(|_| Failure::Engine)?,
        state: Mutex::new(State {
            tools,
            edits: vec![],
            rejected: false,
        }),
    })
}

pub(super) fn relay<'a>(
    notify: &'a (dyn Fn() + Sync),
    scope: &'a Scope,
    client: &'a AccountHttp,
    target: &'a ChatTarget,
    id: &'a str,
    host: String,
    model_key: String,
) -> Result<Bridge<'a>> {
    bridge(
        Context::Project { scope, id, notify },
        client,
        target,
        host,
        model_key,
        Access::Develop,
        false,
        None,
        true,
    )
}

#[cfg(any(test, feature = "agent-desktop-acceptance"))]
pub(super) fn scoped_relay<'a>(
    notify: &'a (dyn Fn() + Sync),
    scope: &'a Scope,
    client: &'a AccountHttp,
    target: &'a ChatTarget,
    work: &'a Work,
    host: String,
    model_key: String,
    tools: Tools,
) -> Result<Bridge<'a>> {
    let bridge = bridge(
        Context::Project {
            scope,
            id: &work.id,
            notify,
        },
        client,
        target,
        host,
        model_key,
        work.access,
        !work.paths.is_empty(),
        Some(tools),
        false,
    )?;
    let names = bridge.names();
    Ok(bridge.for_server(CandidateTools::Scoped(names), Some(work.permission)))
}
