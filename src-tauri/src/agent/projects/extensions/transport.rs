use super::*;
use reqwest::{Client, Url};
use std::time::Duration;

const VERSION: &str = "2025-06-18";
const LIMIT: usize = 256 * 1024;

pub(super) fn endpoint(raw: &str) -> Result<Url> {
    let url = Url::parse(raw).map_err(|_| Error::ServiceUnavailable)?;
    if raw.len() > 512
        || raw.contains(['\\', '?', '#', '@'])
        || raw.contains(char::is_control)
        || url.scheme() != "http"
        || !matches!(url.host_str(), Some("127.0.0.1" | "[::1]"))
        || !matches!(url.port(), Some(1024..=65535))
        || url.username() != ""
        || url.password().is_some()
        || url.as_str() != raw
    {
        return Err(Error::ServiceUnavailable);
    }
    Ok(url)
}

struct Session {
    url: Url,
    client: Client,
    session_id: Option<String>,
    version: String,
}

fn reply(body: &[u8], stream: bool, id: u32) -> Result<Option<Value>> {
    let decode = |data: &[u8]| -> Result<Option<Value>> {
        let mut frame: Value =
            serde_json::from_slice(data).map_err(|_| Error::ServiceUnavailable)?;
        if frame["jsonrpc"] != "2.0" {
            return Err(Error::ServiceUnavailable);
        }
        if stream && frame.get("method").is_some() && frame.get("id").is_none() {
            return Ok(None);
        }
        if frame["id"] != id || !frame["result"].is_object() || frame.get("error").is_some() {
            return Err(Error::ServiceUnavailable);
        }
        Ok(Some(frame["result"].take()))
    };
    if !stream {
        return decode(body);
    }
    let text = std::str::from_utf8(body).map_err(|_| Error::ServiceUnavailable)?;
    let content = text
        .lines()
        .filter_map(|line| line.strip_prefix("data:"))
        .map(|v| v.strip_prefix(' ').unwrap_or(v))
        .collect::<Vec<_>>()
        .join("\n");
    if content.is_empty() {
        return Ok(None);
    }
    decode(content.as_bytes())
}

impl Session {
    async fn post(&mut self, method: &str, id: Option<u32>, params: Value) -> Result<Value> {
        let mut data = json!({"jsonrpc":"2.0","method":method,"params":params});
        if let Some(id) = id {
            data["id"] = json!(id);
        }
        let mut req = self
            .client
            .post(self.url.clone())
            .header("Content-Type", "application/json")
            .header("Accept", "application/json, text/event-stream");
        if method != "initialize" {
            req = req.header("MCP-Protocol-Version", &self.version);
        }
        if let Some(session) = &self.session_id {
            req = req.header("Mcp-Session-Id", session);
        }
        let mut res = req
            .body(data.to_string())
            .send()
            .await
            .map_err(|_| Error::ServiceUnavailable)?;
        if !res.status().is_success() {
            return Err(Error::ServiceUnavailable);
        }
        if method == "initialize" {
            if let Some(value) = res.headers().get("Mcp-Session-Id") {
                let value = value.to_str().map_err(|_| Error::ServiceUnavailable)?;
                if value.is_empty()
                    || value.len() > 256
                    || !value.bytes().all(|c| c.is_ascii_graphic())
                {
                    return Err(Error::ServiceUnavailable);
                }
                self.session_id = Some(value.to_owned());
            }
        }
        let Some(id) = id else { return Ok(Value::Null) };
        let stream = match res
            .headers()
            .get("Content-Type")
            .and_then(|h| h.to_str().ok())
            .and_then(|s| s.split(';').next())
        {
            Some("application/json") => false,
            Some("text/event-stream") => true,
            _ => return Err(Error::ServiceUnavailable),
        };
        let mut body = Vec::new();
        let mut received = 0;
        while let Some(part) = res.chunk().await.map_err(|_| Error::ServiceUnavailable)? {
            received += part.len();
            if received > LIMIT {
                return Err(Error::ServiceUnavailable);
            }
            if !stream {
                body.extend_from_slice(&part);
                continue;
            }
            // Keep just the current event, including partial UTF-8 and split CRLF.
            for byte in part {
                body.push(byte);
                if byte == b'\n' && (body.ends_with(b"\n\n") || body.ends_with(b"\n\r\n")) {
                    if let Some(value) = reply(&body, true, id)? {
                        return Ok(value);
                    }
                    body.clear();
                }
            }
        }
        if stream {
            return Err(Error::ServiceUnavailable);
        }
        reply(&body, false, id)?.ok_or(Error::ServiceUnavailable)
    }

