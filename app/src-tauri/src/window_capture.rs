use crate::ocr::{recognize_from, OcrError, OcrResult};
use serde::{Deserialize, Serialize};
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};

#[derive(Serialize)]
pub struct CaptureOffer {
    id: u32,
    title: String,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RecognitionMode {
    Ghost,
    Announcement,
}

#[derive(Clone, PartialEq)]
struct Target {
    window: usize,
    pid: u32,
    thread: u32,
    title: String,
}

struct Session {
    id: u32,
    target: Target,
    expires: Instant,
    source: platform::FrameReader,
    reminders: crate::reminders::Tracker,
}

#[derive(Default)]
struct CaptureState {
    serial: u32,
    offers: Vec<(u32, Target)>,
    active: Option<Session>,
}

static STATE: Mutex<CaptureState> = Mutex::new(CaptureState {
    serial: 0,
    offers: Vec::new(),
    active: None,
});
const MAX_WINDOWS: usize = 120;
const LEASE: Duration = Duration::from_secs(60);

impl CaptureState {
    fn next_id(&mut self) -> Result<u32, OcrError> {
        self.serial = self.serial.checked_add(1).ok_or(OcrError::Failed)?;
        Ok(self.serial)
    }

    fn current(&self, id: u32) -> Result<&Session, OcrError> {
        self.active
            .as_ref()
            .filter(|session| session.id == id && session.expires > Instant::now())
            .ok_or(OcrError::CaptureStopped)
    }

