use crate::ocr::{recognize_from, OcrError, OcrResult};
use serde::Serialize;
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};

#[derive(Serialize)]
pub struct CaptureOffer {
    id: u32,
    title: String,
}

#[derive(Clone, PartialEq)]
struct Target {
    window: usize,
    pid: u32,
    thread: u32,
    title: String,
}

#[derive(Clone)]
struct Session {
    id: u32,
    target: Target,
    last_sample: Option<Instant>,
    expires: Instant,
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
const MIN_SAMPLE_INTERVAL: Duration = Duration::from_secs(2);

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
        let last = self.current(id)?.last_sample;
        let now = Instant::now();
        if last.is_some_and(|last| now.duration_since(last) < MIN_SAMPLE_INTERVAL) {
            return Err(OcrError::Busy);
        }
        let Some(session) = self.active.as_mut() else {
            return Err(OcrError::CaptureStopped);
        };
        session.last_sample = Some(now);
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
    state.offers.clear();
    state.active = Some(Session {
        id,
        target,
        last_sample: None,
        expires: Instant::now() + LEASE,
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
pub async fn read_window_capture(session: u32) -> Result<OcrResult, OcrError> {
    let target = STATE
        .lock()
        .map_err(|_| OcrError::Failed)?
        .sample(session)?;
    let output = recognize_from(
        move || {
            STATE
                .lock()
                .map_err(|_| OcrError::Failed)?
                .current(session)?;
            platform::capture(&target)
        },
        "zh-Hans-CN",
    )
    .await;
    // 会话撤销或过期时，不把晚到的内容送往页面。
    STATE
        .lock()
        .map_err(|_| OcrError::Failed)?
        .current(session)?;
    output
}

#[cfg(not(windows))]
mod platform {
    use super::*;
    pub(super) fn list() -> Result<Vec<Target>, OcrError> {
        Err(OcrError::Unsupported)
    }
    pub(super) fn validate(_: &Target) -> Result<(), OcrError> {
        Err(OcrError::Unsupported)
    }
    pub(super) fn capture(_: &Target) -> Result<Vec<u8>, OcrError> {
        Err(OcrError::Unsupported)
    }
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::{ffi::c_void, mem::size_of, ptr::null_mut};
    use windows::{
        core::BOOL,
        Win32::{
            Foundation::{HWND, LPARAM, RECT},
            Graphics::{
                Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED},
                Gdi::{
                    CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GdiFlush,
                    SelectObject, BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS, HBITMAP, HDC,
                    HGDIOBJ,
                },
            },
            Storage::Xps::{PrintWindow, PW_CLIENTONLY},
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
                return Err(OcrError::CaptureUnavailable);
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

    pub(super) fn capture(target: &Target) -> Result<Vec<u8>, OcrError> {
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
        // SAFETY: The DIB is owned by this worker and sized above; the worker never touches another window's DC.
        let pixels = unsafe {
            std::ptr::write_bytes(bits.cast::<u8>(), 0, size);
            if !PrintWindow(hwnd, dc, PW_CLIENTONLY).as_bool() || !GdiFlush().as_bool() {
                return Err(OcrError::CaptureUnavailable);
            }
            std::slice::from_raw_parts(bits.cast::<u8>(), size)
        };
        validate(target)?;
        if !pixels.chunks_exact(4).any(|p| p[..3] != pixels[..3]) {
            return Err(OcrError::CaptureUnavailable);
        }
        Ok(bmp(&info.bmiHeader, pixels))
    }

    fn bmp(header: &BITMAPINFOHEADER, pixels: &[u8]) -> Vec<u8> {
        const HEADER_BYTES: u32 = 54;
        let mut output = Vec::with_capacity(HEADER_BYTES as usize + pixels.len());
        output.extend(b"BM");
        output.extend((HEADER_BYTES + pixels.len() as u32).to_le_bytes());
        output.extend(0_u32.to_le_bytes());
        output.extend(HEADER_BYTES.to_le_bytes());
        output.extend(header.biSize.to_le_bytes());
        output.extend(header.biWidth.to_le_bytes());
        output.extend(header.biHeight.to_le_bytes());
        output.extend(header.biPlanes.to_le_bytes());
        output.extend(header.biBitCount.to_le_bytes());
        output.extend(0_u32.to_le_bytes());
        output.extend(header.biSizeImage.to_le_bytes());
        output.extend([0; 16]);
        output.extend(pixels);
        output
    }
}
