use super::*;
use crate::workspace::Role;
use std::collections::BTreeSet;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Report {
    written: BTreeSet<String>,
    unconfirmed: BTreeSet<String>,
    reviews: Vec<ReceiptRef>,
    checks: Vec<ReceiptRef>,
    uncovered: Vec<Uncovered>,
    #[serde(default)]
    unreviewed: Vec<String>,
    #[serde(default)]
    untested: Vec<String>,
    has_review: bool,
    has_test: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    stopped_step: Option<String>,
    stopped_at_lead: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Uncovered {
    step_id: String,
    reason: Reason,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum Reason {
    NotRun,
    Incomplete,
    Stale,
}

impl View {
    pub(in crate::agent::projects::work) fn for_work(work: &Work) -> Option<Self> {
        let team = work.team.as_ref()?;
        let plan = work.handoff.as_ref();
        let steps = plan.map_or_else(Vec::new, |plan| plan.step_views(work.status));
        let worktrees = plan.map_or_else(Vec::new, |plan| {
            plan.integrated_batches
                .iter()
                .chain(plan.writer_batch.iter().map(|writer| &writer.batch))
                .flat_map(|batch| &batch.trees)
                .map(|tree| super::worktrees::visible_path(&tree.directory))
                .collect()
        });
        let integrating = work.status == Status::AwaitingEdit
            && plan.is_some_and(|plan| plan.integration.is_some());
        let report = (!work.status.live()).then(|| {
            work.handoff_view
                .as_ref()
                .and_then(|view| view.report.clone())
                .unwrap_or_else(|| Report::new(work, team, plan))
        });
        (!steps.is_empty() || report.is_some()).then_some(Self {
            steps,
            report,
            worktrees,
            integrating,
        })
    }
}

impl Report {
    fn new(work: &Work, team: &team::Snapshot, plan: Option<&Plan>) -> Self {
        let mut report = Self {
            written: BTreeSet::new(),
            unconfirmed: BTreeSet::new(),
            reviews: vec![],
            checks: vec![],
            uncovered: vec![],
            unreviewed: vec![],
            untested: vec![],
            has_review: false,
            has_test: false,
            stopped_step: None,
            stopped_at_lead: plan.is_none() && work.status != Status::Completed,
        };
        let Some(plan) = plan else { return report };

        // An edit may have reached disk before the receipt was recorded. After a crash,
        // remaining pending edits cannot be distinguished from writes made before the crash.
        if plan.write_started {
            for edit in &work.edits {
                match edit.state {
                    FileState::Applied => {
                        report.written.insert(edit.path.clone());
                    }
                    FileState::Changed | FileState::Unavailable => {
                        report.unconfirmed.insert(edit.path.clone());
                    }
                    FileState::Pending if work.status == Status::Interrupted => {
                        report.unconfirmed.insert(edit.path.clone());
                    }
                    _ => {}
                }
            }
        }
        let stale = work.status == Status::Interrupted
            || work.failure == Some(Failure::Conflict)
            || !report.written.is_empty()
            || !report.unconfirmed.is_empty();

        if work.status != Status::Completed {
            report.stopped_step = plan
                .active
                .as_ref()
                .map(|key| key.step_id.clone())
                .or_else(|| plan.rework.as_ref().map(|(id, _)| id.clone()))
                .or_else(|| {
                    plan.steps
                        .iter()
                        .find(|step| step.receipt.as_ref().is_some_and(|receipt| !receipt.passed))
                        .or_else(|| plan.steps.iter().find(|step| step.receipt.is_none()))
                        .map(|step| step.proposal.id.clone())
                });
        }

        let mut reviewed = HashSet::new();
        let mut tested = HashSet::new();
        for step in &plan.steps {
            for receipt in step
                .history
                .iter()
                .map(|(_, receipt)| receipt)
                .chain(&step.receipt)
            {
                report.written.extend(receipt.changes.iter().cloned());
            }
            let role = team
                .member(step.proposal.member_id)
                .ok()
                .map(|member| member.0);
            let verifier = matches!(role, Some(Role::Reviewer | Role::Tester));
            report.has_review |= role == Some(&Role::Reviewer);
            report.has_test |= role == Some(&Role::Tester);
            let reason = match &step.receipt {
                Some(_) if verifier && stale => Reason::Stale,
                Some(receipt) if role == Some(&Role::Reviewer) => {
                    reviewed.extend(
                        receipt
                            .evidence
                            .iter()
                            .filter_map(|range| range.split_once(':').map(|(path, _)| path)),
                    );
                    report.reviews.push(step.reference());
                    continue;
                }
                Some(receipt) if receipt.check.is_some() => {
                    if let Some((
                        Check::Json { path }
                        | Check::Contains { path, .. }
                        | Check::Wasm { path, .. },
                        _,
                    )) = &receipt.check
                    {
                        tested.insert(path.as_str());
                    }
                    report.checks.push(step.reference());
                    continue;
                }
                Some(receipt) if receipt.passed => continue,
                Some(_) => Reason::Incomplete,
                None if verifier && !step.history.is_empty() => Reason::Stale,
                None if step.attempt == 0 => Reason::NotRun,
                None => Reason::Incomplete,
            };
            report.uncovered.push(Uncovered {
                step_id: step.proposal.id.clone(),
                reason,
            });
        }
        if report.has_review {
            report.unreviewed.extend(
                report
                    .written
                    .iter()
                    .filter(|path| !reviewed.contains(path.as_str()))
                    .cloned(),
            );
        }
        if report.has_test {
            report.untested.extend(
                report
                    .written
                    .iter()
                    .filter(|path| !tested.contains(path.as_str()))
                    .cloned(),
            );
        }
        report
    }
}

impl Step {
    fn reference(&self) -> ReceiptRef {
        ReceiptRef {
            step_id: self.proposal.id.clone(),
            attempt: self.attempt,
        }
    }
}
