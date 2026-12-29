//! Task-scoped runner for the OpenCode Server API.
use super::*;
use crate::agent::opencode::server::{
    EventStream, Outcome, PermissionRequest, Server, Source as EngineSource, TaskScope,
    PROJECT_TOOLS, VERSION,
};
use std::{collections::HashSet, os::windows::fs::MetadataExt, path::PathBuf};
use tokio::time::{interval, timeout};

mod events;
use events::{Effect, Receipt};

const SUBSCRIBE: Duration = Duration::from_secs(15);
const TURN: Duration = Duration::from_secs(100);
const CHECK: Duration = Duration::from_millis(200);
const MAX_PAGES: usize = 8;

fn engine<T>(result: std::result::Result<T, EngineError>) -> Result<T> {
    result.map_err(|_| Failure::Engine)
}

async fn subscribe(server: &Server, task: &TaskScope) -> Result<EventStream> {
    let mut stream = engine(server.subscribe(task).await)?;
    let event = timeout(SUBSCRIBE, stream.next())
        .await
        .map_err(|_| Failure::Engine)?;
    if engine(event)?["type"] != "server.connected" {
        return Err(Failure::Engine);
    }
    Ok(stream)
}

async fn reconnect(server: &Server, task: &TaskScope, attempts: &mut u8) -> Result<EventStream> {
    while *attempts < 2 {
        *attempts += 1;
        if server.has_exited() {
            return Err(Failure::EngineExited);
        }
        if let Ok(stream) = subscribe(server, task).await {
            return Ok(stream);
        }
    }
    Err(Failure::Interrupted)
}

async fn refresh(
    server: &Server,
    task: &TaskScope,
    id: &str,
    message: &str,
    receipt: &mut Receipt,
) -> Result<Vec<PermissionRequest>> {
    let mut messages = Vec::new();
    let mut cursor = None;
    let mut cursors = HashSet::new();
    let mut ids = HashSet::new();
    // Read execution state first. A concurrent completion will either be observed
    // on the stream or by the next refresh. A terminal receipt requires idle state.
    let active = engine(server.active(task).await)?
        .iter()
        .any(|sid| sid == id);
    let session = engine(server.session(task, id).await)?;
    let permissions = engine(server.permissions(task, id).await)?;
    for _ in 0..MAX_PAGES {
        let page = engine(server.messages(task, id, cursor.as_deref()).await)?;
        let empty = page.data.is_empty();
        for message in page.data {
            let key = message["id"].as_str().ok_or(Failure::Engine)?;
            if ids.insert(key.to_owned()) {
                messages.push(message);
            }
        }
        if let Some(boundary) = messages.iter().position(|item| item["id"] == message) {
            if messages[boundary]["type"] != "user" {
                return Err(Failure::Engine);
            }
            messages.truncate(boundary);
            receipt.snapshot(
                &messages,
                &permissions,
                active,
                // A reused session can still report the preceding turn's outcome
                // while the new prompt is waiting to start.
                session
                    .outcome
                    .filter(|_| messages.iter().any(|item| item["type"] == "idle")),
                session.tokens,
            )?;
            return Ok(permissions);
        }
        cursor = page.cursor.next;
        if empty || cursor.is_none() {
            // Prompt acknowledgement can precede its appearance in history.
            // The previous turn's outcome must never finish this one.
            return Ok(vec![]);
        }
        if !cursors.insert(cursor.clone()) {
            return Err(Failure::Engine);
        }
    }
    Err(Failure::Budget)
}

async fn watch(bridge: &relay::Bridge<'_>) -> Result<()> {
    let mut clock = interval(CHECK);
    loop {
        clock.tick().await;
        bridge.check()?;
    }
}

