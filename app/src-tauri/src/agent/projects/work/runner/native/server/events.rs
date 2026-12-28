use super::*;
use crate::agent::opencode::server::{Outcome, PermissionRequest, TokenUsage};
use std::collections::{HashMap, HashSet};

const EVENT_LIMIT: usize = 32768;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Effect {
    Ignore,
    Update,
    Refresh,
}

#[derive(Default)]
pub(super) struct Receipt {
    pub scoped_tools: Option<&'static [&'static str]>,
    pub items: Vec<NativeItem>,
    pub omitted: usize,
    pub usage: Option<TokenUsage>,
    pub pending: HashSet<String>,
    pub active: bool,
    pub outcome: Option<Outcome>,
    pub compacting: bool,
    pub compactions: usize,
    pub compaction_failed: bool,
    pub unverified: bool,
    pub last_input: Option<u64>,
    seen: HashSet<String>,
    snapshot_messages: HashSet<String>,
    completed_text: HashSet<String>,
    tools: HashMap<String, String>,
    snapshot_tools: HashSet<String>,
}

fn id(value: &Value) -> Result<&str> {
    value
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= 150)
        .ok_or(Failure::Engine)
}

fn text_id(message: &str, ordinal: u64) -> String {
    format!("{message}:{ordinal}")
}

fn tool_kind(name: &str) -> Option<&'static str> {
    match name {
        "read" => Some("read"),
        "glob" | "grep" | "list" => Some("search"),
        "write" | "edit" | "apply_patch" => Some("edit"),
        "shell" => Some("execute"),
        _ => None,
    }
}

impl Receipt {
    fn text(&mut self, message: &str, ordinal: u64, text: &str, final_text: bool) {
        let key = text_id(message, ordinal);
        if final_text {
            self.completed_text.insert(key.clone());
            if let Some(item) = self.items.iter_mut().find(|item| item.id == key) {
                item.output.clear();
                item.streamed_chars = 0;
            }
        } else if self.completed_text.contains(&key) || self.snapshot_messages.contains(message) {
            // After a reconnect, a partial snapshot has no delta cursor. Wait for the
            // authoritative text end instead of guessing how much of a delta it contains.
            return;
        }
        observe(
            &mut self.items,
            &mut self.omitted,
            &json!({
                "sessionUpdate":"agent_message_chunk", "messageId":key, "content":{"text":text}
            }),
        );
        if final_text {
            if let Some(item) = self.items.iter_mut().find(|item| item.id == key) {
                item.status = "completed".into();
            }
        }
    }

    fn tool(&mut self, key: &str, name: &str, status: &str, state: &Value) {
        if let Some(names) = self.scoped_tools {
            // Scoped tool activity and failures are already recorded by Aye's MCP host.
            if !name
                .strip_prefix("aye_")
                .is_some_and(|name| names.contains(&name))
                || !matches!(status, "streaming" | "running" | "completed" | "error")
            {
                self.unverified = true;
            }
            return;
        }
        let Some(kind) = tool_kind(name) else {
            self.unverified = true;
            return;
        };
        let metadata = &state["metadata"];
        let exit = metadata["exit"].as_i64();
        let status = match status {
            "streaming" | "running" => "in_progress",
            "completed" if kind != "execute" || exit.is_some() => "completed",
            "error" => "failed",
            _ => {
                self.unverified = true;
                "failed"
            }
        };
        let title = state["input"]["path"].as_str().unwrap_or(name);
        let output = state["content"].as_array().and_then(|parts| {
            parts
                .iter()
                .find(|p| p["type"] == "text")?
                .get("text")?
                .as_str()
        });
        observe(
            &mut self.items,
            &mut self.omitted,
            &json!({
                "kind":kind, "toolCallId":key, "title":title, "status":status,
                "locations":[{"path":title}], "rawInput":{
                    "command":state["input"]["command"], "pattern":state["input"]["pattern"]
                }, "rawOutput":{"output":output, "metadata":{
                    "exit":exit, "diff":metadata["diff"], "truncated":metadata["truncated"]
                }}
            }),
        );
    }

