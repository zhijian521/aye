use super::*;
use std::future::Future;

pub(super) struct Dispatch {
    pub key: handoff::ReceiptRef,
    pub target: ChatTarget,
    pub budget: team::Budget,
}

pub(super) async fn run(app: &AppHandle, scope: &Scope, id: &str, _lock: &File) {
    let client = app.state::<AccountHttp>();
    let notify = || {
        let _ = app.emit_to("main", "agent-project-work-changed", ());
    };
    loop {
        let next = tokio::task::block_in_place(|| begin(scope, &client, id));
        notify();
        let Ok((dispatches, remaining)) = next else {
            return;
        };
        let start = Instant::now();
        let status = match <[Dispatch; 2]>::try_from(dispatches) {
            Ok([first, second]) => {
                let keys = [first.key.clone(), second.key.clone()];
                let replies = async {
                    let (first, second) = futures_util::future::try_join(
                        request(app, &client, scope, id, first, notify),
                        request(app, &client, scope, id, second, notify),
                    )
                    .await?;
                    Ok([first, second])
                };
                let mut replies = timed(remaining, replies).await;
                if let Ok([first, second]) = &mut replies {
                    elapsed(first, start.elapsed());
                    elapsed(second, Duration::ZERO);
                }
                settle_batch(scope, &client, id, [&keys[0], &keys[1]], replies)
            }
            Err(mut dispatches) => {
                let Some(dispatch) = dispatches.pop() else {
                    return;
                };
                let key = dispatch.key.clone();
                let mut result = timed(
                    remaining,
                    request(app, &client, scope, id, dispatch, notify),
                )
                .await;
                if let Ok(reply) = &mut result {
                    elapsed(reply, start.elapsed());
                }
                settle(scope, &client, id, &key, result)
            }
        };
        notify();
        if status != Ok(Status::Planning) {
            return;
        }
    }
}

async fn timed<T>(remaining: Duration, request: impl Future<Output = Result<T>>) -> Result<T> {
    tokio::time::timeout(remaining, request)
        .await
        .unwrap_or(Err(Failure::TimedOut))
}

fn elapsed(reply: &mut runner::Reply, duration: Duration) {
    if let Some(usage) = &mut reply.usage {
        usage.elapsed_ms = duration.as_millis().try_into().unwrap_or(u64::MAX);
    }
}

async fn request(
    _app: &AppHandle,
    client: &AccountHttp,
    scope: &Scope,
    id: &str,
    dispatch: Dispatch,
    notify: impl Fn() + Sync,
) -> Result<runner::Reply> {
    let member = Some((&dispatch.key, dispatch.budget));
    #[cfg(not(feature = "agent-desktop-acceptance"))]
    let reply = runner::run(notify, client, scope, id, dispatch.target, vec![], member).await;
    #[cfg(feature = "agent-desktop-acceptance")]
    let reply = {
        let fixture = _app.state::<crate::agent::desktop_acceptance::Fixture>();
        runner::run_fixture(
            notify,
            client,
            scope,
            id,
            dispatch.target,
            vec![],
            member,
            &fixture,
        )
        .await
    };
    reply.and_then(|reply| {
        validate_budget(&reply, dispatch.budget)?;
        Ok(reply)
    })
}

fn validate_budget(reply: &runner::Reply, budget: team::Budget) -> Result<()> {
    let usage = reply.usage.ok_or(Failure::InvalidPlan)?;
    if usage.model_requests > budget.model_requests || usage.tool_calls > budget.tool_calls {
        return Err(Failure::Budget);
    }
    Ok(())
}

