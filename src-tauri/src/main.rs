#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod earnings;
mod ocr;

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            ocr::recognize_screenshot,
            earnings::list_earnings_month,
            earnings::list_quick_entries_for_day,
            earnings::backup::export_earnings_backup,
            earnings::backup::restore_earnings_backup,
            earnings::save_earnings_entry,
            earnings::activity::list_quick_items,
            earnings::activity::save_quick_item,
            earnings::activity::list_point_cards,
            earnings::activity::change_point_cards
        ])
        .run(tauri::generate_context!())
        .expect("could not run Aye");
}
