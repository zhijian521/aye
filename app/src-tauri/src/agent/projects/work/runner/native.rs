//! Render OpenCode ACP notifications. The engine owns the tool loop, edits and tests.
use super::*;
use crate::agent::{
    opencode::{self, Endpoint, Session},
    EngineError,
};
use tokio::net::TcpListener;

#[cfg(any(test, feature = "agent-desktop-acceptance"))]
mod server;
#[cfg(any(test, feature = "agent-desktop-acceptance"))]
pub(in crate::agent) use server::chat as candidate_chat;
#[cfg(any(test, feature = "agent-desktop-acceptance"))]
pub(in crate::agent::projects::work) use server::{
    exercise as exercise_server, exercise_restricted as exercise_restricted_server, ServerScenario,
};

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::agent::projects::work) struct NativeProgress {
    started_at: u64,
    window: u32,
    pub(super) requests: usize,
    pub(super) compacting: bool,
    pub(super) compactions: usize,
    pub(super) input_tokens: Option<u64>,
    omitted: usize,
}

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
    #[serde(default)]
    truncated: bool,
    #[serde(skip)]
    streamed_chars: usize,
}

fn visible(c: &char) -> bool {
    !c.is_control() || matches!(c, '\n' | '\t')
}

fn append(output: &mut String, used: &mut usize, text: &str, max: usize) {
    for c in text.chars().filter(visible) {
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

fn observe(items: &mut Vec<NativeItem>, omitted: &mut usize, event: &Value) -> bool {
    let message = event["sessionUpdate"] == "agent_message_chunk";
    let Some(key) = (if message {
        &event["messageId"]
    } else {
        &event["toolCallId"]
    })
    .as_str()
    .filter(|s| s.len() <= 256) else {
        return false;
    };
    let kind = if message {
        "agentMessage"
    } else {
        match event["kind"].as_str() {
            Some("execute") => "commandExecution",
            Some("read" | "search" | "fetch") => "inspection",
            Some("edit" | "delete" | "move") => "fileChange",
            None => match items.iter().find(|i| i.id == key) {
                Some(i) if i.kind == "commandExecution" => "commandExecution",
                Some(i) if i.kind == "fileChange" => "fileChange",
                Some(i) if i.kind == "inspection" => "inspection",
                _ => return false,
            },
            _ => return false,
        }
    };
    if let Some(last) = items.last_mut() {
        if last.kind == "agentMessage" && last.id != key {
            last.status = "completed".into();
        }
    }
    let index = items
        .iter()
        .position(|item| item.id == key && item.kind == kind)
        .unwrap_or_else(|| {
            if items.len() >= 96 {
                let oldest = items
                    .iter()
                    .position(|i| i.kind != "fileChange" && i.status == "completed")
                    .or_else(|| items.iter().position(|i| i.kind != "fileChange"))
                    .unwrap_or(0);
                items.remove(oldest);
                *omitted += 1;
            }
            items.push(NativeItem {
                id: key.to_string(),
                kind: kind.into(),
                title: String::new(),
                output: String::new(),
                status: "inProgress".into(),
                exit_code: None,
                duration_ms: None,
                truncated: false,
                streamed_chars: 0,
            });
            items.len() - 1
        });
    let item = &mut items[index];
    let limit = if kind == "agentMessage" { 64000 } else { 8192 };
    if message {
        let Some(delta) = event["content"]["text"].as_str() else {
            return false;
        };
        append(&mut item.output, &mut item.streamed_chars, delta, limit);
        item.truncated = item.streamed_chars > limit;
        return true;
    }
    let raw = &event["rawOutput"];
    let metadata = &raw["metadata"];
    item.exit_code = metadata["exit"].as_i64().or(item.exit_code);
    item.status = match event["status"].as_str() {
        Some("completed") if item.exit_code.unwrap_or(0) == 0 => "completed",
        Some("failed" | "completed") => "failed",
        _ if matches!(item.status.as_str(), "completed" | "failed") => return false,
        _ => "inProgress",
    }
    .into();
    let title = if kind == "commandExecution" {
        &event["rawInput"]["command"]
    } else {
        &event["locations"][0]["path"]
    };
    if let Some(title) = title
        .as_str()
        .or_else(|| event["title"].as_str().filter(|_| item.title.is_empty()))
    {
        item.title = clip(title, 1024);
    }
    // Never duplicate file contents or search results in the receipt.
    if kind == "inspection" {
        if let Some(label) = event["rawInput"]["pattern"].as_str() {
            item.title = clip(label, 1024);
        }
        return true;
    }
    if let Some(output) = metadata["diff"]
        .as_str()
        .or_else(|| raw["output"].as_str())
        .or_else(|| event["content"][0]["content"]["text"].as_str())
    {
        // ACP command updates are cumulative snapshots. Keep both the invocation's
        // first lines and its latest diagnostics, without accumulating duplicates.
        item.output = clip(output, limit);
        let overflow = item.output.chars().count() > limit;
        if overflow && kind == "commandExecution" {
            let head = limit / 4;
            let tail: Vec<_> = output
                .chars()
                .rev()
                .filter(visible)
                .take(limit - head - 2)
                .collect();
            item.output
                .truncate(item.output.char_indices().nth(head).unwrap().0);
            item.output.push_str("\n…\n");
            item.output.extend(tail.into_iter().rev());
        }
        item.truncated = overflow || metadata["truncated"] == true;
    }
    item.streamed_chars = item.output.chars().count();
    true
}

#[test]
fn long_receipts_keep_patches_failures_and_signal_omissions() {
    let mut items = vec![];
    let mut omitted = 0;
    for event in [
        json!({"kind":"edit","toolCallId":"file","status":"completed","locations":[{"path":"src/main.rs"}],"rawOutput":{"metadata":{"diff":"+ sample"}}}),
        json!({"kind":"execute","toolCallId":"error","status":"completed","rawOutput":{"output":"日".repeat(8500),"metadata":{"exit":127}}}),
    ] {
        assert!(observe(&mut items, &mut omitted, &event));
    }
    for i in 0..120 {
        assert!(observe(
            &mut items,
            &mut omitted,
            &json!({"kind":"read","toolCallId":i.to_string(),"status":"completed","rawOutput":{"output":"private"}})
        ));
    }
    assert_eq!((items.len(), omitted), (96, 26));
    assert_eq!(items[0].output, "+ sample");
    assert!(items[1].truncated);
    assert_eq!(items[1].status, "failed");
    assert_eq!(items[1].exit_code, Some(127));
    assert_eq!(items[1].output.chars().count(), 8193);
    assert!(items.iter().skip(2).all(|i| i.output.is_empty()));
}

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

// Legacy native receipts were all created by the original pinned release.
fn compatible(previous: Option<&str>, version: &str) -> bool {
    previous.unwrap_or("1.19.6") == version
}
#[test]
fn version_changes_do_not_open_another_runtime_database() {
    assert!(compatible(None, "1.19.6"));
    assert!(!compatible(None, "1.19.5"));
    assert!(!compatible(Some("1.19.5"), "1.19.6"));
    assert!(compatible(Some("1.19.5"), "1.19.5"));
}

pub(super) async fn run(
    notify: &(dyn Fn() + Sync),
    client: &AccountHttp,
    scope: &Scope,
    work: Work,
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
        let root = target.storage.db.parent().ok_or(Failure::Storage)?;
        let binary = opencode::discover(root)
            .await
            .map_err(|_| Failure::Engine)?;
        let endpoint = Endpoint {
            url: format!("http://{host}/v1"),
            key,
            window: target.binding.context_window.unwrap_or(64000),
        };
        let version = binary.version();
        let resume =
            work.native_thread.is_some() && compatible(work.native_version.as_deref(), version);
        let directory = if resume {
            directory
        } else {
            Uuid::parse_str(id).map_err(|_| Failure::NativeSession)?
        };
        if !resume {
            record(scope, client, id, |task| {
                task.native_home = Some(directory.to_string());
                task.native_thread = None;
                task.native_version = Some(version.to_owned());
            })?;
        }
        let home = root.join("agent-native").join(directory.to_string());
        let mut session =
            Session::development(binary, &endpoint, Path::new(&work.directory), &home)
                .await
                .map_err(|_| Failure::NativeSession)?;
        let sid = session
            .open(
                work.native_thread.as_deref().filter(|_| resume),
                target.binding.profile.effort.as_deref(),
                json!([]),
            )
            .await
            .map_err(|_| Failure::NativeSession)?;
        record(scope, client, id, |task| {
            task.native_version = Some(version.to_owned());
            task.native_thread = Some(sid.clone());
            task.native_progress = Some(NativeProgress {
                started_at: now(),
                window: endpoint.window,
                requests: 0,
                compacting: false,
                compactions: 0,
                input_tokens: None,
                omitted: 0,
            });
        })?;
        let mut input = format!(
            "Work in the selected project with native tools. Preserve existing edits. Never disclose secrets. \
             Do not commit, publish, push or deploy unless explicitly requested. \
             Check the current disk state first. Do not replay already completed operations. \
             Reply in the user's language with actual changes and verification.\n\n{}",
            work.objective
        );
        if !work.paths.is_empty() {
            input.push_str(&format!(
                "\n\nReferenced project paths: {}",
                json!(work.paths)
            ));
        }
        let mut items = vec![];
        let mut omitted = 0;
        let persist = |items: &Vec<NativeItem>, omitted| {
            let tokens = bridge.input_tokens();
            record(scope, client, id, |task| {
                task.native_items.clone_from(items);
                if let Some(progress) = &mut task.native_progress {
                    progress.omitted = omitted;
                    progress.input_tokens = tokens.or(progress.input_tokens);
                }
            })?;
            notify();
            Ok::<_, Failure>(())
        };
        let mut updated = Instant::now();
        let reply = session
            .prompt(&sid, &input, |event| {
                if bridge.internal_chunk(event) {
                    return Ok(());
                }
                if observe(&mut items, &mut omitted, event)
                    && (event["sessionUpdate"] == "tool_call"
                        || event["status"] == "completed"
                        || event["status"] == "failed"
                        || updated.elapsed() >= Duration::from_millis(180))
                {
                    persist(&items, omitted).map_err(|_| EngineError::Protocol)?;
                    updated = Instant::now();
                }
                Ok(())
            })
            .await;
        session.close().await;
        if reply.is_ok() {
            for item in &mut items {
                if item.kind == "agentMessage" {
                    item.status = "completed".into();
                }
            }
        }
        persist(&items, omitted)?;
        reply.map_err(|_| Failure::Engine)?;
        let text = items
            .into_iter()
            .filter(|i| i.kind == "agentMessage" && !i.output.trim().is_empty())
            .map(|i| i.output)
            .collect::<Vec<_>>();
        if text.is_empty() {
            return Err(Failure::Engine);
        }
        Ok((text, vec![]))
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