pub(super) fn begin(
    scope: &Scope,
    client: &AccountHttp,
    id: &str,
) -> Result<(Vec<Dispatch>, Duration)> {
    let mut db = open(scope)?;
    let prepared = {
        let work = get(&db, &scope.storage.owner, id)?;
        match (&work.team, &work.handoff) {
            (Some(team), Some(plan)) if work.status == Status::Planning => {
                match plan.writer_paths(team)? {
                    Some(paths)
                        if scope.check(client).is_ok()
                            && current_workspace(&db, scope, &work).is_ok() =>
                    {
                        worktrees::Batch::create(scope, &work, paths)
                    }
                    _ => None,
                }
            }
            _ => None,
        }
    };
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let work = get(&tx, &scope.storage.owner, id)?;
    if work.status != Status::Planning
        || work
            .handoff
            .as_ref()
            .is_none_or(|plan| plan.key().is_some() || plan.companion().is_some())
    {
        return Ok((vec![], Duration::ZERO));
    }
    let (mut work, dispatch) = transition(tx, scope, client, work, |db, work, workspace| {
        let snapshot = work.team.as_ref().ok_or(Failure::Storage)?;
        let limit = snapshot.budget();
        let plan = work.handoff.as_mut().ok_or(Failure::Storage)?;
        let _files = plan.pin_versions(workspace)?;
        if !plan.begin(snapshot, prepared)? {
            finish(work, Status::Completed, None);
            return Ok((vec![], Duration::ZERO));
        }
        let remaining = Duration::from_millis(plan.remaining_ms(limit));
        let budgets = dispatch_budgets(plan, limit);
        let dispatches = plan
            .key()
            .into_iter()
            .chain(plan.companion())
            .zip(budgets)
            .map(|(key, budget)| {
                let assignment = plan.assignment(snapshot, key)?;
                let target = member_target(db, scope, &work.project_id, assignment.model)?;
                Ok(Dispatch {
                    key: assignment.key,
                    target,
                    budget,
                })
            })
            .collect::<Result<Vec<_>>>()
            .map_err(|e| team::route_error(work, e))?;
        Ok((dispatches, remaining))
    })?;
    if work.status == Status::Completed {
        // Completion and the retained paths are durable before cleanup starts.
        let _ = scope.while_current(client, || -> Result<()> {
            let mut plan = work.handoff.take().ok_or(Failure::Storage)?;
            let cleaned = plan.clean_completed_batches(scope, &work);
            work.handoff = Some(plan);
            if cleaned {
                refresh_handoff(&mut work);
                save(&db, &scope.storage.owner, &work)?;
            }
            Ok(())
        });
    }
    Ok(dispatch.unwrap_or_default())
}

fn dispatch_budgets(plan: &handoff::Plan, limit: team::Budget) -> [team::Budget; 2] {
    let mut budget = plan.remaining(limit);
    if plan.companion().is_none() {
        return [budget; 2];
    }
    budget.model_requests -=
        plan.pending_after_dispatch() + usize::from(plan.writer_batch().is_some());
    let other = team::Budget {
        model_requests: budget.model_requests / 2,
        tool_calls: budget.tool_calls / 2,
        seconds: budget.seconds,
    };
    budget.model_requests -= other.model_requests;
    budget.tool_calls -= other.tool_calls;
    [budget, other]
}

fn member_target(
    db: &Connection,
    scope: &Scope,
    project_id: &str,
    model: String,
) -> Result<ChatTarget> {
    let (_, provider) = service(db, scope, project_id)?;
    let key = provider
        .open_key(&scope.storage.owner)
        .map_err(|_| Failure::ServiceUnavailable)?;
    let effort = provider.draft.project_effort(&model);
    Ok(ChatTarget {
        extension: None,
        memory: None,
        images: false,
        storage: scope.storage.clone(),
        key,
        binding: Binding {
            account: scope
                .account
                .clone()
                .map(|account| (account, scope.generation)),
            provider_id: provider.id,
            revision: provider.revision,
            context_window: provider.draft.project_window(&model),
            profile: ChatProfile {
                credential_id: provider.credential_id,
                base_url: provider.draft.base_url,
                model,
                effort,
            },
        },
    })
}

pub(super) fn settle(
    scope: &Scope,
    client: &AccountHttp,
    id: &str,
    key: &handoff::ReceiptRef,
    reply: Result<runner::Reply>,
) -> Result<Status> {
    let mut db = open(scope)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let work = get(&tx, &scope.storage.owner, id)?;
    if work.status != Status::Planning
        || work
            .handoff
            .as_ref()
            .is_none_or(|plan| plan.key() != Some(key) || plan.companion().is_some())
    {
        return Err(Failure::Stale);
    }
    let (work, _) = transition(tx, scope, client, work, |_, work, workspace| {
        let reply = reply.map_err(|error| team::route_error(work, error))?;
        let team = work.team.as_ref().ok_or(Failure::Storage)?;
        let plan = work.handoff.as_mut().ok_or(Failure::Storage)?;
        match plan.accept(key, team, workspace, &reply, false)? {
            handoff::Outcome::Recorded => after_receipt(work)?,
            handoff::Outcome::Edit => {
                work.edits = reply.edits;
                await_approval(work, Status::AwaitingEdit);
            }
            handoff::Outcome::Test(check, Some(digest)) => {
                work.check = check;
                work.module_hash = Some(digest);
                await_approval(work, Status::AwaitingCheck);
            }
            handoff::Outcome::Test(check, None) => {
                let _files = plan.pin_versions(workspace)?;
                let result = run_check(workspace, &check, None)?;
                plan.verify_versions(workspace)?;
                plan.tested(team, check, result, false)?;
                after_receipt(work)?;
            }
        }
        Ok(())
    })?;
    Ok(work.status)
}

