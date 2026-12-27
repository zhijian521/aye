use crate::agent::chat::{validate_attachments, Attachment};
use serde::{Deserialize, Serialize};
use std::fs;
use std::sync::atomic::{AtomicI8, Ordering};
use std::sync::Mutex;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};
use windows::Win32::Foundation::HWND;

pub mod reminder;

const PET: &str = "pet";
const SIZE: f64 = 88.0;
const MENU_SIZE: f64 = 288.0;
// At an edge the ring can shift by half the difference on either axis.
const CANVAS: f64 = MENU_SIZE * 2.0 - SIZE;
type Point = PhysicalPosition<i32>;

// Keep the visible cat inside its work area, even at a shared monitor boundary.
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
    #[serde(flatten)]
    menu: MenuLabels,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct MenuLabels {
    title: String,
    locale: String,
    actions: [String; 6],
    captions: [String; 6],
}

const ACTIONS: [&str; 6] = ["note", "todo", "search", "chat", "reminder", "settings"];

// The webview never moves or resizes when the menu toggles. Windows clips both
// painting and hit-testing to the cat or the ring, even across a monitor seam.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Layout {
    x: f64,
    y: f64,
    size: f64,
}

impl Layout {
    const CAT: Self = Self {
        x: 0.0,
        y: 0.0,
        size: SIZE,
    };

    fn menu(origin: Point, area: Point, available: PhysicalSize<u32>, scale: f64) -> Self {
        let edge = ((MENU_SIZE * scale).round() as u32)
            .min(available.width)
            .min(available.height);
        let shift = |pos: i32, start, extent| {
            let ideal = pos + ((CANVAS * scale - f64::from(edge)) / 2.0).round() as i32;
            f64::from(fit(start, extent, edge, Some(ideal), 0) - ideal) / scale
        };
        Self {
            x: shift(origin.x, area.x, available.width),
            y: shift(origin.y, area.y, available.height),
            size: f64::from(edge) / scale,
        }
    }

    fn rect(self, scale: f64) -> [i32; 4] {
        let left = (CANVAS - self.size) / 2.0 + self.x;
        let top = (CANVAS - self.size) / 2.0 + self.y;
        [left, top, left + self.size, top + self.size].map(|v| (v * scale).round() as i32)
    }

    fn clip(self, hwnd: HWND, scale: f64) -> std::io::Result<()> {
        self.clip_with(hwnd, scale, None)
    }

    fn clip_with(self, hwnd: HWND, scale: f64, bubble: Option<[i32; 4]>) -> std::io::Result<()> {
        use windows::Win32::Graphics::Gdi::{
            CombineRgn, CreateRectRgn, DeleteObject, SetWindowRgn, RGN_OR,
        };
        let [x, y, right, bottom] = self.rect(scale);
        // SAFETY: hwnd belongs to our live pet. SetWindowRgn transfers ownership
        // of a successful region to Windows. On failure it is still ours to free.
        unsafe {
            let region = CreateRectRgn(x, y, right, bottom);
            if region.is_invalid() {
                return Err(std::io::Error::last_os_error());
            }
            if let Some([l, t, r, b]) = bubble {
                let extra = CreateRectRgn(l, t, r, b);
                let failed = extra.is_invalid()
                    || CombineRgn(Some(region), Some(region), Some(extra), RGN_OR).0 == 0;
                if !extra.is_invalid() {
                    let _ = DeleteObject(extra.into());
                }
                if failed {
                    let _ = DeleteObject(region.into());
                    return Err(std::io::Error::last_os_error());
                }
            }
            if SetWindowRgn(hwnd, Some(region), true) == 0 {
                let error = std::io::Error::last_os_error();
                let _ = DeleteObject(region.into());
                return Err(error);
            }
        }
        Ok(())
    }
}

fn canvas_origin(cat: Point, scale: f64) -> Point {
    let [x, y, ..] = Layout::CAT.rect(scale);
    Point::new(cat.x - x, cat.y - y)
}

#[derive(Serialize)]
pub struct MenuView {
    labels: MenuLabels,
    layout: Layout,
}

#[derive(Default)]
struct Shortcuts {
    labels: Option<MenuLabels>,
    reminder: Option<reminder::Notice>,
    layout: Option<Layout>,
}

