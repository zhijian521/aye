pub(crate) fn task_link(value: &str) -> Option<reqwest::Url> {
    if value.len() > 4000 || value.chars().any(char::is_control) {
        return None;
    }
    let url = reqwest::Url::parse(value).ok()?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.has_host()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return None;
    }
    Some(url)
}

#[tauri::command]
pub fn open_project_task_link(url: String) -> Result<(), &'static str> {
    let url = task_link(&url).ok_or("invalid-task-link")?;
    #[cfg(windows)]
    {
        use windows::{
            core::{w, PCWSTR},
            Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
        };
        let address: Vec<u16> = url
            .as_str()
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let result = unsafe {
            ShellExecuteW(
                None,
                w!("open"),
                PCWSTR(address.as_ptr()),
                None,
                None,
                SW_SHOWNORMAL,
            )
        };
        if result.0 as isize > 32 {
            return Ok(());
        }
    }
    #[cfg(not(windows))]
    let _ = url;
    Err("browser-open-failed")
}

#[cfg(test)]
mod tests {
    use super::task_link;

    #[test]
    fn opens_only_web_urls_without_embedded_credentials() {
        assert!(task_link("https://example.org/spec?q=%E6%B5%8B%E8%AF%95").is_some());
        assert!(task_link("http://localhost:5173/doc").is_some());
        for value in [
            "file:///C:/Windows/",
            "javascript:alert(1)",
            "https://user:pass@example.org/",
            "https://example.org/\0",
        ] {
            assert!(task_link(value).is_none());
        }
    }
}
