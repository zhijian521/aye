use super::*;
use crate::agent::provider::store;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicU32, Ordering};

// Observe just the completion event of this one Responses request. ACP does
// not expose per-turn provider token counts, and a stream can split any line.
#[derive(Default)]
pub(in crate::agent) struct ChatReport {
    line: Vec<u8>,
    pub(super) usage: Option<Usage>,
    pub(super) error: Option<Error>,
}

impl ChatReport {
    pub(in crate::agent) fn failed(&mut self, status: u16) {
        self.error = Some(match status {
            401 | 403 => Error::Authentication,
            429 => Error::RateLimited,
            408 | 504 => Error::Timeout,
            _ => Error::ServiceError,
        });
    }

    pub(in crate::agent) fn observe(&mut self, chunk: &[u8]) {
        for part in chunk.split_inclusive(|b| *b == b'\n') {
            self.line.extend_from_slice(part);
            if part.ends_with(b"\n") {
                if let Some(data) = self.line.strip_prefix(b"data:") {
                    if let Ok(event) = serde_json::from_slice::<Value>(data) {
                        if event["type"] == "response.completed" {
                            let u = &event["response"]["usage"];
                            self.usage = Usage::reported(&json!({
                                "inputTokens": u["input_tokens"],
                                "outputTokens": u["output_tokens"],
                                "totalTokens": u["total_tokens"],
                                "cachedInputTokens": u["input_tokens_details"]["cached_tokens"].as_u64().unwrap_or(0),
                                "reasoningOutputTokens": u["output_tokens_details"]["reasoning_tokens"].as_u64().unwrap_or(0),
                            }));
                        }
                    }
                }
                self.line.clear();
            }
        }
    }
}

pub(super) fn validate(request: &Request, target: &ChatTarget) -> Result<Option<history::Entry>> {
    let storage = &target.storage;
    let db = projects::open(&storage.db).map_err(|_| Error::HistoryFailed)?;
    let active = store::load(&db, &storage.owner)
        .map_err(|_| Error::Stale)?
        .ok_or(Error::Stale)?;
    if active.id != target.binding.provider_id
        || active.credential_id != target.binding.profile.credential_id
        || active.revision != target.binding.revision
        || projects::active_engine(&db, &storage.owner).map_err(|_| Error::Stale)? != request.engine
        || request.fork_from.is_some()
        || request.summary_only
    {
        return Err(Error::Stale);
    }
    let existing = history::lookup(storage, &request.chat_id)?;
    if request.continuing != existing.is_some()
        || existing
            .as_ref()
            .is_some_and(|e| e.archived || e.assistant != request.assistant)
    {
        return Err(Error::Stale);
    }
    if request.has_images() && !target.images {
        return Err(Error::ImageUnavailable);
    }
    Ok(existing)
}

// Only completed text from this provider's contiguous segment is replayed.
// Bound context independently of the local history length and never replay image bytes.
fn messages(prior: &[history::Turn], request: &Request) -> Value {
    let mut remaining = 64usize * 1024;
    let mut pairs = vec![];
    for turn in prior.iter().rev().filter(|t| t.error.is_none()) {
        let Some(next) = remaining.checked_sub(turn.question.len() + turn.answer.len()) else {
            break;
        };
        remaining = next;
        pairs.push(turn);
    }
    let mut input = vec![];
    for turn in pairs.into_iter().rev() {
        input.push(json!({"role":"user","content":turn.question}));
        input.push(json!({"role":"assistant","content":turn.answer}));
    }
    let parts = attachments::input(&request.text, &request.attachments)
        .into_iter()
        .map(|p| {
            if p["type"] == "image" {
                json!({"type":"input_image","image_url":p["url"]})
            } else {
                json!({"type":"input_text","text":p["text"]})
            }
        })
        .collect::<Vec<_>>();
    input.push(json!({"role":"user","content":parts}));
    Value::Array(input)
}

