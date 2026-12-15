use super::{
    history::{self, Entry},
    Error, Result, Update,
};
use crate::agent::{
    probe,
    provider::{ChatStorage, ChatTarget},
    windows,
};
use serde_json::{json, Value};
use std::{
    fs,
    os::windows::io::OwnedHandle,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, ChildStdout},
    time::timeout,
};
use uuid::Uuid;

const MAX_LINE: u64 = 2 * 1024 * 1024;
const MAX_HISTORY: u64 = 16 * 1024 * 1024;
const MAX_REPLY: usize = 512 * 1024;

#[cfg(test)]
mod tests;

pub(super) struct Engine {
    _job: OwnedHandle,
    process: Child,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
    scratch: Option<tempfile::TempDir>,
    pub directory: Uuid,
    pub thread: String,
    effort: Option<String>,
    next_id: u64,
}

impl Drop for Engine {
    fn drop(&mut self) {
        let _ = self.process.start_kill();
        if let Some(scratch) = self.scratch.take() {
            tauri::async_runtime::spawn(probe::clean_home(scratch));
        }
    }
}

fn config(base_url: &str) -> String {
    // Only the normalized endpoint is variable. The API key is scoped to this
    // process and never written to config.toml, command arguments or RPC.
    let base = json!(base_url);
    format!(
        r#"model_provider = "aye"
web_search = "disabled"
project_doc_max_bytes = 0
[analytics]
enabled = false
[history]
persistence = "none"
[agents]
enabled = false
[features]
plugins = false
apps = false
hooks = false
goals = false
memories = false
unified_exec = false
shell_tool = false
shell_snapshot = false
image_generation = false
view_image = false
sleep_tool = false
skill_mcp_dependency_install = false
skip_host_skill_discovery = true
[model_providers.aye]
name = "Aye"
base_url = {base}
wire_api = "responses"
env_key = "AYE_MODEL_KEY"
stream_max_retries = 0
request_max_retries = 0
"#
    )
}

fn id(value: &Value) -> Result<&str> {
    value
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= 256)
        .ok_or(Error::Protocol)
}

fn check_thread(result: &Value, cwd: &Path, model: &str) -> Result<String> {
    let thread = &result["thread"];
    if result["modelProvider"] != "aye"
        || result["model"] != model
        || thread["modelProvider"] != "aye"
        || thread["ephemeral"] != false
        || result["cwd"] != json!(cwd)
        || thread["cwd"] != json!(cwd)
        || result["sandbox"]["type"] != "readOnly"
        || result["sandbox"]["networkAccess"] != false
        || result["approvalPolicy"] != "never"
        || result["runtimeWorkspaceRoots"] != json!([])
        || result["instructionSources"] != json!([])
    {
        return Err(Error::Isolation);
    }
    Ok(id(&thread["id"])?.to_owned())
}

impl Engine {
    async fn launch(
        selected: Option<PathBuf>,
        storage: &ChatStorage,
        directory: Uuid,
        setup: Option<&ChatTarget>,
    ) -> Result<Self> {
        let home = history::home(storage, directory);
        let work = home.join("empty");
        if setup.is_none() && !work.is_dir() {
            return Err(Error::HistoryMissing);
        }
        let (exe, _lock) = tauri::async_runtime::spawn_blocking(move || match selected {
            Some(path) => windows::verified_file(&path),
            None => windows::discover(),
        })
        .await
        .map_err(|_| Error::Engine)?
        .map_err(|_| Error::Engine)?;
        let scratch = tempfile::Builder::new()
            .prefix("aye-chat-")
            .tempdir()
            .map_err(|_| Error::Engine)?;
        fs::create_dir_all(&work).map_err(|_| Error::Engine)?;
        if fs::read_dir(&work)
            .map_err(|_| Error::Engine)?
            .next()
            .is_some()
        {
            return Err(Error::Isolation);
        }
        let version =
            probe::read_version(probe::isolated_command(&exe, scratch.path()).arg("--version"))
                .await
                .map_err(|_| Error::Engine)?;
        let mut cmd = probe::isolated_command(&exe, scratch.path());
        cmd.current_dir(&work)
            .env("CODEX_HOME", &home)
            .stdin(Stdio::piped())
            .args(["app-server", "--listen", "stdio://"]);
        // Always rebuild the managed config, including for credential-free reads.
        let endpoint = setup.map_or("http://127.0.0.1:1/v1", |target| {
            target.binding.profile.base_url.as_str()
        });
        fs::write(home.join("config.toml"), config(endpoint)).map_err(|_| Error::Engine)?;
        if let Some(target) = setup {
            cmd.env(
                "AYE_MODEL_KEY",
                std::str::from_utf8(&target.key).map_err(|_| Error::Engine)?,
            );
        }
        let (mut process, job) = windows::start_probe(&mut cmd).map_err(|_| Error::Engine)?;
        let mut engine = Self {
            input: process.stdin.take().ok_or(Error::Engine)?,
            output: BufReader::new(process.stdout.take().ok_or(Error::Engine)?),
            process,
            _job: job,
            scratch: Some(scratch),
            directory,
            thread: String::new(),
            effort: setup.and_then(|target| target.binding.profile.effort.clone()),
            next_id: 1,
        };
        let init = engine
            .call(
                "initialize",
                json!({
                    "clientInfo":{"name":"aye", "title":"Aye", "version":env!("CARGO_PKG_VERSION")},
                    "capabilities":{"experimentalApi":true}
                }),
            )
            .await?;
        if init["userAgent"]
            .as_str()
            .and_then(|s| s.split_whitespace().next())
            != Some(format!("aye/{version}").as_str())
        {
            return Err(Error::Engine);
        }
        engine
            .write(json!({"method":"initialized", "params":{}}))
            .await?;
        Ok(engine)
    }

