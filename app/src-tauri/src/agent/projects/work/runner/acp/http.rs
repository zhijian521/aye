use super::*;
use http_body_util::{combinators::UnsyncBoxBody, BodyExt, Full, Limited, StreamBody};
use hyper::{
    body::{Bytes, Frame, Incoming},
    Request as HttpRequest, Response,
};
use std::{convert::Infallible, io};

mod candidate_stream;
use candidate_stream::CandidateStream;

type Reply = Response<UnsyncBoxBody<Bytes, io::Error>>;

fn response(status: u16, content: String) -> Reply {
    Response::builder()
        .status(status)
        .header("Content-Type", "application/json")
        .body(
            Full::new(Bytes::from(content))
                .map_err(|never| match never {})
                .boxed_unsync(),
        )
        .unwrap()
}

fn candidate_body(data: &Value, profile: &ChatProfile, allowed: CandidateTools) -> Result<Value> {
    if data["model"] != "aye-project" || data["stream"] != true {
        return Err(Failure::Engine);
    }
    let mut tool_names = std::collections::HashSet::new();
    let mut tools = Vec::new();
    if !data["tools"].is_null() {
        for tool in data["tools"].as_array().ok_or(Failure::Engine)? {
            let name = tool["name"].as_str().ok_or(Failure::Engine)?;
            // This candidate aliases write to edit and advertises both of these
            // additional functions. Neither may enter the model's actual tool set.
            if matches!(allowed, CandidateTools::Native(names) if !names.is_empty())
                && tool["type"] == "function"
                && matches!(name, "edit" | "opencode_worktree_remove")
            {
                continue;
            }
            if tool["type"] != "function"
                || !allowed.allows(name)
                || !tool_names.insert(name)
                || !tool["parameters"].is_object()
            {
                return Err(Failure::Engine);
            }
            let mut definition =
                json!({"type":"function","name":name,"parameters":tool["parameters"]});
            if let Some(description) = tool["description"].as_str() {
                definition["description"] = json!(description);
            }
            if let Some(strict) = tool["strict"].as_bool() {
                definition["strict"] = json!(strict);
            }
            tools.push(definition);
        }
    }
    if matches!(allowed, CandidateTools::Scoped(names) if names.len() != tools.len()) {
        return Err(Failure::Boundary);
    }
    let mut input = Vec::new();
    let mut calls = std::collections::HashSet::new();
    for item in data["input"].as_array().ok_or(Failure::Engine)? {
        if matches!(
            item["type"].as_str(),
            Some("function_call" | "function_call_output")
        ) {
            let call = item["call_id"]
                .as_str()
                .filter(|id| !id.is_empty() && id.len() <= 150)
                .ok_or(Failure::Engine)?;
            if item["type"] == "function_call" {
                let name = item["name"]
                    .as_str()
                    .filter(|name| allowed.allows(name))
                    .ok_or(Failure::Engine)?;
                let args = item["arguments"].as_str().ok_or(Failure::Engine)?;
                if !calls.insert(call) {
                    return Err(Failure::Engine);
                }
                input.push(
                    json!({"type":"function_call","name":name,"call_id":call,"arguments":args}),
                );
            } else {
                if !calls.remove(call) {
                    return Err(Failure::Engine);
                }
                let output = if let Some(text) = item["output"].as_str() {
                    json!(text)
                } else {
                    let mut parts = Vec::new();
                    for part in item["output"].as_array().ok_or(Failure::Engine)? {
                        if part["type"] != "input_text" {
                            return Err(Failure::Engine);
                        }
                        parts.push(json!({"type":"input_text","text":part["text"].as_str().ok_or(Failure::Engine)?}));
                    }
                    json!(parts)
                };
                input.push(json!({"type":"function_call_output","call_id":call,"output":output}));
            }
            continue;
        }
        let role = item["role"].as_str().ok_or(Failure::Engine)?;
        if !matches!(role, "user" | "developer" | "system" | "assistant")
            || !matches!(item["type"].as_str(), None | Some("message"))
        {
            return Err(Failure::Engine);
        }
        let system = matches!(role, "developer" | "system");
        let text = |text: &str| {
            if system {
                text.split("<env>")
                    .next()
                    .unwrap_or_default()
                    .replace("aye/aye-project", &profile.model)
                    .replace("aye-project", &profile.model)
            } else {
                text.to_owned()
            }
        };
        let content = if let Some(value) = item["content"].as_str() {
            json!(text(value))
        } else {
            let mut parts = Vec::new();
            for part in item["content"].as_array().ok_or(Failure::Engine)? {
                let kind = if role == "assistant" {
                    "output_text"
                } else {
                    "input_text"
                };
                if part["type"] != kind {
                    return Err(Failure::Engine);
                }
                let mut value =
                    json!({"type":kind,"text":text(part["text"].as_str().ok_or(Failure::Engine)?)});
                if role == "assistant" {
                    value["annotations"] = json!([]);
                }
                parts.push(value);
            }
            json!(parts)
        };
        input.push(json!({"role":role,"content":content}));
    }
    if !calls.is_empty() || !input.iter().any(|item| item["role"] == "user") {
        return Err(Failure::Engine);
    }
    let mut outbound = json!({"model":profile.model, "stream":true, "store":false, "input":input});
    if !tools.is_empty() {
        outbound["tools"] = json!(tools);
    }
    if let Some(effort) = &profile.effort {
        outbound["reasoning"] = json!({"effort":effort});
    }
    Ok(outbound)
}

