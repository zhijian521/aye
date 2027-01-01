use super::*;

use std::collections::{HashMap, HashSet};

pub(super) mod agent_teams;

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

fn valid_activity(value: &Value) -> bool {
    value.as_str().is_some_and(|name| {
        !name.is_empty()
            && name.trim() == name
            && name.encode_utf16().count() <= 20
            && !name.contains(['\n', '\r'])
    })
}

fn valid_hash(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

fn validate_plan(plan: &Value) -> Result<()> {
    let note = text(&plan["noteId"])?;
    let days = plan["weekdays"].as_array().ok_or(Error::Invalid)?;
    let sections = plan["sections"].as_array().ok_or(Error::Invalid)?;
    let mut seen = HashSet::new();
    if !crate::earnings::valid_day(text(&plan["start"])?)
        || !(0..=520).contains(&number(&plan["weeks"])?)
        || !plan["pinned"].is_boolean()
        || !plan["archived"].is_boolean()
        || (!note.is_empty() && !crate::earnings::valid_id(note))
        || days.is_empty()
        || days
            .iter()
            .any(|day| !day.as_u64().is_some_and(|n| n <= 6 && seen.insert(n)))
        || sections.len() != 7
        || sections
            .iter()
            .any(|key| !key.as_str().is_some_and(|s| s.is_empty() || valid_hash(s)))
    {
        return Err(Error::Invalid);
    }
    if let Some(list) = plan.get("activities") {
        let names = list.as_array().ok_or(Error::Invalid)?;
        let mut unique = HashSet::new();
        if names.len() > 12
            || names
                .iter()
                .any(|name| !valid_activity(name) || !unique.insert(name.as_str()))
        {
            return Err(Error::Invalid);
        }
    }
    Ok(())
}

fn validate_habits(data: &Value) -> Result<()> {
    number(&data["version"])?;
    for item in entries(&data["habits"])? {
        title(item, 80)?;
        validate_plan(&item["plan"])?;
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
                || record
                    .get("activity")
                    .is_some_and(|name| !valid_activity(name))
                || record.get("reflection").is_some_and(|text| {
                    !text
                        .as_str()
                        .is_some_and(|s| !s.trim().is_empty() && s.encode_utf16().count() <= 1000)
                })
                || !(1..=maximum).contains(&number(&record["amount"])?)
            {
                return Err(Error::Invalid);
            }
        }
    }
    Ok(())
}

