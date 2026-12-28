use super::*;
use crate::agent::opencode::Endpoint;
use std::net::SocketAddrV4;

const MODEL: &str = "aye-project";
pub(in crate::agent) const PROJECT_TOOLS: &[&str] = &["read", "write", "shell"];

fn local_address(url: &str, path: &str) -> Result<SocketAddrV4> {
    url.strip_prefix("http://")
        .and_then(|s| s.strip_suffix(path))
        .and_then(|s| s.parse::<SocketAddrV4>().ok())
        .filter(|s| s.ip().octets() == [127, 0, 0, 1] && s.port() != 0)
        .ok_or(EngineError::InvalidFile)
}

fn settings(
    endpoint: &Endpoint,
    project_tools: bool,
    scoped: Option<(&str, &[&str])>,
) -> Result<Value> {
    let address = local_address(&endpoint.url, "/v1")?;
    let mut config = isolated_settings();
    config["enabled_providers"] = json!(["aye"]);
    config["model"] = json!(format!("aye/{MODEL}"));
    config["small_model"] = config["model"].clone();
    config["provider"] = json!({"aye": {
        "npm": "@ai-sdk/openai", "name": "Aye",
        "options": {"baseURL": format!("http://{address}/v1"), "apiKey": "{env:AYE_MODEL_KEY}"},
        "models": {MODEL: {"id": MODEL, "name": "Aye",
            "options": {"store": false}, "limit": {"context": endpoint.window, "output": 16000}
        }}
    }});
    config["default_agent"] = json!("aye");
    let permission = if project_tools {
        json!({"*":"deny", "read":"allow", "write":"allow", "shell":"ask"})
    } else {
        json!({"*":"deny"})
    };
    config["agent"]["aye"] = json!({
        "mode": "primary",
        "prompt": "Follow this turn's user request. Report only what you actually know and did.",
        "permission": permission
    });
    if let Some((url, tools)) = scoped.filter(|(_, names)| !names.is_empty()) {
        let address = local_address(url, "/mcp")?;
        config["mcp"]["aye"] = json!({
            "type":"remote", "url":format!("http://{address}/mcp"),
            "enabled":true, "codemode":false,
            "headers":{"Authorization":"Bearer {env:AYE_TOOL_KEY}"}
        });
        for name in tools {
            let name = format!("aye_{name}");
            config["agent"]["aye"]["permission"][name] = json!("allow");
        }
    }
    Ok(config)
}

#[derive(Deserialize)]
pub(in crate::agent) struct MessagePage {
    pub data: Vec<Value>,
    pub cursor: SessionCursor,
}

#[derive(Deserialize)]
pub(in crate::agent) struct PromptAck {
    pub id: String,
}

#[derive(Clone, Deserialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(in crate::agent) struct PermissionRequest {
    pub id: String,
    #[serde(rename = "sessionID")]
    pub session_id: String,
    pub action: String,
    pub resources: Vec<String>,
}

impl Server {
    #[cfg(test)]
    pub(in crate::agent) async fn start_with_model(
        fixture_path: &Path,
        scope: TaskScope,
        endpoint: &Endpoint,
    ) -> Result<Self> {
        Self::start_for_project(fixture_path.into(), scope, endpoint, false).await
    }

    pub(in crate::agent) async fn start_for_project(
        source: Source,
        scope: TaskScope,
        endpoint: &Endpoint,
        project_tools: bool,
    ) -> Result<Self> {
        Self::start_project(source, scope, endpoint, project_tools, None).await
    }

    pub(in crate::agent) async fn start_development(
        source: Source,
        scope: TaskScope,
        endpoint: &Endpoint,
        data: &Path,
    ) -> Result<Self> {
        Self::start_project(source, scope, endpoint, true, Some(data)).await
    }

    async fn start_project(
        source: Source,
        scope: TaskScope,
        endpoint: &Endpoint,
        project_tools: bool,
        session_data: Option<&Path>,
    ) -> Result<Self> {
        Self::launch(
            source.open().await?,
            scope,
            settings(endpoint, project_tools, None)?,
            STARTUP,
            SERVE,
            Some(ModelRelay {
                key: &endpoint.key,
                development: project_tools,
                isolated_workspace: false,
                mcp_key: None,
                session_data,
            }),
        )
        .await
    }

    pub(in crate::agent) async fn start_restricted(
        source: Source,
        scope: TaskScope,
        endpoint: &Endpoint,
        tools: &[&str],
        mcp_key: &str,
    ) -> Result<Self> {
        let address = local_address(&endpoint.url, "/v1")?;
        let url = format!("http://{address}/mcp");
        Self::start_isolated(source, scope, endpoint, Some((&url, tools, mcp_key))).await
    }

    pub(in crate::agent) async fn start_isolated(
        source: Source,
        scope: TaskScope,
        endpoint: &Endpoint,
        tools: Option<(&str, &[&str], &str)>,
    ) -> Result<Self> {
        Self::launch(
            source.open().await?,
            scope,
            settings(endpoint, false, tools.map(|(url, names, _)| (url, names)))?,
            STARTUP,
            SERVE,
            Some(ModelRelay {
                key: &endpoint.key,
                development: false,
                isolated_workspace: true,
                mcp_key: tools.map(|(_, _, key)| key),
                session_data: None,
            }),
        )
        .await
    }

