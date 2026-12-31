use crate::agent::chat::{validate_attachments, Attachment};
use serde::{Deserialize, Serialize};
use std::fs;
use std::sync::atomic::{AtomicI8, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};
use windows::Win32::Foundation::HWND;

mod editor;
pub mod reminder;
use editor::{Focus, Probe};

const PET: &str = "pet";
const SIZE: f64 = 112.0;
const MENU_SIZE: f64 = 300.0;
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

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Activity {
    Rest,
    Clear,
    Input,
    Control(&'static str),
    Left,
    Right,
    Both,
}

fn activity(previous: &mut Option<u32>, tick: Option<u32>, left: bool, right: bool) -> Activity {
    let changed = previous.is_some() && tick.is_some() && *previous != tick;
    *previous = tick;
    match (left, right) {
        (true, true) => Activity::Both,
        (true, false) => Activity::Left,
        (false, true) => Activity::Right,
        _ if changed => Activity::Input,
        _ => Activity::Rest,
    }
}

fn external_window() -> Option<(usize, u32)> {
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
    let window = unsafe { GetForegroundWindow() };
    let mut pid = 0;
    if window.is_invalid()
        || unsafe { GetWindowThreadProcessId(window, Some(&mut pid)) } == 0
        || pid == 0
        || pid == std::process::id()
    {
        return None;
    }
    Some((window.0 as usize, pid))
}

fn external_control(
    same_window: bool,
    event: Activity,
    modifiers_down: &mut [bool; 4],
) -> Activity {
    use windows::Win32::UI::Input::KeyboardAndMouse::*;
    if same_window && event == Activity::Rest {
        return event;
    }
    let controls = [
        (VK_LEFT, "ArrowLeft"),
        (VK_RIGHT, "ArrowRight"),
        (VK_UP, "ArrowUp"),
        (VK_DOWN, "ArrowDown"),
        (VK_BACK, "Backspace"),
        (VK_RETURN, "Enter"),
        (VK_SPACE, "Space"),
        (VK_TAB, "Tab"),
        (VK_ESCAPE, "Escape"),
        (VK_CAPITAL, "CapsLock"),
        (VK_F1, "F1"),
        (VK_F2, "F2"),
        (VK_F3, "F3"),
        (VK_F4, "F4"),
        (VK_F5, "F5"),
        (VK_F6, "F6"),
        (VK_F7, "F7"),
        (VK_F8, "F8"),
        (VK_F9, "F9"),
        (VK_F10, "F10"),
        (VK_F11, "F11"),
        (VK_F12, "F12"),
    ];
    // Drain every control together. Only use a recent-tap hint with a fresh input
    // pulse in the same foreground window. The hint alone is not reliable.
    let states = controls.map(|(key, name)| (name, unsafe { GetAsyncKeyState(i32::from(key.0)) }));
    let modifiers = [
        (VK_LMENU, "AltLeft"),
        (VK_RMENU, "AltRight"),
        (VK_LSHIFT, "ShiftLeft"),
        (VK_RSHIFT, "ShiftRight"),
    ]
    .map(|(key, code)| (code, unsafe { GetAsyncKeyState(i32::from(key.0)) }));
    let modifier = modifier_feedback(modifiers_down, modifiers);
    if event != Activity::Input || !same_window {
        return event;
    }
    if states.iter().any(|(_, state)| *state < 0 || state & 1 != 0) {
        return control_feedback(states);
    }
    modifier
}

// A held modifier must not mask later keys or fire again on mouse movement.
fn modifier_feedback(down: &mut [bool; 4], states: [(&'static str, i16); 4]) -> Activity {
    control_feedback(states.into_iter().zip(down).map(|((code, state), held)| {
        let previous = std::mem::replace(held, state < 0);
        (code, if previous { 0 } else { state })
    }))
}

fn control_feedback(states: impl IntoIterator<Item = (&'static str, i16)>) -> Activity {
    let mut pressed = states
        .into_iter()
        .filter(|(_, state)| *state < 0 || state & 1 != 0);
    match (pressed.next(), pressed.next()) {
        (Some((code, _)), None) => Activity::Control(code),
        _ => Activity::Input,
    }
}

// Only called after a successful editor check. Consume stale
// tap hints on focus changes without ever displaying them in another editor.
fn character_feedback(focus: Focus, event: Activity, continuous: bool) -> Activity {
    use windows::Win32::UI::Input::KeyboardAndMouse::*;
    if focus == Focus::Unknown {
        return event;
    }
    let keys = [
        (VK_A, "KeyA"),
        (VK_B, "KeyB"),
        (VK_C, "KeyC"),
        (VK_D, "KeyD"),
        (VK_E, "KeyE"),
        (VK_F, "KeyF"),
        (VK_G, "KeyG"),
        (VK_H, "KeyH"),
        (VK_I, "KeyI"),
        (VK_J, "KeyJ"),
        (VK_K, "KeyK"),
        (VK_L, "KeyL"),
        (VK_M, "KeyM"),
        (VK_N, "KeyN"),
        (VK_O, "KeyO"),
        (VK_P, "KeyP"),
        (VK_Q, "KeyQ"),
        (VK_R, "KeyR"),
        (VK_S, "KeyS"),
        (VK_T, "KeyT"),
        (VK_U, "KeyU"),
        (VK_V, "KeyV"),
        (VK_W, "KeyW"),
        (VK_X, "KeyX"),
        (VK_Y, "KeyY"),
        (VK_Z, "KeyZ"),
        (VK_0, "Digit0"),
        (VK_1, "Digit1"),
        (VK_2, "Digit2"),
        (VK_3, "Digit3"),
        (VK_4, "Digit4"),
        (VK_5, "Digit5"),
        (VK_6, "Digit6"),
        (VK_7, "Digit7"),
        (VK_8, "Digit8"),
        (VK_9, "Digit9"),
        (VK_OEM_MINUS, "Minus"),
        (VK_OEM_PLUS, "Equal"),
        (VK_OEM_4, "BracketLeft"),
        (VK_OEM_6, "BracketRight"),
        (VK_OEM_5, "Backslash"),
        (VK_OEM_1, "Semicolon"),
        (VK_OEM_7, "Quote"),
        (VK_OEM_COMMA, "Comma"),
        (VK_OEM_PERIOD, "Period"),
        (VK_OEM_2, "Slash"),
    ];
    let states = keys.map(|(key, code)| (code, unsafe { GetAsyncKeyState(i32::from(key.0)) }));
    editor_feedback(focus, event, continuous, &states)
}

fn editor_feedback(
    focus: Focus,
    event: Activity,
    continuous: bool,
    states: &[(&'static str, i16)],
) -> Activity {
    if focus != Focus::Same
        || !continuous
        || !matches!(
            event,
            Activity::Input
                | Activity::Control("ShiftLeft" | "ShiftRight" | "AltLeft" | "AltRight")
        )
    {
        return event;
    }
    // A held key takes precedence over an earlier, already released key.
    let held = states.iter().any(|(_, value)| *value < 0);
    match control_feedback(
        states
            .iter()
            .copied()
            .filter(|(_, value)| !held || *value < 0),
    ) {
        Activity::Input => event,
        key => key,
    }
}

fn sample_input(pet: &mut Shortcuts) -> (bool, Activity) {
    use windows::Win32::{
        System::SystemInformation::GetTickCount,
        UI::Input::KeyboardAndMouse::{
            GetAsyncKeyState, GetLastInputInfo, LASTINPUTINFO, VK_LBUTTON, VK_RBUTTON,
        },
    };
    let mut info = LASTINPUTINFO {
        cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
        dwTime: 0,
    };
    let tick = unsafe { GetLastInputInfo(&mut info) }
        .as_bool()
        .then_some(info.dwTime);
    let idle = tick.is_some_and(|time| {
        (60_000..=i32::MAX as u32).contains(&unsafe { GetTickCount() }.wrapping_sub(time))
    });
    let left = unsafe { GetAsyncKeyState(i32::from(VK_LBUTTON.0)) } < 0;
    let right = unsafe { GetAsyncKeyState(i32::from(VK_RBUTTON.0)) } < 0;
    let event = activity(&mut pet.last_input, tick, left, right);
    (idle, event)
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
            // Keep the half-pixel remainder when the canvas and menu have different
            // parity at 125% DPI. Rounding both offsets can clip the outermost pixel.
            let centered = (CANVAS * scale - f64::from(edge)) / 2.0;
            let ideal = pos + centered.round() as i32;
            let fitted = fit(start, extent, edge, Some(ideal), 0);
            (f64::from(fitted - pos) - centered) / scale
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
    last_input: Option<u32>,
    modifiers_down: [bool; 4],
    foreground: Option<(usize, u32)>,
    probe: Option<Arc<Probe>>,
    editor: EditorState,
    last_cursor: Option<(i32, i32)>,
    labels: Option<MenuLabels>,
    reminder: Option<reminder::Notice>,
    layout: Option<Layout>,
}

#[derive(Default)]
struct EditorState {
    ready: bool,
    pending: bool,
}

impl EditorState {
    // A click can end while the pointer is still moving. Do not wait for the
    // first typed character to establish the new editor in that case.
    fn needs_check(&mut self, changed: bool, steady: bool, action: Activity) -> bool {
        let mouse_down = matches!(action, Activity::Left | Activity::Right | Activity::Both);
        let tab = action == Activity::Control("Tab");
        if changed || mouse_down || tab {
            self.ready = false;
            self.pending = true;
            return !mouse_down;
        }
        if !steady {
            self.pending = true;
            return false;
        }
        let pending = std::mem::take(&mut self.pending);
        pending || matches!(action, Activity::Input | Activity::Control(_))
    }

    fn checked(&mut self, focus: Focus, action: Activity) -> bool {
        let ready = std::mem::replace(&mut self.ready, focus != Focus::Unknown);
        // One idle retry if the foreground app was still updating its UI.
        if focus == Focus::Unknown && action == Activity::Input {
            self.pending = true;
        }
        ready
    }
}

impl Shortcuts {
    fn reset_input(&mut self) {
        self.last_input = None;
        self.modifiers_down = [false; 4];
        self.foreground = None;
        self.editor = EditorState::default();
        self.last_cursor = None;
    }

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

fn grab_position(cursor: PhysicalPosition<f64>, offset: [f64; 2], scale: f64) -> Point {
    let size = SIZE * scale;
    Point::new(
        (cursor.x - offset[0] * size).round() as i32,
        (cursor.y - offset[1] * size).round() as i32,
    )
}

enum Placement {
    Restore(Option<Point>),
    Drop(PhysicalPosition<f64>, [f64; 2]),
    Reset,
}

fn place(pet: &WebviewWindow, placement: Placement) -> tauri::Result<()> {
    let monitor = match placement {
        Placement::Drop(cursor, _) => pet.monitor_from_point(cursor.x, cursor.y)?,
        Placement::Restore(Some(p)) => pet.monitor_from_point(p.x.into(), p.y.into())?,
        _ => None,
    };
    let on_screen = monitor.is_some();
    let Some(monitor) = monitor.or(pet.primary_monitor()?) else {
        return Ok(());
    };
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    // Windows can still report the previous window DPI when the pointer crosses a seam.
    // Resolve the grab offset and the canvas on the same destination monitor.
    let saved = match placement {
        Placement::Drop(cursor, offset) => Some(grab_position(cursor, offset, scale)),
        Placement::Restore(point) if on_screen => point,
        _ => None,
    };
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
    if !matches!(placement, Placement::Restore(_)) {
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
        place(&pet, Placement::Restore(saved))?;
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
    if finish {
        place(&window, Placement::Drop(cursor, offset))
            .inspect(|_| reminder::refresh(window.app_handle()))
    } else {
        let scale = window.scale_factor().map_err(|e| e.to_string())?;
        let position = grab_position(cursor, offset, scale);
        window.state::<Dock>().0.store(0, Ordering::Relaxed);
        window.set_position(canvas_origin(position, scale))
    }
    .map_err(|error| error.to_string())
}

fn reveal(app: &AppHandle) -> tauri::Result<()> {
    if let Some(main) = app.get_webview_window("main") {
        let hidden = !main.is_visible().unwrap_or(false);
        main.show()?;
        if hidden {
            let _ = app.emit_to("main", "main-in-tray", false);
        }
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
                let _ = place(&pet, Placement::Reset);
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
            "main" if window.hide().is_ok() => {
                api.prevent_close();
                // WebView2 may still report a visible, focused document in the tray.
                let _ = window.app_handle().emit_to("main", "main-in-tray", true);
            }
            PET => api.prevent_close(),
            _ => {}
        }
    }
}

async fn configure(
    app: &AppHandle,
    enabled: bool,
    labels: Labels,
    external_keys: bool,
) -> tauri::Result<()> {
    if !enabled {
        if let Some(pet) = app.get_webview_window(PET) {
            pet.destroy()?;
        }
        app.remove_tray_by_id(PET);
        *app.state::<Mutex<Shortcuts>>().lock().unwrap() = Shortcuts::default();
        return Ok(());
    }
    let state = app.state::<Mutex<Shortcuts>>();
    let probe = if external_keys {
        let current = state.lock().unwrap().probe.clone();
        // If UI Automation is unavailable, keep the pet but suppress external characters.
        match current {
            Some(probe) => Some(probe),
            None => Probe::start().await.ok().map(Arc::new),
        }
    } else {
        None
    };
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
    // Publish the preference only after all fallible setup has succeeded.
    let mut pet = state.lock().unwrap();
    pet.labels = Some(labels.menu);
    if pet.probe.is_some() != probe.is_some() {
        pet.reset_input();
    }
    pet.probe = probe;
    Ok(())
}

#[tauri::command]
pub async fn configure_pet(
    window: WebviewWindow,
    enabled: bool,
    labels: Labels,
    external_keys: bool,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("main window required".into());
    }
    configure(window.app_handle(), enabled, labels, external_keys)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn open_pet_main(window: WebviewWindow) -> Result<(), String> {
    if window.label() != PET {
        return Err("pet window required".into());
    }
    reveal(window.app_handle()).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn pet_gaze(
    window: WebviewWindow,
    restart: Option<bool>,
) -> Result<(f64, f64, bool, i8, Activity), ()> {
    if window.label() != PET {
        return Err(());
    }
    let cursor = window.cursor_position().map_err(|_| ())?;
    let origin = window.inner_position().map_err(|_| ())?;
    let scale = window.scale_factor().map_err(|_| ())?;
    let state = window.state::<Mutex<Shortcuts>>();
    let (layout, idle, mut activity, target, check) = {
        let mut pet = state.lock().map_err(|_| ())?;
        if restart == Some(true) {
            pet.reset_input();
        }
        let (idle, event) = sample_input(&mut pet);
        let target = if pet.layout.is_none() && pet.last_input.is_some() {
            external_window()
        } else {
            None
        };
        let changed = pet.foreground != target;
        pet.foreground = target;
        let point = (cursor.x as i32, cursor.y as i32);
        let steady = pet.last_cursor.replace(point) == Some(point);
        let mut action = event;
        let mut check = None;
        if let Some((_, pid)) = target {
            action = external_control(!changed, event, &mut pet.modifiers_down);
            if pet.probe.is_some() && pet.editor.needs_check(changed, steady, action) {
                check = pet.probe.clone().map(|probe| (probe, pid));
            }
        } else {
            pet.editor = EditorState::default();
        }
        if changed && matches!(action, Activity::Input | Activity::Rest) {
            action = Activity::Clear;
        }
        (
            pet.layout.unwrap_or(Layout::CAT),
            idle,
            action,
            target,
            check,
        )
    };
    if let Some((probe, pid)) = check {
        let focus = probe.check(pid).await;
        let mut pet = state.lock().map_err(|_| ())?;
        if pet.layout.is_none()
            && pet
                .probe
                .as_ref()
                .is_some_and(|current| Arc::ptr_eq(current, &probe))
            && pet.foreground == target
            && external_window() == target
        {
            let ready = pet.editor.checked(focus, activity);
            if activity != Activity::Rest || !ready || focus != Focus::Same {
                activity = character_feedback(focus, activity, ready);
            }
            if ready && focus != Focus::Same && matches!(activity, Activity::Input | Activity::Rest)
            {
                activity = Activity::Clear;
            }
        } else {
            // A normal window switch must not trigger the webview's error backoff.
            activity = Activity::Clear;
        }
    }
    if target.is_some() && external_window() != target {
        activity = Activity::Clear;
    }
    let relative = |coordinate: f64, start: i32, shift: f64| {
        ((coordinate - f64::from(start)) / scale - CANVAS / 2.0 - shift) / SIZE
    };
    Ok((
        relative(cursor.x, origin.x, layout.x),
        relative(cursor.y, origin.y, layout.y) + 0.03,
        idle,
        window.state::<Dock>().0.load(Ordering::Relaxed),
        activity,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resuming_sampling_discards_the_old_editor_and_input_pulse() {
        let mut pet = Shortcuts {
            last_input: Some(42),
            foreground: Some((1, 7)),
            editor: EditorState {
                ready: true,
                pending: true,
            },
            last_cursor: Some((0, 0)),
            ..Default::default()
        };
        pet.reset_input();
        assert_eq!(pet.foreground, None);
        assert_eq!(pet.last_cursor, None);
        assert!(!pet.editor.ready);
        assert!(!pet.editor.pending);
        assert_eq!(
            activity(&mut pet.last_input, Some(43), false, false),
            Activity::Rest
        );
    }

    #[test]
    fn editor_is_primed_when_a_click_ends_in_motion_or_tab_changes_focus() {
        use Activity::*;
        for start in [Left, Right, Both, Control("Tab")] {
            let mut editor = EditorState {
                ready: true,
                pending: false,
            };
            assert_eq!(
                editor.needs_check(false, true, start),
                start == Control("Tab")
            );
            assert!(!editor.ready);
            assert!(!editor.needs_check(false, false, Input));
            assert!(editor.needs_check(false, true, Rest));
            assert!(!editor.checked(Focus::New, Rest));
            assert!(!editor.needs_check(false, true, Rest));
            assert!(editor.needs_check(false, true, Input));
            assert!(editor.checked(Focus::Same, Input));
        }
    }

    #[test]
    fn focus_failure_invalidates_the_editor_and_rechecks_only_once_while_idle() {
        use Activity::*;
        let mut editor = EditorState::default();
        assert!(editor.needs_check(true, false, Input));
        assert!(!editor.checked(Focus::New, Clear));
        assert!(editor.needs_check(false, true, Rest));
        assert!(editor.checked(Focus::Same, Rest));
        assert!(editor.needs_check(false, true, Input));
        assert!(editor.checked(Focus::Unknown, Input));
        assert!(!editor.ready);
        assert!(editor.needs_check(false, true, Rest));
        assert!(!editor.checked(Focus::Unknown, Rest));
        assert!(!editor.needs_check(false, true, Rest));
        assert!(editor.needs_check(false, true, Input));
        assert!(!editor.checked(Focus::New, Input));
        assert!(editor.needs_check(true, true, Input));
        assert!(!editor.ready);
    }

    #[test]
    fn modifiers_report_each_side_once_and_accept_short_taps() {
        use Activity::*;
        let mut down = [false; 4];
        let codes = ["AltLeft", "AltRight", "ShiftLeft", "ShiftRight"];
        for index in 0..4 {
            let mut press = |value| {
                modifier_feedback(
                    &mut down,
                    std::array::from_fn(|i| (codes[i], if i == index { value } else { 0 })),
                )
            };
            assert_eq!(press(-1), Control(codes[index]));
            assert_eq!(press(i16::MIN), Input);
            assert_eq!(press(0), Input);
            assert_eq!(press(1), Control(codes[index]));
        }
    }

    #[test]
    fn controls_accept_a_single_press_or_short_tap_and_never_guess_a_chord() {
        use Activity::*;
        assert_eq!(
            control_feedback([("Tab", 0), ("Space", i16::MIN)]),
            Control("Space")
        );
        assert_eq!(control_feedback([("ArrowLeft", 1)]), Control("ArrowLeft"));
        assert_eq!(control_feedback([("Enter", 0)]), Input);
        assert_eq!(control_feedback([("Enter", 1), ("Space", -1)]), Input);
        assert_eq!(
            serde_json::to_string(&Control("Tab")).unwrap(),
            r#"{"control":"Tab"}"#
        );
    }

    #[test]
    fn external_characters_require_continuous_verified_focus_and_a_fresh_pulse() {
        use Activity::*;
        let tap = [("KeyA", 1)];
        for focus in [Focus::Unknown, Focus::New] {
            assert_eq!(editor_feedback(focus, Input, true, &tap), Input);
        }
        assert_eq!(editor_feedback(Focus::Same, Input, false, &tap), Input);
        for event in [Clear, Rest, Left, Control("Tab")] {
            assert_eq!(editor_feedback(Focus::Same, event, true, &tap), event);
        }
        let feedback =
            |states: &[(&'static str, i16)]| editor_feedback(Focus::Same, Input, true, states);
        assert_eq!(feedback(&tap), Control("KeyA"));
        let shift = Control("ShiftLeft");
        assert_eq!(
            editor_feedback(Focus::Same, shift, true, &tap),
            Control("KeyA")
        );
        assert_eq!(editor_feedback(Focus::Unknown, shift, true, &tap), shift);
        assert_eq!(editor_feedback(Focus::Same, shift, true, &[]), shift);
        assert_eq!(feedback(&[("KeyA", 1), ("KeyB", -1)]), Control("KeyB"));
        assert_eq!(feedback(&[("KeyA", -1), ("KeyB", -1)]), Input);
        assert_eq!(feedback(&[("Digit5", 1)]), Control("Digit5"));
        assert_eq!(feedback(&[("Comma", -1)]), Control("Comma"));
    }

    #[test]
    fn activity_only_pulses_on_new_input_and_mouse_holds_take_priority() {
        use Activity::*;
        let mut previous = None;
        let mut sample = |time, left, right| activity(&mut previous, time, left, right);
        assert_eq!(sample(Some(u32::MAX), false, false), Rest);
        assert_eq!(sample(Some(0), false, false), Input);
        assert_eq!(sample(Some(0), false, false), Rest);
        assert_eq!(sample(Some(1), true, false), Left);
        assert_eq!(sample(Some(1), true, false), Left);
        assert_eq!(sample(Some(2), true, true), Both);
        assert_eq!(sample(Some(3), false, true), Right);
        assert_eq!(sample(None, false, false), Rest);
        assert_eq!(sample(Some(4), false, false), Rest);
    }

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
    fn drop_uses_the_destination_dpi_for_the_grab_point() {
        for (x, scale) in [(-530.0, 3.0), (350.0, 1.25)] {
            let cursor = PhysicalPosition::new(x, 680.0);
            for offset in [[0.5, 0.5], [0.25, 0.75]] {
                let origin = canvas_origin(grab_position(cursor, offset, scale), scale);
                let [left, top, right, bottom] = Layout::CAT.rect(scale);
                assert_eq!(
                    origin.x + left + ((right - left) as f64 * offset[0]) as i32,
                    x as i32
                );
                assert_eq!(
                    origin.y + top + ((bottom - top) as f64 * offset[1]) as i32,
                    680
                );
            }
        }
    }

    #[test]
    fn shared_edge_keeps_the_cat_and_menu_on_the_selected_monitor() {
        // Two adjacent work areas meet at x=0. Snap and restore in physical pixels.
        for (left_scale, right_scale) in [(1.0, 1.25), (1.5, 1.0), (1.25, 2.25), (3.0, 1.25)] {
            for (start, width, scale, side) in
                [(-1920, 1920, left_scale, 1), (0, 2560, right_scale, -1)]
            {
                let size = (SIZE * scale).round() as u32;
                let edge = if side == 1 { -(size as i32) } else { 0 };
                let snap = (12.0 * scale).round() as i32;
                let inward = |distance| edge - i32::from(side) * distance;
                for x in [inward(-1), edge, inward(snap), inward(snap + 1)] {
                    let placed = dock(
                        fit(start, width, size, Some(x), 0),
                        start,
                        width,
                        size,
                        scale,
                    );
                    if x == inward(snap + 1) {
                        assert_eq!(placed, (x, 0));
                    } else {
                        assert_eq!(placed, (edge, side));
                    }
                    assert_eq!(dock(placed.0, start, width, size, scale), placed);
                    let origin = canvas_origin(Point::new(placed.0, 240), scale);
                    let menu = Layout::menu(
                        origin,
                        Point::new(start, 0),
                        PhysicalSize::new(width, 1080),
                        scale,
                    );
                    let [left, _, right, _] = menu.rect(scale);
                    let [cat_left, _, cat_right, _] = Layout::CAT.rect(scale);
                    assert!(origin.x + left >= start && origin.x + right <= start + width as i32);
                    assert!(left <= cat_left && right >= cat_right);
                }
            }
        }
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
            for [left, top, right, bottom] in [[126, 68, 362, 188], [208, 300, 444, 420]] {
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
        for scale in [1.0, 1.25, 1.5, 1.75, 2.0, 2.25] {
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
