#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod characters;
mod earnings;
mod economy;
mod ocr;
mod window_capture;

#[tauri::command]
fn open_maintenance_notices() -> Result<(), &'static str> {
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

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            characters::list_characters,
            characters::list_character_history,
            characters::save_character,
            characters::goals::list_goals,
            characters::goals::create_goal,
            characters::goals::adjust_goal,
            characters::goals::remove_goal_adjustment,
            characters::goals::remove_goal,
            economy::list_account_entries,
            economy::record_account_entry,
            economy::list_market_prices,
            economy::record_market_price,
            economy::correct_market_price,
            economy::remove_market_price,
            economy::list_stock_items,
            economy::change_stock_item,
            ocr::recognize_screenshot,
            window_capture::list_capture_windows,
            window_capture::start_window_capture,
            window_capture::read_window_capture,
            window_capture::stop_window_capture,
            open_maintenance_notices,
            earnings::list_earnings_month,
            earnings::list_quick_entries_for_day,
            earnings::backup::export_earnings_backup,
            earnings::backup::restore_earnings_backup,
            earnings::save_earnings_entry,
            earnings::correct_earnings_entry,
            earnings::activity::list_quick_items,
            earnings::activity::save_quick_item,
            earnings::activity::list_point_cards,
            earnings::activity::change_point_cards
        ])
        .run(tauri::generate_context!())
        .expect("could not run Aye");
}