    pub(in crate::agent) async fn create(&self, current: &TaskScope, id: &str) -> Result<()> {
        let connection = self.connection(current)?;
        let created: Data<SessionState> = connection
            .post("/api/session", json!({"id":session_id(id)?}))
            .await?;
        if created.data.id != id || created.data.parent_id.is_some() {
            return Err(EngineError::Protocol);
        }
        Ok(())
    }

    pub(in crate::agent) async fn prompt(
        &self,
        current: &TaskScope,
        session: &str,
        message: &str,
        text: &str,
    ) -> Result<()> {
        let connection = self.connection(current)?;
        let path = format!("/api/session/{}/prompt", session_id(session)?);
        let ack: Data<PromptAck> = connection
            .post(&path, json!({"id":message,"text":text}))
            .await?;
        if ack.data.id != message {
            return Err(EngineError::Protocol);
        }
        Ok(())
    }

    pub(in crate::agent) async fn messages(
        &self,
        current: &TaskScope,
        id: &str,
        cursor: Option<&str>,
    ) -> Result<MessagePage> {
        let connection = self.connection(current)?;
        let path = format!("/api/session/{}/message", session_id(id)?);
        let mut url =
            reqwest::Url::parse(&format!("{}{path}", connection.base)).map_err(protocol)?;
        if let Some(cursor) = cursor {
            url.query_pairs_mut().append_pair("cursor", cursor);
        } else {
            url.query_pairs_mut().append_pair("limit", "96");
        }
        connection
            .json(
                connection
                    .client
                    .get(url)
                    .basic_auth(USER, Some(connection.password.as_str())),
            )
            .await
    }

    pub(in crate::agent) async fn permissions(
        &self,
        current: &TaskScope,
        id: &str,
    ) -> Result<Vec<PermissionRequest>> {
        let connection = self.connection(current)?;
        let path = format!("/api/session/{}/permission", session_id(id)?);
        let result: Data<Vec<PermissionRequest>> = connection
            .json(connection.request(Method::GET, &path))
            .await?;
        if result.data.iter().any(|request| request.session_id != id) {
            return Err(EngineError::Protocol);
        }
        Ok(result.data)
    }

    pub(in crate::agent) async fn reply_once(
        &self,
        current: &TaskScope,
        request: &PermissionRequest,
        allow: bool,
    ) -> Result<()> {
        if request.id.is_empty()
            || request.id.len() > 128
            || !request
                .id
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
        {
            return Err(EngineError::Protocol);
        }
        let connection = self.connection(current)?;
        let path = format!(
            "/api/session/{}/permission/{}/reply",
            session_id(&request.session_id)?,
            request.id
        );
        let response = timeout(
            REQUEST,
            connection
                .request(Method::POST, &path)
                .header(reqwest::header::CONTENT_TYPE, "application/json")
                .body(json!({"decision": if allow { "once" } else { "reject" }}).to_string())
                .send(),
        )
        .await
        .map_err(|_| EngineError::Timeout)?
        .map_err(protocol)?;
        if response.status() == StatusCode::NO_CONTENT {
            Ok(())
        } else {
            Err(EngineError::Protocol)
        }
    }

    pub(in crate::agent) async fn compact(&self, current: &TaskScope, id: &str) -> Result<()> {
        let connection = self.connection(current)?;
        let path = format!("/api/session/{}/compact", session_id(id)?);
        let _: Value = connection.post(&path, json!({})).await?;
        Ok(())
    }
}

impl Connection {
    async fn post<T: DeserializeOwned>(&self, path: &str, body: Value) -> Result<T> {
        // The first command can initialize workspace services, tools and the model
        // catalog after the daemon is already accepting status requests.
        self.json_with_timeout(
            self.request(Method::POST, path)
                .header(reqwest::header::CONTENT_TYPE, "application/json")
                .body(body.to_string()),
            STARTUP,
        )
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn candidate_settings_allow_only_scoped_loopback_mcp() {
        let endpoint = Endpoint {
            url: "http://127.0.0.1:9200/v1".into(),
            key: "model-key".into(),
            window: 64000,
        };
        let tools = &["today"];
        let url = "http://127.0.0.1:9300/mcp";
        let config = settings(&endpoint, false, Some((url, tools))).unwrap();
        assert_eq!(config["mcp"]["aye"]["url"], url);
        assert_eq!(
            config["agent"]["aye"]["permission"],
            json!({"*":"deny","aye_today":"allow"})
        );
        for url in [
            "http://localhost:9300/mcp",
            "http://127.0.0.1:0/mcp",
            "http://127.0.0.2:9300/mcp",
            "http://user@127.0.0.1:9300/mcp",
            "http://127.0.0.1:9300/mcp?q=1",
        ] {
            assert!(
                settings(&endpoint, false, Some((url, tools))).is_err(),
                "{url}"
            );
        }
    }

    #[test]
    fn candidate_settings_allow_only_a_local_relay_and_do_not_serialize_its_key() {
        let mut endpoint = Endpoint {
            url: "http://127.0.0.1:9200/v1".into(),
            key: "secret-fixture".into(),
            window: 64000,
        };
        let config = settings(&endpoint, false, None).unwrap();
        assert_eq!(config["model"], "aye/aye-project");
        assert!(!config.to_string().contains(&endpoint.key));
        for bad in [
            "https://127.0.0.1:9200/v1",
            "http://localhost:9200/v1",
            "http://127.0.0.1:0/v1",
            "http://example.test:9200/v1",
        ] {
            endpoint.url = bad.into();
            assert!(settings(&endpoint, false, None).is_err());
        }
    }
}
