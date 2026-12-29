mod native;
mod relay;
use super::*;
pub(in crate::agent) use native::server_chat;
pub(super) use native::{exercise_restricted_server, exercise_server, ServerScenario};
pub(super) use native::{NativeItem, NativeProgress};
use serde_json::{json, Value};

#[derive(Debug, Default, Copy, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Access {
    #[default]
    Selected,
    Read,
    Develop,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct Activity {
    pub(super) tool: String,
    pub(super) references: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) failure: Option<Failure>,
}

impl Activity {
    pub(super) fn new(tool: &str, references: Vec<String>) -> Self {
        Self {
            tool: tool.into(),
            references,
            failure: None,
        }
    }
    pub(super) fn failed(tool: &str, reason: Failure) -> Self {
        Self {
            failure: Some(reason),
            ..Self::new(tool, vec![])
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "tool", rename_all = "camelCase", deny_unknown_fields)]
enum Request {
    Find {
        query: String,
    },
    Search {
        query: String,
    },
    Read {
        path: String,
        start: usize,
        end: usize,
    },
    Changes,
}

pub(super) fn instructions(access: Access) -> &'static str {
    match access {
        Access::Selected => "Use only supplied file paths. If no files are attached, discuss the objective only.",
        Access::Read => "Read-only analysis. Return no edits. Cite actual path:line ranges for findings.",
        Access::Develop => "Only change files explicitly supplied or read via read. Use exact, unique text from a returned range. For a new file use empty before in an existing directory. No deletion.",
    }
}

pub(super) struct Tools {
    entries: Vec<files::Candidate>,
    sources: Vec<Source>,
    remaining: usize,
    // Only explicit read results are eligible for changes, not search hits.
    visible: Vec<(String, String)>,
}

impl Tools {
    fn new(root: &Path, sources: Vec<Source>) -> Result<Self> {
        let visible = sources
            .iter()
            .map(|s| (s.path.clone(), s.text.clone()))
            .collect();
        Ok(Self {
            entries: files::index(root)?,
            sources,
            remaining: 64 * 1024,
            visible,
        })
    }

    fn record(&self, item: &mut Work, activity: Activity) {
        if activity.tool == "read" {
            if let Some(reference) = activity.references.first() {
                if let Some(source) = self
                    .sources
                    .iter()
                    .find(|s| reference.split(':').next() == Some(s.path.as_str()))
                {
                    if let Some((_, excerpt)) = self.visible.last() {
                        overview::remember(
                            item,
                            &source.path,
                            reference.clone(),
                            &source.text,
                            excerpt,
                        );
                    }
                }
            }
        }
        item.activity.push(activity);
    }

    fn execute(
        &mut self,
        root: &Path,
        identity: &str,
        request: Request,
    ) -> Result<(Activity, Value)> {
        let mut workspace = files::Workspace::open(root)?;
        if workspace.identity != identity {
            return Err(Failure::Boundary);
        }
        let mut refs = vec![];
        let (name, data) = match request {
            Request::Find { query } if query.len() <= 240 => {
                let pattern = query.to_lowercase();
                refs = self
                    .entries
                    .iter()
                    .filter(|item| item.path.to_lowercase().contains(&pattern))
                    .take(48)
                    .map(|item| item.path.clone())
                    .collect();
                ("find", json!(refs))
            }
            Request::Search { query } if !query.trim().is_empty() && query.len() <= 160 => {
                let pattern = query.to_lowercase();
                let mut remaining = 16 * 1024 * 1024;
                'files: for item in &self.entries {
                    if remaining < item.size {
                        break;
                    }
                    remaining -= item.size;
                    let Ok((text, _)) =
                        workspace.file(&item.path, false).and_then(|mut f| f.text())
                    else {
                        continue;
                    };
                    for (idx, line) in text.lines().enumerate() {
                        if line.to_lowercase().contains(&pattern) {
                            refs.push(format!("{}:{}", item.path, idx + 1));
                            if refs.len() >= 32 {
                                break 'files;
                            }
                        }
                    }
                }
                ("search", json!(refs))
            }
            Request::Read { path, start, end }
                if start > 0 && end >= start && end - start < 120 =>
            {
                if !self.entries.iter().any(|item| item.path == path) {
                    return Err(Failure::Boundary);
                }
                let mut file = workspace.file(&path, false)?;
                let (text, _) = file.text()?;
                let mut lines = vec![];
                let mut bytes = 0;
                for line in text.lines().skip(start - 1).take(end - start + 1) {
                    bytes += line.len() + 1;
                    if bytes > 16 * 1024 {
                        break;
                    }
                    lines.push(line);
                }
                if lines.is_empty() {
                    return Err(Failure::FileUnavailable);
                }
                let last = start + lines.len() - 1;
                refs.push(format!("{path}:{start}-{last}"));
                let excerpt = lines.join("\n");
                if let Some(old) = self.sources.iter().find(|s| s.path == path) {
                    if old.identity != file.identity || old.text != text {
                        return Err(Failure::Conflict);
                    }
                } else {
                    self.sources.push(Source {
                        path: path.clone(),
                        text,
                        identity: file.identity,
                    });
                }
                self.visible.push((path.clone(), excerpt.clone()));
                (
                    "read",
                    json!({"path":path,"start":start,"end":last,"text":excerpt}),
                )
            }
            Request::Changes => {
                let snapshot = super::super::inspection::inspect(root);
                let value = json!(snapshot);
                if let Some(changes) = value["changes"].as_array() {
                    refs = changes
                        .iter()
                        .filter_map(|change| change["path"].as_str())
                        .filter(|path| self.entries.iter().any(|item| item.path == *path))
                        .take(48)
                        .map(String::from)
                        .collect();
                }
                ("changes", json!({"state":value["state"],"paths":refs}))
            }
            _ => return Err(Failure::InvalidInput),
        };
        self.remaining = self
            .remaining
            .checked_sub(data.to_string().len())
            .ok_or(Failure::Budget)?;
        Ok((Activity::new(name, refs), data))
    }
}

