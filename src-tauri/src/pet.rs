use crate::agent::chat::{validate_attachments, Attachment};
use serde::{Deserialize, Serialize};
use std::fs;
use std::sync::atomic::{AtomicI8, Ordering};
use std::sync::Mutex;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, LogicalPosition, Manager, PhysicalPosition, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

const PET: &str = "pet";
const SIZE: f64 = 88.0;
type Point = PhysicalPosition<i32>;

// Keep the native window inside its work area, even at a shared monitor boundary.
#[derive(Default)]
struct Dock(AtomicI8);

fn dock(x: i32, left: i32, width: u32, size: u32, scale: f64) -> (i32, i8) {
    let right = left.saturating_add(width.saturating_sub(size) as i32);
    let snap = (12.0 * scale).round() as u32;
    if left.abs_diff(right) <= 2 * snap {
        (x, 0)
    } else if x.abs_diff(left) <= snap {
        (left, -1)
    } else if x.abs_diff(right) <= snap {
        (right, 1)
    } else {
        (x, 0)
    }
}

fn is_idle() -> bool {
    use windows::Win32::{
        System::SystemInformation::GetTickCount,
        UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO},
    };
    let mut info = LASTINPUTINFO {
        cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
        dwTime: 0,
    };
    // Only the idle flag crosses IPC. Both timestamps are wrapping millisecond counters.
    unsafe {
        GetLastInputInfo(&mut info).as_bool()
            && (60_000..=i32::MAX as u32).contains(&GetTickCount().wrapping_sub(info.dwTime))
    }
}

#[derive(Deserialize)]
pub struct Labels {
    open: String,
    reset: String,
    quit: String,
    actions: [String; 6],
}

const ACTIONS: [&str; 6] = ["note", "todo", "search", "chat", "reminder", "settings"];