async fn compact_for_follow_up(
    server: &Server,
    task: &TaskScope,
    session: &str,
    bridge: &relay::Bridge<'_>,
) -> Result<()> {
    let previous = engine(server.messages(task, session, None).await)?
        .data
        .into_iter()
        .find(|item| item["type"] == "compaction")
        .map(|item| item["id"].clone());
    bridge.record(|work| {
        if let Some(progress) = &mut work.native_progress {
            progress.compacting = true;
        }
    })?;
    let result = async {
        engine(server.compact(task, session).await)?;
        timeout(Duration::from_secs(15), async {
            loop {
                bridge.check()?;
                let active = engine(server.active(task).await)?
                    .iter()
                    .any(|sid| sid == session);
                let messages = engine(server.messages(task, session, None).await)?;
                if let Some(item) = messages
                    .data
                    .iter()
                    .find(|item| item["type"] == "compaction")
                    .filter(|item| Some(&item["id"]) != previous.as_ref())
                {
                    match item["status"].as_str() {
                        Some("completed") if !active => break Ok(()),
                        Some("running" | "completed") => {}
                        _ => break Err(Failure::Engine),
                    }
                }
                tokio::time::sleep(CHECK).await;
            }
        })
        .await
        .map_err(|_| Failure::Engine)?
    }
    .await;
    let recorded = bridge.record(|work| {
        if let Some(progress) = &mut work.native_progress {
            progress.compacting = false;
            progress.compactions += usize::from(result.is_ok());
        }
    });
    result.and(recorded)
}

async fn collect(
    server: &Server,
    task: &TaskScope,
    id: &str,
    message: &str,
    mut stream: EventStream,
    check: impl Fn() -> Result<()>,
    scenario: &ServerScenario<'_>,
    scoped_tools: Option<&'static [&'static str]>,
    persist: impl Fn(&Receipt) -> Result<()>,
) -> Result<Vec<String>> {
    let mut receipt = Receipt::default();
    receipt.scoped_tools = scoped_tools;
    let mut last: Option<Instant> = None;
    let mut reconnects = 0;
    let mut snapshot_tick = interval(Duration::from_secs(2));
    let mut refresh_needed = false;
    let mut polled = false;
    let mut answered = HashSet::new();
    loop {
        if refresh_needed {
            polled = true;
            let permissions = match refresh(server, task, id, message, &mut receipt).await {
                Ok(permissions) => permissions,
                Err(Failure::Engine) => {
                    check()?;
                    drop(stream);
                    stream = reconnect(server, task, &mut reconnects).await?;
                    continue;
                }
                Err(error) => return Err(error),
            };
            persist(&receipt)?;
            last = Some(Instant::now());
            for request in permissions {
                if answered.insert(request.id.clone()) {
                    check()?;
                    let allow = scenario.project_tools
                        && request.action == "shell"
                        && scenario.approve.is_some_and(|approve| approve(&request));
                    check()?;
                    // A lost acknowledgement does not prove the permission was unused.
                    // Do not send a second decision for this request.
                    if server.reply_once(task, &request, allow).await.is_err() {
                        return Err(Failure::Interrupted);
                    }
                }
            }
            if !receipt.active && receipt.pending.is_empty() && receipt.outcome.is_some() {
                return receipt.finish();
            }
        }
        let poll_snapshot = async {
            if polled || reconnects > 0 {
                snapshot_tick.tick().await;
            } else {
                std::future::pending::<()>().await;
            }
        };
        let next = match select(
            Box::pin(poll_snapshot),
            Box::pin(timeout(TURN, stream.next())),
        )
        .await
        {
            Either::Left(_) => None,
            Either::Right((event, _)) => Some(event),
        };
        refresh_needed = match next {
            None => true,
            Some(event) => match event {
                Ok(Ok(event)) => match receipt.apply(id, &event)? {
                    Effect::Refresh => true,
                    Effect::Update
                        if scenario.reconnect_after_delta
                            && reconnects == 0
                            && event["type"] == "session.text.delta" =>
                    {
                        persist(&receipt)?;
                        reconnects += 1;
                        drop(stream);
                        stream = subscribe(server, task).await?;
                        true
                    }
                    Effect::Update
                        if last.is_none_or(|time| time.elapsed() >= Duration::from_millis(150)) =>
                    {
                        persist(&receipt)?;
                        last = Some(Instant::now());
                        false
                    }
                    _ => false,
                },
                _ => {
                    check()?;
                    drop(stream);
                    stream = reconnect(server, task, &mut reconnects).await?;
                    true
                }
            },
        };
    }
}

#[derive(Default)]
pub(in crate::agent::projects::work) struct ServerScenario<'a> {
    pub project_tools: bool,
    pub reconnect_after_delta: bool,
    pub follow_up: Option<&'a str>,
    pub compact_before_follow_up: bool,
    pub approve: Option<&'a (dyn Fn(&PermissionRequest) -> bool + Sync)>,
    pub persist_thread: bool,
}