fn live(scope: &Scope, client: &AccountHttp, id: &str) -> Result<Work> {
    scope.check(client)?;
    let db = open(scope)?;
    let work = get(&db, &scope.storage.owner, id)?;
    if work.status != Status::Planning {
        return Err(Failure::Stale);
    }
    current_workspace(&db, scope, &work)?;
    Ok(work)
}

fn record(
    scope: &Scope,
    client: &AccountHttp,
    id: &str,
    update: impl FnOnce(&mut Work),
) -> Result<()> {
    record_checked(scope, client, id, |_| Ok(()), update)
}

fn record_checked(
    scope: &Scope,
    client: &AccountHttp,
    id: &str,
    check: impl FnOnce(&Work) -> Result<()>,
    update: impl FnOnce(&mut Work),
) -> Result<()> {
    let mut db = open(scope)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let mut item = get(&tx, &scope.storage.owner, id)?;
    scope.check(client)?;
    if item.status != Status::Planning {
        return Err(Failure::Stale);
    }
    scope.while_current(client, || -> Result<()> {
        let _authorization = hold_team(scope, &item)?;
        workspace_after_team_check(&tx, scope, &item)?;
        check(&item)?;
        update(&mut item);
        save(&tx, &scope.storage.owner, &item)?;
        tx.commit()?;
        Ok(())
    })??;
    Ok(())
}

pub(super) async fn run(
    notify: impl Fn() + Sync,
    client: &AccountHttp,
    scope: &Scope,
    id: &str,
    target: ChatTarget,
    sources: Vec<Source>,
) -> Result<(Vec<String>, Vec<Edit>)> {
    use crate::agent::opencode;
    let work = live(scope, client, id)?;
    let binary = opencode::discover(target.storage.db.parent().ok_or(Failure::Storage)?)
        .await
        .map_err(|_| Failure::Engine)?;
    run_server(
        opencode::server::Source::Managed(binary),
        &notify,
        client,
        scope,
        work,
        target,
        sources,
    )
    .await
}

#[cfg(feature = "agent-desktop-acceptance")]
pub(super) async fn run_fixture(
    notify: impl Fn() + Sync,
    client: &AccountHttp,
    scope: &Scope,
    id: &str,
    target: ChatTarget,
    sources: Vec<Source>,
    fixture: &crate::agent::desktop_acceptance::Fixture,
) -> Result<(Vec<String>, Vec<Edit>)> {
    let work = live(scope, client, id)?;
    if !fixture.accepts(&target) || !fixture.accepts_project(Path::new(&work.directory)) {
        return Err(Failure::Boundary);
    }
    let Some(path) = &fixture.candidate else {
        return run(notify, client, scope, id, target, sources).await;
    };
    run_server(path.into(), &notify, client, scope, work, target, sources).await
}

async fn run_server(
    source: crate::agent::opencode::server::Source,
    notify: &(dyn Fn() + Sync),
    client: &AccountHttp,
    scope: &Scope,
    work: Work,
    target: ChatTarget,
    sources: Vec<Source>,
) -> Result<(Vec<String>, Vec<Edit>)> {
    if work.permission == Permission::Native {
        return exercise_server(
            source,
            notify,
            client,
            scope,
            work,
            target,
            ServerScenario::development(),
        )
        .await;
    }
    exercise_restricted_server(source, notify, client, scope, work, target, sources).await
}

pub(super) async fn prepare_restricted(
    notify: &(dyn Fn() + Sync),
    client: &AccountHttp,
    scope: &Scope,
    mut work: Work,
    sources: Vec<Source>,
) -> Result<(Work, Tools, String)> {
    if work.permission == Permission::Native {
        return Err(Failure::Boundary);
    }
    let id = work.id.clone();
    let previous = work
        .parent_id
        .as_ref()
        .map(|parent| get(&open(scope)?, &scope.storage.owner, parent))
        .transpose()?;
    let (work, tools, prompt) = tauri::async_runtime::spawn_blocking(move || {
        let root = Path::new(&work.directory);
        let mut tools = if work.access == Access::Selected {
            Tools {
                entries: vec![],
                sources,
                remaining: 0,
                visible: vec![],
            }
        } else {
            Tools::new(root, sources)?
        };
        let mut workspace = files::Workspace::open(root)?;
        if workspace.identity != work.root_identity {
            return Err(Failure::Boundary);
        }
        let (prompt, used) = overview::collect(
            &mut work,
            &mut workspace,
            &tools.entries,
            &tools.sources,
            previous.as_ref(),
        )?;
        tools.remaining = tools.remaining.checked_sub(used).ok_or(Failure::Budget)?;
        Ok::<_, Failure>((work, tools, prompt))
    })
    .await
    .map_err(|_| Failure::Storage)??;
    record(scope, client, &id, |item| {
        item.activity = work.activity;
        item.evidence = work.evidence;
    })?;
    notify();
    let work = live(scope, client, &id)?;
    if (work.auto_read || work.overview.is_some())
        && tools.entries.is_empty()
        && tools.sources.is_empty()
    {
        return Err(Failure::NoCandidates);
    }
    Ok((work, tools, prompt))
}