    pub async fn read_history(
        selected: Option<PathBuf>,
        storage: &ChatStorage,
        entry: &Entry,
    ) -> Result<Vec<history::Turn>> {
        let mut engine = Self::launch(selected, storage, entry.directory, None).await?;
        let result = engine
            .call(
                "thread/read",
                json!({"threadId":entry.thread,"includeTurns":true}),
            )
            .await
            .map_err(|err| {
                if err == Error::Protocol {
                    Error::HistoryMissing
                } else {
                    err
                }
            })?;
        history::transcript(&result["thread"], entry)
    }

    pub async fn start(
        selected: Option<PathBuf>,
        target: &ChatTarget,
        existing: Option<&Entry>,
    ) -> Result<Self> {
        let directory = existing.map(|e| e.directory).unwrap_or_else(Uuid::new_v4);
        let work = history::home(&target.storage, directory).join("empty");
        if existing.is_some() && !work.is_dir() {
            return Err(Error::HistoryMissing);
        }
        let mut engine = Self::launch(selected, &target.storage, directory, Some(target)).await?;
        let model = &target.binding.profile.model;
        let mut params = json!({
            "modelProvider":"aye", "model":model,
            "cwd":work, "sandbox":"read-only", "approvalPolicy":"never",
            "baseInstructions":"You are a conversational assistant.",
            "developerInstructions":"Reply in plain text. Do not call tools or access files."
        });
        let result = if let Some(entry) = existing {
            params["threadId"] = json!(entry.thread);
            params["runtimeWorkspaceRoots"] = json!([]);
            params["excludeTurns"] = json!(true);
            engine.call("thread/resume", params).await.map_err(|err| {
                if err == Error::Protocol {
                    Error::HistoryMissing
                } else {
                    err
                }
            })?
        } else {
            params["environments"] = json!([]);
            params["ephemeral"] = json!(false);
            params["allowProviderModelFallback"] = json!(false);
            engine.call("thread/start", params).await?
        };
        engine.thread = check_thread(&result, &work, model)?;
        if existing.is_some_and(|entry| entry.thread != engine.thread) {
            return Err(Error::HistoryMissing);
        }
        let servers = engine
            .call("mcpServerStatus/list", json!({"threadId":engine.thread}))
            .await?;
        if servers["data"] != json!([]) || !servers["nextCursor"].is_null() {
            return Err(Error::Isolation);
        }
        Ok(engine)
    }

    async fn write(&mut self, value: Value) -> Result<()> {
        let mut bytes = serde_json::to_vec(&value).map_err(|_| Error::Protocol)?;
        bytes.push(b'\n');
        self.input
            .write_all(&bytes)
            .await
            .map_err(|_| Error::Disconnected)
    }

    async fn read(&mut self, limit: u64) -> Result<Value> {
        let mut bytes = Vec::new();
        (&mut self.output)
            .take(limit)
            .read_until(b'\n', &mut bytes)
            .await
            .map_err(|_| Error::Disconnected)?;
        if bytes.last() != Some(&b'\n') {
            if bytes.len() as u64 == limit {
                return Err(Error::TooLong);
            }
            return Err(Error::Disconnected);
        }
        let message: Value = serde_json::from_slice(&bytes).map_err(|_| Error::Protocol)?;
        // This mode has no server-initiated requests, approvals or dynamic tools.
        if message.get("method").is_some() && message.get("id").is_some() {
            return Err(Error::Isolation);
        }
        Ok(message)
    }

    async fn call(&mut self, method: &str, params: Value) -> Result<Value> {
        let id = self.next_id;
        self.next_id += 1;
        self.write(json!({"id":id, "method":method, "params":params}))
            .await?;
        let limit = if method == "thread/read" {
            MAX_HISTORY
        } else {
            MAX_LINE
        };
        loop {
            let mut reply = self.read(limit).await?;
            if reply["id"] != id {
                continue;
            }
            if !reply["error"].is_null() {
                return Err(Error::Protocol);
            }
            return reply
                .get_mut("result")
                .map(Value::take)
                .ok_or(Error::Protocol);
        }
    }