    fn sample(&mut self, id: u32) -> Result<Target, OcrError> {
        let now = Instant::now();
        let session = self
            .active
            .as_mut()
            .filter(|session| session.id == id && session.expires > now)
            .ok_or(OcrError::CaptureStopped)?;
        session.expires = now + LEASE;
        Ok(session.target.clone())
    }
}

#[tauri::command]
pub fn list_capture_windows() -> Result<Vec<CaptureOffer>, OcrError> {
    let windows = platform::list()?;
    let mut state = STATE.lock().map_err(|_| OcrError::Failed)?;
    state.offers.clear();
    windows
        .into_iter()
        .map(|target| {
            let id = state.next_id()?;
            let title = target.title.clone();
            state.offers.push((id, target));
            Ok(CaptureOffer { id, title })
        })
        .collect()
}

#[tauri::command]
pub fn start_window_capture(offer: u32) -> Result<u32, OcrError> {
    let mut state = STATE.lock().map_err(|_| OcrError::Failed)?;
    if state
        .active
        .as_ref()
        .is_some_and(|active| active.expires > Instant::now())
    {
        return Err(OcrError::Busy);
    }
    let target = state
        .offers
        .iter()
        .find(|(id, _)| *id == offer)
        .map(|(_, target)| target.clone())
        .ok_or(OcrError::CaptureTargetGone)?;
    platform::validate(&target)?;
    let id = state.next_id()?;
    let source = platform::FrameReader::start(target.clone())?;
    state.offers.clear();
    state.active = Some(Session {
        id,
        target,
        expires: Instant::now() + LEASE,
        source,
        reminders: Default::default(),
    });
    Ok(id)
}

#[tauri::command]
pub fn stop_window_capture(session: u32) -> Result<(), OcrError> {
    let mut state = STATE.lock().map_err(|_| OcrError::Failed)?;
    if state
        .active
        .as_ref()
        .is_some_and(|active| active.id == session)
    {
        state.active = None;
    }
    Ok(())
}

#[tauri::command]
pub async fn read_window_capture(
    app: tauri::AppHandle,
    session: u32,
    mode: Option<RecognitionMode>,
) -> Result<OcrResult, OcrError> {
    let target = STATE
        .lock()
        .map_err(|_| OcrError::Failed)?
        .sample(session)?;
    let output = recognize_from(move || {
        let source = STATE
            .lock()
            .map_err(|_| OcrError::Failed)?
            .current(session)?
            .source
            .clone();
        platform::recognize(&app, &target, mode, source)
    })
    .await;
    // 会话撤销或过期时，不把晚到的内容送往页面。
    let mut state = STATE.lock().map_err(|_| OcrError::Failed)?;
    state.current(session)?;
    let mut output = output?;
    if matches!(mode, Some(RecognitionMode::Announcement)) {
        let active = state.active.as_mut().ok_or(OcrError::CaptureStopped)?;
        output.announcements = Some(active.reminders.read(&output.lines));
    }
    Ok(output)
}

#[cfg(not(windows))]
mod platform {
    use super::*;
    #[derive(Clone)]
    pub(super) struct FrameReader;
    impl FrameReader {
        pub(super) fn start(_: Target) -> Result<Self, OcrError> {
            Err(OcrError::Unsupported)
        }
    }
    pub(super) fn list() -> Result<Vec<Target>, OcrError> {
        Err(OcrError::Unsupported)
    }
    pub(super) fn validate(_: &Target) -> Result<(), OcrError> {
        Err(OcrError::Unsupported)
    }
    pub(super) fn recognize(
        _: &tauri::AppHandle,
        _: &Target,
        _: Option<RecognitionMode>,
        _: FrameReader,
    ) -> Result<OcrResult, OcrError> {
        Err(OcrError::Unsupported)
    }
}

#[cfg(windows)]
mod platform {
    use super::*;
    use crate::game_ocr::{self, Frame};
    use crate::graphics_capture::{Apartment, GraphicsCapture};
    use std::{ffi::c_void, mem::size_of, ptr::null_mut, sync::mpsc};
    use windows::{
        core::BOOL,
        Win32::{
            Foundation::{HWND, LPARAM, RECT},
            Graphics::{
                Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED},
                Gdi::{
                    BitBlt, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GdiFlush,
                    GetDC, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS,
                    HBITMAP, HDC, HGDIOBJ, SRCCOPY,
                },
            },
            Storage::Xps::{PrintWindow, PW_CLIENTONLY},
            UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI},
            UI::WindowsAndMessaging::{
                EnumWindows, GetClientRect, GetWindowDisplayAffinity, GetWindowTextW,
                GetWindowThreadProcessId, IsIconic, IsWindowVisible,
            },
        },
    };

    fn describe(hwnd: HWND) -> Option<Target> {
        let mut pid = 0;
        let mut text = [0_u16; 256];
        let mut cloak = 0_u32;
        // SAFETY: All passed pointers refer to local output buffers of the specified size.
        unsafe {
            if !IsWindowVisible(hwnd).as_bool()
                || DwmGetWindowAttribute(
                    hwnd,
                    DWMWA_CLOAKED,
                    (&mut cloak as *mut u32).cast(),
                    size_of::<u32>() as u32,
                )
                .is_err()
                || cloak != 0
            {
                return None;
            }
            let thread = GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if thread == 0 || pid == 0 || pid == std::process::id() {
                return None;
            }
            let length = GetWindowTextW(hwnd, &mut text) as usize;
            let title = String::from_utf16_lossy(&text[..length]);
            if title.trim().is_empty() {
                return None;
            }
            Some(Target {
                window: hwnd.0 as usize,
                pid,
                thread,
                title,
            })
        }
    }

    unsafe extern "system" fn visit(hwnd: HWND, arg: LPARAM) -> BOOL {
        // SAFETY: EnumWindows calls synchronously with exactly this Vec pointer.
        let targets = unsafe { &mut *(arg.0 as *mut Vec<Target>) };
        if targets.len() < MAX_WINDOWS {
            if let Some(target) = describe(hwnd) {
                targets.push(target);
            }
        }
        BOOL(1)
    }

    pub(super) fn list() -> Result<Vec<Target>, OcrError> {
        let mut targets: Vec<Target> = Vec::new();
        unsafe {
            EnumWindows(
                Some(visit),
                LPARAM((&mut targets as *mut Vec<Target>) as isize),
            )
        }
        .map_err(|_| OcrError::Failed)?;
        targets.sort_by(|a, b| a.title.cmp(&b.title));
        Ok(targets)
    }

    pub(super) fn validate(target: &Target) -> Result<(), OcrError> {
        let hwnd = HWND(target.window as *mut c_void);
        if describe(hwnd).as_ref() != Some(target) {
            return Err(OcrError::CaptureTargetGone);
        }
        let mut affinity = 0;
        // 不回退到屏幕截取，也不尝试读取受系统保护的窗口。
        unsafe {
            if IsIconic(hwnd).as_bool() {
                return Err(OcrError::CaptureMinimized);
            }
            if GetWindowDisplayAffinity(hwnd, &mut affinity).is_err() || affinity != 0 {
                return Err(OcrError::CaptureUnavailable);
            }
        }
        Ok(())
    }

    struct Drawing {
        dc: HDC,
        bitmap: HBITMAP,
        previous: HGDIOBJ,
    }
    impl Drop for Drawing {
        fn drop(&mut self) {
            unsafe {
                if !self.previous.0.is_null() {
                    let _ = SelectObject(self.dc, self.previous);
                }
                if !self.bitmap.0.is_null() {
                    let _ = DeleteObject(HGDIOBJ(self.bitmap.0));
                }
                let _ = DeleteDC(self.dc);
            }
        }
    }

    enum CaptureSource {
        Pending,
        Graphics(GraphicsCapture),
        Client,
    }

    impl CaptureSource {
        fn read(&mut self, target: &Target, hwnd: HWND) -> Result<Frame, OcrError> {
            if matches!(self, Self::Pending) {
                *self = match GraphicsCapture::open(hwnd) {
                    Ok(Some(source)) => Self::Graphics(source),
                    Ok(None) | Err(OcrError::CaptureUnavailable) => Self::Client,
                    Err(error) => return Err(error),
                };
            }
            if let Self::Graphics(source) = self {
                match source.read() {
                    Err(OcrError::CaptureUnavailable) => *self = Self::Client,
                    result => return result,
                }
            }
            capture_client(target)
        }
    }

    type FrameRequest = mpsc::SyncSender<Result<Frame, OcrError>>;

    #[derive(Clone)]
    pub(super) struct FrameReader(mpsc::SyncSender<FrameRequest>);

    impl FrameReader {
        pub(super) fn start(target: Target) -> Result<Self, OcrError> {
            let (request, pending) = mpsc::sync_channel::<FrameRequest>(1);
            std::thread::Builder::new()
                .name("game-window-capture".into())
                .spawn(move || {
                    // The worker owns the COM apartment and all capture objects.
                    let apartment = Apartment::enter().ok();
                    let mut source = if apartment.is_some() {
                        CaptureSource::Pending
                    } else {
                        CaptureSource::Client
                    };
                    let hwnd = HWND(target.window as *mut c_void);
                    while let Ok(reply) = pending.recv_timeout(LEASE) {
                        let frame = validate(&target).and_then(|()| source.read(&target, hwnd));
                        let finished = !matches!(frame, Ok(_) | Err(OcrError::Busy));
                        if reply.send(frame).is_err() || finished {
                            break;
                        }
                    }
                })
                .map_err(|_| OcrError::Failed)?;
            Ok(Self(request))
        }

        fn read(self) -> Result<Frame, OcrError> {
            let (reply, result) = mpsc::sync_channel(1);
            self.0.send(reply).map_err(|_| OcrError::CaptureStopped)?;
            drop(self);
            result.recv().map_err(|_| OcrError::CaptureStopped)?
        }
    }

    pub(super) fn recognize(
        app: &tauri::AppHandle,
        target: &Target,
        mode: Option<RecognitionMode>,
        source: FrameReader,
    ) -> Result<OcrResult, OcrError> {
        let hwnd = HWND(target.window as *mut c_void);
        let frame = source.read()?;
        validate(target)?;
        if !has_visible_detail(&frame.bgra) {
            return Err(OcrError::CaptureUnavailable);
        }
        let task_dpi = matches!(mode, Some(RecognitionMode::Ghost)).then(|| {
            use windows::Win32::Graphics::Gdi::{MonitorFromWindow, MONITOR_DEFAULTTONEAREST};
            let mut x = 120;
            let mut y = 120;
            unsafe {
                let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
                let _ = GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut x, &mut y);
            }
            x
        });
        game_ocr::recognize(app, frame, task_dpi)
    }

    fn capture_client(target: &Target) -> Result<Frame, OcrError> {
        validate(target)?;
        let hwnd = HWND(target.window as *mut c_void);
        let mut rect = RECT::default();
        unsafe { GetClientRect(hwnd, &mut rect) }.map_err(|_| OcrError::CaptureTargetGone)?;
        let (width, height) = (rect.right, rect.bottom);
        if width <= 0 || height <= 0 {
            return Err(OcrError::CaptureUnavailable);
        }
        if width > 4096 || height > 4096 || i64::from(width) * i64::from(height) > 12_000_000 {
            return Err(OcrError::ImageTooLarge);
        }
        let size = (width * height * 4) as usize;
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biSizeImage: size as u32,
                ..Default::default()
            },
            ..Default::default()
        };
        let dc = unsafe { CreateCompatibleDC(None) };
        if dc.0.is_null() {
            return Err(OcrError::CaptureUnavailable);
        }
        let mut drawing = Drawing {
            dc,
            bitmap: HBITMAP::default(),
            previous: HGDIOBJ::default(),
        };
        let mut bits = null_mut();
        drawing.bitmap =
            unsafe { CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0) }
                .map_err(|_| OcrError::CaptureUnavailable)?;
        if bits.is_null() {
            return Err(OcrError::CaptureUnavailable);
        }
        let previous = unsafe { SelectObject(dc, HGDIOBJ(drawing.bitmap.0)) };
        if previous.0.is_null() || previous.0 as isize == -1 {
            return Err(OcrError::CaptureUnavailable);
        }
        drawing.previous = previous;
        // SAFETY: The DIB belongs to this worker. Flush GDI before accessing its pixels.
        let mut pixels = unsafe {
            capture_pixels(bits, size, || {
                PrintWindow(hwnd, dc, PW_CLIENTONLY).as_bool()
            })
        };
        if pixels.is_none() {
            validate(target)?;
            // Some renderers decline PrintWindow but expose pixels through their client DC.
            pixels = unsafe { capture_pixels(bits, size, || copy_client(hwnd, dc, width, height)) };
        }
        validate(target)?;
        Ok(Frame {
            width: width as u32,
            height: height as u32,
            bgra: pixels.ok_or(OcrError::CaptureUnavailable)?.to_vec(),
        })
    }

    // The caller owns a writable DIB of `size` bytes for the duration of both attempts.
    unsafe fn capture_pixels<'a>(
        bits: *mut c_void,
        size: usize,
        draw: impl FnOnce() -> bool,
    ) -> Option<&'a [u8]> {
        unsafe { std::ptr::write_bytes(bits.cast::<u8>(), 0, size) };
        let drawn = draw();
        let flushed = unsafe { GdiFlush().as_bool() };
        if !drawn || !flushed {
            return None;
        }
        let pixels = unsafe { std::slice::from_raw_parts(bits.cast::<u8>(), size) };
        has_visible_detail(pixels).then_some(pixels)
    }

    fn copy_client(hwnd: HWND, dc: HDC, width: i32, height: i32) -> bool {
        // SAFETY: Acquire and release the selected window's client DC on this worker.
        unsafe {
            let source = GetDC(Some(hwnd));
            if source.is_invalid() {
                return false;
            }
            let copied = BitBlt(dc, 0, 0, width, height, Some(source), 0, 0, SRCCOPY).is_ok();
            let _ = ReleaseDC(Some(hwnd), source);
            copied
        }
    }

    fn has_visible_detail(pixels: &[u8]) -> bool {
        pixels.chunks_exact(4).any(|p| p[..3] != pixels[..3])
    }

    #[cfg(test)]
    #[test]
    fn capture_frames_require_visible_color_variation() {
        assert!(!has_visible_detail(&[0, 0, 0, 0, 0, 0, 0, 255]));
        assert!(!has_visible_detail(&[255; 8]));
        assert!(has_visible_detail(&[0, 0, 0, 0, 0, 0, 1, 0]));
    }
}