    pub fn apply(&mut self, session: &str, event: &Value) -> Result<Effect> {
        let data = &event["data"];
        if data["sessionID"] != session {
            return Ok(Effect::Ignore);
        }
        let event_id = id(&event["id"])?;
        if self.seen.contains(event_id) {
            return Ok(Effect::Ignore);
        }
        if self.seen.len() >= EVENT_LIMIT {
            return Err(Failure::Budget);
        }
        self.seen.insert(event_id.to_owned());
        match event["type"].as_str().ok_or(Failure::Engine)? {
            "session.text.delta" | "session.text.ended" => {
                let message = id(&data["assistantMessageID"])?;
                let ordinal = data["ordinal"].as_u64().ok_or(Failure::Engine)?;
                let ended = event["type"] == "session.text.ended";
                let key = if ended { "text" } else { "delta" };
                self.text(
                    message,
                    ordinal,
                    data[key].as_str().ok_or(Failure::Engine)?,
                    ended,
                );
            }
            "session.tool.input.started" => {
                let key = id(&data["id"])?;
                let name = id(&data["name"])?;
                if self.snapshot_tools.contains(key) {
                    return Ok(Effect::Refresh);
                }
                self.tools.insert(key.into(), name.into());
                self.tool(key, name, "streaming", &Value::Null);
            }
            "session.tool.success" | "session.tool.failed" => return Ok(Effect::Refresh),
            "session.tool.called" => {
                let key = id(&data["id"])?;
                if self.snapshot_tools.contains(key) {
                    return Ok(Effect::Refresh);
                }
                let Some(name) = self.tools.get(key).cloned() else {
                    return Ok(Effect::Refresh);
                };
                let mut value = json!({"input":data["input"],"content":data["content"],"metadata":data["metadata"]});
                if value["input"].is_null() {
                    let title = self
                        .items
                        .iter()
                        .find(|i| i.id == key)
                        .map(|item| item.title.as_str());
                    value["input"] = json!({"command":title,"path":title});
                }
                self.tool(key, &name, "running", &value);
            }
            "session.usage.updated" => {
                let tokens: TokenUsage =
                    serde_json::from_value(data["tokens"].clone()).map_err(|_| Failure::Engine)?;
                if self.usage.is_some_and(|current| {
                    tokens.input < current.input
                        || tokens.output < current.output
                        || tokens.reasoning < current.reasoning
                }) {
                    return Ok(Effect::Ignore);
                }
                self.usage = Some(tokens);
            }
            "session.compaction.ended" | "session.compaction.failed" => return Ok(Effect::Refresh),
            "session.compaction.started" => return Ok(Effect::Refresh),
            "permission.asked" | "permission.replied" => return Ok(Effect::Refresh),
            "session.execution.started" => return Ok(Effect::Ignore),
            "session.execution.succeeded"
            | "session.execution.failed"
            | "session.execution.interrupted"
            | "session.idle"
            | "session.shell.ended" => return Ok(Effect::Refresh),
            "session.status" => match data["status"]["type"].as_str() {
                Some("busy" | "retry") => return Ok(Effect::Ignore),
                Some("idle") => return Ok(Effect::Refresh),
                _ => self.unverified = true,
            },
            _ => return Ok(Effect::Ignore),
        }
        Ok(Effect::Update)
    }

    pub fn snapshot(
        &mut self,
        messages: &[Value],
        permissions: &[PermissionRequest],
        active: bool,
        outcome: Option<Outcome>,
        usage: Option<TokenUsage>,
    ) -> Result<()> {
        // The newest history page is retrieved in descending order. Replace receipts
        // by stable message/part and tool IDs and keep event deduplication across reconnects.
        self.items.clear();
        self.omitted = 0;
        self.compacting = false;
        self.compactions = 0;
        self.compaction_failed = false;
        self.last_input = None;
        self.snapshot_messages.clear();
        self.completed_text.clear();
        self.tools.clear();
        self.snapshot_tools.clear();
        self.active = active;
        self.outcome = if active { None } else { outcome };
        self.usage = usage;
        self.pending = permissions
            .iter()
            .map(|request| request.id.clone())
            .collect();
        for message in messages.iter().rev() {
            match message["type"].as_str() {
                Some("assistant") => {
                    let key = id(&message["id"])?;
                    self.snapshot_messages.insert(key.into());
                    if let Some(tokens) = message["tokens"]["input"].as_u64() {
                        self.last_input = Some(tokens);
                    }
                    let ended = message["time"]["completed"].is_number();
                    if ended
                        && matches!(
                            message["finish"].as_str(),
                            Some("error" | "unknown" | "content-filter")
                        )
                    {
                        self.unverified = true;
                    }
                    let content = message["content"].as_array().ok_or(Failure::Engine)?;
                    for (ordinal, part) in content.iter().enumerate() {
                        match part["type"].as_str() {
                            Some("text") => {
                                self.text(
                                    key,
                                    ordinal as u64,
                                    part["text"].as_str().ok_or(Failure::Engine)?,
                                    true,
                                );
                                if !ended {
                                    if let Some(item) = self.items.last_mut() {
                                        item.status = "inProgress".into();
                                    }
                                }
                            }
                            Some("tool") => {
                                let id = id(&part["id"])?;
                                let name = self::id(&part["name"])?;
                                self.tools.insert(id.into(), name.into());
                                self.snapshot_tools.insert(id.into());
                                let state = &part["state"];
                                self.tool(
                                    id,
                                    name,
                                    state["status"].as_str().unwrap_or("unknown"),
                                    state,
                                );
                            }
                            Some("reasoning") => {}
                            _ => self.unverified = true,
                        }
                    }
                }
                Some("compaction") => {
                    self.compactions += 1;
                    match message["status"].as_str() {
                        Some("running") => self.compacting = true,
                        Some("failed") => self.compaction_failed = true,
                        Some("completed") => {}
                        _ => self.unverified = true,
                    }
                }
                Some(
                    "idle" | "user" | "system" | "synthetic" | "skill" | "location-switched"
                    | "model-switched" | "agent-switched",
                ) => {}
                _ => self.unverified = true,
            }
        }
        Ok(())
    }

    pub fn text_reply(&self) -> String {
        self.items
            .iter()
            .filter(|item| item.kind == "agentMessage" && !item.output.trim().is_empty())
            .map(|item| item.output.as_str())
            .collect::<Vec<_>>()
            .join("\n\n")
    }

    pub fn finish(&self) -> Result<Vec<String>> {
        if !self.active && self.pending.is_empty() && self.outcome == Some(Outcome::Interrupted) {
            return Err(Failure::Interrupted);
        }
        if self.active
            || !self.pending.is_empty()
            || self.outcome != Some(Outcome::Succeeded)
            || self.compacting
            || self.compaction_failed
            || self.unverified
            || self.items.iter().any(|item| item.status == "inProgress")
        {
            return Err(Failure::Engine);
        }
        let text: Vec<_> = self
            .items
            .iter()
            .filter(|item| item.kind == "agentMessage" && !item.output.trim().is_empty())
            .map(|item| item.output.clone())
            .collect();
        if text.is_empty() {
            return Err(Failure::Engine);
        }
        Ok(text)
    }
}

#[cfg(test)]
mod tests;
