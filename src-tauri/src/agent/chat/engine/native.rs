//! Native project sessions use Codex's own operating environment and tools.
//! Never use this entry point for conversation, analysis or host-approved edits.
use super::*;

pub(in crate::agent) fn home(storage: &ChatStorage, directory: Uuid) -> PathBuf {
    storage
        .db
        .with_file_name("agent-native")
        .join(directory.to_string())
}

pub(in crate::agent) struct Session {
    engine: Engine,
    turn: String,
}

impl Session {
    pub async fn open(
        selected: Option<PathBuf>,
        target: &ChatTarget,
        relay: (&str, &str),
        directory: Uuid,
        previous: Option<&str>,
        root: &Path,
    ) -> Result<Self> {
        let mut engine = Engine::launch(
            selected,
            &target.storage,
            directory,
            Some(target),
            Some(relay),
        )
        .await?;
        let model = &target.binding.profile.model;
        // Windows normalizes the extended path prefix in app-server responses.
        let cwd = root.to_str().ok_or(Error::Isolation)?;
        let cwd = cwd.strip_prefix(r"\\?\").unwrap_or(cwd);
        let mut params = json!({
            "model":model,"modelProvider":"aye","cwd":cwd,
            "approvalPolicy":"never","sandbox":"danger-full-access",
            "developerInstructions":"You are running directly in the user's chosen development project. Use your native tools to inspect it, implement requested changes and test them. Preserve existing edits. Do not commit, deploy, push or publish unless explicitly requested. Never output credentials. Respond in the user's language, explain actual changes and tests, and be clear about failures."
        });
        let method = if let Some(thread) = previous {
            params["threadId"] = json!(thread);
            params["excludeTurns"] = json!(true);
            "thread/resume"
        } else {
            params["ephemeral"] = json!(false);
            params["allowProviderModelFallback"] = json!(false);
            "thread/start"
        };
        let result = engine.call(method, params).await?;
        if result["modelProvider"] != "aye"
            || result["model"] != *model
            || result["sandbox"]["type"] != "dangerFullAccess"
            || result["approvalPolicy"] != "never"
            || result["cwd"] != cwd
            || result["thread"]["cwd"] != cwd
            || result["runtimeWorkspaceRoots"] != json!([cwd])
        {
            return Err(Error::Isolation);
        }
        engine.thread = id(&result["thread"]["id"])?.to_owned();
        if previous.is_some_and(|prior| prior != engine.thread) {
            return Err(Error::HistoryMissing);
        }
        Ok(Self {
            engine,
            turn: String::new(),
        })
    }

    pub fn thread(&self) -> &str {
        &self.engine.thread
    }

    pub async fn begin(&mut self, text: &str) -> Result<()> {
        // Supplying environments:[] disables the native execution environment.
        let reply = self
            .engine
            .call(
                "turn/start",
                json!({
                    "threadId":self.engine.thread,"effort":self.engine.effort,
                    "input":[{"type":"text","text":text,"text_elements":[]}]
                }),
            )
            .await?;
        self.turn = id(&reply["turn"]["id"])?.to_owned();
        Ok(())
    }

    pub async fn next(&mut self) -> Result<Value> {
        loop {
            let message = self.engine.read(MAX_LINE).await?;
            let params = &message["params"];
            if params["threadId"] == self.engine.thread
                && (params["turnId"] == self.turn || params["turn"]["id"] == self.turn)
            {
                return Ok(message);
            }
        }
    }
}
