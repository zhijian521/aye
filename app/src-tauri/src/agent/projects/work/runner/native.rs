//! Shared project receipt rendering and Server execution.
use super::*;
use crate::agent::{opencode::Endpoint, EngineError};
use tokio::net::TcpListener;

mod server;
pub(in crate::agent) use server::chat as server_chat;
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

fn project_prompt(work: &Work) -> String {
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
    input
}
