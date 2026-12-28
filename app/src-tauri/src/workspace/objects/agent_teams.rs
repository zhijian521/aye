use super::*;
use serde::Deserialize;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Library {
    teams: Vec<Team>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Team {
    id: Uuid,
    name: String,
    members: Vec<Member>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Member {
    id: Uuid,
    name: String,
    role: Role,
    model: String,
    instructions: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum Role {
    Lead,
    Developer,
    Reviewer,
    Tester,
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
