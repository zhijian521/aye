use super::*;
use crate::{
    agent::provider::{ChatStorage, ChatTarget},
    dpapi::dpapi,
};
use serde_json::{json, Value};
use tauri::Manager;

pub mod client;
#[cfg(test)]
pub(in crate::agent) mod tests;
mod transport;

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Skill,
    Mcp,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Grant {
    pub(in crate::agent) kind: Kind,
    revision: String,
    #[serde(default)]
    additional: Vec<String>,
    provider_id: String,
    base_url: String,
    version: u32,
}

#[derive(Deserialize, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Definition {
    pub(in crate::agent) name: String,
    pub(in crate::agent) description: String,
    pub(in crate::agent) input_schema: Value,
}

#[derive(Deserialize, Serialize, Clone, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Extension {
    Skill { name: String, instructions: String },
    Mcp { url: String, tool: Definition },
}

#[derive(Serialize)]
pub struct Entry {
    revision: String,
    enabled: bool,
    #[serde(flatten)]
    item: Extension,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Action {
    List,
    Discover {
        url: String,
    },
    Save {
        revision: Option<String>,
        item: Extension,
    },
    Toggle {
        revision: String,
        enabled: bool,
    },
    Remove {
        revision: String,
    },
}

impl Extension {
    fn kind(&self) -> Kind {
        match self {
            Self::Skill { .. } => Kind::Skill,
            Self::Mcp { .. } => Kind::Mcp,
        }
    }
    fn validate(&self) -> Result<()> {
        match self {
            Self::Skill { name, instructions }
                if !name.trim().is_empty()
                    && name.encode_utf16().count() <= 64
                    && !name.contains(char::is_control)
                    && !instructions.trim().is_empty()
                    && instructions.encode_utf16().count() <= 16000
                    && !instructions.contains('\0') =>
            {
                Ok(())
            }
            Self::Mcp { url, tool } if tool.valid() => transport::endpoint(url).map(|_| ()),
            _ => Err(Error::Stale),
        }
    }
}

impl Definition {
    fn valid(&self) -> bool {
        (1..=96).contains(&self.name.len())
            && self
                .name
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"_-.".contains(&c))
            && self.description.len() <= 4096
            && self.input_schema["type"] == "object"
            && self.input_schema.to_string().len() <= 16384
    }
}

fn context(owner: &str, id: &str) -> String {
    json!(["aye-extension", owner, id]).to_string()
}

fn load(db: &Connection, owner: &str, id: &str) -> Result<Entry> {
    let (enabled, bytes): (bool, Vec<u8>) = db
        .query_row(
            "SELECT enabled,body FROM agent_extensions WHERE owner=?1 AND revision=?2",
            params![owner, id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .ok_or(Error::Stale)?;
    let plain = dpapi(&bytes, &context(owner, id), false).ok_or(Error::Storage)?;
    let item: Extension = serde_json::from_slice(&plain).map_err(|_| Error::Storage)?;
    item.validate()?;
    Ok(Entry {
        revision: id.into(),
        enabled,
        item,
    })
}

fn change(db: &Connection, owner: &str, action: Action) -> Result<Vec<Entry>> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS agent_extensions (
        owner TEXT NOT NULL, revision TEXT NOT NULL, enabled INTEGER NOT NULL,
        body BLOB NOT NULL, PRIMARY KEY(owner,revision))",
    )?;
    let save = |item: Extension, old: Option<String>, enabled: bool| -> Result<()> {
        item.validate()?;
        if let Some(id) = old {
            if db.execute(
                "DELETE FROM agent_extensions WHERE owner=?1 AND revision=?2",
                params![owner, id],
            )? != 1
            {
                return Err(Error::Stale);
            }
        } else if db.query_row(
            "SELECT COUNT(*) FROM agent_extensions WHERE owner=?1",
            [owner],
            |row| row.get::<_, u32>(0),
        )? >= 64
        {
            return Err(Error::Busy);
        }
        let revision = Uuid::new_v4().to_string();
        let data = serde_json::to_vec(&item).map_err(|_| Error::Storage)?;
        let body = dpapi(&data, &context(owner, &revision), true).ok_or(Error::Storage)?;
        db.execute(
            "INSERT INTO agent_extensions(owner,revision,enabled,body) VALUES(?1,?2,?3,?4)",
            params![owner, revision, enabled, body],
        )?;
        Ok(())
    };
    match action {
        Action::List => (),
        Action::Save { revision, item } => {
            let enabled = if let Some(id) = &revision {
                load(db, owner, id)?.enabled
            } else {
                true
            };
            save(item, revision, enabled)?;
        }
        Action::Toggle { revision, enabled } => {
            save(load(db, owner, &revision)?.item, Some(revision), enabled)?
        }
        Action::Remove { revision } => {
            if db.execute(
                "DELETE FROM agent_extensions WHERE owner=?1 AND revision=?2",
                params![owner, revision],
            )? != 1
            {
                return Err(Error::Stale);
            }
        }
        Action::Discover { .. } => return Err(Error::Stale),
    }
    let mut stmt =
        db.prepare("SELECT revision FROM agent_extensions WHERE owner=?1 ORDER BY rowid DESC")?;
    let ids = stmt.query_map([owner], |row| row.get::<_, String>(0))?;
    ids.map(|id| load(db, owner, &id?)).collect()
}

