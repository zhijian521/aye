use super::*;
use std::collections::HashMap;

mod member;
mod report;
pub(super) use member::{Assignment, Outcome};

const MAX_STEPS: usize = 12;
const MAX_PATHS: usize = 24;
const MAX_REPLY: usize = 32 * 1024;

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Usage {
    pub model_requests: usize,
    pub tool_calls: usize,
    pub elapsed_ms: u64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PlanInput {
    summary: String,
    steps: Vec<StepInput>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StepInput {
    id: String,
    member_id: Uuid,
    objective: String,
    depends_on: Vec<String>,
    paths: Vec<String>,
    acceptance: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
enum Baseline {
    Present { identity: String, digest: String },
    Absent,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::agent::projects::work) struct ReceiptRef {
    step_id: String,
    attempt: u32,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Receipt {
    summary: String,
    #[serde(default)]
    evidence: Vec<String>,
    #[serde(default)]
    changes: Vec<String>,
    #[serde(default)]
    passed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    check: Option<(Check, CheckResult)>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Step {
    proposal: StepInput,
    baselines: Vec<Baseline>,
    inputs: Vec<ReceiptRef>,
    attempt: u32,
    receipt: Option<Receipt>,
    #[serde(default)]
    history: Vec<(u32, Receipt)>,
    #[serde(default)]
    read_ranges: Vec<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(super) struct Plan {
    usage: Usage,
    steps: Vec<Step>,
    #[serde(default)]
    active: Option<ReceiptRef>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    companion: Option<ReceiptRef>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    writer_batch: Option<WriterBatch>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    integrated_batches: Vec<worktrees::Batch>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    integration: Option<[Receipt; 2]>,
    #[serde(default)]
    rework: Option<(String, ReceiptRef)>,
    #[serde(default)]
    reworks: usize,
    #[serde(default)]
    proposed: Option<Receipt>,
    #[serde(default)]
    write_started: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct WriterBatch {
    keys: [ReceiptRef; 2],
    batch: worktrees::Batch,
}

#[derive(Debug, Deserialize, Serialize)]
pub(super) struct View {
    steps: Vec<StepView>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    worktrees: Vec<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    integrating: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    report: Option<report::Report>,
}

#[derive(Debug, Deserialize, Serialize)]
struct StepView {
    #[serde(flatten)]
    proposal: StepInput,
    #[serde(default)]
    attempt: u32,
    #[serde(default = "queued")]
    status: Status,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    receipts: Vec<(u32, Receipt)>,
}

fn queued() -> Status {
    Status::Queued
}

fn is_false(value: &bool) -> bool {
    !value
}

impl Plan {
    pub(super) fn is_empty(&self) -> bool {
        self.steps.is_empty()
    }

    fn step_views(&self, status: Status) -> Vec<StepView> {
        self.steps
            .iter()
            .map(|step| {
                let current = self
                    .active
                    .iter()
                    .chain(&self.companion)
                    .any(|key| key.step_id == step.proposal.id);
                let mut receipts = step.history.clone();
                if let Some(receipt) = &step.receipt {
                    receipts.push((step.attempt, receipt.clone()));
                }
                StepView {
                    proposal: step.proposal.clone(),
                    attempt: step.attempt,
                    status: if current {
                        status
                    } else if let Some(receipt) = &step.receipt {
                        if receipt.passed {
                            Status::Completed
                        } else {
                            Status::Failed
                        }
                    } else {
                        Status::Queued
                    },
                    receipts,
                }
            })
            .collect()
    }
}

fn text(value: &mut String, max: usize) -> Result<()> {
    *value = value.trim().to_owned();
    if value.is_empty()
        || value.chars().count() > max
        || value
            .chars()
            .any(|c| c.is_control() && !matches!(c, '\n' | '\t' | '\r'))
    {
        return Err(Failure::InvalidPlan);
    }
    Ok(())
}

fn baseline(workspace: &mut files::Workspace, path: &str) -> Result<Baseline> {
    version_handle(workspace, path).map(|(version, _)| version)
}

fn version_handle(
    workspace: &mut files::Workspace,
    path: &str,
) -> Result<(Baseline, Option<files::ProjectFile>)> {
    if let Ok(mut file) = workspace.file(path, false) {
        let digest = if path.to_ascii_lowercase().ends_with(".wasm") {
            files::digest(
                &file
                    .bytes(verify::MAX_MODULE)
                    .map_err(|_| Failure::InvalidPlan)?,
            )
        } else {
            let (text, _) = file.text().map_err(|_| Failure::InvalidPlan)?;
            files::digest(text.as_bytes())
        };
        return Ok((
            Baseline::Present {
                identity: file.identity.clone(),
                digest,
            },
            Some(file),
        ));
    }
    if files::can_create(path) && workspace.vacant(path).is_ok() {
        return Ok((Baseline::Absent, None));
    }
    Err(Failure::InvalidPlan)
}

pub(super) fn validate(
    team: &team::Snapshot,
    reply: &str,
    usage: Usage,
    workspace: &mut files::Workspace,
) -> Result<(String, Plan)> {
    let reply = reply.trim();
    if reply.len() > MAX_REPLY {
        return Err(Failure::InvalidPlan);
    }
    let reply = reply
        .strip_prefix("```json")
        .and_then(|body| body.strip_suffix("```"))
        .unwrap_or(reply);
    let PlanInput {
        mut summary,
        mut steps,
    } = serde_json::from_str(reply).map_err(|_| Failure::InvalidPlan)?;
    text(&mut summary, 2000)?;
    let budget = team.budget();
    if steps.len() > MAX_STEPS
        || usage.model_requests == 0
        || usage.model_requests.saturating_add(steps.len()) > budget.model_requests
        || usage.tool_calls > budget.tool_calls
        || usage.elapsed_ms >= budget.seconds.saturating_mul(1000)
    {
        return Err(Failure::Budget);
    }
    let mut ids = HashSet::new();
    let mut paths = HashMap::new();
    for step in &mut steps {
        if step.id.is_empty()
            || step.id.len() > 24
            || !step
                .id
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'-')
            || !ids.insert(step.id.clone())
            || !team.can_assign(step.member_id)
            || step.acceptance.is_empty()
            || step.acceptance.len() > 4
        {
            return Err(Failure::InvalidPlan);
        }
        text(&mut step.objective, 600)?;
        for condition in &mut step.acceptance {
            text(condition, 300)?;
        }
        if !step.paths.is_empty() {
            step.paths =
                files::paths(std::mem::take(&mut step.paths)).map_err(|_| Failure::InvalidPlan)?;
        }
        for path in &step.paths {
            if !path.split('/').all(files::eligible) {
                return Err(Failure::InvalidPlan);
            }
            let canonical = paths
                .entry(path.to_lowercase())
                .or_insert_with(|| path.clone());
            if canonical != path {
                return Err(Failure::InvalidPlan);
            }
        }
    }
    if paths.len() > MAX_PATHS {
        return Err(Failure::InvalidPlan);
    }
    for step in &steps {
        let mut dependencies = HashSet::new();
        if !step
            .depends_on
            .iter()
            .all(|id| id != &step.id && ids.contains(id) && dependencies.insert(id))
        {
            return Err(Failure::InvalidPlan);
        }
    }
    // The proposal is bounded. Keep the model's order among ready steps, rejecting cycles.
    let mut ordered = Vec::with_capacity(steps.len());
    let mut ready = HashSet::new();
    while !steps.is_empty() {
        let index = steps
            .iter()
            .position(|step| {
                step.depends_on
                    .iter()
                    .all(|dependency| ready.contains(dependency))
            })
            .ok_or(Failure::InvalidPlan)?;
        let step = steps.remove(index);
        ready.insert(step.id.clone());
        ordered.push(step);
    }
    let baselines = paths
        .into_values()
        .map(|path| Ok((path.clone(), baseline(workspace, &path)?)))
        .collect::<Result<HashMap<_, _>>>()?;
    let steps = ordered
        .into_iter()
        .map(|proposal| Step {
            baselines: proposal
                .paths
                .iter()
                .map(|path| baselines[path].clone())
                .collect(),
            proposal,
            inputs: vec![],
            attempt: 0,
            receipt: None,
            history: vec![],
            read_ranges: vec![],
        })
        .collect();
    Ok((
        summary,
        Plan {
            usage,
            steps,
            active: None,
            companion: None,
            writer_batch: None,
            integrated_batches: vec![],
            integration: None,
            rework: None,
            reworks: 0,
            proposed: None,
            write_started: false,
        },
    ))
}