    pub async fn begin(&mut self, text: &str) -> Result<String> {
        let reply = self
            .call(
                "turn/start",
                json!({
                    "threadId":self.thread, "environments":[], "effort":self.effort, "input":[{"type":"text","text":text}]
                }),
            )
            .await?;
        Ok(id(&reply["turn"]["id"])?.to_owned())
    }

    pub async fn interrupt(&mut self, turn: &str) -> bool {
        timeout(Duration::from_secs(2), async {
            self.write(json!({"id":self.next_id,"method":"turn/interrupt","params":{"threadId":self.thread,"turnId":turn}})).await?;
            loop {
                let msg = self.read(MAX_LINE).await?;
                if msg["method"] == "turn/completed" && msg["params"]["threadId"] == self.thread && msg["params"]["turn"]["id"] == turn {
                    return Ok::<_, Error>(msg["params"]["turn"]["status"] == "interrupted");
                }
            }
        }).await.is_ok_and(|result| result == Ok(true))
    }

    pub async fn stream(
        &mut self,
        turn: &str,
        mut emit: impl FnMut(Update) -> Result<()>,
    ) -> Result<String> {
        let mut reply = Reply::default();
        loop {
            let message = timeout(Duration::from_secs(90), self.read(MAX_LINE))
                .await
                .map_err(|_| Error::Timeout)??;
            if let Some(text) = reply.apply(&message, &self.thread, turn, &mut emit)? {
                return Ok(text);
            }
        }
    }
}

#[derive(Default)]
struct Reply {
    items: Vec<MessagePart>,
    bytes: usize,
    sequence: u32,
}

struct MessagePart {
    id: String,
    text: String,
    complete: bool,
}

impl Reply {
    fn apply(
        &mut self,
        message: &Value,
        thread: &str,
        turn: &str,
        emit: &mut impl FnMut(Update) -> Result<()>,
    ) -> Result<Option<String>> {
        let params = &message["params"];
        if params["threadId"] != thread
            || (params["turnId"] != turn && params["turn"]["id"] != turn)
        {
            return Ok(None);
        }
        let method = message["method"].as_str().unwrap_or_default();
        let item = &params["item"];
        let (item_id, text, complete) = match method {
            "turn/completed" => {
                let result = &params["turn"];
                match result["status"].as_str() {
                    Some("completed") if self.items.iter().all(|part| part.complete) => {
                        let reply = self
                            .items
                            .iter()
                            .map(|part| part.text.as_str())
                            .collect::<Vec<_>>()
                            .join("\n\n");
                        if reply.trim().is_empty() {
                            return Err(Error::NoText);
                        }
                        return Ok(Some(reply));
                    }
                    Some("interrupted") => return Err(Error::Stopped),
                    _ => return Err(failure(&result["error"]["codexErrorInfo"])),
                }
            }
            "error" if params["willRetry"] != true => {
                return Err(failure(&params["error"]["codexErrorInfo"]))
            }
            "item/agentMessage/delta" => (id(&params["itemId"])?, &params["delta"], false),
            "item/completed" if item["type"] == "agentMessage" => {
                (id(&item["id"])?, &item["text"], true)
            }
            "item/started" | "item/completed" => match item["type"].as_str() {
                Some("agentMessage" | "userMessage" | "reasoning" | "contextCompaction") => {
                    return Ok(None)
                }
                _ => return Err(Error::Isolation),
            },
            _ => return Ok(None),
        };
        let text = text.as_str().ok_or(Error::Protocol)?;
        let index = match self.items.iter().position(|part| part.id == item_id) {
            Some(index) => index,
            None if self.items.len() < 64 => {
                self.items.push(MessagePart {
                    id: item_id.to_owned(),
                    text: String::new(),
                    complete: false,
                });
                self.items.len() - 1
            }
            _ => return Err(Error::TooLong),
        };
        let part = &mut self.items[index];
        if part.complete {
            return Ok(None);
        }
        if complete {
            self.bytes -= part.text.len();
            part.text.clear();
            part.complete = true;
        }
        self.bytes += text.len();
        if self.bytes > MAX_REPLY || self.sequence >= 100_000 {
            return Err(Error::TooLong);
        }
        part.text.push_str(text);
        self.sequence += 1;
        emit(Update {
            sequence: self.sequence,
            index,
            text: text.to_owned(),
            replace: complete,
        })?;
        Ok(None)
    }
}

fn failure(info: &Value) -> Error {
    let status = info
        .as_object()
        .and_then(|obj| obj.values().find_map(|v| v["httpStatusCode"].as_u64()));
    match (info.as_str(), status) {
        (Some("unauthorized"), _) | (_, Some(401 | 403)) => Error::Authentication,
        (Some("usageLimitExceeded"), _) | (_, Some(429)) => Error::RateLimited,
        (Some("contextWindowExceeded"), _) => Error::TooLong,
        _ => Error::Disconnected,
    }
}
