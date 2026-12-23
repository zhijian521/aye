use super::*;

use std::collections::{HashMap, HashSet};

fn entries(value: &Value) -> Result<&[Value]> {
    let items = value.as_array().ok_or(Error::Invalid)?;
    let mut ids = HashSet::new();
    for item in items {
        let id = text(&item["id"])?;
        if !crate::earnings::valid_id(id) || !ids.insert(id) {
            return Err(Error::Invalid);
        }
    }
    Ok(items)
}

fn title(item: &Value, limit: usize) -> Result<()> {
    let value = text(&item["title"])?;
    if value.trim().is_empty() || value.encode_utf16().count() > limit {
        return Err(Error::Invalid);
    }
    Ok(())
}

fn validate_habits(data: &Value) -> Result<()> {
    number(&data["version"])?;
    for item in entries(&data["habits"])? {
        title(item, 80)?;
        let maximum = match item["unit"].as_str() {
            Some("minutes") => 1440,
            Some("times") => 1,
            _ => return Err(Error::Invalid),
        };
        if !matches!(item["period"].as_str(), Some("day" | "week" | "month"))
            || !item["paused"].is_boolean()
            || !(1..=9999).contains(&number(&item["target"])?)
        {
            return Err(Error::Invalid);
        }
        for record in entries(&item["records"])? {
            if !crate::earnings::valid_day(text(&record["date"])?)
                || !(1..=maximum).contains(&number(&record["amount"])?)
            {
                return Err(Error::Invalid);
            }
        }
    }
    Ok(())
}

fn validate_link(item: &Value) -> Result<()> {
    title(item, 160)?;
    let url = text(&item["url"])?;
    if url.encode_utf16().count() > 2048
        || !crate::project_todos::task_link(url).is_some_and(|value| value.as_str().len() <= 2048)
    {
        return Err(Error::Invalid);
    }
    if let Some(path) = item.get("folderPath") {
        if !path
            .as_array()
            .is_some_and(|parts| parts.iter().all(Value::is_string))
        {
            return Err(Error::Invalid);
        }
    }
    Ok(())
}

fn validate_bookmarks(data: &Value) -> Result<()> {
    for item in entries(&data["bookmarks"])? {
        validate_link(item)?;
    }
    for list in [Some(&data["pending"]), data.get("conflicts")]
        .into_iter()
        .flatten()
    {
        for change in list.as_array().ok_or(Error::Invalid)? {
            match change["type"].as_str() {
                Some("add") => {
                    if !crate::earnings::valid_id(text(&change["bookmark"]["id"])?) {
                        return Err(Error::Invalid);
                    }
                    validate_link(&change["bookmark"])?;
                }
                Some("edit" | "move" | "remove") => {
                    if !crate::earnings::valid_id(text(&change["id"])?) {
                        return Err(Error::Invalid);
                    }
                    if change["type"] == "edit" {
                        validate_link(change)?;
                    }
                }
                _ => return Err(Error::Invalid),
            }
        }
    }
    Ok(())
}

fn validate_notes(data: &Value) -> Result<()> {
    let library = &data["library"];
    number(&library["generation"])?;
    let bodies = data["bodies"].as_object().ok_or(Error::Invalid)?;
    let nodes = entries(&library["entries"])?;
    if nodes.len() > 240 {
        return Err(Error::Invalid);
    }
    let mut folders = HashMap::new();
    let mut verified = HashSet::new();
    for entry in nodes {
        title(entry, 80)?;
        let id = text(&entry["id"])?;
        if Uuid::parse_str(id).is_err()
            || !entry
                .get("parentId")
                .is_some_and(|v| v.is_null() || v.is_string())
            || entry
                .get("rank")
                .is_some_and(|v| !matches!(v.as_u64(), Some(0..=239)))
            || entry.get("favorite").is_some_and(|v| !v.is_boolean())
            || number(&entry["updatedAt"])? > 8_640_000_000_000_000
            || !entry["deletedAt"].is_null() && number(&entry["deletedAt"])? > 8_640_000_000_000_000
        {
            return Err(Error::Invalid);
        }
        match entry["kind"].as_str() {
            Some("folder") if entry.get("hash") == Some(&Value::Null) => {
                folders.insert(id, entry["parentId"].as_str());
            }
            Some("document") => {
                let hash = text(&entry["hash"])?;
                if verified.insert(hash) {
                    let body = text(bodies.get(hash).ok_or(Error::Invalid)?)?;
                    if body.len() > 96 * 1024
                        || format!("{:x}", Sha256::digest(body.as_bytes())) != hash
                    {
                        return Err(Error::Invalid);
                    }
                }
            }
            _ => return Err(Error::Invalid),
        }
    }
    // Both missing parents and cycles must fail before the UI walks the restored tree.
    for entry in nodes {
        let mut parent = entry["parentId"].as_str();
        let mut depth = 0;
        while let Some(id) = parent {
            depth += 1;
            if depth > 12 {
                return Err(Error::Invalid);
            }
            parent = *folders.get(id).ok_or(Error::Invalid)?;
        }
    }
    for draft in data["drafts"].as_array().ok_or(Error::Invalid)? {
        for field in ["id", "documentId", "markdown", "title", "baseHash"] {
            text(&draft[field])?;
        }
        number(&draft["updatedAt"])?;
    }
    Ok(())
}

pub(super) fn validate(kind: &str, data: &Value) -> Result<()> {
    if !data.is_object() {
        return Err(Error::Invalid);
    }
    match kind {
        "habits" => validate_habits(data),
        "bookmarks" => validate_bookmarks(data),
        "notes" => validate_notes(data),
        "alarms"
            if data.as_object().unwrap().iter().all(|(key, v)| {
                matches!(key.as_str(), "alarms" | "voice" | "reminders") && v.is_string()
            }) =>
        {
            Ok(())
        }
        _ => Err(Error::Invalid),
    }
}

pub(super) fn run(db: &Connection, space: &str, req: &Value) -> Result<Value> {
    let kind = text(&req["kind"])?;
    if !matches!(kind, "habits" | "bookmarks" | "notes" | "alarms") {
        return Err(Error::Invalid);
    }
    // Assistant settings belong to the device, including across sign-in and sign-out.
    let space = if kind == "alarms" { "guest" } else { space };
    if req["op"] == "readObject" {
        let row: Option<(i64, String)> = db
            .query_row(
                "SELECT version,data FROM objects WHERE space=? AND kind=?",
                params![space, kind],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        return match row {
            Some((version, data)) => Ok(json!({"version":version,"data":decode(&data)?})),
            None => Ok(Value::Null),
        };
    }
    let version = number(&req["version"])?;
    let data = &req["data"];
    validate(kind, data)?;
    if version == 0 {
        db.execute(
            "INSERT INTO objects VALUES(?,?,1,?)",
            params![space, kind, data.to_string()],
        )?;
    } else if db.execute(
        "UPDATE objects SET data=?,version=version+1 WHERE space=? AND kind=? AND version=?",
        params![data.to_string(), space, kind, version],
    )? != 1
    {
        return Err(Error::Conflict);
    }
    Ok(json!(version + 1))
}
