use super::*;
use http_body_util::{combinators::UnsyncBoxBody, BodyExt, Full, Limited, StreamBody};
use hyper::{
    body::{Bytes, Frame, Incoming},
    Request as HttpRequest, Response,
};
use std::{convert::Infallible, io};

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
        let compact = self.native && data["model"] == "aye-compact";
        if self.native {
            if (!compact && data["model"] != "aye-project") || data["stream"] != true {
                return Err(400);
            }
            let tokens = self.input_tokens();
            self.record(|work| {
                if let Some(progress) = &mut work.native_progress {
                    progress.requests = request_index + 1;
                    progress.compacting = compact;
                    progress.compactions += usize::from(compact);
                    progress.input_tokens = tokens.or(progress.input_tokens);
                }
            })
            .map_err(|_| 403u16)?;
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
        } else {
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
        let stream = futures_util::stream::try_unfold(
            (upstream, 0usize, report),
            |(mut reply, total, report)| async move {
                let Some(chunk) = reply
                    .chunk()
                    .await
                    .map_err(|_| io::Error::other("stream"))?
                else {
                    return Ok(None);
                };
                let size = total + chunk.len();
                if size > 8 * 1024 * 1024 {
                    return Err(io::Error::other("limit"));
                }
                if let Some(report) = &report {
                    report
                        .lock()
                        .map_err(|_| io::Error::other("closed"))?
                        .observe(&chunk);
                }
                Ok(Some((Frame::data(chunk), (reply, size, report))))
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