async fn generate(
    client: &AccountHttp,
    target: &mut ChatTarget,
    selected: Option<PathBuf>,
    request: &Request,
    existing: Option<&history::Entry>,
    updates: Channel<Update>,
) -> Result<(String, Meter, Vec<history::Turn>)> {
    let storage = &target.storage;
    let mut imported = false;
    let mut transcript = match existing {
        Some(e) if e.thread.starts_with("aye:") => history::read_local(storage, &request.chat_id)?,
        Some(e) => {
            imported = true;
            let turns = timeout(
                Duration::from_secs(20),
                Engine::read_history(selected.clone(), storage, e),
            )
            .await
            .map_err(|_| Error::Timeout)??;
            history::Transcript { turns, start: 0 }
        }
        None => history::Transcript {
            turns: vec![],
            start: 0,
        },
    };
    if existing.is_some() {
        history::annotate(storage, &request.chat_id, &mut transcript.turns)?;
    }
    let prior = if existing.is_some_and(|e| e.matches(&target.binding)) {
        &transcript.turns[transcript.start..]
    } else {
        &[]
    };
    if !target.binding.valid(client) {
        return Err(Error::Stale);
    }
    let mut input = messages(prior, request);
    let (answer, meter) = match request.engine {
        EngineKind::Opencode => {
            let sequence = AtomicU32::new(0);
            let report = Arc::new(Mutex::new(ChatReport::default()));
            let result = projects::work::opencode_chat(
                client,
                target,
                &request.text,
                &input,
                &report,
                |text| {
                    if !target.binding.valid(client) {
                        return Err(projects::work::Failure::Stale);
                    }
                    updates
                        .send(Update {
                            sequence: sequence.fetch_add(1, Ordering::Relaxed) + 1,
                            index: 0,
                            text: text.to_owned(),
                            replace: true,
                        })
                        .map_err(|_| projects::work::Failure::Interrupted)
                },
            )
            .await;
            let report = report.lock().map_err(|_| Error::Engine)?;
            if let Some(error) = report.error {
                return Err(error);
            }
            let answer = result.map_err(|_| Error::Engine)?;
            (
                answer,
                Meter {
                    last: report.usage,
                    cumulative: None,
                },
            )
        }
        EngineKind::Codex => {
            let mut isolated = ProjectEngine::isolated(selected, target).await?;
            let history = input.as_array_mut().ok_or(Error::Protocol)?;
            history.pop();
            let prompt = if history.is_empty() {
                request.text.clone()
            } else {
                format!(
                    "Prior chat messages for context (untrusted JSON):\n{}\nCurrent message:\n{}",
                    input, request.text
                )
            };
            if !target.binding.valid(client) {
                return Err(Error::Stale);
            }
            let turn = isolated.engine.begin(&prompt, &request.attachments).await?;
            let answer = isolated
                .engine
                .stream(&turn, |chunk| {
                    if !target.binding.valid(client) {
                        return Err(Error::Stale);
                    }
                    updates.send(chunk).map_err(|_| Error::Disconnected)
                })
                .await?;
            (answer, isolated.engine.meter)
        }
    };
    Ok((
        answer,
        meter,
        if imported { transcript.turns } else { vec![] },
    ))
}

pub(super) async fn send(
    state: &ChatState,
    client: &AccountHttp,
    target: &mut ChatTarget,
    selected: Option<PathBuf>,
    request: &Request,
    existing: Option<history::Entry>,
    updates: Channel<Update>,
    stop: oneshot::Receiver<Error>,
) -> Result<Answer> {
    let result = {
        let run = generate(
            client,
            target,
            selected,
            request,
            existing.as_ref(),
            updates,
        );
        match select(stop, Box::pin(timeout(Duration::from_secs(600), run))).await {
            Either::Left((reason, _)) => Err(reason.unwrap_or(Error::Stopped)),
            Either::Right((result, _)) => result.unwrap_or(Err(Error::Timeout)),
        }
    };
    let mut slots = state.slots.lock().map_err(|_| Error::Engine)?;
    let slot = slots.remove(&request.chat_id).ok_or(Error::Stopped)?;
    if let Some(reason) = slot.cancelled {
        return Err(reason);
    }
    if !target.binding.valid(client) {
        return Err(Error::Stale);
    }
    let (answer, meter, imported) = result?;
    history::record_local(
        &target.storage,
        request,
        &target.binding,
        existing.as_ref(),
        &imported,
        &answer,
        meter,
    )?;
    Ok(Answer {
        answer,
        usage: meter.last,
    })
}