impl Shortcuts {
    fn collapse(&mut self, pet: &WebviewWindow) -> tauri::Result<()> {
        if self.layout.is_some() {
            Layout::CAT.clip(pet.hwnd()?, pet.scale_factor()?)?;
            self.layout = None;
            self.notify_visibility(pet);
        }
        Ok(())
    }
}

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
pub fn show_pet_menu(
    window: WebviewWindow,
    keyboard: bool,
    close: Option<bool>,
    action: Option<String>,
) -> Result<Option<MenuView>, String> {
    if window.label() != PET {
        return Err("pet window required".into());
    }
    let state = window.state::<Mutex<Shortcuts>>();
    let mut menu = state.lock().unwrap();
    if close == Some(true) {
        if action.is_some() && menu.layout.is_none() {
            return Err("menu is closed".into());
        }
        menu.collapse(&window).map_err(|e| e.to_string())?;
        drop(menu);
        if let Some(action) = action {
            if !ACTIONS.contains(&action.as_str()) {
                return Err("unknown shortcut".into());
            }
            let app = window.app_handle();
            reveal(app)
                .and_then(|_| app.emit_to("main", "pet-action", action))
                .map_err(|e| e.to_string())?;
        }
        return Ok(None);
    }
    let labels = menu.labels.clone().ok_or("no menu")?;
    let layout = if let Some(layout) = menu.layout {
        layout
    } else {
        let origin = window.outer_position().map_err(|e| e.to_string())?;
        let scale = window.scale_factor().map_err(|e| e.to_string())?;
        let centre = CANVAS * scale / 2.0;
        let monitor = window
            .monitor_from_point(f64::from(origin.x) + centre, f64::from(origin.y) + centre)
            .map_err(|e| e.to_string())?
            .ok_or("no monitor")?;
        let area = monitor.work_area();
        let layout = Layout::menu(origin, area.position, area.size, scale);
        if keyboard || !window.is_focused().map_err(|e| e.to_string())? {
            window.set_focus().map_err(|e| e.to_string())?;
        }
        layout
            .clip(window.hwnd().map_err(|e| e.to_string())?, scale)
            .map_err(|e| e.to_string())?;
        menu.layout = Some(layout);
        menu.notify_visibility(&window);
        layout
    };
    Ok(Some(MenuView { labels, layout }))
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
    pet.set_position(canvas_origin(position, scale))?;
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
        .inner_size(CANVAS, CANVAS)
        .min_inner_size(CANVAS, CANVAS)
        .max_inner_size(CANVAS, CANVAS)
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
    let show = || -> tauri::Result<()> {
        Layout::CAT.clip(pet.hwnd()?, pet.scale_factor()?)?;
        place(&pet, saved, false)?;
        pet.show()
    };
    if let Err(error) = show() {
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
    if window
        .state::<Mutex<Shortcuts>>()
        .lock()
        .unwrap()
        .layout
        .is_some()
    {
        return Err("close menu before dragging".into());
    }
    let cursor = window.cursor_position().map_err(|e| e.to_string())?;
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let size = SIZE * scale;
    let position = Point::new(
        (cursor.x - offset[0] * size).round() as i32,
        (cursor.y - offset[1] * size).round() as i32,
    );
    if finish {
        place(&window, Some(position), true).inspect(|_| reminder::refresh(window.app_handle()))
    } else {
        window.state::<Dock>().0.store(0, Ordering::Relaxed);
        window.set_position(canvas_origin(position, scale))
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
    app.manage(Mutex::new(Shortcuts::default()));
    app.on_menu_event(|app, event| match event.id().as_ref() {
        "pet-open" => {
            let _ = reveal(app);
        }
        "pet-reset" => {
            if let Some(pet) = app.get_webview_window(PET) {
                let collapsed = app
                    .state::<Mutex<Shortcuts>>()
                    .lock()
                    .unwrap()
                    .collapse(&pet);
                if collapsed.is_ok() {
                    // This window no longer resizes, so explicitly cancel pending menu transitions.
                    let _ = pet.eval("window.dispatchEvent(new Event('pet-reset'))");
                }
                let _ = place(&pet, None, true);
                reminder::refresh(app);
                let _ = pet.show();
            }
        }
        "pet-quit" => app.exit(0),
        _ => {}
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
    if let WindowEvent::ScaleFactorChanged { scale_factor, .. } = event {
        if window.label() == PET {
            if let Ok(hwnd) = window.hwnd() {
                let state = window.state::<Mutex<Shortcuts>>();
                if let Ok(menu) = state.try_lock() {
                    let layout = menu.layout.unwrap_or(Layout::CAT);
                    drop(menu);
                    let _ = layout.clip(hwnd, *scale_factor);
                    reminder::refresh(window.app_handle());
                };
            }
        }
    }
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
        *app.state::<Mutex<Shortcuts>>().lock().unwrap() = Shortcuts::default();
        return Ok(());
    }
    app.state::<Mutex<Shortcuts>>().lock().unwrap().labels = Some(labels.menu);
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
    let scale = window.scale_factor().map_err(|_| ())?;
    let layout = window
        .state::<Mutex<Shortcuts>>()
        .lock()
        .map_err(|_| ())?
        .layout
        .unwrap_or(Layout::CAT);
    let relative = |coordinate: f64, start: i32, shift: f64| {
        ((coordinate - f64::from(start)) / scale - CANVAS / 2.0 - shift) / SIZE
    };
    Ok((
        relative(cursor.x, origin.x, layout.x),
        relative(cursor.y, origin.y, layout.y) + 0.03,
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
    fn clipping_a_win32_window_leaves_its_bounds_unchanged() {
        use windows::core::w;
        use windows::Win32::{
            Foundation::RECT,
            Graphics::Gdi::{GetWindowRgnBox, COMPLEXREGION, SIMPLEREGION},
            UI::WindowsAndMessaging::{CreateWindowExW, DestroyWindow, GetWindowRect, WS_POPUP},
        };
        // SAFETY: this test owns a hidden, thread-local window for the whole sequence.
        unsafe {
            let hwnd = CreateWindowExW(
                Default::default(),
                w!("STATIC"),
                w!(""),
                WS_POPUP,
                0,
                0,
                CANVAS as i32,
                CANVAS as i32,
                None,
                None,
                None,
                None,
            )
            .unwrap();
            let mut original = RECT::default();
            GetWindowRect(hwnd, &mut original).unwrap();
            let menu = Layout::menu(
                Point::new(0, 0),
                Point::new(0, 0),
                PhysicalSize::new(1920, 1080),
                1.0,
            );
            // The cat and the wider bubble form a single non-rectangular region.
            for [left, top, right, bottom] in [[126, 80, 362, 200], [208, 288, 444, 408]] {
                Layout::CAT
                    .clip_with(hwnd, 1.0, Some([left, top, right, bottom]))
                    .unwrap();
                let mut bounds = RECT::default();
                GetWindowRect(hwnd, &mut bounds).unwrap();
                assert_eq!(bounds, original);
                let mut region = RECT::default();
                assert_eq!(GetWindowRgnBox(hwnd, &mut region), COMPLEXREGION);
                let [x, y, r, b] = Layout::CAT.rect(1.0);
                assert_eq!(
                    [region.left, region.top, region.right, region.bottom],
                    [left.min(x), top.min(y), right.max(r), bottom.max(b)]
                );
            }
            for layout in [Layout::CAT, menu, Layout::CAT, menu, Layout::CAT] {
                layout.clip(hwnd, 1.0).unwrap();
                let mut bounds = RECT::default();
                GetWindowRect(hwnd, &mut bounds).unwrap();
                assert_eq!(bounds, original);
                let mut region = RECT::default();
                assert_eq!(GetWindowRgnBox(hwnd, &mut region), SIMPLEREGION);
                assert_eq!(
                    [region.left, region.top, region.right, region.bottom],
                    layout.rect(1.0)
                );
            }
            DestroyWindow(hwnd).unwrap();
        }
    }

    #[test]
    fn opening_the_ring_never_changes_the_saved_cat_origin() {
        let area = Point::new(-1920, 40);
        let available = PhysicalSize::new(1920, 1000);
        for scale in [1.0, 1.25, 1.5, 2.0] {
            let size = (SIZE * scale).round() as i32;
            for cat in [area, Point::new(-size, 1040 - size), Point::new(-1000, 480)] {
                let origin = canvas_origin(cat, scale);
                let [left, top, right, bottom] = Layout::CAT.rect(scale);
                assert_eq!(Point::new(origin.x + left, origin.y + top), cat);
                assert_eq!((right - left, bottom - top), (size, size));
                let menu = Layout::menu(origin, area, available, scale);
                let [x, y, end_x, end_y] = menu.rect(scale);
                assert!(x <= left && y <= top && end_x >= right && end_y >= bottom);
                assert!(origin.x + x >= area.x && origin.y + y >= area.y);
                assert!(origin.x + end_x <= 0 && origin.y + end_y <= 1040);
                assert!(
                    x >= 0
                        && y >= 0
                        && end_x <= (CANVAS * scale) as i32
                        && end_y <= (CANVAS * scale) as i32
                );
            }
        }
    }

    #[test]
    fn placement_handles_negative_monitors_scaling_and_small_work_areas() {
        assert_eq!(fit(0, 1920, 132, None, 36), 1752);
        assert_eq!(fit(-1920, 1920, 88, Some(-900), 24), -900);
        assert_eq!(fit(-1920, 1920, 88, Some(-10), 24), -88);
        assert_eq!(fit(40, 60, 88, Some(0), 24), 40);
    }
}