impl ServerScenario<'_> {
    pub(in crate::agent::projects::work) fn development() -> Self {
        Self {
            project_tools: true,
            persist_thread: true,
            // collect checks that the live task still has Native / Develop authority.
            approve: Some(&|request| {
                !request.resources.is_empty()
                    && request
                        .resources
                        .iter()
                        .all(|resource| !resource.trim().is_empty())
            }),
            ..Self::default()
        }
    }
}

struct ProjectThread {
    data: PathBuf,
    home: Uuid,
    version: String,
    previous: Option<String>,
}

impl ProjectThread {
    fn prepare(work: &Work, storage: &Path) -> Result<Self> {
        let version = format!("server/{VERSION}");
        let previous = work
            .native_thread
            .as_ref()
            .filter(|_| work.native_version.as_deref() == Some(version.as_str()))
            .cloned();
        let home = if previous.is_some() {
            work.native_home.as_deref().ok_or(Failure::NativeSession)?
        } else {
            &work.id
        };
        let home = Uuid::parse_str(home).map_err(|_| Failure::NativeSession)?;
        let mut data = storage.with_file_name("agent-native");
        for component in [
            None,
            Some(home.to_string()),
            Some(format!("server-{VERSION}")),
        ] {
            if let Some(component) = component {
                data.push(component);
            }
            if previous.is_none() {
                match std::fs::create_dir(&data) {
                    Ok(()) => {}
                    Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
                    Err(_) => return Err(Failure::Storage),
                }
            }
            let metadata = std::fs::symlink_metadata(&data).map_err(|_| Failure::NativeSession)?;
            if !metadata.is_dir() || metadata.file_attributes() & 0x400 != 0 {
                return Err(Failure::Boundary);
            }
        }
        Ok(Self {
            data,
            home,
            version,
            previous,
        })
    }

    async fn open(&self, server: &Server, task: &TaskScope) -> Result<String> {
        let Some(id) = &self.previous else {
            return create_session(server, task).await;
        };
        let state = server
            .session(task, id)
            .await
            .map_err(|_| Failure::NativeSession)?;
        if state.parent_id.is_some()
            || state.outcome != Some(Outcome::Succeeded)
            || engine(server.active(task).await)?
                .iter()
                .any(|active| active == id)
            || !engine(server.permissions(task, id).await)?.is_empty()
        {
            return Err(Failure::NativeSession);
        }
        Ok(id.clone())
    }
}

async fn create_session(server: &Server, task: &TaskScope) -> Result<String> {
    let session = format!("ses_{}", Uuid::new_v4().simple());
    engine(server.create(task, &session).await)?;
    Ok(session)
}

pub(in crate::agent::projects::work) async fn exercise(
    source: impl Into<EngineSource>,
    notify: &(dyn Fn() + Sync),
    client: &AccountHttp,
    scope: &Scope,
    work: Work,
    target: ChatTarget,
    scenario: ServerScenario<'_>,
) -> Result<(Vec<String>, Vec<Edit>)> {
    if work.permission != Permission::Native || work.access != Access::Develop {
        return Err(Failure::Boundary);
    }
    run_candidate(
        source.into(),
        notify,
        client,
        scope,
        work,
        target,
        scenario,
        None,
    )
    .await
    .map(|reply| (reply.steps, reply.edits))
}

pub(in crate::agent::projects::work) async fn exercise_restricted(
    source: impl Into<EngineSource>,
    notify: &(dyn Fn() + Sync),
    client: &AccountHttp,
    scope: &Scope,
    work: Work,
    target: ChatTarget,
    sources: Vec<Source>,
    member: MemberRun<'_>,
) -> Result<Reply> {
    let (work, tools, prompt) =
        prepare_restricted(notify, client, scope, work, sources, member).await?;
    run_candidate(
        source.into(),
        notify,
        client,
        scope,
        work,
        target,
        ServerScenario::default(),
        Some((tools, prompt)),
    )
    .await
}

