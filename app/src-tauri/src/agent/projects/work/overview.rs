use super::*;
use serde_json::{json, Value};

const LIMIT: usize = 12 * 1024;

// Start with named files and likely entry points. The engine can continue with project tools.
fn automatic_paths(work: &Work, entries: &[files::Candidate]) -> Vec<String> {
    let goal = work.objective.to_lowercase().replace('\\', "/");
    let terms: Vec<_> = goal
        .split(|ch: char| !ch.is_alphanumeric() && ch != '_' && ch != '-')
        .filter(|term| {
            term.chars().count() >= 3
                && !matches!(
                    *term,
                    "the"
                        | "and"
                        | "for"
                        | "file"
                        | "read"
                        | "project"
                        | "src"
                        | "this"
                        | "how"
                        | "does"
                        | "code"
                )
        })
        .take(32)
        .collect();
    let mut ranked = vec![];
    for entry in entries {
        if entry.size == 0
            || work
                .paths
                .iter()
                .any(|path| path.eq_ignore_ascii_case(&entry.path))
        {
            continue;
        }
        let path = entry.path.to_lowercase();
        let name = path.rsplit('/').next().unwrap_or_default();
        let stem = name.split('.').next().unwrap_or_default();
        let priority = if goal.contains(&path) || goal.contains(name) {
            0
        } else if stem.chars().count() >= 3 && goal.contains(stem) {
            1
        } else if terms
            .iter()
            .any(|term| path.split('/').any(|part| part.contains(term)))
        {
            2
        } else if let Some(hint) = &entry.hint {
            match (hint.root.is_empty(), hint.kind) {
                (true, "readme") => 3,
                (true, "manifest") => 4,
                (true, _) => 5,
                (false, "manifest") => 6,
                (false, "entry") => 7,
                _ => 8,
            }
        } else if matches!(
            path.rsplit('.').next(),
            Some(
                "ts" | "tsx"
                    | "js"
                    | "jsx"
                    | "py"
                    | "rs"
                    | "go"
                    | "java"
                    | "vue"
                    | "cs"
                    | "cpp"
                    | "c"
                    | "swift"
                    | "kt"
                    | "svelte"
                    | "md"
                    | "txt"
            )
        ) {
            9
        } else {
            continue;
        };
        ranked.push((priority, path.matches('/').count(), &entry.path));
    }
    ranked.sort_unstable();
    let has_match = ranked.first().is_some_and(|(rank, _, _)| *rank < 9);
    ranked
        .into_iter()
        .filter(|(rank, _, _)| !has_match || *rank < 9)
        .take(if has_match { 6 } else { 2 })
        .map(|(_, _, path)| path.clone())
        .collect()
}

#[derive(Serialize)]
pub(super) struct Hint {
    root: String,
    kind: &'static str,
}

// Only metadata is returned to the composer. A src/ entry belongs to its parent project.
pub(super) fn hint(path: &str) -> Option<Hint> {
    let (mut root, name) = path.rsplit_once('/').unwrap_or(("", path));
    let kind = match name.to_ascii_lowercase().as_str() {
        "readme.md" | "readme.txt" => "readme",
        "package.json" | "cargo.toml" | "pyproject.toml" | "requirements.txt" | "composer.json"
        | "pubspec.yaml" => "manifest",
        "main.ts" | "main.tsx" | "main.js" | "main.jsx" | "index.ts" | "index.tsx" | "index.js"
        | "index.jsx" | "main.rs" | "lib.rs" | "main.go" | "main.py" | "app.py" | "app.vue"
        | "app.tsx" | "app.jsx" | "main.java" | "main.cpp" | "main.c" | "program.cs"
        | "index.html" => {
            if root == "src" {
                root = "";
            } else if let Some(parent) = root.strip_suffix("/src") {
                root = parent;
            }
            "entry"
        }
        _ => return None,
    };
    Some(Hint {
        root: root.to_owned(),
        kind,
    })
}

// Keep only structural facts and content versions in the private receipt.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Evidence {
    path: String,
    reference: String,
    version: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    facts: Vec<String>,
}

impl Evidence {
    pub(super) fn summary(&self) -> Value {
        json!({"role":hint(&self.path).map(|h|h.kind).unwrap_or("source"), "reference":self.reference, "facts":self.facts})
    }
}

// Extract only known names from the exact material included in the prompt.
// Never copy arbitrary script values, project descriptions or dependencies into history.
fn facts(path: &str, excerpt: &str) -> Vec<String> {
    if path.rsplit('/').next() != Some("package.json") {
        return vec![];
    }
    let Ok(package) = serde_json::from_str::<Value>(excerpt) else {
        return vec![];
    };
    let mut facts = vec![];
    for name in [
        "vue",
        "react",
        "svelte",
        "next",
        "vite",
        "typescript",
        "@tauri-apps/api",
        "express",
    ] {
        if ["dependencies", "devDependencies"]
            .iter()
            .any(|key| package[*key][name].is_string())
        {
            facts.push(name.to_string());
        }
    }
    for name in ["dev", "build", "test", "verify", "lint", "typecheck"] {
        if package["scripts"][name].is_string() {
            facts.push(format!("script {name}"));
        }
    }
    facts
}

