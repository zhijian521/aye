use super::{Layout, Point, Shortcuts, CANVAS, PET, SIZE};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, PhysicalSize, WebviewWindow};

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Task,
    Habit,
    Approval,
    Break,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Notice {
    token: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    kind: Option<Kind>,
    title: String,
    time: String,
    later: String,
    complete: Option<String>,
    close: String,
}
impl Notice {
    fn accepts(&self, action: &str) -> bool {
        match action {
            "dismiss" => true,
            "open" => matches!(self.kind, Some(Kind::Task | Kind::Habit | Kind::Approval)),
            "later" => !self.later.is_empty(),
            "complete" => {
                self.complete.is_some() && !matches!(self.kind, Some(Kind::Approval | Kind::Break))
            }
            _ => false,
        }
    }

    fn valid(&self) -> bool {
        self.token.len() == 36
            && self
                .token
                .bytes()
                .all(|b| b.is_ascii_hexdigit() || b == b'-')
            && (1..=160).contains(&self.title.chars().count())
            && self.later.chars().count() <= 64
            && [&self.time, &self.close]
                .into_iter()
                .chain(self.complete.iter())
                .all(|label| (1..=64).contains(&label.chars().count()))
    }
}

#[derive(Clone, Copy, Serialize)]
pub struct Bubble {
    x: f64,
    y: f64,
    width: f64,
    below: bool,
}

impl Bubble {
    const HEIGHT: f64 = 120.;
    fn position(origin: Point, area: Point, size: PhysicalSize<u32>, scale: f64) -> Self {
        let left = f64::from(area.x - origin.x) / scale;
        let width = 236_f64.min(f64::from(size.width) / scale);
        let right = left + f64::from(size.width) / scale - width;
        let x = ((CANVAS - width) / 2.)
            .clamp(left, right.max(left))
            .clamp(0., CANVAS - width);
        let above = (CANVAS - SIZE) / 2. - Self::HEIGHT;
        let below = above * scale < f64::from(area.y - origin.y);
        Self {
            x,
            y: if below { (CANVAS + SIZE) / 2. } else { above },
            width,
            below,
        }
    }
    fn rect(self, scale: f64) -> [i32; 4] {
        [self.x, self.y, self.x + self.width, self.y + Self::HEIGHT]
            .map(|v| (v * scale).round() as i32)
    }
}

// 只发送固定刷新信号。文本走类型化命令，不拼入脚本。
const REFRESH: &str = "window.dispatchEvent(new Event('pet-reminder'))";
pub(super) fn refresh(app: &AppHandle) {
    if let Some(pet) = app.get_webview_window(PET) {
        let _ = pet.eval(REFRESH);
    }
}
fn message(e: impl ToString) -> String {
    e.to_string()
}

#[tauri::command]
pub fn set_pet_reminder(window: WebviewWindow, notice: Option<Notice>) -> Result<(), String> {
    if window.label() != "main" || notice.as_ref().is_some_and(|n| !n.valid()) {
        return Err("invalid notice".into());
    }
    let pet = window
        .app_handle()
        .get_webview_window(PET)
        .ok_or("pet unavailable")?;
    let state = window.state::<Mutex<Shortcuts>>();
    let mut menu = state.lock().unwrap();
    menu.reminder = notice;
    if menu.layout.is_some() {
        menu.notify_visibility(&pet);
    }
    if menu.reminder.is_none() && menu.layout.is_none() {
        Layout::CAT
            .clip(
                pet.hwnd().map_err(message)?,
                pet.scale_factor().map_err(message)?,
            )
            .map_err(message)?;
    }
    drop(menu);
    pet.eval(REFRESH).map_err(message)
}

#[derive(Clone, Serialize)]
struct Response {
    token: String,
    action: String,
}