async fn run_candidate(
    source: EngineSource,
    notify: &(dyn Fn() + Sync),
    client: &AccountHttp,
    scope: &Scope,
    work: Work,
    target: ChatTarget,
    scenario: ServerScenario<'_>,
    restricted: Option<(Tools, String)>,
) -> Result<Reply> {
    let started = Instant::now();
    let id = work.id.as_str();
    let task = TaskScope {
        owner: scope.account.as_ref().map(|_| scope.storage.owner.clone()),
        account_generation: scope.generation,
        site: target.binding.profile.base_url.clone(),
        project: Path::new(&work.directory).to_owned(),
        permission_revision: if restricted.is_some() {
            2
        } else {
            u64::from(scenario.project_tools)
        },
    };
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
    let (bridge, prompt, restricted) = match restricted {
        Some((tools, prompt)) => (
            relay::scoped_relay(
                notify,
                scope,
                client,
                &target,
                &work,
                host,
                endpoint.key.clone(),
                tools,
            )?,
            prompt,
            true,
        ),
        None => (
            relay::relay(
                notify,
                scope,
                client,
                &target,
                id,
                if scenario.project_tools {
                    PROJECT_TOOLS
                } else {
                    &[]
                },
                host,
                endpoint.key.clone(),
            )?,
            project_prompt(&work),
            false,
        ),
    };
    let scoped_tools = bridge.scoped_tools();
    bridge.check()?;
    let thread = if scenario.persist_thread {
        if restricted || !scenario.project_tools {
            return Err(Failure::Boundary);
        }
        let thread = ProjectThread::prepare(&work, &target.storage.db)?;
        bridge.record(|work| {
            work.native_home = Some(thread.home.to_string());
            work.native_version = Some(thread.version.clone());
            work.native_thread.clone_from(&thread.previous);
        })?;
        Some(thread)
    } else {
        None
    };
    let mut services = Box::pin(select(
        Box::pin(watch(&bridge)),
        Box::pin(bridge.serve(listener)),
    ));
    let startup = async {
        if let Some(thread) = &thread {
            Server::start_development(source, task.clone(), &endpoint, &thread.data).await
        } else if let Some(tools) = scoped_tools {
            Server::start_restricted(source, task.clone(), &endpoint, tools, bridge.tool_key())
                .await
        } else {
            Server::start_for_project(source, task.clone(), &endpoint, scenario.project_tools).await
        }
    };
    let server = match select(Box::pin(startup), services.as_mut()).await {
        Either::Left((result, _)) => engine(result)?,
        Either::Right((result, _)) => return stopped(result),
    };
    let turn = async {
        let session = match &thread {
            Some(thread) => thread.open(&server, &task).await?,
            None => create_session(&server, &task).await?,
        };
        if !restricted {
            bridge.record(|work| {
                if thread.is_some() {
                    work.native_thread = Some(session.clone());
                }
                work.native_items.clear();
                work.native_progress = Some(NativeProgress {
                    started_at: now(),
                    window: endpoint.window,
                    requests: 0,
                    compacting: false,
                    compactions: 0,
                    input_tokens: None,
                    omitted: 0,
                });
            })?;
        }
        let mut replies = Vec::new();
        for (index, objective) in std::iter::once(prompt.as_str())
            .chain(scenario.follow_up)
            .enumerate()
        {
            let compacted = index > 0 && scenario.compact_before_follow_up;
            if compacted {
                compact_for_follow_up(&server, &task, &session, &bridge).await?;
            }
            bridge.check()?;
            let stream = subscribe(&server, &task).await?;
            let message = format!("msg_{}", Uuid::new_v4().simple());
            // The request may have reached the engine even if its acknowledgement was lost.
            server
                .prompt(&task, &session, &message, objective)
                .await
                .map_err(|_| Failure::Interrupted)?;
            let reply = collect(
                &server,
                &task,
                &session,
                &message,
                stream,
                || bridge.check(),
                &scenario,
                scoped_tools,
                |receipt| {
                    if work.team.is_some() {
                        // Publish only the validated summary and plan. Tool activity is recorded separately.
                        return Ok(());
                    }
                    bridge.record(|work| {
                        if restricted {
                            work.steps = receipt
                                .items
                                .iter()
                                .filter(|item| item.kind == "agentMessage")
                                .map(|item| item.output.clone())
                                .collect();
                            return;
                        }
                        work.native_items.clone_from(&receipt.items);
                        if let Some(progress) = &mut work.native_progress {
                            progress.compacting = receipt.compacting;
                            progress.compactions = receipt.compactions + usize::from(compacted);
                            progress.omitted = receipt.omitted;
                            progress.input_tokens = receipt
                                .last_input
                                .or(receipt.usage.map(|usage| usage.input));
                        }
                    })
                },
            )
            .await?;
            replies.extend(reply);
        }
        Ok(replies)
    };
    // Selecting the revocation branch also drops every in-flight provider connection.
    let turn_or_exit = select(Box::pin(timeout(TURN, turn)), Box::pin(server.exited()));
    let result = match select(services.as_mut(), Box::pin(turn_or_exit)).await {
        Either::Left((result, _)) => stopped(result),
        Either::Right((Either::Left((result, _)), _)) => {
            result.unwrap_or(Err(Failure::Interrupted))
        }
        Either::Right((Either::Right(_), _)) => Err(Failure::EngineExited),
    };
    let result = match result {
        Err(Failure::Engine | Failure::Interrupted) if server.has_exited() => {
            Err(Failure::EngineExited)
        }
        other => other,
    };
    drop(services);
    let closed = engine(if result.is_ok() {
        server.close().await
    } else {
        server.cancel().await
    });
    let reply = result.map_err(|error| match error {
        Failure::Engine => bridge.native_error(),
        other => other,
    })?;
    closed?;
    bridge.check()?;
    Ok(Reply {
        steps: reply,
        usage: bridge.team_usage(started.elapsed()),
        edits: bridge.into_edits()?,
    })
}

