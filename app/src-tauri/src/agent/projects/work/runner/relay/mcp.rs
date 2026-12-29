use super::*;

pub(super) fn names(access: Access, attached: bool) -> &'static [&'static str] {
    match access {
        Access::Selected if attached => &["propose"],
        Access::Selected => &[],
        Access::Read => &["find", "search", "read", "changes"],
        Access::Develop => &["find", "search", "read", "changes", "propose"],
    }
}

fn definition(name: &str) -> Value {
    let string = json!({"type":"string"});
    let line = json!({"type":"integer","minimum":1});
    let (description, properties) = match name {
        "find" => (
            "List eligible relative paths matching a substring. Empty query lists the first paths.",
            json!({"query": string}),
        ),
        "search" => ("Find file:line references for literal text.", json!({"query": string})),
        "read" => (
            "Read a source range before proposing an edit. Lines are 1-based and inclusive, at most 120.",
            json!({"path": string, "start": line, "end": line}),
        ),
        "changes" => ("List eligible local Git changes.", json!({})),
        "propose" => (
            "Submit all exact, unique replacements together once for host review. Does not write or run tests. New files only in development mode, using empty before.",
            json!({"edits": {
                "type": "array", "minItems": 1, "maxItems": 32,
                "items": {
                    "type": "object", "required": ["path", "before", "after"],
                    "additionalProperties": false,
                    "properties": {"path": string, "before": string, "after": string}
                }
            }}),
        ),
        _ => unreachable!(),
    };
    let required = properties.as_object().unwrap().keys().collect::<Vec<_>>();
    json!({"name":name,"description":description,"inputSchema":{"type":"object","required":required,"additionalProperties":false,"properties":properties}})
}

