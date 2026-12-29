use super::*;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Library {
    teams: Vec<Team>,
}

#[derive(Clone, Deserialize, Serialize, Debug)]
#[serde(deny_unknown_fields)]
pub(crate) struct Team {
    pub id: Uuid,
    pub name: String,
    #[serde(default = "enabled")]
    pub enabled: bool,
    pub members: Vec<Member>,
}

fn enabled() -> bool {
    true
}

#[derive(Clone, Deserialize, Serialize, Debug)]
#[serde(deny_unknown_fields)]
pub(crate) struct Member {
    pub id: Uuid,
    pub name: String,
    pub role: Role,
    pub model: String,
    pub instructions: String,
}

#[derive(Clone, Deserialize, Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Role {
    Lead,
    Developer,
    Reviewer,
    Tester,
}

fn library(raw: &str) -> Result<Library> {
    serde_json::from_str(raw).map_err(|_| Error::Invalid)
}

pub(super) fn record_revocations(
    db: &Connection,
    space: &str,
    version: i64,
    data: &Value,
) -> Result<()> {
    let raw: String = db
        .query_row(
            "SELECT data FROM objects WHERE space=?1 AND kind='agentTeams' AND version=?2",
            params![space, version],
            |row| row.get(0),
        )
        .optional()?
        .ok_or(Error::Conflict)?;
    let next = Library::deserialize(data).map_err(|_| Error::Invalid)?;
    for team in library(&raw)?.teams {
        if team.enabled
            && !next
                .teams
                .iter()
                .any(|item| item.id == team.id && item.enabled)
        {
            db.execute(
                "INSERT INTO agent_team_revocations VALUES (?1,?2,?3)
                 ON CONFLICT(space,team) DO UPDATE SET version=excluded.version",
                params![space, team.id.to_string(), version + 1],
            )?;
        }
    }
    Ok(())
}

#[cfg(windows)]
pub(crate) fn read_workspace(db: &Connection, owner: &str) -> Result<(String, String)> {
    let (space, lease, actual_owner): (String, String, Option<String>) = db.query_row(
        "SELECT s.id,c.lease,s.owner FROM context c JOIN spaces s ON s.id=c.current_id",
        [],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )?;
    if lease.is_empty() || actual_owner.as_deref().unwrap_or("guest") != owner {
        return Err(Error::Changed);
    }
    Ok((space, lease))
}

#[cfg(windows)]
pub(crate) fn read_team(
    db: &Connection,
    space: &str,
    id: Uuid,
) -> Result<(u64, Option<Team>, u64)> {
    let data: Option<(u64, String)> = db
        .query_row(
            "SELECT version,data FROM objects WHERE space=?1 AND kind='agentTeams'",
            [space],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    let revoked: u64 = db
        .query_row(
            "SELECT version FROM agent_team_revocations WHERE space=?1 AND team=?2",
            params![space, id.to_string()],
            |row| row.get(0),
        )
        .optional()?
        .unwrap_or_default();
    let Some((version, raw)) = data else {
        return Ok((0, None, revoked));
    };
    let team = library(&raw)?.teams.into_iter().find(|team| team.id == id);
    Ok((version, team, revoked))
}

fn label(value: &str, limit: usize, optional: bool) -> bool {
    (optional || !value.is_empty())
        && value.trim() == value
        && value.encode_utf16().count() <= limit
        && !value.contains(char::is_control)
}

pub(super) fn validate(data: &Value) -> Result<()> {
    let library: Library = Library::deserialize(data).map_err(|_| Error::Invalid)?;
    let mut ids = HashSet::new();
    if library.teams.len() > 24 {
        return Err(Error::Invalid);
    }
    for team in library.teams {
        let mut members = HashSet::new();
        if !ids.insert(team.id)
            || !label(&team.name, 64, false)
            || !(1..=12).contains(&team.members.len())
            || team
                .members
                .iter()
                .filter(|member| matches!(member.role, Role::Lead))
                .count()
                != 1
        {
            return Err(Error::Invalid);
        }
        for member in team.members {
            if !members.insert(member.id)
                || !label(&member.name, 48, false)
                || !label(&member.model, 160, true)
                || member.instructions.encode_utf16().count() > 1600
                || member
                    .instructions
                    .chars()
                    .any(|c| c.is_control() && !matches!(c, '\n' | '\t' | '\r'))
            {
                return Err(Error::Invalid);
            }
        }
    }
    Ok(())
}
