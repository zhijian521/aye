//! Short-lived, single-client MCP endpoint. Pair codes are display-only, never bearer tokens.
use super::*;
use http_body_util::{BodyExt, Full, Limited};
use hyper::{
    body::{Bytes, Incoming},
    server::conn::http1,
    service::service_fn,
    Request, Response,
};
use hyper_util::rt::TokioIo;
use std::{
    convert::Infallible,
    sync::Mutex,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::net::TcpListener;
static SESSION: Mutex<Option<Session>> = Mutex::new(None);

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Control {
    Start,
    Inspect,
    Stop {
        id: String,
    },
    Approve {
        id: String,
        code: String,
        pending: u32,
        completed: u32,
    },
}

struct Session {
    id: String,
    host: String,
    scope: Scope,
    expires: Instant,
    pair: Option<Pair>,
}
struct Pair {
    code: String,
    token: String,
    summary: Option<Value>,
}
#[derive(Serialize)]
pub struct View {
    id: String,
    host: String,
    code: Option<String>,
    approved: bool,
    audit: Vec<(i64, String)>,
}
fn log(scope: &Scope, action: &str) -> Result<()> {
    let db = scope.db()?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS agent_client_log (owner TEXT NOT NULL, stamp INTEGER NOT NULL, action TEXT NOT NULL)")?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64;
    db.execute(
        "INSERT INTO agent_client_log(owner,stamp,action) VALUES(?1,?2,?3)",
        params![scope.storage.owner, now, action],
    )?;
    db.execute("DELETE FROM agent_client_log WHERE owner=?1 AND rowid NOT IN (SELECT rowid FROM agent_client_log WHERE owner=?1 ORDER BY rowid DESC LIMIT 50)",[&scope.storage.owner])?;
    Ok(())
}
fn audit(scope: &Scope) -> Result<Vec<(i64, String)>> {
    let db = scope.db()?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS agent_client_log (owner TEXT NOT NULL, stamp INTEGER NOT NULL, action TEXT NOT NULL)")?;
    let mut stmt = db.prepare(
        "SELECT stamp,action FROM agent_client_log WHERE owner=?1 ORDER BY rowid DESC LIMIT 5",
    )?;
    let rows = stmt.query_map([&scope.storage.owner], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}
impl Session {
    fn current(&self, client: &AccountHttp) -> bool {
        self.expires > Instant::now() && self.scope.check(client).is_ok()
    }
    fn rpc(&mut self, token: &str, body: Value) -> std::result::Result<(u16, Value, bool), u16> {
        let pair = self.pair.as_mut().ok_or(401u16)?;
        if token != format!("Bearer {}", pair.token) {
            return Err(401);
        }
        if body["jsonrpc"] != "2.0" {
            return Err(400);
        }
        if body["method"] == "notifications/initialized" {
            return Ok((202, Value::Null, false));
        }
        let id = body
            .get("id")
            .filter(|v| v.is_number() || v.is_string())
            .ok_or(400u16)?;
        let mut consumed = false;
        let result = match body["method"].as_str() {
            Some("initialize") => {
                json!({"protocolVersion":"2025-06-18","capabilities":{"tools":{}},"serverInfo":{"name":"Aye","version":env!("CARGO_PKG_VERSION")}})
            }
            Some("ping") => json!({}),
            Some("tools/list") => {
                json!({"tools":[{"name":"aye_today_counts","description":"One approved snapshot of pending and completed tasks today.","inputSchema":{"type":"object","properties":{},"additionalProperties":false}}]})
            }
            Some("tools/call")
                if body["params"]["name"] == "aye_today_counts"
                    && body["params"]
                        .get("arguments")
                        .is_none_or(|a| a == &json!({})) =>
            {
                let summary = pair.summary.take().ok_or(403u16)?;
                log(&self.scope, "read").map_err(|_| 503u16)?;
                consumed = true;
                json!({"content":[{"type":"text","text":summary.to_string()}]})
            }
            _ => return Err(403),
        };
        Ok((
            200,
            json!({"jsonrpc":"2.0","id":id,"result":result}),
            consumed,
        ))
    }
    fn pair(&mut self) -> std::result::Result<Value, u16> {
        if self.pair.is_some() {
            return Err(409);
        }
        let code = Uuid::new_v4().simple().to_string()[..8].to_owned();
        let token = Uuid::new_v4().simple().to_string();
        log(&self.scope, "paired").map_err(|_| 503u16)?;
        self.pair = Some(Pair {
            code: code.clone(),
            token: token.clone(),
            summary: None,
        });
        Ok(json!({"code":code,"token":token}))
    }
}

async fn request(
    req: Request<Incoming>,
    id: &str,
    host: &str,
    client: &AccountHttp,
) -> std::result::Result<(u16, Value), u16> {
    if req.method() != "POST"
        || req.headers().contains_key("origin")
        || req.headers().get("host").is_none_or(|h| h != host)
        || req.uri().query().is_some()
        || req
            .headers()
            .get("content-type")
            .is_none_or(|v| v != "application/json")
    {
        return Err(403);
    }
    let (parts, body) = req.into_parts();
    let data = Limited::new(body, 8192)
        .collect()
        .await
        .map_err(|_| 400u16)?
        .to_bytes();
    let body: Value = serde_json::from_slice(&data).map_err(|_| 400u16)?;
    let mut state = SESSION.lock().map_err(|_| 503u16)?;
    let session = state
        .as_mut()
        .filter(|s| s.id == id && s.current(client))
        .ok_or(403u16)?;
    if parts.uri.path() == "/pair" && body == json!({}) {
        return Ok((200, session.pair()?));
    }
    if parts.uri.path() != "/mcp" {
        return Err(404);
    }
    let auth = parts
        .headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .ok_or(401u16)?;
    let (status, reply, used) = session.rpc(auth, body)?;
    if used {
        *state = None;
    }
    Ok((status, reply))
}
async fn serve(app: AppHandle, id: String, host: String, socket: TcpListener) {
    let client = app.state::<AccountHttp>();
    listen(&client, id, host, socket).await
}
async fn listen(client: &AccountHttp, id: String, host: String, socket: TcpListener) {
    loop {
        {
            let Ok(mut state) = SESSION.lock() else {
                return;
            };
            let Some(session) = state.as_ref().filter(|s| s.id == id) else {
                return;
            };
            if !session.current(client) {
                let _ = log(&session.scope, "expired");
                *state = None;
                return;
            }
        }
        let Ok(Ok((stream, _))) =
            tokio::time::timeout(Duration::from_secs(1), socket.accept()).await
        else {
            continue;
        };
        let connection = http1::Builder::new()
            .keep_alive(false)
            .max_buf_size(16384)
            .serve_connection(
                TokioIo::new(stream),
                service_fn(|req| async {
                    let (status, body) = request(req, &id, &host, client)
                        .await
                        .unwrap_or_else(|code| (code, Value::Null));
                    let data = if body.is_null() {
                        String::new()
                    } else {
                        body.to_string()
                    };
                    Ok::<_, Infallible>(
                        Response::builder()
                            .status(status)
                            .header("content-type", "application/json")
                            .header("cache-control", "no-store")
                            .body(Full::new(Bytes::from(data)))
                            .unwrap(),
                    )
                }),
            );
        let _ = tokio::time::timeout(Duration::from_secs(3), connection).await;
    }
}

fn apply(state: &mut Option<Session>, scope: &Scope, action: Control) -> Result<()> {
    match action {
        Control::Approve {
            id,
            code,
            pending,
            completed,
        } => {
            let pair = state
                .as_mut()
                .filter(|s| s.id == id)
                .and_then(|s| s.pair.as_mut())
                .filter(|p| p.code == code && p.summary.is_none())
                .ok_or(Error::Stale)?;
            log(scope, "approved")?;
            pair.summary = Some(json!({"pending":pending,"completed":completed}));
        }
        Control::Stop { id } if state.as_ref().is_some_and(|s| s.id == id) => {
            *state = None;
            log(scope, "revoked")?;
        }
        _ => {}
    }
    Ok(())
}

#[tauri::command]
pub async fn agent_client(
    app: AppHandle,
    client: State<'_, AccountHttp>,
    account: Option<Account>,
    action: Control,
) -> Result<View> {
    let scope = Scope::new(&app, account, &client)?;
    let socket = if matches!(action, Control::Start) {
        Some(
            TcpListener::bind("127.0.0.1:0")
                .await
                .map_err(|_| Error::ServiceUnavailable)?,
        )
    } else {
        None
    };
    let mut state = SESSION.lock().map_err(|_| Error::Storage)?;
    scope.check(&client)?;
    if state.as_ref().is_some_and(|s| !s.current(&client)) {
        *state = None;
    }
    if state
        .as_ref()
        .is_some_and(|s| s.scope.storage.owner != scope.storage.owner)
    {
        return Err(Error::Stale);
    }
    if let Some(socket) = socket {
        if state.is_some() {
            return Err(Error::Busy);
        }
        let id = Uuid::new_v4().to_string();
        let host = socket
            .local_addr()
            .map_err(|_| Error::ServiceUnavailable)?
            .to_string();
        log(&scope, "started")?;
        tauri::async_runtime::spawn(serve(app.clone(), id.clone(), host.clone(), socket));
        *state = Some(Session {
            id,
            host,
            scope: Scope::new(&app, scope.account.clone(), &client)?,
            expires: Instant::now() + Duration::from_secs(180),
            pair: None,
        });
    }
    apply(&mut state, &scope, action)?;
    let mut view = View {
        id: String::new(),
        host: String::new(),
        code: None,
        approved: false,
        audit: audit(&scope)?,
    };
    if let Some(session) = state.as_ref() {
        view.id = session.id.clone();
        view.host = session.host.clone();
        if let Some(p) = session.pair.as_ref() {
            view.code = Some(p.code.clone());
            view.approved = p.summary.is_some();
        }
    }
    Ok(view)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn real_local_client_requires_consent_and_disconnects() {
        tauri::async_runtime::block_on(async {
            let tmp = tempfile::tempdir().unwrap();
            let client = AccountHttp::new().unwrap();
            let socket = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let host = socket.local_addr().unwrap().to_string();
            let id = Uuid::new_v4().to_string();
            let scope = || Scope {
                storage: ChatStorage {
                    db: tmp.path().join("agent.sqlite3"),
                    owner: "guest".into(),
                },
                generation: client.session_generation().unwrap(),
                account: None,
            };
            *SESSION.lock().unwrap() = Some(Session {
                id: id.clone(),
                host: host.clone(),
                scope: scope(),
                expires: Instant::now() + Duration::from_secs(30),
                pair: None,
            });
            let run = async {
                let http = reqwest::Client::builder()
                    .no_proxy()
                    .timeout(Duration::from_secs(5))
                    .build()
                    .unwrap();
                let post = |path: &str, data: Value| {
                    http.post(format!("http://{host}/{path}"))
                        .header("Content-Type", "application/json")
                        .body(data.to_string())
                };
                let response = post("pair", json!({})).send().await.unwrap();
                assert_eq!(response.status(), 200);
                let pairing: Value =
                    serde_json::from_slice(&response.bytes().await.unwrap()).unwrap();
                let request = || {
                    post("mcp",json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"aye_today_counts","arguments":{}}})).bearer_auth(pairing["token"].as_str().unwrap())
                };
                assert_eq!(request().send().await.unwrap().status(), 403);
                let allow = |code: &str| {
                    apply(
                        &mut SESSION.lock().unwrap(),
                        &scope(),
                        Control::Approve {
                            id: id.clone(),
                            code: code.to_owned(),
                            pending: 2,
                            completed: 1,
                        },
                    )
                };
                assert!(allow("mismatch").is_err());
                allow(pairing["code"].as_str().unwrap()).unwrap();
                let result = request().send().await.unwrap();
                assert_eq!(result.status(), 200);
                let body: Value = serde_json::from_slice(&result.bytes().await.unwrap()).unwrap();
                let counts: Value =
                    serde_json::from_str(body["result"]["content"][0]["text"].as_str().unwrap())
                        .unwrap();
                assert_eq!(counts, json!({"pending":2,"completed":1}));
                assert!(SESSION.lock().unwrap().is_none());
                assert_eq!(audit(&scope()).unwrap().len(), 3);
            };
            tokio::time::timeout(
                Duration::from_secs(15),
                futures_util::future::join(listen(&client, id.clone(), host.clone(), socket), run),
            )
            .await
            .unwrap();
            let mut state = Some(Session {
                id: id.clone(),
                host,
                scope: scope(),
                expires: Instant::now() + Duration::from_secs(10),
                pair: None,
            });
            apply(&mut state, &scope(), Control::Stop { id }).unwrap();
            assert!(state.is_none());
            assert_eq!(audit(&scope()).unwrap()[0].1, "revoked");
        })
    }
    #[test]
    fn counts_require_pairing_approval_and_are_consumed_once() {
        let tmp = tempfile::tempdir().unwrap();
        let scope = Scope {
            storage: ChatStorage {
                db: tmp.path().join("agent.sqlite3"),
                owner: "guest".into(),
            },
            generation: 0,
            account: None,
        };
        let mut s = Session {
            id: "test".into(),
            host: String::new(),
            scope,
            expires: Instant::now() + Duration::from_secs(60),
            pair: None,
        };
        let call = json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"aye_today_counts"}});
        assert_eq!(s.rpc("", call.clone()), Err(401));
        let pair = s.pair().unwrap();
        assert!(s.pair().is_err());
        let token = format!("Bearer {}", pair["token"].as_str().unwrap());
        assert_eq!(s.rpc(&token, call.clone()), Err(403));
        s.pair.as_mut().unwrap().summary = Some(json!({"pending":3,"completed":1}));
        assert_eq!(s.rpc("Bearer wrong", call.clone()), Err(401));
        let mut write = call.clone();
        write["params"]["name"] = json!("create");
        assert_eq!(s.rpc(&token, write), Err(403));
        assert!(s.rpc(&token, call.clone()).unwrap().2);
        assert_eq!(s.rpc(&token, call), Err(403));
        assert_eq!(audit(&s.scope).unwrap()[0].1, "read");
    }
}