impl Bridge<'_> {
    fn names(&self) -> &'static [&'static str] {
        self.scoped_tools().unwrap_or_default()
    }

    pub(super) async fn rpc(&self, request: Value) -> Option<Value> {
        let id = request.get("id")?;
        let params = &request["params"];
        let result = match request["method"].as_str() {
            Some("initialize") => {
                json!({"protocolVersion":params["protocolVersion"],"capabilities":{"tools":{}},
                "serverInfo":{"name":"aye","version":env!("CARGO_PKG_VERSION")}})
            }
            Some("ping") => json!({}),
            Some("tools/list") => {
                json!({"tools":self.names().iter().map(|name|definition(name)).collect::<Vec<_>>()})
            }
            Some("tools/call") => {
                let data = self.tool(params).await;
                if let Err(reason) = data.as_ref() {
                    if let Some(name) = params["name"]
                        .as_str()
                        .filter(|name| self.names().contains(name))
                    {
                        let _ = self.record(|item| {
                            if item.activity.len() < 64 {
                                item.activity.push(Activity::failed(name, *reason))
                            }
                        });
                    }
                }
                let error = data.is_err();
                let text = match data {
                    Ok(data) => data.to_string(),
                    Err(Failure::InvalidPlan) => "Invalid proposal. Check exact unique before text, allowed paths, scope and edit limits.".into(),
                    Err(_) => "Unavailable or outside the authorized scope. Do not repeat this request.".into(),
                };
                json!({"isError":error,"content":[{"type":"text","text":text}]})
            }
            _ => {
                return Some(
                    json!({"jsonrpc":"2.0","id":id,"error":{"code":-32601,"message":"Unknown method"}}),
                )
            }
        };
        Some(json!({"jsonrpc":"2.0","id":id,"result":result}))
    }

    async fn tool(&self, params: &Value) -> Result<Value> {
        if self.calls.fetch_add(1, Ordering::Relaxed)
            >= self.budget.map_or(24, |budget| budget.tool_calls)
        {
            return Err(Failure::Budget);
        }
        let name = params["name"].as_str().ok_or(Failure::InvalidInput)?;
        if !self.names().contains(&name) {
            return Err(Failure::Boundary);
        }
        let mut args = params["arguments"]
            .as_object()
            .cloned()
            .ok_or(Failure::InvalidInput)?;
        let mut state = self.state.lock().await;
        let current = self.current()?;
        self.check_permission(&current)?;
        if !state.edits.is_empty() {
            return Err(Failure::InvalidPlan);
        }
        if name == "propose" {
            state.rejected = true;
            let tools = state.tools.as_ref().ok_or(Failure::Interrupted)?;
            let Context::Project { scope, .. } = self.context else {
                return Err(Failure::Boundary);
            };
            let mut workspace = if let Some(tree) = &tools.tree {
                tree.workspace()?
            } else {
                current_workspace(&open(scope)?, scope, &current)?
            };
            let files = if let Some(tree) = &tools.tree {
                tree.pin(&mut workspace)?
            } else {
                current
                    .handoff
                    .as_ref()
                    .map(|plan| plan.pin_versions(&mut workspace))
                    .transpose()?
                    .unwrap_or_default()
            };
            if args.len() != 1 || !args.contains_key("edits") {
                return Err(Failure::InvalidPlan);
            }
            if let Some(paths) = &tools.scope {
                if !args["edits"].as_array().is_some_and(|edits| {
                    edits.iter().all(|edit| {
                        edit["path"].as_str().is_some_and(|path| {
                            paths.iter().any(|allowed| path == allowed)
                                && !path.to_ascii_lowercase().ends_with(".wasm")
                        })
                    })
                }) {
                    return Err(Failure::Boundary);
                }
            }
            args.insert("steps".into(), json!(["proposal"]));
            let (_, mut edits) = validate_scoped(
                &Value::Object(args).to_string(),
                &tools.sources,
                self.access,
                (self.access == Access::Develop).then_some(tools.visible.as_slice()),
                Some(&mut workspace),
            )?;
            if edits.is_empty() {
                return Err(Failure::InvalidPlan);
            }
            drop(files);
            if tools.tree.is_some() {
                let tree = tools.tree.clone().ok_or(Failure::Stale)?;
                // Stage only within a host-owned tree. Recheck the attempt
                // inside the audited transaction before any bytes are written.
                self.record_result(|item| {
                    tree.stage(&mut edits)?;
                    item.activity.push(Activity::new(
                        "stage",
                        edits.iter().map(|edit| edit.path.clone()).collect(),
                    ));
                    Ok(())
                })?;
                state.edits = edits;
                return Ok(json!({"status":"staged","applied":false}));
            }
            let references = edits.iter().map(|e| e.path.clone()).collect();
            self.record(|item| item.activity.push(Activity::new(name, references)))?;
            state.edits = edits;
            return Ok(json!({"status":"proposed","applied":false}));
        }
        args.insert("tool".into(), json!(name));
        let request =
            serde_json::from_value(Value::Object(args)).map_err(|_| Failure::InvalidInput)?;
        let mut tools = state.tools.take().ok_or(Failure::Interrupted)?;
        let (tools, result) = tauri::async_runtime::spawn_blocking(move || {
            let result = (|| {
                if let Some(tree) = &tools.tree {
                    let tree = tree.clone();
                    let mut workspace = tree.workspace()?;
                    let _files = tree.pin(&mut workspace)?;
                    if matches!(request, Request::Changes) {
                        return Ok((
                            Activity::new("changes", vec![]),
                            json!({"state":"changes","paths":[]}),
                        ));
                    }
                    return tools.execute(&tree.directory, &workspace.identity, request);
                }
                let root = Path::new(&current.directory);
                let mut workspace = current
                    .handoff
                    .as_ref()
                    .map(|_| files::Workspace::open(root))
                    .transpose()?;
                let _files = match (current.handoff.as_ref(), workspace.as_mut()) {
                    (Some(plan), Some(workspace))
                        if workspace.identity == current.root_identity =>
                    {
                        plan.pin_versions(workspace)?
                    }
                    (None, None) => vec![],
                    _ => return Err(Failure::Conflict),
                };
                tools.execute(root, &current.root_identity, request)
            })();
            (tools, result)
        })
        .await
        .map_err(|_| Failure::Storage)?;
        if matches!(result, Err(Failure::Budget)) {
            self.calls.fetch_max(
                self.budget.map_or(24, |budget| budget.tool_calls) + 1,
                Ordering::Relaxed,
            );
            return Err(Failure::Budget);
        }
        state.tools = Some(tools);
        let (activity, data) = result?;
        let tools = state.tools.as_ref().ok_or(Failure::Interrupted)?;
        self.record_result(|item| tools.record(item, activity))?;
        Ok(data)
    }
}