    async fn connect(raw: &str) -> Result<Self> {
        let mut session = Self {
            url: endpoint(raw)?,
            client: Client::builder()
                .no_proxy()
                .retry(reqwest::retry::never())
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(10))
                .build()
                .map_err(|_| Error::ServiceUnavailable)?,
            session_id: None,
            version: VERSION.into(),
        };
        let info = session
            .post(
                "initialize",
                Some(1),
                json!({"protocolVersion":VERSION,"capabilities":{},
          "clientInfo":{"name":"Aye","version":env!("CARGO_PKG_VERSION")}}),
            )
            .await?;
        let version = info["protocolVersion"]
            .as_str()
            .ok_or(Error::ServiceUnavailable)?;
        if !matches!(version, VERSION | "2025-03-26" | "2025-11-25")
            || !info["capabilities"]["tools"].is_object()
        {
            return Err(Error::ServiceUnavailable);
        }
        session.version = version.into();
        session
            .post("notifications/initialized", None, json!({}))
            .await?;
        Ok(session)
    }

    async fn tools(&mut self) -> Result<Vec<Definition>> {
        let mut items = Vec::new();
        let mut params = json!({});
        for id in 2..6 {
            let result = self.post("tools/list", Some(id), params).await?;
            for item in result["tools"]
                .as_array()
                .ok_or(Error::ServiceUnavailable)?
            {
                let tool = Definition {
                    name: item["name"].as_str().unwrap_or_default().to_owned(),
                    description: item["description"].as_str().unwrap_or_default().to_owned(),
                    input_schema: item["inputSchema"].clone(),
                };
                if tool.valid() {
                    if items.len() >= 64 || items.iter().any(|t: &Definition| t.name == tool.name) {
                        return Err(Error::ServiceUnavailable);
                    }
                    items.push(tool);
                }
            }
            let Some(cursor) = result["nextCursor"].as_str().filter(|v| !v.is_empty()) else {
                return Ok(items);
            };
            params = json!({"cursor":cursor});
        }
        Err(Error::ServiceUnavailable)
    }
    async fn close(&self) {
        if let Some(id) = &self.session_id {
            let _ = self
                .client
                .delete(self.url.clone())
                .header("Mcp-Session-Id", id)
                .header("MCP-Protocol-Version", &self.version)
                .timeout(Duration::from_secs(1))
                .send()
                .await;
        }
    }
}

pub(super) async fn discover(raw: &str) -> Result<Vec<Definition>> {
    let mut session = Session::connect(raw).await?;
    let result = session.tools().await;
    session.close().await;
    result
}

pub(super) async fn call(
    raw: &str,
    tool: &Definition,
    args: &Value,
    valid: &(impl Fn() -> bool + Sync),
) -> Result<Value> {
    let mut session = Session::connect(raw).await?;
    let result = async {
        if !session.tools().await?.contains(tool) || !valid() {
            return Err(Error::Stale);
        }
        let value = session
            .post(
                "tools/call",
                Some(6),
                json!({"name":tool.name,"arguments":args}),
            )
            .await?;
        let content = value["content"]
            .as_array()
            .ok_or(Error::ServiceUnavailable)?;
        let text = content
            .iter()
            .filter(|v| v["type"] == "text")
            .filter_map(|v| v["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n");
        if text.len() > 32768 || text.is_empty() {
            return Err(Error::ServiceUnavailable);
        }
        if value["isError"] == true {
            Ok(json!({"error":"toolFailed","retry":false}))
        } else {
            Ok(json!({"text":text}))
        }
    }
    .await;
    session.close().await;
    result
}