pub(super) fn settle_batch(
    scope: &Scope,
    client: &AccountHttp,
    id: &str,
    keys: [&handoff::ReceiptRef; 2],
    replies: Result<[runner::Reply; 2]>,
) -> Result<Status> {
    let mut db = open(scope)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let work = get(&tx, &scope.storage.owner, id)?;
    if work.status != Status::Planning
        || work
            .handoff
            .as_ref()
            .is_none_or(|plan| plan.key() != Some(keys[0]) || plan.companion() != Some(keys[1]))
    {
        return Err(Failure::Stale);
    }
    let (work, _) = transition(tx, scope, client, work, |_, work, workspace| {
        let replies = replies.map_err(|error| team::route_error(work, error))?;
        if work
            .handoff
            .as_ref()
            .is_some_and(|plan| plan.writer_batch().is_some())
        {
            return settle_writers(work, workspace, keys, &replies);
        }
        let team = work.team.as_ref().ok_or(Failure::Storage)?;
        // Store both receipts together only after both results have been validated.
        let mut plan = work.handoff.clone().ok_or(Failure::Storage)?;
        let _files = plan.pin_versions(workspace)?;
        let budgets = dispatch_budgets(&plan, team.budget());
        for (index, ((key, reply), budget)) in
            keys.into_iter().zip(&replies).zip(budgets).enumerate()
        {
            if index == 1 {
                plan.promote_companion()?;
            }
            validate_budget(reply, budget)?;
            match plan.accept(key, team, workspace, reply, true)? {
                handoff::Outcome::Recorded => {}
                handoff::Outcome::Test(check, None) => {
                    let result = run_check(workspace, &check, None)?;
                    plan.tested(team, check, result, true)?;
                }
                _ => return Err(Failure::Boundary),
            }
        }
        plan.verify_versions(workspace)?;
        plan.repair_batch(keys, team)?;
        work.handoff = Some(plan);
        after_receipt(work)
    })?;
    Ok(work.status)
}

fn settle_writers(
    work: &mut Work,
    workspace: &mut files::Workspace,
    keys: [&handoff::ReceiptRef; 2],
    replies: &[runner::Reply; 2],
) -> Result<()> {
    let team = work.team.as_ref().ok_or(Failure::Storage)?;
    let plan = work.handoff.as_ref().ok_or(Failure::Storage)?;
    let batch = plan.writer_batch().ok_or(Failure::Stale)?;
    batch.check_clean(work)?;
    let _files = plan.pin_versions(workspace)?;
    let mut paths = HashSet::new();
    let mut edits = Vec::new();
    let budgets = dispatch_budgets(plan, team.budget());
    for ((tree, reply), budget) in batch.trees.iter().zip(replies).zip(budgets) {
        validate_budget(reply, budget)?;
        for edit in &reply.edits {
            if !paths.insert(edit.path.to_lowercase()) {
                return Err(Failure::Conflict);
            }
            edits.push(tree.integration_edit(edit, workspace)?);
        }
    }
    let plan = work.handoff.as_mut().ok_or(Failure::Storage)?;
    plan.receive_integration(team, workspace, keys, replies)?;
    let _outputs = plan.pin_integration(&edits)?;
    if edits.is_empty() {
        plan.integrated(team, workspace, &[])?;
        after_receipt(work)
    } else {
        work.edits = edits;
        await_approval(work, Status::AwaitingEdit);
        Ok(())
    }
}

fn after_receipt(work: &mut Work) -> Result<()> {
    work.check = Check::Written;
    work.module_hash = None;
    let plan = work.handoff.as_ref().ok_or(Failure::Storage)?;
    let status = if plan.blocked() {
        Status::Failed
    } else {
        Status::Planning
    };
    finish(work, status, None);
    Ok(())
}

