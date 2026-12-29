#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod account;
mod agent;
mod assistant_backup;
mod characters;
#[cfg(windows)]
mod dpapi;
mod earnings;
mod economy;
mod fantasy_store;
#[cfg(windows)]
mod game_ocr;
#[cfg(windows)]
mod graphics_capture;
mod maintenance;
#[cfg(windows)]
mod notification;
mod ocr;
#[cfg(windows)]
mod pet;
mod project_todos;
mod reminders;
#[cfg(windows)]
mod vulkan_ocr;
mod window_capture;
mod window_layout;
#[cfg(windows)]
mod workspace;

fn main() {
    let context = tauri::generate_context!();
    #[cfg(all(windows, feature = "agent-desktop-acceptance"))]
    let context = agent::desktop_acceptance::configure(context);
    application_builder()
        .run(context)
        .expect("could not run Aye");
}

fn application_builder() -> tauri::Builder<tauri::Wry> {
    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = builder
        .on_window_event(pet::on_window_event)
        .manage(agent::provider::ProviderState::default())
        .manage(agent::projects::ProjectState::default())
        .manage(agent::chat::ChatState::default());
    builder
        .setup(|app| {
            #[cfg(all(windows, feature = "agent-desktop-acceptance"))]
            agent::desktop_acceptance::prepare(app)?;
            #[cfg(windows)]
            pet::install(app.handle());
            window_layout::show_main(app)?;
            #[cfg(windows)]
            earnings::online::start(app.handle());
            Ok(())
        })
        .manage(account::AccountHttp::new().expect("could not initialize account HTTP client"))
        .invoke_handler(tauri::generate_handler![
            #[cfg(windows)]
            pet::configure_pet,
            #[cfg(windows)]
            pet::move_pet,
            #[cfg(windows)]
            pet::open_pet_main,
            #[cfg(windows)]
            pet::show_pet_menu,
            #[cfg(windows)]
            pet::reminder::set_pet_reminder,
            #[cfg(windows)]
            pet::reminder::pet_reminder,
            #[cfg(windows)]
            pet::preview_pet_drop,
            #[cfg(windows)]
            pet::pet_gaze,
            account::request_aye_account,
            #[cfg(windows)]
            workspace::workspace_data,
            #[cfg(windows)]
            notification::show_reminder_notification,
            #[cfg(windows)]
            agent::opencode::check_opencode,
            #[cfg(windows)]
            agent::opencode::install_opencode,
            #[cfg(windows)]
            agent::opencode::manage_opencode,
            #[cfg(windows)]
            agent::provider::open_agent_provider,
            #[cfg(windows)]
            agent::provider::cloud::seal_agent_providers,
            #[cfg(windows)]
            agent::provider::cloud::restore_agent_provider,
            #[cfg(windows)]
            agent::provider::close_agent_provider,
            #[cfg(windows)]
            agent::provider::enter_agent_key,
            agent::provider::copy_agent_key,
            #[cfg(windows)]
            agent::provider::test_agent_provider,
            #[cfg(windows)]
            agent::provider::save_agent_provider,
            #[cfg(windows)]
            agent::provider::manage_agent_provider,
            #[cfg(windows)]
            agent::provider::list_agent_models,
            #[cfg(windows)]
            agent::chat::send_agent_message,
            #[cfg(windows)]
            agent::chat::workbench::reply_agent_tool,
            #[cfg(windows)]
            agent::chat::preview_agent_chats,
            #[cfg(windows)]
            agent::chat::list_agent_chats,
            #[cfg(windows)]
            agent::chat::manage_agent_chat,
            #[cfg(windows)]
            agent::chat::read_agent_chat,
            #[cfg(windows)]
            agent::chat::stop_agent_turn,
            #[cfg(windows)]
            agent::chat::close_agent_chat,
            #[cfg(windows)]
            agent::projects::extensions::agent_extensions,
            #[cfg(windows)]
            agent::projects::extensions::client::agent_client,
            #[cfg(windows)]
            agent::projects::memory::agent_memory,
            #[cfg(windows)]
            agent::projects::list_agent_projects,
            #[cfg(windows)]
            agent::projects::choose_agent_project,
            #[cfg(windows)]
            agent::projects::read_agent_project,
            #[cfg(windows)]
            agent::projects::work::list_agent_project_files,
            #[cfg(windows)]
            agent::projects::manage_agent_project,
            #[cfg(windows)]
            agent::projects::open_agent_project_folder,
            #[cfg(windows)]
            agent::projects::work::start_agent_project_work,
            #[cfg(windows)]
            agent::projects::work::list_agent_project_work,
            agent::projects::work::background::list_agent_team_activity,
            agent::projects::work::background::acknowledge_agent_team_result,
            #[cfg(windows)]
            agent::projects::work::clear_agent_project_work,
            #[cfg(windows)]
            agent::projects::work::decide_agent_project_work,
            #[cfg(windows)]
            agent::projects::work::sandbox::sandbox_agent_project,
            #[cfg(windows)]
            assistant_backup::local::copy_fantasy_local,
            #[cfg(windows)]
            assistant_backup::sync::fantasy_sync,
            assistant_backup::export_assistant_backup,
            assistant_backup::restore_assistant_backup,
            assistant_backup::clear_assistant_data,
            characters::list_characters,
            characters::save_character_order,
            characters::warehouse::list_warehouse_assets,
            characters::warehouse::change_warehouse_assets,
            characters::list_character_history,
            characters::save_character,
            characters::remove_character,
            characters::goals::list_goals,
            characters::goals::create_goal,
            characters::goals::edit_goal,
            characters::goals::growth::update_goal_progress,
            characters::goals::adjust_goal,
            characters::goals::remove_goal_adjustment,
            characters::goals::remove_goal,
            earnings::list_account_sources,
            economy::correct_account_entry,
            economy::list_account_entries,
            economy::record_account_entry,
            economy::list_market_prices,
            economy::list_market_items,
            economy::save_market_item,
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
            maintenance::open_maintenance_notices,
            project_todos::open_project_task_link,
            earnings::list_earnings_month,
            earnings::list_quick_entries_for_day,
            earnings::backup::export_earnings_backup,
            earnings::backup::restore_earnings_backup,
            earnings::save_earnings_entry,
            earnings::correct_earnings_entry,
            earnings::remove_earnings_entry,
            earnings::activity::list_quick_items,
            earnings::activity::save_quick_item,
            earnings::activity::list_point_cards,
            earnings::activity::change_point_cards
        ])
}
