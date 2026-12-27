//! An opt-in, read-only snapshot. The guest displays its own console. Never run project code on the host.
use super::*;
use crate::agent::windows::verified_binary;
use std::{env, io::Write, path::PathBuf};
use windows::Win32::System::SystemInformation::GetSystemDirectoryW;

fn system_sandbox() -> Result<PathBuf> {
    let mut path = [0u16; 512];
    let len = unsafe { GetSystemDirectoryW(Some(&mut path)) } as usize;
    if len == 0 || len >= path.len() {
        return Err(Failure::Engine);
    }
    let exe = PathBuf::from(String::from_utf16_lossy(&path[..len])).join("WindowsSandbox.exe");
    if !exe.is_file() {
        return Err(Failure::Engine);
    }
    Ok(exe)
}
fn config(dir: &str) -> String {
    let host = dir
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    format!(
        r#"<Configuration>
<Networking>Disable</Networking><ClipboardRedirection>Disable</ClipboardRedirection>
<VGpu>Disable</VGpu><AudioInput>Disable</AudioInput><VideoInput>Disable</VideoInput>
<PrinterRedirection>Disable</PrinterRedirection><MemoryInMB>2048</MemoryInMB>
<MappedFolders><MappedFolder><HostFolder>{host}</HostFolder>
<SandboxFolder>C:\AyeInput</SandboxFolder><ReadOnly>true</ReadOnly></MappedFolder></MappedFolders>
<LogonCommand><Command>C:\Windows\System32\cmd.exe /d /k C:\AyeInput\test.cmd</Command></LogonCommand>
</Configuration>"#
    )
}
fn snapshot(root: &Path, workspace: &mut files::Workspace, out: &Path) -> Result<()> {
    let mut total = 0;
    let mut tests = false;
    for candidate in files::index(root)? {
        let rel = candidate.path;
        if !matches!(rel.rsplit('.').next(), Some("js" | "mjs" | "json")) {
            continue;
        }
        let data = workspace.file(&rel, false)?.bytes(512 * 1024)?;
        total += data.len();
        if total > 16 * 1024 * 1024 || std::str::from_utf8(&data).is_err() {
            return Err(Failure::Budget);
        }
        tests |= rel.ends_with(".test.js")
            || rel.ends_with(".test.mjs")
            || rel == "test.js"
            || rel.contains("/test/")
            || rel.starts_with("test/");
        let dest = out.join(rel);
        fs::create_dir_all(dest.parent().ok_or(Failure::Boundary)?)
            .map_err(|_| Failure::Storage)?;
        File::create_new(dest)
            .and_then(|mut f| f.write_all(&data))
            .map_err(|_| Failure::Storage)?;
    }
    if !tests {
        return Err(Failure::NoCandidates);
    }
    Ok(())
}
fn stage(scope: &Scope, id: &str, temp: &Path) -> Result<PathBuf> {
    let db = open(scope)?;
    let work = get(&db, &scope.storage.owner, id)?;
    if work.status != Status::Completed
        || work.permission != Permission::Full
        || work.access != Access::Develop
    {
        return Err(Failure::Stale);
    }
    let mut workspace = current_workspace(&db, scope, &work)?;
    let input = temp.join("input");
    let project = input.join("project");
    fs::create_dir_all(&project).map_err(|_| Failure::Storage)?;
    snapshot(Path::new(&work.directory), &mut workspace, &project)?;
    let (_, mut node) = env::split_paths(&env::var_os("PATH").unwrap_or_default())
        .find_map(|dir| {
            verified_binary(&dir.join("node.exe"), "node.exe", "OpenJS Foundation").ok()
        })
        .ok_or(Failure::FileUnavailable)?;
    let mut output = File::create_new(input.join("node.exe")).map_err(|_| Failure::Storage)?;
    std::io::copy(&mut node, &mut output).map_err(|_| Failure::Storage)?;
    fs::write(input.join("test.cmd"),"@echo off\r\ncd /d C:\\AyeInput\\project || exit /b 1\r\nC:\\AyeInput\\node.exe --test\r\necho Exit code: %ERRORLEVEL%\r\n").map_err(|_|Failure::Storage)?;
    let wsb = temp.join("node.wsb");
    fs::write(&wsb, config(input.to_str().ok_or(Failure::Boundary)?))
        .map_err(|_| Failure::Storage)?;
    current_workspace(&db, scope, &get(&db, &scope.storage.owner, id)?)?;
    Ok(wsb)
}
#[tauri::command]
pub async fn sandbox_agent_project(
    app: AppHandle,
    client: State<'_, AccountHttp>,
    account: Option<crate::agent::provider::Account>,
    work_id: String,
) -> Result<()> {
    static RUN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _guard = RUN.try_lock().map_err(|_| Failure::Busy)?;
    let scope = Scope::new(&app, account, &client)?;
    let exe = system_sandbox()?;
    let (scope, temp, config) = tauri::async_runtime::spawn_blocking(move || {
        let temp = tempfile::tempdir().map_err(|_| Failure::Storage)?;
        let config = stage(&scope, &work_id, temp.path())?;
        Ok::<_, Failure>((scope, temp, config))
    })
    .await
    .map_err(|_| Failure::Storage)??;
    scope.check(&client)?;
    let mut child = tokio::process::Command::new(exe)
        .arg(config)
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| Failure::Engine)?;
    let start = Instant::now();
    let result = loop {
        if start.elapsed() > Duration::from_secs(600) || scope.check(&client).is_err() {
            let _ = child.kill().await;
            break Err(Failure::Interrupted);
        }
        if let Ok(status) = tokio::time::timeout(Duration::from_secs(1), child.wait()).await {
            break if status.is_ok_and(|s| s.success()) {
                Ok(())
            } else {
                Err(Failure::Engine)
            };
        }
    };
    drop(temp);
    result
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sandbox_has_one_read_only_share_and_no_host_project() {
        let xml = config("C:\\Temp\\A & B");
        assert!(xml.contains("A &amp; B"));
        assert_eq!(xml.matches("<HostFolder>").count(), 1);
        for key in [
            "Networking",
            "ClipboardRedirection",
            "AudioInput",
            "PrinterRedirection",
            "VideoInput",
        ] {
            assert!(xml.contains(&format!("<{key}>Disable</{key}>")));
        }
        assert!(xml.contains("<ReadOnly>true"));
        let tmp = tempfile::tempdir().unwrap();
        let src = tmp.path().join("source");
        fs::create_dir(&src).unwrap();
        let src = src.canonicalize().unwrap();
        let dest = tmp.path().join("snapshot");
        for name in ["test.js", "secrets.json", ".env", "token.js", "other.txt"] {
            fs::write(src.join(name), "x").unwrap();
        }
        snapshot(&src, &mut files::Workspace::open(&src).unwrap(), &dest).unwrap();
        assert_eq!(fs::read_dir(&dest).unwrap().count(), 1);
        assert!(dest.join("test.js").is_file());
    }
}
