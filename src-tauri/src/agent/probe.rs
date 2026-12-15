use super::{EngineError, EngineInfo};
use semver::Version;
use serde_json::{json, Value};
use std::{
    env,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::Command,
    time::timeout,
};

const CHECK_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_VERSION_BYTES: u64 = 1024;
const MAX_HANDSHAKE_BYTES: u64 = 64 * 1024;

pub(super) fn isolated_command(exe: &Path, home: &Path) -> Command {
    let mut cmd = Command::new(exe);
    cmd.current_dir(home)
        .creation_flags(0x08000000) // CREATE_NO_WINDOW
        .env_clear()
        .env("GIT_ALLOW_PROTOCOL", "")
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    for key in ["SystemRoot", "SystemDrive", "WINDIR", "COMSPEC"] {
        if let Some(value) = env::var_os(key) {
            cmd.env(key, value);
        }
    }
    for key in [
        "CODEX_HOME",
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "TEMP",
        "TMP",
    ] {
        cmd.env(key, home);
    }
    cmd
}

fn parse_version(bytes: &[u8]) -> Result<Version, EngineError> {
    std::str::from_utf8(bytes)
        .ok()
        .and_then(|s| s.trim().strip_prefix("codex-cli "))
        .and_then(|s| Version::parse(s).ok())
        .ok_or(EngineError::Incompatible)
}

pub(super) async fn read_version(cmd: &mut Command) -> Result<Version, EngineError> {
    let (mut child, _job) = super::windows::start_probe(cmd)?;
    let mut bytes = Vec::new();
    child
        .stdout
        .take()
        .ok_or(EngineError::LaunchFailed)?
        .take(MAX_VERSION_BYTES + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|_| EngineError::LaunchFailed)?;
    if bytes.len() as u64 > MAX_VERSION_BYTES {
        return Err(EngineError::Incompatible);
    }
    let status = child.wait().await.map_err(|_| EngineError::LaunchFailed)?;
    if !status.success() {
        return Err(EngineError::LaunchFailed);
    }
    parse_version(&bytes)
}

async fn handshake(cmd: &mut Command, version: &Version) -> Result<(), EngineError> {
    let (mut child, _job) = super::windows::start_probe(cmd.stdin(Stdio::piped()))?;
    let mut input = child.stdin.take().ok_or(EngineError::LaunchFailed)?;
    let output = child.stdout.take().ok_or(EngineError::LaunchFailed)?;
    let request = json!({"method":"initialize", "id":1, "params":{"clientInfo":{
        "name":"aye", "title":"Aye", "version":env!("CARGO_PKG_VERSION")
    }}});
    input
        .write_all(format!("{request}\n").as_bytes())
        .await
        .map_err(|_| EngineError::Protocol)?;
    let mut lines = BufReader::new(output.take(MAX_HANDSHAKE_BYTES)).lines();
    loop {
        let line = lines
            .next_line()
            .await
            .map_err(|_| EngineError::Protocol)?
            .ok_or(EngineError::Protocol)?;
        let reply: Value = serde_json::from_str(&line).map_err(|_| EngineError::Protocol)?;
        if reply.get("id").is_none() && reply["method"].is_string() {
            continue;
        }
        if reply["id"] != 1 || reply.get("error").is_some() {
            return Err(EngineError::Protocol);
        }
        let agent = reply["result"]["userAgent"]
            .as_str()
            .ok_or(EngineError::Protocol)?;
        if agent.split_whitespace().next() != Some(format!("aye/{version}").as_str()) {
            return Err(EngineError::Incompatible);
        }
        break;
    }
    input
        .write_all(b"{\"method\":\"initialized\",\"params\":{}}\n")
        .await
        .map_err(|_| EngineError::Protocol)?;
    drop(input);
    let status = child.wait().await.map_err(|_| EngineError::Protocol)?;
    if !status.success() {
        return Err(EngineError::Protocol);
    }
    Ok(())
}

pub(super) async fn probe(selected: Option<PathBuf>) -> Result<EngineInfo, EngineError> {
    let home = tempfile::Builder::new()
        .prefix("aye-probe-")
        .tempdir()
        .map_err(|_| EngineError::LaunchFailed)?;
    let result = timeout(CHECK_TIMEOUT, run_probe(selected, home.path())).await;
    clean_home(home).await;
    result.map_err(|_| EngineError::Timeout)?
}