pub(in crate::agent) async fn chat(
    source: EngineSource,
    client: &AccountHttp,
    target: &ChatTarget,
    prompt: &str,
    input: &Value,
    report: &std::sync::Arc<std::sync::Mutex<crate::agent::chat::ChatReport>>,
    workbench: Option<&crate::agent::chat::workbench::Endpoint>,
    update: impl Fn(&str) -> Result<()> + Sync,
) -> Result<String> {
    let root = tempfile::tempdir().map_err(|_| Failure::Storage)?;
    let task = TaskScope {
        owner: target
            .binding
            .account
            .as_ref()
            .map(|_| target.storage.owner.clone()),
        account_generation: client.session_generation().ok_or(Failure::Stale)?,
        site: target.binding.profile.base_url.clone(),
        project: root.path().to_owned(),
        permission_revision: 0,
    };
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
    let bridge = relay::chat_relay(
        task.account_generation,
        client,
        target,
        input,
        report,
        workbench,
        host,
        endpoint.key.clone(),
    )?;
    let mut services = Box::pin(select(
        Box::pin(watch(&bridge)),
        Box::pin(bridge.serve(listener)),
    ));
    let startup = Server::start_isolated(
        source,
        task.clone(),
        &endpoint,
        workbench.map(|e| (e.url.as_str(), e.names, e.key.as_str())),
    );
    let server = match select(Box::pin(startup), services.as_mut()).await {
        Either::Left((result, _)) => engine(result)?,
        Either::Right((result, _)) => return stopped(result),
    };
    let turn = async {
        bridge.check()?;
        let id = format!("ses_{}", Uuid::new_v4().simple());
        let message = format!("msg_{}", Uuid::new_v4().simple());
        engine(server.create(&task, &id).await)?;
        let stream = subscribe(&server, &task).await?;
        engine(server.prompt(&task, &id, &message, prompt).await)?;
        let reply = collect(
            &server,
            &task,
            &id,
            &message,
            stream,
            || bridge.check(),
            &ServerScenario::default(),
            bridge.scoped_tools(),
            |receipt| {
                bridge.check()?;
                let text = receipt.text_reply();
                if text.is_empty() {
                    Ok(())
                } else {
                    update(&text)
                }
            },
        )
        .await?
        .join("\n\n");
        bridge.check()?;
        Ok(reply)
    };
    let result = match select(Box::pin(timeout(TURN, turn)), services.as_mut()).await {
        Either::Left((result, _)) => result.unwrap_or(Err(Failure::Engine)),
        Either::Right((result, _)) => stopped(result),
    };
    drop(services);
    let closed = engine(server.close().await);
    let reply = result?;
    closed?;
    bridge.check()?;
    Ok(reply)
}

fn stopped<T, L, R>(result: Either<(Result<()>, R), (Result<()>, L)>) -> Result<T> {
    match result {
        Either::Left((revoked, _)) => revoked.and(Err(Failure::Stale)),
        Either::Right((result, _)) => result.and(Err(Failure::Engine)),
    }
}
