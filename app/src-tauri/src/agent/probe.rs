use std::{env, path::Path, process::Stdio, time::Duration};
use tokio::process::Command;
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
    for key in ["USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP"] {
        cmd.env(key, home);
    }
    cmd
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
