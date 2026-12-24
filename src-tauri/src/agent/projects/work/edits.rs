// 工程任务的写入与校验：准备编辑、写回原文件并核对内容、模块和检查结果。
use super::*;

pub(super) fn prepare_edits(
    workspace: &mut files::Workspace,
    edits: &[Edit],
) -> Result<Vec<PreparedEdit>> {
    let mut files = Vec::new();
    for edit in edits {
        if edit.input_hash.is_empty() {
            workspace.vacant(&edit.path)?;
            if !files::can_create(&edit.path)
                || edit.output_hash != files::digest(edit.after.as_bytes())
            {
                return Err(Failure::InvalidPlan);
            }
            files.push(PreparedEdit {
                file: None,
                before: String::new(),
                after: edit.after.clone(),
            });
            continue;
        }
        let mut file = workspace.file(&edit.path, true)?;
        let (before, crlf) = file.text()?;
        if edit.file_identity != file.identity
            || edit.input_hash != files::digest(before.as_bytes())
        {
            return Err(Failure::Conflict);
        }
        let after = files::materialize(&before, edit, crlf)?;
        if edit.output_hash != files::digest(after.as_bytes()) {
            return Err(Failure::Conflict);
        }
        files.push(PreparedEdit {
            file: Some(file),
            before,
            after,
        });
    }
    Ok(files)
}

pub(super) fn write_edits(
    workspace: &mut files::Workspace,
    edits: &mut [Edit],
    prepared: &mut [PreparedEdit],
) -> Result<()> {
    for (edit, prepared) in edits.iter_mut().zip(prepared) {
        if prepared.file.is_none() {
            let new = workspace.create(&edit.path)?;
            edit.file_identity = new.identity.clone();
            prepared.file = Some(new);
        }
        let file = prepared.file.as_mut().ok_or(Failure::WriteFailed)?;
        if let Err(error) = file.write(&prepared.after) {
            edit.state = if !edit.input_hash.is_empty() && file.write(&prepared.before).is_ok() {
                FileState::Original
            } else {
                FileState::Changed
            };
            return Err(error);
        }
        edit.state = FileState::Applied;
    }
    Ok(())
}

pub(super) fn verify_changes(
    workspace: &mut files::Workspace,
    edits: &[Edit],
) -> Result<CheckResult> {
    for edit in edits {
        let mut file = workspace.file(&edit.path, false)?;
        let (text, _) = file.text()?;
        if file.identity != edit.file_identity || files::digest(text.as_bytes()) != edit.output_hash
        {
            return Ok(CheckResult {
                exit_code: 1,
                output: CheckOutput::Changed,
                detail: Some(edit.path.clone()),
            });
        }
        if edit.path.to_ascii_lowercase().ends_with(".json")
            && serde_json::from_str::<serde_json::Value>(&text).is_err()
        {
            return Ok(CheckResult {
                exit_code: 1,
                output: CheckOutput::InvalidJson,
                detail: Some(edit.path.clone()),
            });
        }
    }
    Ok(CheckResult {
        exit_code: 0,
        output: CheckOutput::Passed,
        detail: None,
    })
}

pub(super) fn run_check(
    workspace: &mut files::Workspace,
    check: &Check,
    module_hash: Option<&str>,
) -> Result<CheckResult> {
    let path = match check {
        Check::Written => return Err(Failure::InvalidInput),
        Check::None => {
            return Ok(CheckResult {
                exit_code: 0,
                output: CheckOutput::Passed,
                detail: None,
            })
        }
        Check::Json { path } | Check::Contains { path, .. } | Check::Wasm { path, .. } => path,
    };
    let text = workspace.file(path, false).and_then(|mut file| file.text());
    let output = match (text, check) {
        (Err(_), _) => CheckOutput::FileUnavailable,
        (Ok((text, _)), Check::Wasm { module, .. }) => {
            let module = workspace.file(module, false)?.bytes(verify::MAX_MODULE)?;
            if module_hash != Some(files::digest(&module).as_str()) {
                return Err(Failure::Conflict);
            }
            return Ok(verify::wasm(&module, text.as_bytes()));
        }
        (Ok((text, _)), Check::Json { .. })
            if serde_json::from_str::<serde_json::Value>(&text).is_err() =>
        {
            CheckOutput::InvalidJson
        }
        (Ok((text, crlf)), Check::Contains { expected, .. })
            if !text.contains(&files::line_endings(expected, crlf)) =>
        {
            CheckOutput::TextMissing
        }
        _ => CheckOutput::Passed,
    };
    let exit_code = match output {
        CheckOutput::Passed => 0,
        CheckOutput::FileUnavailable => 2,
        _ => 1,
    };
    Ok(CheckResult {
        exit_code,
        output,
        detail: None,
    })
}