impl Shortcuts {
    // 菜单占用气泡位置的时间不计入展示时长。只有原生菜单可发送这两种状态。
    pub(super) fn notify_visibility(&self, pet: &WebviewWindow) {
        if let Some(notice) = &self.reminder {
            let action = if self.layout.is_some() {
                "pause"
            } else {
                "resume"
            };
            let _ = pet.app_handle().emit_to(
                "main",
                "pet-reminder-action",
                Response {
                    token: notice.token.clone(),
                    action: action.to_string(),
                },
            );
        }
    }
}

#[tauri::command]
pub fn pet_reminder(
    window: WebviewWindow,
    token: Option<String>,
    action: Option<String>,
) -> Result<Option<(Notice, Bubble)>, String> {
    if window.label() != PET {
        return Err("pet window required".into());
    }
    let state = window.state::<Mutex<Shortcuts>>();
    let mut menu = state.lock().unwrap();
    let Some(notice) = menu.reminder.clone() else {
        return Ok(None);
    };
    let scale = window.scale_factor().map_err(message)?;
    let hwnd = window.hwnd().map_err(message)?;
    if let Some(action) = action {
        if token.as_ref() != Some(&notice.token) || !notice.accepts(&action) {
            return Err("expired notice".into());
        }
        if menu.layout.is_none() {
            Layout::CAT.clip(hwnd, scale).map_err(message)?;
        }
        menu.reminder = None;
        drop(menu);
        window
            .app_handle()
            .emit_to(
                "main",
                "pet-reminder-action",
                Response {
                    token: notice.token,
                    action,
                },
            )
            .map_err(message)?;
        return Ok(None);
    }
    if menu.layout.is_some() {
        return Ok(None);
    }
    let origin = window.outer_position().map_err(message)?;
    let centre = CANVAS * scale / 2.;
    let monitor = window
        .monitor_from_point(f64::from(origin.x) + centre, f64::from(origin.y) + centre)
        .map_err(message)?
        .ok_or("no monitor")?;
    let area = monitor.work_area();
    let layout = Bubble::position(origin, area.position, area.size, scale);
    Layout::CAT
        .clip_with(hwnd, scale, Some(layout.rect(scale)))
        .map_err(message)?;
    Ok(Some((notice, layout)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn review_only_opens_the_original_request() {
        let mut notice = Notice {
            token: "00000000-0000-4000-8000-000000000000".into(),
            title: "Review".into(),
            time: "Agent".into(),
            close: "Close".into(),
            complete: Some("View".into()),
            later: String::new(),
            kind: Some(Kind::Approval),
        };
        assert!(notice.valid() && notice.accepts("open"));
        assert!(!notice.accepts("complete") && !notice.accepts("later"));
        notice.kind = Some(Kind::Break);
        assert!(notice.accepts("dismiss") && !notice.accepts("open"));
        notice.kind = Some(Kind::Task);
        assert!(notice.accepts("complete") && notice.accepts("open"));
        notice.kind = None;
        assert!(!notice.accepts("open"));
    }

    #[test]
    fn bubble_fits_work_area_and_keeps_cat_fixed() {
        let area = Point::new(-1920, 40);
        let available = PhysicalSize::new(1920, 1000);
        for scale in [1., 1.25, 1.5, 2.] {
            let size = (SIZE * scale).round() as i32;
            for cat in [area, Point::new(-size, 1040 - size), Point::new(-1250, 450)] {
                let origin = super::super::canvas_origin(cat, scale);
                let layout = Bubble::position(origin, area, available, scale);
                let [left, top, right, bottom] = layout.rect(scale);
                assert!(origin.x + left >= area.x && origin.y + top >= area.y);
                assert!(origin.x + right <= 0 && origin.y + bottom <= 1040);
                assert!(
                    left >= 0
                        && top >= 0
                        && right <= (CANVAS * scale) as i32
                        && bottom <= (CANVAS * scale) as i32
                );
                let [x, y, r, b] = Layout::CAT.rect(scale);
                assert!(bottom <= y || top >= b);
                assert_eq!((origin.x + x, origin.y + y, r - x), (cat.x, cat.y, size));
            }
        }
    }
}
