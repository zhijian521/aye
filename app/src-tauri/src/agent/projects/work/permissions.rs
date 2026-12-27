use super::{
    decide_once, open, AccountHttp, Check, Connection, Decision, Failure, File, Result, Scope,
    Status, Work,
};
use crate::agent::provider::store::Provider;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(super) enum Permission {
    #[default]
    Ask,
    Agent,
    Full,
    Native,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ProjectChoice {
    provider_id: String,
    version: u64,
    pub(super) model: String,
    pub(super) effort: Option<String>,
}

impl ProjectChoice {
    pub(super) fn validate(&self, db: &Connection, owner: &str, provider: &Provider) -> Result<()> {
        let version: u64 = db.query_row(
            "SELECT version FROM providers WHERE owner=?1 AND id=?2",
            rusqlite::params![owner, provider.id],
            |row| row.get(0),
        )?;
        if self.provider_id != provider.id || self.version != version {
            return Err(Failure::Stale);
        }
        if (self.model != provider.draft.model && !provider.draft.models.contains(&self.model))
            || !matches!(
                self.effort.as_deref(),
                None | Some("low" | "medium" | "high" | "xhigh")
            )
        {
            return Err(Failure::InvalidInput);
        }
        Ok(())
    }
}

// Only native code classifies changes. A model reply cannot grant its own approval.
fn automatic(work: &Work) -> bool {
    match (work.permission, work.status) {
        (Permission::Full, Status::AwaitingEdit | Status::AwaitingCheck) => true,
        (Permission::Agent, Status::AwaitingCheck) => matches!(
            work.check,
            Check::Written | Check::Json { .. } | Check::Contains { .. }
        ),
        (Permission::Agent, Status::AwaitingEdit) => {
            let [edit] = work.edits.as_slice() else {
                return false;
            };
            let name = edit.path.to_ascii_lowercase();
            !edit.input_hash.is_empty()
                && (name.ends_with(".txt") || name.ends_with(".md"))
                && !matches!(
                    name.rsplit('/').next(),
                    Some(
                        "agents.md"
                            | "claude.md"
                            | "skill.md"
                            | "gemini.md"
                            | "cmakelists.txt"
                            | "requirements.txt"
                            | "copilot-instructions.md"
                    )
                )
                && !edit.after.trim().is_empty()
                && edit.after.len() + edit.before.len() <= 1024
        }
        _ => false,
    }
}

// Advance only newly issued approvals. Recovery and history reads never replay a write.
pub(super) fn advance(
    scope: &Scope,
    client: &AccountHttp,
    _lock: &File,
    mut work: Work,
) -> Result<Work> {
    while automatic(&work) {
        work = decide_once(
            scope,
            client,
            &mut open(scope)?,
            &work.id,
            work.approval.as_deref(),
            Decision::Allow,
            false,
        )?;
    }
    Ok(work)
}