pub(super) fn remember(work: &mut Work, path: &str, reference: String, text: &str, excerpt: &str) {
    work.evidence.retain(|item| item.path != path);
    if work.evidence.len() >= 16 {
        work.evidence.remove(0);
    }
    work.evidence.push(Evidence {
        path: path.into(),
        reference,
        version: files::digest(text.as_bytes()),
        facts: facts(path, excerpt),
    });
}

fn excerpt(path: &str, text: &str, limit: usize) -> Result<Value> {
    let mut lines = vec![];
    let mut bytes = 0;
    for line in text.lines().take(120) {
        bytes += line.len() + 1;
        if bytes > limit {
            break;
        }
        lines.push(line);
    }
    while !lines.is_empty() {
        let data = json!({"path":path,"start":1,"end":lines.len(),"text":lines.join("\n")});
        if data.to_string().len() <= limit
            && !data["text"].as_str().unwrap_or_default().trim().is_empty()
        {
            return Ok(data);
        }
        lines.pop();
    }
    Err(if text.trim().is_empty() {
        Failure::FileUnavailable
    } else {
        Failure::Budget
    })
}

pub(super) fn collect(
    work: &mut Work,
    workspace: &mut files::Workspace,
    entries: &[files::Candidate],
    sources: &[Source],
    previous: Option<&Work>,
) -> Result<(String, usize)> {
    let mut previous = previous.filter(|prior| can_continue(work, prior));
    if let Some(prior) = previous {
        if work.access == Access::Selected
            && (!prior.evidence.is_empty() || !prior.edits.is_empty())
        {
            previous = None;
        } else {
            // Applied edits supersede old line numbers and facts. Include new files too.
            let mut evidence = prior.evidence.clone();
            for edit in prior.edits.iter().filter(|e| e.state == FileState::Applied) {
                evidence.retain(|item| item.path != edit.path);
                evidence.push(Evidence {
                    path: edit.path.clone(),
                    reference: edit.path.clone(),
                    version: edit.output_hash.clone(),
                    facts: vec![],
                });
            }
            for item in evidence {
                let valid = entries.iter().any(|entry| entry.path == item.path)
                    && workspace
                        .file(&item.path, false)
                        .and_then(|mut f| f.text())
                        .is_ok_and(|(text, _)| files::digest(text.as_bytes()) == item.version);
                if valid {
                    if work.evidence.len() == 16 {
                        work.evidence.remove(0);
                    }
                    work.evidence.push(item);
                } else {
                    previous = None;
                    work.activity
                        .push(Activity::new("outdated", vec![item.reference.clone()]));
                }
            }
            if !work.evidence.is_empty() {
                work.activity.push(Activity::new(
                    "summary",
                    work.evidence.iter().map(|e| e.reference.clone()).collect(),
                ));
            }
        }
    }
    for source in sources {
        let reference = format!("{}:1-{}", source.path, source.text.lines().count().max(1));
        work.activity
            .push(Activity::new("attached", vec![reference.clone()]));
        remember(work, &source.path, reference, &source.text, &source.text);
    }
    let mut excerpts = vec![];
    let paths = if work.auto_read {
        Some(automatic_paths(work, entries))
    } else {
        work.overview.clone()
    };
    if let Some(paths) = paths {
        let origin = if work.auto_read {
            "automatic"
        } else {
            "overview"
        };
        if paths.is_empty() && sources.is_empty() {
            work.activity.push(Activity::new(origin, vec![]));
        }
        let mut remaining = LIMIT - 2;
        let paths: Vec<_> = paths
            .into_iter()
            .filter(|path| {
                !sources
                    .iter()
                    .any(|s| s.path.to_lowercase() == path.to_lowercase())
            })
            .collect();
        for (index, path) in paths.iter().enumerate() {
            if !entries
                .iter()
                .any(|entry| entry.path == *path && (work.auto_read || entry.hint.is_some()))
            {
                let mut event = Activity::failed(origin, Failure::FileUnavailable);
                if hint(path).is_some() && path.split('/').all(files::eligible) {
                    event.references.push(path.clone());
                }
                work.activity.push(event);
                continue;
            }
            let allocation = remaining / (paths.len() - index);
            let result = workspace
                .file(path, false)
                .and_then(|mut f| f.text())
                .and_then(|(text, _)| {
                    let data = excerpt(path, &text, allocation.saturating_sub(1))?;
                    let reference = format!("{path}:1-{}", data["end"]);
                    remember(
                        work,
                        path,
                        reference.clone(),
                        &text,
                        data["text"].as_str().unwrap_or_default(),
                    );
                    work.activity.push(Activity::new(origin, vec![reference]));
                    remaining -= data.to_string().len() + 1;
                    excerpts.push(data);
                    Ok(())
                });
            if let Err(reason) = result {
                let mut event = Activity::failed(origin, reason);
                event.references.push(path.clone());
                work.activity.push(event);
            }
        }
    }
    let used = if excerpts.is_empty() {
        0
    } else {
        json!(excerpts).to_string().len()
    };
    Ok((prompt(work, sources, previous, &excerpts)?, used))
}
