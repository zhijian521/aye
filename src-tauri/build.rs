fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "list_characters",
            "list_character_history",
            "save_character",
            "list_goals",
            "create_goal",
            "adjust_goal",
            "remove_goal_adjustment",
            "remove_goal",
            "recognize_screenshot",
            "list_earnings_month",
            "list_quick_entries_for_day",
            "export_earnings_backup",
            "restore_earnings_backup",
            "save_earnings_entry",
            "correct_earnings_entry",
            "list_quick_items",
            "save_quick_item",
            "list_point_cards",
            "change_point_cards",
        ]),
    ))
    .expect("could not build the Aye permission manifest");
}