#[derive(Default)]
struct Shortcuts(Mutex<Option<Menu<tauri::Wry>>>);

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DropError {
    Unsupported,
    Limit,
    Read,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum PetDrop {
    Plain { text: String },
    File { file: Attachment },
    Error { reason: DropError },
}

impl PetDrop {
    fn valid(&self) -> bool {
        match self {
            Self::Plain { text } => {
                text.len() <= 65_536 && !text.trim().is_empty() && !text.contains('\0')
            }
            Self::File { file } => {
                let (name, extensions): (_, &[&str]) = match file {
                    Attachment::Image { name, .. } => (name, &["png", "jpg", "jpeg"]),
                    Attachment::Text { name, .. } => (
                        name,
                        &[
                            "txt", "md", "json", "csv", "log", "ts", "js", "css", "html", "xml",
                            "py", "rs", "vue", "yaml", "yml",
                        ],
                    ),
                };
                name.rsplit_once('.').is_some_and(|(_, ext)| {
                    extensions.iter().any(|item| ext.eq_ignore_ascii_case(item))
                }) && validate_attachments(std::slice::from_ref(file)).is_ok()
            }
            Self::Error { .. } => true,
        }
    }
}

#[tauri::command]
pub async fn preview_pet_drop(window: WebviewWindow, content: PetDrop) -> Result<(), String> {
    if window.label() != PET {
        return Err("pet window required".into());
    }
    // No file paths or file access. Only validated inline data goes to the main window.
    let content = if content.valid() {
        content
    } else {
        PetDrop::Error {
            reason: DropError::Unsupported,
        }
    };
    let app = window.app_handle();
    reveal(app)
        .and_then(|_| app.emit_to("main", "pet-action", content))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn show_pet_menu(window: WebviewWindow, keyboard: bool) -> Result<(), String> {
    if window.label() != PET {
        return Err("pet window required".into());
    }
    let menu = window
        .state::<Shortcuts>()
        .0
        .lock()
        .unwrap()
        .clone()
        .ok_or("no menu")?;
    if keyboard {
        window.popup_menu_at(&menu, LogicalPosition::new(SIZE / 2.0, SIZE / 2.0))
    } else {
        window.popup_menu(&menu)
    }
    .map_err(|e| e.to_string())
}

fn fit(origin: i32, available: u32, size: u32, saved: Option<i32>, margin: i32) -> i32 {
    let end = origin.saturating_add(available.saturating_sub(size) as i32);
    saved
        .unwrap_or_else(|| end.saturating_sub(margin))
        .clamp(origin, end)
}

fn place(pet: &WebviewWindow, saved: Option<Point>, remember: bool) -> tauri::Result<()> {
    let monitor = match saved {
        Some(_) if remember => {
            let cursor = pet.cursor_position()?;
            pet.monitor_from_point(cursor.x, cursor.y)?
        }
        Some(p) => pet.monitor_from_point(p.x.into(), p.y.into())?,
        None => None,
    };
    let saved = saved.filter(|_| monitor.is_some());
    let Some(monitor) = monitor.or(pet.primary_monitor()?) else {
        return Ok(());
    };
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let size = (SIZE * scale).round() as u32;
    let margin = (24.0 * scale).round() as i32;
    let x = fit(
        area.position.x,
        area.size.width,
        size,
        saved.map(|p| p.x),
        margin,
    );
    let (x, side) = if saved.is_some() {
        dock(x, area.position.x, area.size.width, size, scale)
    } else {
        (x, 0)
    };
    let position = Point::new(
        x,
        fit(
            area.position.y,
            area.size.height,
            size,
            saved.map(|p| p.y),
            margin,
        ),
    );
    pet.set_position(position)?;
    pet.state::<Dock>().0.store(side, Ordering::Relaxed);
    if remember {
        let dir = pet.app_handle().path().app_local_data_dir()?;
        fs::create_dir_all(&dir)?;
        fs::write(
            dir.join("pet-position.json"),
            serde_json::to_vec(&position)?,
        )?;
    }
    Ok(())
}

fn create_pet(app: &AppHandle) -> tauri::Result<()> {
    let path = app.path().app_local_data_dir()?.join("pet-position.json");
    let saved = fs::read(&path)
        .ok()
        .and_then(|data| serde_json::from_slice(&data).ok());
    let pet = WebviewWindowBuilder::new(app, PET, WebviewUrl::App("pet.html".into()))
        .title("Aye")
        .inner_size(SIZE, SIZE)
        .min_inner_size(SIZE, SIZE)
        .max_inner_size(SIZE, SIZE)
        .visible(false)
        .focused(false)
        // WebView2 needs HTML drops for selected text and File objects alike.
        .disable_drag_drop_handler()
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .build()?;
    if let Err(error) = place(&pet, saved, false).and_then(|_| pet.show()) {
        let _ = pet.destroy();
        return Err(error);
    }

    Ok(())
}

// The webview supplies only the grab point within the cat, never a desktop destination.
#[tauri::command]
pub fn move_pet(window: WebviewWindow, offset: [f64; 2], finish: bool) -> Result<(), String> {
    if window.label() != PET || !offset.iter().all(|v| (0.0..=1.0).contains(v)) {
        return Err("invalid pet drag".into());
    }
    let cursor = window.cursor_position().map_err(|e| e.to_string())?;
    let size = window.inner_size().map_err(|e| e.to_string())?;
    let position = Point::new(
        (cursor.x - offset[0] * f64::from(size.width)).round() as i32,
        (cursor.y - offset[1] * f64::from(size.height)).round() as i32,
    );
    if finish {
        place(&window, Some(position), true)
    } else {
        window.state::<Dock>().0.store(0, Ordering::Relaxed);
        window.set_position(position)
    }
    .map_err(|error| error.to_string())
}

fn reveal(app: &AppHandle) -> tauri::Result<()> {
    if let Some(main) = app.get_webview_window("main") {
        main.show()?;
        main.unminimize()?;
        main.set_focus()?;
    }
    Ok(())
}

pub fn install(app: &AppHandle) {
    app.manage(Dock::default());
    app.manage(Shortcuts::default());
    app.on_menu_event(|app, event| match event.id().as_ref() {
        "pet-open" => {
            let _ = reveal(app);
        }
        "pet-reset" => {
            if let Some(pet) = app.get_webview_window(PET) {
                let _ = place(&pet, None, true);
                let _ = pet.show();
            }
        }
        "pet-quit" => app.exit(0),
        id => {
            if let Some(action) = id
                .strip_prefix("pet-action-")
                .filter(|id| ACTIONS.contains(id))
            {
                if app.get_webview_window(PET).is_some() && reveal(app).is_ok() {
                    let _ = app.emit_to("main", "pet-action", action);
                }
            }
        }
    });
    app.on_tray_icon_event(|app, event| {
        if let TrayIconEvent::Click {
            id,
            button: MouseButton::Left,
            button_state: MouseButtonState::Up,
            ..
        } = event
        {
            if id.as_ref() == PET {
                let _ = reveal(app);
            }
        }
    });
}

pub fn on_window_event(window: &tauri::Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        if window.app_handle().tray_by_id(PET).is_none() {
            return;
        }
        match window.label() {
            "main" if window.hide().is_ok() => api.prevent_close(),
            PET => api.prevent_close(),
            _ => {}
        }
    }
}

fn configure(app: &AppHandle, enabled: bool, labels: Labels) -> tauri::Result<()> {
    if !enabled {
        if let Some(pet) = app.get_webview_window(PET) {
            pet.destroy()?;
        }
        app.remove_tray_by_id(PET);
        *app.state::<Shortcuts>().0.lock().unwrap() = None;
        return Ok(());
    }
    let shortcuts = Menu::new(app)?;
    for (action, label) in ACTIONS.into_iter().zip(labels.actions) {
        shortcuts.append(&MenuItem::with_id(
            app,
            format!("pet-action-{action}"),
            label,
            true,
            None::<&str>,
        )?)?;
    }
    *app.state::<Shortcuts>().0.lock().unwrap() = Some(shortcuts);
    let open = MenuItem::with_id(app, "pet-open", labels.open, true, None::<&str>)?;
    let reset = MenuItem::with_id(app, "pet-reset", labels.reset, true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "pet-quit", labels.quit, true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &reset, &quit])?;
    if let Some(tray) = app.tray_by_id(PET) {
        tray.set_menu(Some(menu))?;
    } else {
        let mut builder = TrayIconBuilder::with_id(PET)
            .tooltip("Aye")
            .show_menu_on_left_click(false)
            .menu(&menu);
        if let Some(icon) = app.default_window_icon() {
            builder = builder.icon(icon.clone());
        }
        builder.build(app)?;
    }
    if app.get_webview_window(PET).is_none() {
        if let Err(error) = create_pet(app) {
            app.remove_tray_by_id(PET);
            return Err(error);
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn configure_pet(
    window: WebviewWindow,
    enabled: bool,
    labels: Labels,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("main window required".into());
    }
    configure(window.app_handle(), enabled, labels).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn open_pet_main(window: WebviewWindow) -> Result<(), String> {
    if window.label() != PET {
        return Err("pet window required".into());
    }
    reveal(window.app_handle()).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn pet_gaze(window: WebviewWindow) -> Result<(f64, f64, bool, i8), ()> {
    if window.label() != PET {
        return Err(());
    }
    let cursor = window.cursor_position().map_err(|_| ())?;
    let origin = window.inner_position().map_err(|_| ())?;
    let size = window.inner_size().map_err(|_| ())?;
    Ok((
        (cursor.x - f64::from(origin.x)) / f64::from(size.width.max(1)) - 0.5,
        (cursor.y - f64::from(origin.y)) / f64::from(size.height.max(1)) - 0.47,
        is_idle(),
        window.state::<Dock>().0.load(Ordering::Relaxed),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_rejects_paths_binary_text_and_external_images() {
        let file = |name| PetDrop::File {
            file: Attachment::Text {
                name,
                data: "ok".into(),
            },
        };
        assert!(file("笔记.MD".into()).valid());
        assert!(!file("../a.txt".into()).valid());
        assert!(!file("app.exe".into()).valid());
        let valid = |value| serde_json::from_value::<PetDrop>(value).is_ok_and(|item| item.valid());
        assert!(valid(serde_json::json!({"kind":"plain","text":"中文"})));
        assert!(!valid(
            serde_json::json!({"kind":"plain","text":"a".repeat(65_537)})
        ));
        assert!(!valid(
            serde_json::json!({"kind":"plain","text":"bad\0text"})
        ));
        assert!(!valid(
            serde_json::json!({"kind":"file","file":{"kind":"text","name":"../a","data":"x"}})
        ));
        assert!(!valid(
            serde_json::json!({"kind":"file","file":{"kind":"image","name":"a.png","data":"https://example.org"}})
        ));
        assert!(!valid(serde_json::json!({"kind":"chat"})));
    }

    #[test]
    fn dock_snaps_only_near_an_edge_and_keeps_the_default_margin_free() {
        assert_eq!(dock(-1902, -1920, 1920, 132, 1.5), (-1920, -1));
        assert_eq!(dock(-150, -1920, 1920, 132, 1.5), (-132, 1));
        assert_eq!(dock(-151, -1920, 1920, 132, 1.5), (-151, 0));
        assert_eq!(dock(1808, 0, 1920, 88, 1.0), (1808, 0));
        assert_eq!(dock(0, 0, 100, 88, 1.0), (0, 0));
    }

    #[test]
    fn placement_handles_negative_monitors_scaling_and_small_work_areas() {
        assert_eq!(fit(0, 1920, 132, None, 36), 1752);
        assert_eq!(fit(-1920, 1920, 88, Some(-900), 24), -900);
        assert_eq!(fit(-1920, 1920, 88, Some(-10), 24), -88);
        assert_eq!(fit(40, 60, 88, Some(0), 24), 40);
    }
}