impl Grant {
    pub(in crate::agent) fn resolve(
        &self,
        target: &ChatTarget,
        external: bool,
    ) -> Result<Extension> {
        let mut db = open(&target.storage.db)?;
        let tx = db.transaction()?;
        self.read(&tx, target, external)
    }

    pub(super) fn read(
        &self,
        tx: &Connection,
        target: &ChatTarget,
        external: bool,
    ) -> Result<Extension> {
        let binding = &target.binding;
        if self.provider_id != binding.provider_id
            || self.base_url != binding.profile.base_url
            || (self.kind == Kind::Mcp && !external)
        {
            return Err(Error::Stale);
        }
        self.lookup(
            tx,
            &target.storage,
            binding.revision,
            &binding.profile.credential_id,
        )
    }

    fn current(&self, storage: &ChatStorage, revision: u32, credential: &str) -> Result<Extension> {
        let mut db = open(&storage.db)?;
        let tx = db.transaction()?;
        self.lookup(&tx, storage, revision, credential)
    }

    fn lookup(
        &self,
        tx: &Connection,
        storage: &ChatStorage,
        revision: u32,
        credential: &str,
    ) -> Result<Extension> {
        let active: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM providers WHERE owner=?1 AND id=?2 AND base_url=?3
             AND version=?4 AND revision=?5 AND credential_id=?6 AND enabled=1 AND is_default=1)",
            params![
                storage.owner,
                self.provider_id,
                self.base_url,
                self.version,
                revision,
                credential
            ],
            |r| r.get(0),
        )?;
        if !active {
            return Err(Error::Stale);
        }
        let entry = load(tx, &storage.owner, &self.revision)?;
        if !entry.enabled || entry.item.kind() != self.kind {
            return Err(Error::Stale);
        }
        if self.additional.is_empty() {
            return Ok(entry.item);
        }
        let Extension::Skill {
            name,
            mut instructions,
        } = entry.item
        else {
            return Err(Error::Stale);
        };
        if self.additional.len() > 3 {
            return Err(Error::Stale);
        }
        let mut seen = std::collections::HashSet::from([&self.revision]);
        for id in &self.additional {
            if !seen.insert(id) {
                return Err(Error::Stale);
            }
            let next = load(tx, &storage.owner, id)?;
            let Extension::Skill {
                name: label,
                instructions: body,
            } = next.item
            else {
                return Err(Error::Stale);
            };
            if !next.enabled {
                return Err(Error::Stale);
            }
            instructions.push_str(&format!("\n\n## {label}\n{body}"));
        }
        let combined = Extension::Skill { name, instructions };
        combined.validate()?;
        Ok(combined)
    }

    pub(in crate::agent) async fn call(
        &self,
        storage: &ChatStorage,
        revision: u32,
        credential: &str,
        args: &Value,
        valid: impl Fn() -> bool + Sync,
    ) -> Result<Value> {
        let Extension::Mcp { url, tool } = self.current(storage, revision, credential)? else {
            return Err(Error::Stale);
        };
        let check = || valid() && self.current(storage, revision, credential).is_ok();
        if !valid() {
            return Err(Error::Stale);
        }
        let result = transport::call(&url, &tool, args, &check).await?;
        if !check() {
            return Err(Error::Stale);
        }
        Ok(result)
    }
}

#[tauri::command]
pub async fn agent_extensions(
    app: AppHandle,
    client: State<'_, AccountHttp>,
    account: Option<Account>,
    action: Action,
) -> Result<Vec<Entry>> {
    let scope = Scope::new(&app, account, &client)?;
    if let Action::Discover { url } = action {
        let tools = transport::discover(&url).await?;
        scope.check(&client)?;
        return Ok(tools
            .into_iter()
            .map(|tool| Entry {
                revision: String::new(),
                enabled: false,
                item: Extension::Mcp {
                    url: url.clone(),
                    tool,
                },
            })
            .collect());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut db = scope.db()?;
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let result = change(&tx, &scope.storage.owner, action)?;
        scope.while_current(&app.state::<AccountHttp>(), || tx.commit())??;
        Ok(result)
    })
    .await
    .map_err(|_| Error::Storage)?
}
