use std::{collections::HashMap, path::Path};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::{valid_id, LedgerError, QuickEntry, Result};

#[derive(Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoleLink {
    pub role_id: String,
    pub character_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LinkRequest {
    pub role_id: String,
    pub character_id: String,
    pub revision: u32,
    pub create: bool,
    pub previous: Option<String>,
}

#[derive(Serialize)]
pub struct Profile {
    id: String,
    name: String,
    server: String,
    revision: u32,
    #[serde(rename = "hasGameId")]
    has_game_id: bool,
}

// 仅在需要档案的命令中附加。BEGIN IMMEDIATE 期间档案恢复与关联写入互斥。
pub(super) fn attach(db: &Connection) -> Result<()> {
    let parent = db
        .path()
        .and_then(|p| Path::new(p).parent())
        .ok_or(LedgerError::StorageUnavailable)?;
    let path = parent.join("characters.sqlite3");
    if !path.exists() {
        crate::characters::open(&path).map_err(|_| LedgerError::StorageUnavailable)?;
    }
    db.execute(
        "ATTACH DATABASE ?1 AS roster",
        [path.to_str().ok_or(LedgerError::StorageUnavailable)?],
    )?;
    Ok(())
}

pub(super) fn profiles(db: &Connection) -> Result<Vec<Profile>> {
    let mut stmt = db.prepare(
        "SELECT id, revision, draft ->> 'name', draft ->> 'server', coalesce(length(draft ->> 'gameId'),0)>0
        FROM roster.character_profiles ORDER BY saved_at DESC, id",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(Profile {
            id: row.get(0)?,
            revision: row.get(1)?,
            name: row.get(2)?,
            server: row.get(3)?,
            has_game_id: row.get(4)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub(super) fn list(db: &Connection) -> Result<Vec<RoleLink>> {
    let mut stmt =
        db.prepare("SELECT role_id, character_id FROM point_card_role_links ORDER BY role_id")?;
    let rows = stmt.query_map([], |r| {
        Ok(RoleLink {
            role_id: r.get(0)?,
            character_id: r.get(1)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub(super) fn usage(db: &Connection) -> Result<HashMap<String, i64>> {
    let mut stmt = db.prepare("SELECT role_id, count(*) FROM (
        SELECT role_id FROM point_card_sessions UNION ALL
        SELECT quick_role_id FROM earnings_entries WHERE quick_role_id IS NOT NULL UNION ALL
        SELECT j.value FROM earnings_entries e, json_each(e.split_role_ids) j WHERE e.split_role_ids != '[]'
    ) GROUP BY role_id")?;
    let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn current(db: &Connection, id: &str) -> Result<Option<String>> {
    Ok(db
        .query_row(
            "SELECT character_id FROM point_card_role_links WHERE role_id=?1",
            [id],
            |r| r.get(0),
        )
        .optional()?)
}

pub(super) fn check_role(db: &Connection, role_id: &str) -> Result<()> {
    if let Some(character) = current(db, role_id)? {
        let usable: bool = db.query_row(
            "SELECT EXISTS(SELECT 1 FROM roster.character_profiles WHERE id=?1)",
            [character],
            |r| r.get(0),
        )?;
        if !usable {
            return Err(LedgerError::ProfileUnavailable);
        }
    }
    Ok(())
}

pub(super) fn check_new_roles(
    db: &Connection,
    next: Option<&QuickEntry>,
    old: Option<&QuickEntry>,
) -> Result<()> {
    if let Some(next) = next {
        for id in next.role_id.iter().chain(&next.split_role_ids) {
            if !old.is_some_and(|prev| {
                prev.role_id.as_ref() == Some(id) || prev.split_role_ids.contains(id)
            }) {
                check_role(db, id)?;
            }
        }
    }
    Ok(())
}

fn require_stopped(db: &Connection, role_id: &str) -> Result<()> {
    if db.query_row(
        "SELECT EXISTS(SELECT 1 FROM point_card_sessions WHERE role_id=?1 AND seconds IS NULL)",
        [role_id],
        |r| r.get::<_, bool>(0),
    )? {
        return Err(LedgerError::RoleActive);
    }
    Ok(())
}

pub(super) fn unlink(db: &Connection, role_id: &str, previous: &str) -> Result<()> {
    if !valid_id(role_id) || !valid_id(previous) {
        return Err(LedgerError::InvalidInput);
    }
    let Some(existing) = current(db, role_id)? else {
        return Ok(());
    };
    if existing != previous {
        return Err(LedgerError::LinkConflict);
    }
    require_stopped(db, role_id)?;
    db.execute(
        "DELETE FROM point_card_role_links WHERE role_id=?1 AND character_id=?2",
        [role_id, previous],
    )?;
    Ok(())
}

pub(super) fn link(db: &Connection, request: &LinkRequest) -> Result<()> {
    let LinkRequest {
        role_id,
        character_id,
        revision,
        previous,
        create,
    } = request;
    if !valid_id(role_id) || !valid_id(character_id) || (*create && previous.is_some()) {
        return Err(LedgerError::InvalidInput);
    }
    let existing = current(db, role_id)?;
    if existing.as_ref() == Some(character_id) {
        return Ok(());
    }
    let exists: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM point_card_roles WHERE id=?1)",
        [role_id],
        |r| r.get(0),
    )?;
    if existing != *previous
        || exists == *create
        || db.query_row(
            "SELECT EXISTS(SELECT 1 FROM point_card_role_links WHERE character_id=?1)",
            [character_id],
            |r| r.get::<_, bool>(0),
        )?
    {
        return Err(LedgerError::LinkConflict);
    }
    if existing.is_some() {
        require_stopped(db, role_id)?;
    }
    let target = profiles(db)?
        .into_iter()
        .find(|p| p.id == *character_id && p.revision == *revision)
        .ok_or(LedgerError::ProfileUnavailable)?;
    if *create {
        let label = if target.server.is_empty() {
            target.name
        } else {
            format!("{} · {}", target.name, target.server)
        };
        for n in 1.. {
            let suffix = if n == 1 {
                String::new()
            } else {
                format!(" #{n}")
            };
            let name = label.chars().take(60 - suffix.len()).collect::<String>();
            let alias = format!("{}{suffix}", name.trim_end());
            if db.execute(
                "INSERT INTO point_card_roles(id,name) VALUES(?1,?2) ON CONFLICT(name) DO NOTHING",
                params![role_id, alias],
            )? == 1
            {
                break;
            }
        }
    }
    db.execute(
        "INSERT INTO point_card_role_links(role_id,character_id) VALUES(?1,?2)
        ON CONFLICT(role_id) DO UPDATE SET character_id=excluded.character_id",
        params![role_id, character_id],
    )?;
    Ok(())
}