// Windows 可能延迟释放工作目录或其中的文件。重试期间只持有本次自检创建的目录。
pub(super) async fn clean_home(mut home: tempfile::TempDir) {
    for delay in [50, 150, 400, 800, 1600] {
        if std::fs::remove_dir_all(home.path()).is_ok() || !home.path().exists() {
            home.disable_cleanup(true);
            return;
        }
        if home
            .path()
            .read_dir()
            .is_ok_and(|mut entries| entries.next().is_none())
        {
            // 空目录仍可能被占用数十秒。后台只删空目录，不阻塞界面或递归清理后来写入的内容。
            let directory = home.keep();
            tauri::async_runtime::spawn(async move {
                for wait in [250, 500, 1000, 2000, 4000, 8000, 15000, 30000] {
                    tokio::time::sleep(Duration::from_millis(wait)).await;
                    if std::fs::remove_dir(&directory).is_ok() || !directory.exists() {
                        break;
                    }
                }
            });
            return;
        }
        tokio::time::sleep(Duration::from_millis(delay)).await;
    }
    // 最后一次尝试由 TempDir 在释放时执行。
}

async fn run_probe(selected: Option<PathBuf>, home: &Path) -> Result<EngineInfo, EngineError> {
    let manual = selected.is_some();
    let (exe, _file) = tauri::async_runtime::spawn_blocking(move || match selected {
        Some(path) => super::windows::verified_file(&path),
        None => super::windows::discover(),
    })
    .await
    .map_err(|_| EngineError::LaunchFailed)??;
    let version = read_version(isolated_command(&exe, home).arg("--version")).await?;
    handshake(
        isolated_command(&exe, home).args([
            "app-server",
            "--listen",
            "stdio://",
            "--disable",
            "plugins",
            "--disable",
            "apps",
        ]),
        &version,
    )
    .await?;
    Ok(EngineInfo {
        path: exe.to_string_lossy().trim_start_matches(r"\\?\").to_owned(),
        version: version.to_string(),
        manual,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::windows::fs::OpenOptionsExt;

    #[test]
    fn releases_a_busy_empty_directory_in_the_background() {
        let home = tempfile::tempdir().unwrap();
        let path = home.path().to_owned();
        let lock = std::fs::File::options()
            .read(true)
            .custom_flags(0x02000000) // FILE_FLAG_BACKUP_SEMANTICS
            .share_mode(3) // 允许读写，暂时不允许删除。
            .open(&path)
            .unwrap();
        tauri::async_runtime::block_on(async {
            timeout(Duration::from_secs(1), clean_home(home))
                .await
                .unwrap();
            assert!(path.is_dir());
            drop(lock);
            timeout(Duration::from_secs(3), async {
                while path.exists() {
                    tokio::time::sleep(Duration::from_millis(25)).await;
                }
            })
            .await
            .unwrap();
        });
    }

    #[test]
    fn cleans_up_when_windows_releases_a_file_late() {
        let home = tempfile::tempdir().unwrap();
        let path = home.path().to_owned();
        let file = std::fs::File::options()
            .create_new(true)
            .write(true)
            .share_mode(0)
            .open(path.join("busy"))
            .unwrap();
        tauri::async_runtime::block_on(async {
            let mut cleanup = std::pin::pin!(clean_home(home));
            assert!(timeout(Duration::from_millis(20), &mut cleanup)
                .await
                .is_err());
            drop(file);
            cleanup.await;
        });
        assert!(!path.exists());
    }

    #[test]
    fn rejects_wrong_names_missing_paths_and_unsigned_binaries() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("codex.exe");
        let verify = |path| tauri::async_runtime::block_on(probe(Some(path))).unwrap_err();
        assert_eq!(verify(PathBuf::from("codex.exe")), EngineError::InvalidFile);
        assert_eq!(verify(dir.path().join("cmd.exe")), EngineError::InvalidFile);
        assert_eq!(verify(target.clone()), EngineError::Missing);
        std::fs::write(&target, b"not an executable").unwrap();
        assert_eq!(verify(target), EngineError::Untrusted);
    }

    #[test]
    fn parses_only_codex_versions() {
        assert_eq!(
            parse_version(b"codex-cli 0.177.4\r\n").unwrap(),
            Version::new(0, 177, 4)
        );
        for text in [
            "0.177.4",
            "codex-cli ",
            "codex-cli 1.x",
            "codex-cli 1.0.0\nextra",
        ] {
            assert_eq!(
                parse_version(text.as_bytes()),
                Err(EngineError::Incompatible)
            );
        }
    }

    // 用固定脚本模拟子进程的标准输入输出，无需本机安装 Codex。
    fn scripted_command(home: &Path, script: &str) -> Command {
        let shell = PathBuf::from(env::var_os("SystemRoot").unwrap())
            .join("System32/WindowsPowerShell/v1.0/powershell.exe");
        let mut command = isolated_command(&shell, home);
        command.args(["-NoProfile", "-NonInteractive", "-Command", script]);
        command
    }

    fn simulate(script: &str, limit: Duration) -> Result<(), EngineError> {
        let dir = tempfile::tempdir().unwrap();
        let mut command = scripted_command(dir.path(), script);
        tauri::async_runtime::block_on(async {
            timeout(limit, handshake(&mut command, &Version::new(0, 177, 4)))
                .await
                .map_err(|_| EngineError::Timeout)?
        })
    }

    #[test]
    fn rejects_excessive_output_from_either_check() {
        let dir = tempfile::tempdir().unwrap();
        let mut cmd = scripted_command(
            dir.path(),
            "[Console]::WriteLine('codex-cli 1.0.0+' + ('a' * 1024))",
        );
        assert_eq!(
            tauri::async_runtime::block_on(read_version(&mut cmd)),
            Err(EngineError::Incompatible)
        );
        let script = r#"
            [void][Console]::ReadLine()
            [Console]::WriteLine((' ' * 65536) + '{"id":1,"result":{"userAgent":"aye/0.177.4"}}')
        "#;
        assert_eq!(simulate(script, CHECK_TIMEOUT), Err(EngineError::Protocol));
    }

    #[test]
    fn self_check_cannot_start_a_background_helper() {
        let script = r#"
            [void][Console]::ReadLine()
            $start = New-Object System.Diagnostics.ProcessStartInfo($env:COMSPEC, '/d /c exit 0')
            $start.UseShellExecute = $false
            try { [void][System.Diagnostics.Process]::Start($start); exit 2 }
            catch { [Console]::WriteLine('{"id":1,"result":{"userAgent":"aye/0.177.4"}}') }
            [void][Console]::ReadLine()
        "#;
        simulate(script, CHECK_TIMEOUT).unwrap();
    }

    #[test]
    fn exchanges_both_handshake_messages() {
        let script = r#"
            if ([Console]::ReadLine() -notmatch '"method":"initialize"') { exit 2 }
            [Console]::WriteLine('{"method":"notice"}')
            [Console]::WriteLine('{"id":1,"result":{"userAgent":"aye/0.177.4 (test)"}}')
            if ([Console]::ReadLine() -notmatch '"method":"initialized"') { exit 3 }
        "#;
        simulate(script, CHECK_TIMEOUT).unwrap();
    }

    #[test]
    fn rejects_malformed_mismatched_and_incomplete_replies() {
        for script in [
            "exit 1",
            "[Console]::WriteLine('not json')",
            r#"[Console]::WriteLine('{"id":2,"result":{"userAgent":"aye/0.177.4"}}')"#,
        ] {
            assert_eq!(simulate(script, CHECK_TIMEOUT), Err(EngineError::Protocol));
        }
        assert_eq!(
            simulate(
                r#"[Console]::WriteLine('{"id":1,"result":{"userAgent":"aye/0.1.2"}}')"#,
                CHECK_TIMEOUT
            ),
            Err(EngineError::Incompatible)
        );
        assert_eq!(
            simulate(
                "[Threading.Thread]::Sleep(15000)",
                Duration::from_millis(250)
            ),
            Err(EngineError::Timeout)
        );
    }

    #[test]
    #[ignore = "Requires a signed local Windows Codex installation"]
    fn local_codex_handshake() {
        let path = env::var_os("AYE_TEST_CODEX_EXE").map(PathBuf::from);
        let manual = path.is_some();
        let info = tauri::async_runtime::block_on(probe(path)).unwrap();
        assert_eq!(info.manual, manual);
        assert!(Path::new(&info.path).is_file());
        assert!(Version::parse(&info.version).is_ok());
        println!("Codex {} initialized, manual={}", info.version, info.manual);
    }
}
