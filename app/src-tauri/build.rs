fn main() {
    const URL: &str = "AYE_OPENCODE_MANIFEST_URL";
    const KEY: &str = "AYE_OPENCODE_MANIFEST_PUBLIC_KEY";
    for variable in [URL, KEY, "AYE_REQUIRE_SIGNED_OPENCODE_MANIFEST"] {
        println!("cargo:rerun-if-env-changed={variable}");
    }
    let url = std::env::var(URL).ok();
    let key = std::env::var(KEY).ok();
    if url.is_some()
        || key.is_some()
        || std::env::var_os("AYE_REQUIRE_SIGNED_OPENCODE_MANIFEST").is_some()
    {
        assert!(
            url.is_some_and(|v| v.starts_with("https://"))
                && key.is_some_and(|v| v.len() == 44 && v.ends_with('=')),
            "OpenCode distribution requires a HTTPS manifest URL and a base64 Ed25519 public key"
        );
    }
    println!("cargo:rerun-if-changed=src/agent/key-dialog.rc");
    let attributes = tauri_build::Attributes::new().windows_attributes(
        tauri_build::WindowsAttributes::new()
            .append_rc_content(include_str!("src/agent/key-dialog.rc")),
    );
    tauri_build::try_build(
        attributes.app_manifest(tauri_build::AppManifest::new().commands(&[
            "configure_pet",
            "move_pet",
            "open_pet_main",
            "show_pet_menu",
            "set_pet_reminder",
            "pet_reminder",
            "preview_pet_drop",
            "pet_gaze",
            "request_aye_account",
            "workspace_data",
            "show_reminder_notification",
            "check_opencode",
            "install_opencode",
            "manage_opencode",
            "open_agent_provider",
            "seal_agent_providers",
            "restore_agent_provider",
            "close_agent_provider",
            "enter_agent_key",
            "copy_agent_key",
            "test_agent_provider",
            "save_agent_provider",
            "manage_agent_provider",
            "list_agent_models",
            "send_agent_message",
            "reply_agent_tool",
            "list_agent_chats",
            "manage_agent_chat",
            "read_agent_chat",
            "stop_agent_turn",
            "close_agent_chat",
            "agent_extensions",
            "agent_client",
            "agent_memory",
            "list_agent_projects",
            "choose_agent_project",
            "read_agent_project",
            "list_agent_project_files",
            "manage_agent_project",
            "open_agent_project_folder",
            "start_agent_project_work",
            "list_agent_project_work",
            "list_agent_team_activity",
            "acknowledge_agent_team_result",
            "clear_agent_project_work",
            "decide_agent_project_work",
            "sandbox_agent_project",
            "copy_fantasy_local",
            "fantasy_sync",
            "export_assistant_backup",
            "restore_assistant_backup",
            "clear_assistant_data",
            "list_characters",
            "save_character_order",
            "list_warehouse_assets",
            "change_warehouse_assets",
            "list_character_history",
            "save_character",
            "remove_character",
            "list_goals",
            "create_goal",
            "edit_goal",
            "update_goal_progress",
            "adjust_goal",
            "remove_goal_adjustment",
            "remove_goal",
            "list_account_sources",
            "correct_account_entry",
            "list_account_entries",
            "record_account_entry",
            "list_market_prices",
            "list_market_items",
            "save_market_item",
            "record_market_price",
            "correct_market_price",
            "remove_market_price",
            "list_stock_items",
            "change_stock_item",
            "recognize_screenshot",
            "list_capture_windows",
            "start_window_capture",
            "read_window_capture",
            "stop_window_capture",
            "open_maintenance_notices",
            "open_project_task_link",
            "list_earnings_month",
            "list_quick_entries_for_day",
            "export_earnings_backup",
            "restore_earnings_backup",
            "save_earnings_entry",
            "correct_earnings_entry",
            "remove_earnings_entry",
            "list_quick_items",
            "save_quick_item",
            "list_point_cards",
            "change_point_cards",
        ])),
    )
    .expect("could not build the Aye permission manifest");
}