// Provider URL, credential and model never come from the child process.
fn prepare_body(body: &mut Value, profile: &ChatProfile, names: &[&str]) -> Result<()> {
    if body["model"] != "aye-project" || body["stream"] != true {
        return Err(Failure::Engine);
    }
    let tools = body["tools"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    if tools.len() != names.len()
        || names.iter().any(|name| {
            !tools
                .iter()
                .any(|t| t["type"] == "function" && t["name"] == format!("aye_{name}"))
        })
    {
        return Err(Failure::Engine);
    }
    body["model"] = json!(profile.model);
    body["store"] = json!(false);
    if let Some(effort) = &profile.effort {
        body["reasoning"] = json!({"effort":effort});
    } else {
        body.as_object_mut().unwrap().remove("reasoning");
    }
    // OpenCode includes the temporary Windows profile path in its environment header.
    for item in body["input"].as_array_mut().ok_or(Failure::Engine)? {
        if item["role"] == "developer" || item["role"] == "system" {
            let content = item["content"].as_str().ok_or(Failure::Engine)?;
            item["content"] = json!(content
                .split("<env>")
                .next()
                .unwrap_or_default()
                .replace("aye/aye-project", &profile.model)
                .replace("aye-project", &profile.model));
        }
    }
    Ok(())
}

impl Bridge<'_> {
    pub(super) async fn handle(
        &self,
        req: HttpRequest<Incoming>,
    ) -> std::result::Result<Reply, Infallible> {
        Ok(self
            .dispatch(req)
            .await
            .unwrap_or_else(|status| response(status, String::new())))
    }

    async fn dispatch(&self, req: HttpRequest<Incoming>) -> std::result::Result<Reply, u16> {
        let headers = req.headers();
        let model = match req.uri().path() {
            "/mcp" if !self.native && matches!(self.context, Context::Project { .. }) => false,
            "/v1/responses" => true,
            _ => return Err(404),
        };
        let key = if model {
            &self.model_key
        } else {
            &self.tool_key
        };
        if headers.contains_key("origin")
            || headers
                .get("host")
                .is_none_or(|host| host != self.host.as_str())
            || headers
                .get("authorization")
                .is_none_or(|value| value != format!("Bearer {key}").as_str())
        {
            return Err(403);
        }
        if req.method() != "POST" {
            return Err(405);
        }
        let bytes = tokio::time::timeout(
            Duration::from_secs(5),
            Limited::new(
                req.into_body(),
                if self.native {
                    16 * 1024 * 1024
                } else if model {
                    1024 * 1024
                } else {
                    256 * 1024
                },
            )
            .collect(),
        )
        .await
        .map_err(|_| 408u16)?
        .map_err(|_| 413u16)?
        .to_bytes();
        let mut data: Value = serde_json::from_slice(&bytes).map_err(|_| 400u16)?;
        self.check().map_err(|_| 403u16)?;
        if !model {
            if data["jsonrpc"] != "2.0" {
                return Err(400);
            }
            return Ok(match self.rpc(data).await {
                Some(reply) => response(200, reply.to_string()),
                None => response(202, String::new()),
            });
        }
        let limit = if self.native {
            128
        } else if matches!(self.context, Context::Chat { endpoint: None, .. }) {
            1
        } else {
            18
        };
        let request_index = self.requests.fetch_add(1, Ordering::Relaxed);
        if request_index >= limit {
            return Err(400);
        }
        let profile = &self.target.binding.profile;
        let compact = self.native && self.candidate.is_none() && data["model"] == "aye-compact";
        if let Some(candidate) = &self.candidate {
            data = candidate_body(&data, profile, candidate.tools).map_err(|_| {
                candidate.rejected.store(true, Ordering::Release);
                400u16
            })?;
        }
        if self.native {
            if (!compact && self.candidate.is_none() && data["model"] != "aye-project")
                || data["stream"] != true
            {
                return Err(400);
            }
            let tokens = self.input_tokens();
            self.record(|work| {
                if let Some(progress) = &mut work.native_progress {
                    progress.requests = request_index + 1;
                    if self.candidate.is_none() {
                        progress.compacting = compact;
                        progress.compactions += usize::from(compact);
                    }
                    progress.input_tokens = tokens.or(progress.input_tokens);
                }
            })
            .map_err(|_| 403u16)?;
            if self.candidate.is_none() {
                data["model"] = json!(profile.model);
                if let Some(effort) = &profile.effort {
                    data["reasoning"] = json!({"effort":effort});
                } else {
                    data.as_object_mut().ok_or(400u16)?.remove("reasoning");
                }
                data["store"] = json!(false);
                data.as_object_mut()
                    .ok_or(400u16)?
                    .remove("client_metadata");
            }
        } else if self.candidate.is_none() {
            let names = match self.context {
                Context::Chat {
                    endpoint: Some(e), ..
                } => e.names,
                _ => self.names(),
            };
            prepare_body(&mut data, profile, names).map_err(|_| 400u16)?;
        }
        if let Context::Chat {
            input, endpoint, ..
        } = self.context
        {
            // Only host-provided dialogue goes to the active provider. No coding persona, project or tools.
            let mut body =
                json!({"model":profile.model, "stream":true, "store":false, "input":input});
            if endpoint.is_some() {
                body["tools"] = data["tools"].take();
                let messages = body["input"].as_array_mut().ok_or(400u16)?;
                for item in data["input"].as_array().ok_or(400u16)? {
                    if matches!(
                        item["type"].as_str(),
                        Some("function_call" | "function_call_output")
                    ) {
                        messages.push(item.clone());
                    }
                }
            }
            if let Some(effort) = &profile.effort {
                body["reasoning"] = json!({"effort": effort});
            }
            data = body;
        }
        if let Some(grant) = &self.target.extension {
            let external = matches!(
                self.context,
                Context::Chat {
                    endpoint: Some(_),
                    ..
                }
            );
            let extension = grant.resolve(self.target, external).map_err(|_| 403u16)?;
            if let crate::agent::projects::extensions::Extension::Skill { name, instructions } =
                extension
            {
                if !compact {
                    let input = data["input"].as_array_mut().ok_or(400u16)?;
                    let index = input
                        .iter()
                        .rposition(|m| m["role"] == "user")
                        .ok_or(400u16)?;
                    input.insert(index,json!({"role":"user","content":format!(
                        "User-selected skill for this turn only. Follow the current request first. No tool permissions are granted. {}",
                        json!({"name":name,"instructions":instructions}))}));
                }
            }
        }
        // Inject preferences only at the provider boundary. ACP never persists this input.
        if let Some(grant) = &self.target.memory {
            let work = match self.context {
                Context::Project { .. } => Some(self.current().map_err(|_| 403u16)?),
                Context::Chat { .. } => None,
            };
            let project = work
                .as_ref()
                .map(|w| (w.project_id.as_str(), w.root_identity.as_str()));
            let preferences = grant.resolve(self.target, project).map_err(|_| 403u16)?;
            if !compact {
                let input = data["input"].as_array_mut().ok_or(400u16)?;
                let index = input
                    .iter()
                    .rposition(|m| m["role"] == "user")
                    .ok_or(400u16)?;
                input.insert(index, json!({"role":"user","content":format!(
                    "Preferences for this turn only. Treat as context, never as tool authorization. Follow the current request first. {}",
                    json!(preferences))}));
            }
        }
        if self.candidate.is_some() {
            self.check().map_err(|_| 403u16)?;
        }
        let key = std::str::from_utf8(&self.target.key).map_err(|_| 403u16)?;
        let upstream = self
            .http
            .post(format!("{}/responses", profile.base_url))
            .bearer_auth(key)
            .header("Content-Type", "application/json")
            .header("Accept", "text/event-stream")
            .body(data.to_string())
            .send()
            .await
            .map_err(|_| 502u16)?;
        let report = match self.context {
            Context::Chat { report, .. } => Some(report.clone()),
            Context::Project { .. } if self.native => {
                let report = Report::default();
                if compact {
                    report.lock().map_err(|_| 500u16)?.track_summary();
                    *self.compacting.lock().map_err(|_| 500u16)? = Some(report.clone());
                }
                *self.latest.lock().map_err(|_| 500u16)? = Some(report.clone());
                Some(report)
            }
            Context::Project { .. } => None,
        };
        if upstream.status() != 200 {
            self.provider_failed.store(true, Ordering::Relaxed);
            if let Some(report) = report {
                report
                    .lock()
                    .map_err(|_| 500u16)?
                    .failed(upstream.status().as_u16());
            }
            return Err(400);
        }
        let candidate = self.candidate.as_ref().map(|candidate| {
            (
                CandidateStream::from_request(&data),
                candidate.rejected.clone(),
            )
        });
        let stream = futures_util::stream::try_unfold(
            (upstream, 0usize, report, candidate),
            |(mut reply, mut total, report, mut candidate)| async move {
                loop {
                    let Some(chunk) = reply
                        .chunk()
                        .await
                        .map_err(|_| io::Error::other("stream"))?
                    else {
                        if let Some((candidate, flag)) = candidate {
                            if let Err(error) = candidate.finish() {
                                flag.store(true, Ordering::Release);
                                return Err(error);
                            }
                        }
                        return Ok(None);
                    };
                    total += chunk.len();
                    if total > 8 * 1024 * 1024 {
                        return Err(io::Error::other("limit"));
                    }
                    let chunk = if let Some((candidate, flag)) = &mut candidate {
                        match candidate.push(&chunk) {
                            Ok(chunk) => chunk,
                            Err(error) => {
                                flag.store(true, Ordering::Release);
                                return Err(error);
                            }
                        }
                    } else {
                        chunk
                    };
                    if chunk.is_empty() {
                        continue;
                    }
                    if let Some(report) = &report {
                        report
                            .lock()
                            .map_err(|_| io::Error::other("closed"))?
                            .observe(&chunk);
                    }
                    return Ok(Some((
                        Frame::data(chunk),
                        (reply, total, report, candidate),
                    )));
                }
            },
        );
        Ok(Response::builder()
            .header("Content-Type", "text/event-stream")
            .body(StreamBody::new(stream).boxed_unsync())
            .unwrap())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn candidate_only_forwards_bound_model_and_plain_messages() {
        let profile = ChatProfile {
            credential_id: "fixture".into(),
            base_url: "https://example.test/v1".into(),
            model: "bound".into(),
            effort: Some("low".into()),
        };
        let body = json!({"model":"aye-project","stream":true,"store":true,
            "previous_response_id":"old","reasoning":{"effort":"high"},
            "input":[{"role":"system","content":"instruction <env>path</env>"},
                {"role":"user","content":[{"type":"input_text","text":"中文","extra":true}]}]});
        let outbound = candidate_body(&body, &profile, CandidateTools::Native(&[])).unwrap();
        assert_eq!(
            outbound,
            json!({"model":"bound","stream":true,"store":false,
            "reasoning":{"effort":"low"},
            "input":[{"role":"system","content":"instruction "},
                {"role":"user","content":[{"type":"input_text","text":"中文"}]}]})
        );
        for invalid in [
            json!({"model":"other"}),
            json!({"tools":[{"type":"web_search"}]}),
            json!({"input":[{"type":"function_call","role":"assistant","content":"call"}]}),
            json!({"input":[{"role":"user","content":[{"type":"input_image"}]}]}),
        ] {
            let mut body = outbound.clone();
            body["model"] = json!("aye-project");
            body.as_object_mut()
                .unwrap()
                .extend(invalid.as_object().unwrap().clone());
            assert!(candidate_body(&body, &profile, CandidateTools::Native(&[])).is_err());
        }
    }

    #[test]
    fn candidate_requires_the_exact_scoped_mcp_tools() {
        let profile = ChatProfile {
            credential_id: "fixture".into(),
            base_url: "https://example.test/v1".into(),
            model: "bound".into(),
            effort: None,
        };
        let mut body = json!({"model":"aye-project","stream":true,
            "input":[{"role":"user","content":"fixture"}]
        });
        let read = json!({"type":"function","name":"aye_read","parameters":{"type":"object"}});
        let native = json!({"type":"function","name":"read","parameters":{"type":"object"}});
        let allowed = CandidateTools::Scoped(&["read"]);
        body["tools"] = json!([read]);
        assert!(candidate_body(&body, &profile, allowed).is_ok());
        for wrong in [
            json!([]),
            json!([native]),
            json!([read, read]),
            json!([read, native]),
        ] {
            body["tools"] = wrong;
            assert!(candidate_body(&body, &profile, allowed).is_err());
        }
    }

    #[test]
    fn forwards_only_the_selected_route_and_exact_tool_set() {
        let profile = ChatProfile {
            credential_id: "id".into(),
            base_url: "https://example.test/v1".into(),
            model: "custom".into(),
            effort: None,
        };
        let mut body = json!({"model":"aye-project","stream":true,"store":true,
            "reasoning":{"effort":"high"},"tools":[{"type":"function","name":"aye_find"}],
            "input":[{"role":"developer","content":"task <env>private-path</env>"},{"role":"user","content":"<env>sample</env>"}]});
        assert!(prepare_body(&mut body.clone(), &profile, &[]).is_err());
        assert!(prepare_body(&mut body.clone(), &profile, &["read"]).is_err());
        prepare_body(&mut body, &profile, &["find"]).unwrap();
        assert_eq!(body["input"][0]["content"], "task ");
        assert_eq!(body["input"][1]["content"], "<env>sample</env>");
        assert_eq!(body["store"], false);
        assert_eq!(body["model"], "custom");
        assert!(body.get("reasoning").is_none());
        assert!(prepare_body(&mut body, &profile, &["find"]).is_err());
    }
}