// The caller holds the task lock. Record approvals and backups before applying any
// write; recovery can inspect a partial write, but never replays this transition.
pub(super) fn approve(
    scope: &Scope,
    client: &AccountHttp,
    db: &mut Connection,
    id: &str,
    approval: Option<&str>,
) -> Result<Work> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let work = get(&tx, &scope.storage.owner, id)?;
    if work.handoff.as_ref().and_then(handoff::Plan::key).is_none()
        || work.approval.is_none()
        || work.approval.as_deref() != approval
        || !matches!(work.status, Status::AwaitingEdit | Status::AwaitingCheck)
    {
        return Err(Failure::Stale);
    }
    let checking = work.status == Status::AwaitingCheck;
    let (work, prepared) = transition(tx, scope, client, work, |_, work, workspace| {
        if work.expires <= now() {
            finish(work, Status::TimedOut, None);
            return Ok(None);
        }
        let plan = work.handoff.as_ref().ok_or(Failure::Stale)?;
        if let Some(batch) = plan.writer_batch() {
            batch.check_clean(work)?;
            plan.pin_integration(&work.edits)?;
        }
        plan.verify_versions(workspace)?;
        let edits = if checking {
            vec![]
        } else {
            prepare_edits(workspace, &work.edits)?
        };
        for (edit, prepared) in work.edits.iter_mut().zip(&edits) {
            if prepared.file.is_some() {
                edit.backup = Some(prepared.before.clone());
            }
        }
        if !checking {
            work.handoff.as_mut().ok_or(Failure::Stale)?.start_write();
        }
        finish(
            work,
            if checking {
                Status::Checking
            } else {
                Status::Editing
            },
            None,
        );
        Ok(Some(edits))
    })?;
    let Some(mut edits) = prepared.flatten() else {
        scope.check(client)?;
        return Ok(work);
    };
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let (work, _) = transition(tx, scope, client, work, |_, work, workspace| {
        let plan = work.handoff.as_ref().ok_or(Failure::Stale)?;
        let integration = plan.writer_batch();
        let staged = if let Some(batch) = integration {
            batch.check_head(work)?;
            plan.pin_integration(&work.edits)?
        } else {
            vec![]
        };
        let integrating = integration.is_some();
        let team = work.team.as_ref().ok_or(Failure::Storage)?;
        let plan = work.handoff.as_mut().ok_or(Failure::Stale)?;
        let held = work
            .edits
            .iter()
            .zip(&edits)
            .filter(|(_, prepared)| prepared.file.is_some())
            .map(|(edit, _)| edit.path.as_str())
            .collect();
        plan.verify_other_versions(workspace, held)?;
        let outcome = if checking {
            let _files = plan.pin_versions(workspace)?;
            let result = run_check(workspace, &work.check, work.module_hash.as_deref())?;
            plan.verify_versions(workspace)?;
            plan.tested(team, work.check.clone(), result, false)
        } else {
            let result = write_edits(workspace, &mut work.edits, &mut edits);
            edits.clear();
            drop(staged);
            result.and_then(|()| {
                if integrating {
                    plan.integrated(team, workspace, &work.edits)
                } else {
                    plan.edited(team, workspace, &work.edits)
                }
            })
        };
        for edit in &mut work.edits {
            if outcome.is_ok() || edit.state == FileState::Original {
                edit.backup = None;
            }
        }
        let mut activity = Activity::new(
            if checking { "verify" } else { "write" },
            if checking {
                vec![]
            } else {
                work.edits.iter().map(|edit| edit.path.clone()).collect()
            },
        );
        activity.failure = outcome.as_ref().err().copied();
        work.activity.push(activity);
        outcome?;
        after_receipt(work)
    })?;
    scope.check(client)?;
    Ok(work)
}

fn transition<T>(
    tx: rusqlite::Transaction<'_>,
    scope: &Scope,
    client: &AccountHttp,
    mut work: Work,
    operation: impl FnOnce(&Connection, &mut Work, &mut files::Workspace) -> Result<T>,
) -> Result<(Work, Option<T>)> {
    let mut pending = Some(tx);
    let owner = &scope.storage.owner;
    let result = scope.while_current(client, || -> Result<Option<T>> {
        let tx = pending.take().ok_or(Failure::Storage)?;
        let authorization = hold_team(scope, &work);
        let result = authorization
            .as_ref()
            .map_err(|error| *error)
            .and_then(|_| {
                let mut workspace = workspace_after_team_check(&tx, scope, &work)?;
                operation(&tx, &mut work, &mut workspace)
            });
        let output = match result {
            Ok(value) => Some(value),
            Err(error) => {
                team::failure(&mut work, error);
                None
            }
        };
        refresh_handoff(&mut work);
        save(&tx, owner, &work)?;
        tx.commit()?;
        drop(authorization);
        Ok(output)
    });
    match result {
        Ok(output) => Ok((work, output?)),
        Err(_) => {
            let tx = pending.take().ok_or(Failure::Storage)?;
            team::failure(&mut work, Failure::TeamUnavailable);
            save(&tx, owner, &work)?;
            tx.commit()?;
            Ok((work, None))
        }
    }
}
