use super::*;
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
pub(super) enum AllowedTools {
    Native(&'static [&'static str]),
    Scoped(&'static [&'static str]),
}

impl AllowedTools {
    fn allows(self, name: &str) -> bool {
        match self {
            Self::Native(names) => names.contains(&name),
            Self::Scoped(names) => name
                .strip_prefix("aye_")
                .is_some_and(|name| names.contains(&name)),
        }
    }
}

struct ToolPolicy {
    tools: AllowedTools,
    permission: Option<Permission>,
    attempt: Option<handoff::ReceiptRef>,
    rejected: std::sync::Arc<AtomicBool>,
}

enum Context<'a> {
    Project {
        scope: &'a Scope,
        id: &'a str,
        notify: &'a (dyn Fn() + Sync),
    },
    Chat {
        generation: u64,
        endpoint: Option<&'a WorkbenchEndpoint>,
        input: &'a Value,
        report: &'a Report,
    },
}

pub(super) struct Bridge<'a> {
    native: bool,
    budget: Option<team::Budget>,
    policy: ToolPolicy,
    context: Context<'a>,
    client: &'a AccountHttp,
    access: Access,
    target: &'a ChatTarget,
    http: reqwest::Client,
    host: String,
    model_key: String,
    tool_key: String,
    calls: AtomicUsize,
    requests: AtomicUsize,
    provider_failed: AtomicBool,
    transport_failed: std::sync::Arc<AtomicBool>,
    latest: std::sync::Mutex<Option<Report>>,
    state: Mutex<State>,
}

struct State {
    tools: Option<Tools>,
    edits: Vec<Edit>,
    rejected: bool,
}

impl Bridge<'_> {
    pub(super) fn team_usage(&self, elapsed: Duration) -> Option<handoff::Usage> {
        self.budget.map(|_| handoff::Usage {
            model_requests: self.requests.load(Ordering::Relaxed),
            tool_calls: self.calls.load(Ordering::Relaxed),
            elapsed_ms: elapsed.as_millis().try_into().unwrap_or(u64::MAX),
        })
    }

    pub(super) fn input_tokens(&self) -> Option<u64> {
        let report = self.latest.lock().ok()?;
        let tokens = report.as_ref()?.lock().ok()?.input_tokens();
        tokens
    }

    pub(super) fn native_error(&self) -> Failure {
        if self.transport_failed.load(Ordering::Acquire) {
            Failure::Interrupted
        } else if self.requests.load(Ordering::Relaxed)
            > self.budget.map_or(128, |budget| budget.model_requests)
            || self
                .budget
                .is_some_and(|budget| self.calls.load(Ordering::Relaxed) > budget.tool_calls)
        {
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
        self.record_result(|work| {
            f(work);
            Ok(())
        })
    }

    fn record_result(&self, f: impl FnOnce(&mut Work) -> Result<()>) -> Result<()> {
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

    fn check_tools(&self) -> Result<()> {
        if self.policy.rejected.load(Ordering::Acquire) {
            return Err(Failure::Boundary);
        }
        Ok(())
    }

    fn check_permission(&self, work: &Work) -> Result<()> {
        self.check_tools()?;
        let valid_attempt = match &self.policy.attempt {
            Some(key) => work
                .handoff
                .as_ref()
                .is_some_and(|plan| plan.contains_attempt(key)),
            None => work.handoff.is_none() && work.access == self.access,
        };
        if !valid_attempt || Some(work.permission) != self.policy.permission {
            return Err(Failure::Stale);
        }
        Ok(())
    }

    pub(super) fn check(&self) -> Result<()> {
        match self.context {
            Context::Project { .. } => self.check_permission(&self.current()?),
            Context::Chat { generation, .. } => {
                if !self.target.binding.valid(self.client)
                    || self.client.session_generation() != Some(generation)
                {
                    return Err(Failure::Stale);
                }
                self.check_tools()
            }
        }?;
        if self.transport_failed.load(Ordering::Acquire) {
            return Err(Failure::Interrupted);
        }
        Ok(())
    }

    pub(super) fn scoped_tools(&self) -> Option<&'static [&'static str]> {
        match self.policy.tools {
            AllowedTools::Scoped(names) => Some(names),
            AllowedTools::Native(_) => None,
        }
    }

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
}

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
    bridge(
        Context::Chat {
            generation,
            endpoint,
            input,
            report,
        },
        client,
        target,
        host,
        model_key,
        Access::Selected,
        None,
        false,
        endpoint.map_or(AllowedTools::Native(&[]), |e| AllowedTools::Scoped(e.names)),
        None,
    )
}

fn bridge<'a>(
    context: Context<'a>,
    client: &'a AccountHttp,
    target: &'a ChatTarget,
    host: String,
    model_key: String,
    access: Access,
    tools: Option<Tools>,
    native: bool,
    allowed: AllowedTools,
    permission: Option<Permission>,
) -> Result<Bridge<'a>> {
    Ok(Bridge {
        native,
        budget: None,
        policy: ToolPolicy {
            tools: allowed,
            permission,
            attempt: None,
            rejected: std::sync::Arc::new(AtomicBool::new(false)),
        },
        context,
        client,
        access,
        target,
        host,
        model_key,
        tool_key: Uuid::new_v4().to_string(),
        calls: AtomicUsize::new(0),
        requests: AtomicUsize::new(0),
        provider_failed: AtomicBool::new(false),
        transport_failed: Default::default(),
        latest: std::sync::Mutex::new(None),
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
    names: &'static [&'static str],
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
        None,
        true,
        AllowedTools::Native(names),
        Some(Permission::Native),
    )
}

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
    let member = tools.member.clone();
    let assignment = member
        .as_ref()
        .map(|(key, _)| assignment(work, key))
        .transpose()?;
    let access = assignment.as_ref().map_or(work.access, |step| step.access);
    if assignment
        .as_ref()
        .is_some_and(|step| step.model != target.binding.profile.model)
    {
        return Err(Failure::Stale);
    }
    let mut relay = bridge(
        Context::Project {
            scope,
            id: &work.id,
            notify,
        },
        client,
        target,
        host,
        model_key,
        access,
        Some(tools),
        false,
        AllowedTools::Scoped(mcp::names(access, !work.paths.is_empty())),
        Some(work.permission),
    )?;
    relay.budget = member
        .map(|(_, budget)| budget)
        .or_else(|| work.team.as_ref().map(team::Snapshot::budget));
    relay.policy.attempt = assignment.map(|step| step.key);
    Ok(relay)
}
