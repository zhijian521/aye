#[tauri::command]
pub fn open_maintenance_notices() -> Result<(), &'static str> {
    #[cfg(windows)]
    {
        use windows::{
            core::w,
            Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
        };
        // 固定官网地址；不接收 URL、文件路径或命令参数。
        let result = unsafe {
            ShellExecuteW(
                None,
                w!("open"),
                w!("https://xyq.163.com/news/update/"),
                None,
                None,
                SW_SHOWNORMAL,
            )
        };
        if result.0 as isize > 32 {
            return Ok(());
        }
    }
    Err("browser-open-failed")
}
