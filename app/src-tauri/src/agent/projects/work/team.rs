use super::*;
use crate::agent::provider::Draft;
use crate::workspace::{read_team, read_workspace, workspace_file, Role, Team};
use rusqlite::OpenFlags;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Selection {
    id: Uuid,
    version: u64,
    lease: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Snapshot {
    team: Team,
    version: u64,
    space: String,
    lease: String,
    budget: Budget,
}

#[derive(Debug, Deserialize, Serialize)]
pub(super) struct View {
    name: String,
    members: Vec<MemberView>,
}

#[derive(Debug, Deserialize, Serialize)]
struct MemberView {
    id: Uuid,
    name: String,
    role: Role,
    model: String,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Budget {
    pub model_requests: usize,
    pub tool_calls: usize,
    pub seconds: u64,
}

impl Snapshot {
    pub(super) fn view(&self) -> View {
        View {
            name: self.team.name.clone(),
            members: self
                .team
                .members
                .iter()
                .map(|member| MemberView {
                    id: member.id,
                    name: member.name.clone(),
                    role: member.role.clone(),
                    model: member.model.clone(),
                })
                .collect(),
        }
    }

    pub(super) fn prepare(scope: &Scope, selection: Selection, draft: &Draft) -> Result<Self> {
        let db = workspace(scope)?;
        let (space, lease) =
            read_workspace(&db, &scope.storage.owner).map_err(|_| Failure::TeamUnavailable)?;
        if selection.lease != lease {
            return Err(Failure::Stale);
        }
        let (version, team, _) =
            read_team(&db, &space, selection.id).map_err(|_| Failure::TeamUnavailable)?;
        if version != selection.version {
            return Err(Failure::Stale);
        }
        let mut team = team
            .filter(|team| team.enabled)
            .ok_or(Failure::TeamRevoked)?;
        for member in &mut team.members {
            if member.model.is_empty() {
                member.model.clone_from(&draft.model);
            }
            if !supports(draft, &member.model) {
                return Err(Failure::TeamUnavailable);
            }
        }
        Ok(Self {
            team,
            version,
            space,
            lease,
            budget: Budget {
                model_requests: 18,
                tool_calls: 24,
                seconds: MAX_PLAN_SECONDS,
            },
        })
    }

    pub(super) fn lead(&self) -> Result<(&str, &str, &str)> {
        let lead = self
            .team
            .members
            .iter()
            .find(|m| m.role == Role::Lead)
            .ok_or(Failure::Storage)?;
        Ok((&lead.name, &lead.model, &lead.instructions))
    }

    pub(super) fn budget(&self) -> Budget {
        self.budget
    }

    pub(super) fn can_assign(&self, id: Uuid) -> bool {
        self.team
            .members
            .iter()
            .any(|member| member.id == id && member.role != Role::Lead)
    }

    pub(super) fn member(&self, id: Uuid) -> Result<(&Role, &str, &str)> {
        self.team
            .members
            .iter()
            .find(|member| member.id == id && member.role != Role::Lead)
            .map(|member| {
                (
                    &member.role,
                    member.model.as_str(),
                    member.instructions.as_str(),
                )
            })
            .ok_or(Failure::InvalidPlan)
    }

    pub(super) fn roster(&self) -> Vec<serde_json::Value> {
        self.team
            .members
            .iter()
            .filter(|member| member.role != Role::Lead)
            .map(|member| serde_json::json!({"id":member.id,"name":member.name,"role":member.role}))
            .collect()
    }

    pub(super) fn models_available(&self, draft: &Draft) -> bool {
        self.team
            .members
            .iter()
            .all(|member| supports(draft, &member.model))
    }

    // Keep the workspace read transaction through a receipt commit. It prevents
    // a team change from committing between the authorization read and the receipt.
    pub(super) fn hold(&self, scope: &Scope, admission: bool) -> Result<Connection> {
        let db = workspace(scope)?;
        let (space, lease) =
            read_workspace(&db, &scope.storage.owner).map_err(|_| Failure::TeamUnavailable)?;
        if space != self.space || lease != self.lease {
            return Err(Failure::TeamUnavailable);
        }
        let (version, team, revoked) =
            read_team(&db, &space, self.team.id).map_err(|_| Failure::TeamUnavailable)?;
        if revoked > self.version || !team.is_some_and(|team| team.enabled) {
            return Err(Failure::TeamRevoked);
        }
        if admission && version != self.version {
            return Err(Failure::Stale);
        }
        Ok(db)
    }
}

fn supports(draft: &Draft, model: &str) -> bool {
    !model.is_empty() && (model == draft.model || draft.models.iter().any(|item| item == model))
}

fn workspace(scope: &Scope) -> Result<Connection> {
    let db = Connection::open_with_flags(
        scope.storage.db.with_file_name(workspace_file()),
        OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .map_err(|_| Failure::TeamUnavailable)?;
    db.busy_timeout(Duration::from_millis(600))?;
    db.execute_batch("BEGIN")?;
    Ok(db)
}

pub(super) fn failure(work: &mut Work, error: Failure) {
    let status = match error {
        Failure::TeamRevoked => Status::Cancelled,
        Failure::TeamUnavailable => Status::Paused,
        Failure::Conflict if work.team.is_some() => Status::Paused,
        Failure::EngineExited | Failure::AppExited | Failure::Interrupted => Status::Interrupted,
        Failure::TimedOut => Status::TimedOut,
        _ => Status::Failed,
    };
    finish(work, status, (status != Status::TimedOut).then_some(error));
}

pub(super) fn route_error(work: &Work, error: Failure) -> Failure {
    if work.team.is_some()
        && matches!(
            error,
            Failure::Stale
                | Failure::ServiceUnavailable
                | Failure::Boundary
                | Failure::FileUnavailable
        )
    {
        Failure::TeamUnavailable
    } else {
        error
    }
}