fn record_habit(data: &mut Value, edit: &Value) -> Result<()> {
    let id = text(&edit["id"])?;
    let record = &edit["record"];
    if edit.as_object().is_none_or(|fields| fields.len() != 3)
        || record.as_object().is_none_or(|fields| {
            fields.keys().any(|key| {
                !matches!(
                    key.as_str(),
                    "id" | "date" | "amount" | "activity" | "reflection"
                )
            })
        })
    {
        return Err(Error::Invalid);
    }
    let version = number(&data["version"])?;
    let goal = data["habits"]
        .as_array_mut()
        .and_then(|items| items.iter_mut().find(|item| item["id"] == id))
        .ok_or(Error::Invalid)?;
    if goal["paused"] != false
        || goal["plan"]["archived"] != false
        || record.get("activity").is_some_and(|name| {
            !goal["plan"]["activities"]
                .as_array()
                .is_some_and(|names| names.contains(name))
        })
    {
        return Err(Error::Invalid);
    }
    // The full validation below also checks duplicate IDs, amounts and dates.
    goal["records"]
        .as_array_mut()
        .ok_or(Error::Invalid)?
        .insert(0, record.clone());
    data["version"] = json!(version + 1);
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

fn validate_reminders(data: &Value) -> Result<()> {
    if data
        .as_object()
        .unwrap()
        .keys()
        .any(|k| !matches!(k.as_str(), "rules" | "base" | "sent"))
    {
        return Err(Error::Invalid);
    }
    for key in ["rules", "base", "sent"] {
        if key != "rules" && data.get(key).is_none() {
            continue;
        }
        let items = data[key].as_array().ok_or(Error::Invalid)?;
        if items.len() > 500 {
            return Err(Error::Invalid);
        }
        let mut ids = HashSet::new();
        let mut targets = HashSet::new();
        for r in items {
            let id = text(&r["id"])?;
            if id.is_empty() || id.encode_utf16().count() > 100 || !ids.insert(id) {
                return Err(Error::Invalid);
            }
            if key == "sent" {
                number(&r["at"])?;
                if let Some(at) = r.get("snooze") {
                    number(at)?;
                }
                if let Some(date) = r.get("date") {
                    if !crate::earnings::valid_day(text(date)?) {
                        return Err(Error::Invalid);
                    }
                }
                continue;
            }
            let kind = text(&r["kind"])?;
            let target = text(&r["target"])?;
            let name = text(&r["name"])?;
            let repeat = text(&r["repeat"])?;
            let date = text(&r["date"])?;
            let time = text(&r["time"])?;
            let days = r["weekdays"].as_array().ok_or(Error::Invalid)?;
            let mut used = HashSet::new();
            for day in days {
                let d = number(day)?;
                if !(0..7).contains(&d) || !used.insert(d) {
                    return Err(Error::Invalid);
                }
            }
            let valid_time = time.is_ascii()
                && time.len() == 5
                && time.as_bytes()[2] == b':'
                && time[..2]
                    .bytes()
                    .chain(time[3..].bytes())
                    .all(|b| b.is_ascii_digit())
                && &time[..2] < "24"
                && &time[3..] < "60";
            let linked = kind != "alarm";
            if r.as_object().is_none_or(|o| o.len() != 12)
                || !matches!(kind, "alarm" | "habit" | "task")
                || !matches!(repeat, "daily" | "hourly" | "weekly" | "once")
                || !matches!(text(&r["zone"])?, "local" | "beijing")
                || !valid_time
                || !r["enabled"].is_boolean()
                || !(0..253402300800000).contains(&number(&r["start"])?)
                || !(0..=60).contains(&number(&r["lead"])?)
                || (repeat == "weekly") == days.is_empty()
                || name.encode_utf16().count() > 80
                || target.encode_utf16().count() > 100
                || linked == target.is_empty()
                || (linked
                    && (!name.is_empty()
                        || r["zone"] != "local"
                        || r["lead"] != 0
                        || !targets.insert((kind, target))))
                || (kind == "habit" && repeat != "daily")
                || (kind == "task" && repeat != "once")
                || (if repeat == "once" && !linked {
                    !crate::earnings::valid_day(date)
                } else {
                    !date.is_empty()
                })
            {
                return Err(Error::Invalid);
            }
        }
    }
    Ok(())
}

fn valid_shortcuts(data: &serde_json::Map<String, Value>) -> bool {
    let (Some(revision), Some(pending), Some(ids)) = (
        data.get("revision").and_then(Value::as_u64),
        data.get("pending").and_then(Value::as_bool),
        data.get("ids"),
    ) else {
        return false;
    };
    let valid_fields = data.iter().all(|(key, value)| match key.as_str() {
        "revision" | "pending" | "ids" => true,
        "searchEngine" => matches!(value.as_str(), Some("google" | "bing" | "duckduckgo")),
        "sidebarOpen" => value.is_boolean(),
        _ => false,
    });
    if !valid_fields || revision > u32::MAX.into() {
        return false;
    }
    if ids.is_null() {
        return data.len() > 3 || (revision == 0 && !pending);
    }
    let mut unique = HashSet::new();
    ids.as_array().is_some_and(|ids| {
        (1..=8).contains(&ids.len())
            && ids.iter().all(|id| {
                id.as_str().is_some_and(|id| {
                    id.len() <= 64
                        && id.starts_with(|c: char| c.is_ascii_lowercase())
                        && id
                            .bytes()
                            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
                        && unique.insert(id)
                })
            })
    })
}

pub(super) fn validate(kind: &str, data: &Value) -> Result<()> {
    if !data.is_object() {
        return Err(Error::Invalid);
    }
    match kind {
        "agentTeams" => agent_teams::validate(data),
        "reminders" => validate_reminders(data),
        "habits" => validate_habits(data),
        "bookmarks" => validate_bookmarks(data),
        "notes" => validate_notes(data),
        "shortcuts" if data.as_object().is_some_and(valid_shortcuts) => Ok(()),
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

// Match isEncrypted in note-encryption.ts. The directory only needs a lock marker.
fn encrypted_note(body: &str) -> bool {
    let Some(rest) = body.strip_prefix("aye:encrypted-note:") else {
        return false;
    };
    let mut parts = rest.split(':');
    let version = parts.next().unwrap_or_default();
    !version.is_empty()
        && version.bytes().all(|ch| ch.is_ascii_digit())
        && parts.clone().count() >= 4
        && parts.all(|field| !field.is_empty())
}

fn note_protected(data: &Value, document: &str) -> Result<bool> {
    let entries = data["library"]["entries"]
        .as_array()
        .ok_or(Error::Invalid)?;
    let Some(entry) = entries
        .iter()
        .find(|item| item["id"] == document && item["kind"] == "document")
    else {
        // A draft must still be recoverable after another window removed the document.
        return Ok(false);
    };
    let hash = text(&entry["hash"])?;
    Ok(encrypted_note(text(&data["bodies"][hash])?))
}

// Only the target draft or its document can change. The caller checks the object version
// in the same transaction and validates the resulting library before publishing it.
fn edit_note(data: &mut Value, edit: &Value) -> Result<()> {
    let draft = &edit["draft"];
    let id = text(&draft["id"])?;
    let document = text(&draft["documentId"])?;
    let base = text(&draft["baseHash"])?;
    let markdown = text(&draft["markdown"])?;
    if Uuid::parse_str(id).is_err()
        || Uuid::parse_str(document).is_err()
        || !valid_hash(base)
        || draft.as_object().is_none_or(|fields| fields.len() != 6)
        || (note_protected(data, document)? && !encrypted_note(markdown))
    {
        return Err(Error::Invalid);
    }
    number(&draft["updatedAt"])?;
    text(&draft["title"])?;
    let fields = edit.as_object().ok_or(Error::Invalid)?.len();
    let drafts = data
        .get_mut("drafts")
        .and_then(Value::as_array_mut)
        .ok_or(Error::Invalid)?;
    if drafts
        .iter()
        .any(|d| d["id"] == id && d["documentId"] != document)
    {
        return Err(Error::Invalid);
    }
    match text(&edit["type"])? {
        "draft" if fields == 2 => {
            drafts.retain(|d| d["id"] != id);
            drafts.push(draft.clone());
            return Ok(());
        }
        // A newer snapshot can have the same text but a new base or timestamp.
        "commit" if fields == 4 => drafts.retain(|d| d != draft),
        _ => return Err(Error::Invalid),
    }
    let hash = text(&edit["hash"])?;
    let updated = number(&edit["updatedAt"])?;
    let library = &mut data["library"];
    let generation = number(&library["generation"])?;
    let entries = library["entries"].as_array_mut().ok_or(Error::Invalid)?;
    let index = entries
        .iter()
        .position(|e| e["id"] == document && e["kind"] == "document")
        .ok_or(Error::Invalid)?;
    let mut node = &entries[index];
    for _ in 0..=12 {
        if !node["deletedAt"].is_null() {
            return Err(Error::Invalid);
        }
        if node["parentId"].is_null() {
            break;
        }
        node = entries
            .iter()
            .find(|e| e["id"] == node["parentId"])
            .ok_or(Error::Invalid)?;
    }
    let old = text(&entries[index]["hash"])?.to_owned();
    if old != base && old != hash {
        return Err(Error::Conflict);
    }
    if old != hash {
        entries[index]["hash"] = json!(hash);
        entries[index]["updatedAt"] = json!(updated);
    }
    let shared = entries.iter().any(|entry| entry["hash"] == old);
    library["generation"] = json!(generation + 1);
    let bodies = data["bodies"].as_object_mut().ok_or(Error::Invalid)?;
    if !shared {
        bodies.remove(&old);
    }
    bodies.insert(hash.to_owned(), draft["markdown"].clone());
    Ok(())
}

enum ObjectRead<'a> {
    Full,
    CheckIn(i64),
    Library,
    Bodies(&'a [Value]),
    Protection(&'a [Value]),
    Drafts(Option<&'a str>),
    DraftState(&'a str, &'a str),
    Document(&'a str, &'a str),
}

impl<'a> ObjectRead<'a> {
    fn parse(req: &'a Value) -> Result<Self> {
        if let Some(version) = req.get("knownVersion") {
            if req["kind"] != "habits"
                || req["part"] != "checkIn"
                || ["hashes", "documentId", "draftId"]
                    .iter()
                    .any(|key| req.get(key).is_some())
            {
                return Err(Error::Invalid);
            }
            return Ok(Self::CheckIn(number(version)?));
        }
        if !["part", "hashes", "documentId", "draftId"]
            .iter()
            .any(|key| req.get(key).is_some())
        {
            return Ok(Self::Full);
        }
        if req["kind"] != "notes" {
            return Err(Error::Invalid);
        }
        let document = req.get("documentId").map(text).transpose()?;
        if document.is_some_and(|id| Uuid::parse_str(id).is_err()) {
            return Err(Error::Invalid);
        }
        if let Some(draft) = req.get("draftId") {
            let id = text(draft)?;
            if req["part"] != "draftState"
                || req.get("hashes").is_some()
                || Uuid::parse_str(id).is_err()
            {
                return Err(Error::Invalid);
            }
            return Ok(Self::DraftState(document.ok_or(Error::Invalid)?, id));
        }
        let keys = match req.get("hashes") {
            None => None,
            Some(Value::Array(keys))
                if (1..=240).contains(&keys.len())
                    && keys.iter().all(|key| key.as_str().is_some_and(valid_hash)) =>
            {
                Some(keys.as_slice())
            }
            _ => return Err(Error::Invalid),
        };
        match (text(&req["part"])?, keys, document) {
            ("library", None, None) => Ok(Self::Library),
            ("bodies", Some(keys), None) if keys.len() <= 6 => Ok(Self::Bodies(keys)),
            ("protection", Some(keys), None) => Ok(Self::Protection(keys)),
            ("drafts", None, id) => Ok(Self::Drafts(id)),
            ("document", Some([key]), Some(id)) => Ok(Self::Document(text(key)?, id)),
            _ => Err(Error::Invalid),
        }
    }

    fn read(self, raw: &str) -> Result<Value> {
        match self {
            Self::Full => decode(raw),
            Self::CheckIn(known) => {
                #[derive(serde::Deserialize)]
                struct Revision {
                    version: i64,
                }
                let Revision { version } = serde_json::from_str(raw).map_err(|_| Error::Invalid)?;
                let mut view = json!({"version":version});
                if version != known {
                    view["habits"] = decode(raw)?["habits"].take();
                }
                Ok(view)
            }
            Self::Library => {
                // Serde skips the large bodies and drafts without allocating their strings.
                #[derive(serde::Deserialize)]
                struct Catalog {
                    library: serde_json::Map<String, Value>,
                }
                let catalog: Catalog = serde_json::from_str(raw).map_err(|_| Error::Invalid)?;
                Ok(json!({"library":catalog.library}))
            }
            Self::Drafts(id) => {
                #[derive(serde::Deserialize)]
                struct Drafts {
                    drafts: Vec<Value>,
                }
                let Drafts { mut drafts } =
                    serde_json::from_str(raw).map_err(|_| Error::Invalid)?;
                if let Some(id) = id {
                    drafts.retain(|d| d["documentId"] == id);
                }
                Ok(json!({"drafts":drafts}))
            }
            Self::DraftState(document, id) => {
                let data = decode(raw)?;
                let encrypted = note_protected(&data, document)?;
                let draft = data["drafts"]
                    .as_array()
                    .ok_or(Error::Invalid)?
                    .iter()
                    .find(|d| d["id"] == id && d["documentId"] == document);
                Ok(json!({"encrypted":encrypted,"draft":draft}))
            }
            Self::Protection(keys) => {
                let data = decode(raw)?;
                let bodies = data["bodies"].as_object().ok_or(Error::Invalid)?;
                let mut protected = Vec::new();
                for key in keys {
                    let hash = text(key)?;
                    if encrypted_note(text(bodies.get(hash).ok_or(Error::Invalid)?)?) {
                        protected.push(hash);
                    }
                }
                Ok(json!({"protected":protected}))
            }
            Self::Document(hash, id) => {
                let mut data = decode(raw)?;
                if !data["library"]["entries"]
                    .as_array()
                    .ok_or(Error::Invalid)?
                    .iter()
                    .any(|item| item["id"] == id && item["hash"] == hash)
                {
                    return Err(Error::Changed);
                }
                let mut drafts = data["drafts"].take();
                drafts
                    .as_array_mut()
                    .ok_or(Error::Invalid)?
                    .retain(|d| d["documentId"] == id);
                let body = data["bodies"]
                    .as_object_mut()
                    .ok_or(Error::Invalid)?
                    .remove(hash);
                Ok(json!({"body":body,"drafts":drafts}))
            }
            Self::Bodies(keys) => {
                let mut data = decode(raw)?;
                let bodies = data
                    .get_mut("bodies")
                    .and_then(Value::as_object_mut)
                    .ok_or(Error::Invalid)?;
                bodies.retain(|key, _| keys.iter().any(|v| v == key.as_str()));
                Ok(json!({"bodies":bodies}))
            }
        }
    }
}

pub(super) fn run(db: &Connection, space: &str, req: &Value) -> Result<Value> {
    let kind = text(&req["kind"])?;
    if !matches!(
        kind,
        "habits" | "bookmarks" | "notes" | "reminders" | "alarms" | "shortcuts" | "agentTeams"
    ) {
        return Err(Error::Invalid);
    }
    // Assistant settings belong to the device, including across sign-in and sign-out.
    let space = if kind == "alarms" { "guest" } else { space };
    if req["op"] == "readObject" {
        if req.get("edit").is_some() {
            return Err(Error::Invalid);
        }
        let read = ObjectRead::parse(req)?;
        let row: Option<(i64, String)> = db
            .query_row(
                "SELECT version,data FROM objects WHERE space=? AND kind=?",
                params![space, kind],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((version, raw)) = row else {
            return Ok(Value::Null);
        };
        let mut result = json!({"version":version});
        result["data"] = read.read(&raw)?;
        return Ok(result);
    }
    if !matches!(ObjectRead::parse(req)?, ObjectRead::Full) {
        return Err(Error::Invalid);
    }
    let version = number(&req["version"])?;
    let mut current;
    let data = if let Some(edit) = req.get("edit") {
        if version == 0 || req.get("data").is_some() {
            return Err(Error::Invalid);
        }
        let apply = match (kind, text(&edit["type"])?) {
            ("habits", "record") => record_habit,
            ("notes", "draft" | "commit") => edit_note,
            _ => return Err(Error::Invalid),
        };
        let raw: String = db
            .query_row(
                "SELECT data FROM objects WHERE space=? AND kind=? AND version=?",
                params![space, kind, version],
                |row| row.get(0),
            )
            .optional()?
            .ok_or(Error::Conflict)?;
        current = decode(&raw)?;
        apply(&mut current, edit)?;
        &current
    } else {
        &req["data"]
    };
    validate(kind, data)?;
    if kind == "agentTeams" && version > 0 {
        agent_teams::record_revocations(db, space, version, data)?;
    }
    if version == 0 {
        if db.execute(
            "INSERT INTO objects VALUES(?,?,1,?) ON CONFLICT(space,kind) DO NOTHING",
            params![space, kind, data.to_string()],
        )? != 1
        {
            return Err(Error::Conflict);
        }
    } else if db.execute(
        "UPDATE objects SET data=?,version=version+1 WHERE space=? AND kind=? AND version=?",
        params![data.to_string(), space, kind, version],
    )? != 1
    {
        return Err(Error::Conflict);
    }
    Ok(json!(version + 1))
}
