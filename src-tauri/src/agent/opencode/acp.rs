use super::*;
use serde_json::{json, Value};
use std::{os::windows::io::OwnedHandle, process::Stdio};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, ChildStdout},
};

pub(in crate::agent) struct Endpoint {
    pub url: String,
    pub key: String,
    pub window: u32,
}

pub(in crate::agent) struct Session {
    child: Child,
    _job: OwnedHandle,
    input: ChildStdin,
    output: BufReader<tokio::io::Take<ChildStdout>>,
    home: Option<tempfile::TempDir>,
    cwd: PathBuf,
}

fn config(endpoint: Option<&Endpoint>) -> Value {
    let base_url = endpoint
        .map(|e| e.url.as_str())
        .unwrap_or("http://127.0.0.1:1/v1");
    let context = endpoint.map(|e| e.window).unwrap_or(64000);
    json!({
        "autoupdate": false, "share": "disabled", "instructions": [],
        "enabled_providers": ["aye"], "model": "aye/primary", "small_model": "aye/primary",
        "provider": {"aye": {
            "npm": "@ai-sdk/openai", "name": "Aye",
            "options": {"baseURL": base_url, "apiKey": "{env:AYE_MODEL_KEY}"},
            "models": {"primary": {
                "id": "aye-project", "name": "Aye", "reasoning": true,
                "options": {"store": false},
                "variants": {"xhigh": {"reasoningEffort": "xhigh"}},
                "limit": {"context": context, "output": 16000}
            }}
        }},
        "permission": {"*": "deny", "aye_*": "allow"},
        "agent": {"title": {"disable": true}, "summary": {"disable": true}},
        "lsp": false, "formatter": false
    })
}

fn io<T>(_: T) -> EngineError {
    EngineError::Protocol
}

impl Session {
    pub(in crate::agent) async fn start(
        (path, _file): Binary,
        endpoint: Option<&Endpoint>,
    ) -> Result<Self> {
        let home = tempfile::Builder::new()
            .prefix("aye-acp-")
            .tempdir()
            .map_err(io)?;
        let cwd = home.path().join("workspace");
        std::fs::create_dir(&cwd).map_err(io)?;
        let mut cmd = probe::isolated_command(&path, home.path());
        cmd.args(["acp", "--pure", "--cwd"])
            .arg(&cwd)
            .current_dir(&cwd)
            .stdin(Stdio::piped())
            .env("OPENCODE_CONFIG_CONTENT", config(endpoint).to_string())
            .env(
                "AYE_MODEL_KEY",
                endpoint.map(|e| e.key.as_str()).unwrap_or("probe"),
            );
        for key in [
            "HOME",
            "XDG_CONFIG_HOME",
            "XDG_CACHE_HOME",
            "XDG_STATE_HOME",
            "XDG_DATA_HOME",
        ] {
            cmd.env(key, home.path());
        }
        for name in [
            "EXTERNAL_SKILLS",
            "AUTOLOAD_SKILLS",
            "CLAUDE_CODE_SKILLS",
            "CLAUDE_CODE_PROMPT",
            "PROJECT_CONFIG",
            "AUTOCOMPACT",
            "LSP_DOWNLOAD",
            "AUTOUPDATE",
            "MODELS_FETCH",
            "DEFAULT_PLUGINS",
            "CLAUDE_CODE",
        ] {
            cmd.env(format!("OPENCODE_DISABLE_{name}"), "true");
        }
        let (mut child, job) = windows::start_probe(&mut cmd)?;
        let mut session = Self {
            input: child.stdin.take().ok_or(EngineError::LaunchFailed)?,
            output: BufReader::new(
                child
                    .stdout
                    .take()
                    .ok_or(EngineError::LaunchFailed)?
                    .take(8 * 1024 * 1024),
            ),
            child,
            _job: job,
            home: Some(home),
            cwd,
        };
        let reply = session
            .call(
                1,
                "initialize",
                json!({"protocolVersion":1,"clientCapabilities":{},
            "clientInfo":{"name":"aye","version":env!("CARGO_PKG_VERSION")}}),
                |_| Ok(()),
            )
            .await?;
        if reply["protocolVersion"] != 1
            || reply["agentInfo"]["version"] != VERSION
            || reply["agentInfo"]["name"] != "OpenCode"
            || reply["agentCapabilities"]["mcpCapabilities"]["http"] != true
        {
            return Err(EngineError::Incompatible);
        }
        Ok(session)
    }

    async fn call(
        &mut self,
        id: u32,
        method: &str,
        params: Value,
        mut update: impl FnMut(&Value) -> Result<()>,
    ) -> Result<Value> {
        let request = json!({"jsonrpc":"2.0","id":id,"method":method,"params":params});
        self.input
            .write_all(format!("{request}\n").as_bytes())
            .await
            .map_err(io)?;
        loop {
            let mut bytes = vec![];
            if self
                .output
                .read_until(b'\n', &mut bytes)
                .await
                .map_err(io)?
                == 0
            {
                return Err(EngineError::Protocol);
            }
            let mut reply: Value = serde_json::from_slice(&bytes).map_err(io)?;
            if reply["jsonrpc"] != "2.0" || reply.get("error").is_some() {
                return Err(EngineError::Protocol);
            }
            // No ACP file, command or permission callbacks. Aye owns every approval.
            if reply.get("id").is_some() {
                if reply["id"] != id
                    || reply.get("method").is_some()
                    || !reply["result"].is_object()
                {
                    return Err(EngineError::Protocol);
                }
                return Ok(reply["result"].take());
            }
            if reply["method"] == "session/update" {
                update(&reply["params"])?;
            }
        }
    }

    pub(in crate::agent) async fn ask(
        &mut self,
        prompt: &str,
        effort: Option<&str>,
        mcp: Value,
        mut respond: impl FnMut(&str) -> Result<()>,
    ) -> Result<String> {
        let result = self
            .call(
                2,
                "session/new",
                json!({"cwd":self.cwd,"mcpServers":mcp}),
                |_| Ok(()),
            )
            .await?;
        let sid = result["sessionId"].as_str().ok_or(EngineError::Protocol)?;
        self.call(
            3,
            "session/set_config_option",
            json!({"sessionId":sid,"configId":"effort","value":effort.unwrap_or("default")}),
            |_| Ok(()),
        )
        .await?;
        let mut answer = String::new();
        let result = self
            .call(
                4,
                "session/prompt",
                json!({"sessionId":sid,"prompt":[{"type":"text","text":prompt}]}),
                |params| {
                    let update = &params["update"];
                    if params["sessionId"] == sid
                        && update["sessionUpdate"] == "agent_message_chunk"
                        && update["content"]["type"] == "text"
                    {
                        let text = update["content"]["text"]
                            .as_str()
                            .ok_or(EngineError::Protocol)?;
                        if answer.len() + text.len() > 64 * 1024 {
                            return Err(EngineError::Protocol);
                        }
                        answer.push_str(text);
                        respond(&answer)?;
                    }
                    Ok(())
                },
            )
            .await?;
        if result["stopReason"] != "end_turn" || answer.trim().is_empty() {
            return Err(EngineError::Protocol);
        }
        Ok(answer)
    }

    pub(in crate::agent) async fn close(mut self) {
        let _ = self.child.kill().await;
        if let Some(home) = self.home.take() {
            probe::clean_home(home).await;
        }
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.child.start_kill();
        if let Some(home) = self.home.take() {
            tauri::async_runtime::spawn(probe::clean_home(home));
        }
    }
}
