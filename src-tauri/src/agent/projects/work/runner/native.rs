//! Render App Server notifications. The engine owns the tool loop, edits and tests.
use super::*;
use crate::agent::chat::native::Session;
use tokio::net::TcpListener;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::agent::projects::work) struct NativeItem {
    id: String,
    kind: String,
    title: String,
    output: String,
    status: String,
    exit_code: Option<i64>,
    duration_ms: Option<u64>,
    #[serde(skip)]
    streamed_chars: usize,
}

fn append(output: &mut String, used: &mut usize, text: &str, max: usize) {
    for c in text
        .chars()
        .filter(|c| !c.is_control() || matches!(c, '\n' | '\t'))
    {
        if *used >= max {
            if *used == max {
                output.push('…');
                *used += 1;
            }
            break;
        }
        output.push(c);
        *used += 1;
    }
}

fn clip(text: &str, max: usize) -> String {
    let mut output = String::new();
    append(&mut output, &mut 0, text, max);
    output
}

fn observe(items: &mut Vec<NativeItem>, event: &Value) -> bool {
    let p = &event["params"];
    let payload = &p["item"];
    let method = event["method"].as_str().unwrap_or_default();
    let (key, kind) = match method {
        "item/agentMessage/delta" => (&p["itemId"], "agentMessage"),
        "item/commandExecution/outputDelta" => (&p["itemId"], "commandExecution"),
        "item/started" | "item/completed" => {
            (&payload["id"], payload["type"].as_str().unwrap_or_default())
        }
        _ => return false,
    };
    if !matches!(
        kind,
        "commandExecution" | "agentMessage" | "fileChange" | "plan"
    ) {
        return false;
    }
    let Some(key) = key.as_str().filter(|s| s.len() <= 256) else {
        return false;
    };
    let index = items
        .iter()
        .position(|item| item.id == key && item.kind == kind)
        .unwrap_or_else(|| {
            if items.len() >= 96 {
                items.remove(0);
            }
            items.push(NativeItem {
                id: key.to_string(),
                kind: kind.into(),
                title: String::new(),
                output: String::new(),
                status: "inProgress".into(),
                exit_code: None,
                duration_ms: None,
                streamed_chars: 0,
            });
            items.len() - 1
        });
    let item = &mut items[index];
    let limit = if kind == "agentMessage" { 64000 } else { 8192 };
    if let Some(delta) = p["delta"].as_str() {
        let before = item.output.len();
        append(&mut item.output, &mut item.streamed_chars, delta, limit);
        return before != item.output.len();
    }
    item.status = payload["status"]
        .as_str()
        .unwrap_or(if method == "item/completed" {
            "completed"
        } else {
            "inProgress"
        })
        .to_owned();
    item.exit_code = payload["exitCode"].as_i64();
    item.duration_ms = payload["durationMs"].as_u64();
    match kind {
        "commandExecution" => {
            let command = payload["commandActions"][0]["command"]
                .as_str()
                .or_else(|| payload["command"].as_str())
                .unwrap_or_default();
            item.title = clip(command, 1024);
            if let Some(output) = payload["aggregatedOutput"].as_str() {
                item.output = clip(output, limit);
            }
        }
        "fileChange" => {
            if let Some(changes) = payload["changes"].as_array() {
                item.title = clip(
                    &changes
                        .iter()
                        .filter_map(|v| v["path"].as_str())
                        .collect::<Vec<_>>()
                        .join(" · "),
                    2048,
                );
                item.output = clip(
                    &changes
                        .iter()
                        .filter_map(|v| {
                            Some(format!("{}\n{}", v["path"].as_str()?, v["diff"].as_str()?))
                        })
                        .collect::<Vec<_>>()
                        .join("\n"),
                    limit,
                );
            }
        }
        _ => {
            if let Some(text) = payload["text"].as_str() {
                item.output = clip(text, limit);
            }
        }
    }
    item.streamed_chars = item.output.chars().count();
    true
}

#[cfg(test)]
#[test]
fn streaming_and_completed_output_have_the_same_character_budget() {
    let mut output = String::new();
    let mut used = 0;
    let parts = ["文\r", "件🧪", "x", "y"];
    for part in parts {
        append(&mut output, &mut used, part, 3);
    }
    assert_eq!(output, "文件🧪…");
    assert_eq!(output, clip(&parts.concat(), 3));
}

pub(super) async fn run(
    notify: &(dyn Fn() + Sync),
    client: &AccountHttp,
    scope: &Scope,
    work: Work,
    selected: Option<PathBuf>,
    target: ChatTarget,
) -> Result<(Vec<String>, Vec<Edit>)> {
    let id = work.id.as_str();
    let directory = work
        .native_home
        .as_deref()
        .and_then(|s| Uuid::parse_str(s).ok())
        .ok_or(Failure::NativeSession)?;
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|_| Failure::Engine)?;
    let host = listener
        .local_addr()
        .map_err(|_| Failure::Engine)?
        .to_string();
    let key = Uuid::new_v4().to_string();
    let bridge = acp::relay(
        notify,
        scope,
        client,
        &target,
        id,
        host.clone(),
        key.clone(),
    )?;
    let turn = async {
        let mut session = Session::open(
            selected,
            &target,
            (&format!("http://{host}/v1"), &key),
            directory,
            work.native_thread.as_deref(),
            Path::new(&work.directory),
        )
        .await
        .map_err(|_| Failure::NativeSession)?;
        record(scope, client, id, |task| {
            task.native_thread = Some(session.thread().into())
        })?;
        let mut input = work.objective.clone();
        if !work.paths.is_empty() {
            input.push_str(&format!(
                "\n\nReferenced project paths: {}",
                json!(work.paths)
            ));
        }
        session.begin(&input).await.map_err(|_| Failure::Engine)?;
        let mut items = vec![];
        let mut updated = Instant::now();
        loop {
            let event = session.next().await.map_err(|_| Failure::Engine)?;
            let method = event["method"].as_str().unwrap_or_default();
            let finished = method == "turn/completed";
            if !finished && !observe(&mut items, &event) {
                continue;
            }
            if finished
                || method == "item/completed"
                || method == "item/started"
                || updated.elapsed() >= Duration::from_millis(180)
            {
                record(scope, client, id, |task| {
                    task.native_items.clone_from(&items)
                })?;
                notify();
                updated = Instant::now();
            }
            if finished {
                if event["params"]["turn"]["status"] != "completed" {
                    return Err(Failure::Engine);
                }
                let text = items
                    .iter()
                    .filter(|item| item.kind == "agentMessage" && !item.output.trim().is_empty())
                    .map(|item| item.output.clone())
                    .collect::<Vec<_>>();
                if text.is_empty() {
                    return Err(Failure::Engine);
                }
                return Ok((text, vec![]));
            }
        }
    };
    let result = match select(Box::pin(turn), Box::pin(bridge.serve(listener))).await {
        Either::Left((reply, _)) => reply,
        Either::Right(_) => Err(Failure::Engine),
    };
    result.map_err(|error| match error {
        Failure::Engine => bridge.native_error(),
        other => other,
    })
}
