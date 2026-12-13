use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    async_runtime::spawn_blocking,
    ipc::{InvokeBody, Request},
};

const MAX_FILE_BYTES: usize = 8 * 1024 * 1024;
static RUNNING: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum OcrError {
    #[cfg(not(windows))]
    Unsupported,
    InvalidImage,
    ImageTooLarge,
    LanguageUnavailable,
    #[cfg(windows)]
    VulkanUnavailable,
    Busy,
    Failed,
    CaptureTargetGone,
    #[cfg(windows)]
    CaptureMinimized,
    CaptureUnavailable,
    CaptureStopped,
}

#[derive(Serialize)]
pub struct OcrResult {
    pub(crate) engine: &'static str,
    pub(crate) language: String,
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) lines: Vec<Line>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) announcements: Option<Vec<crate::reminders::SpawnAlert>>,
}

#[derive(Serialize)]
pub(crate) struct Line {
    pub(crate) id: String,
    pub(crate) text: String,
    pub(crate) bounds: Option<Bounds>,
}
#[derive(Serialize)]
pub(crate) struct Bounds {
    pub(crate) x: f32,
    pub(crate) y: f32,
    pub(crate) width: f32,
    pub(crate) height: f32,
}

struct OcrSlot;
impl Drop for OcrSlot {
    fn drop(&mut self) {
        RUNNING.store(false, Ordering::Release);
    }
}

fn request_input(request: &Request<'_>) -> Result<(Vec<u8>, &'static str), OcrError> {
    let language = match request
        .headers()
        .get("x-aye-ocr-language")
        .and_then(|value| value.to_str().ok())
    {
        Some("zh-Hans-CN") => "zh-Hans-CN",
        Some("en-US") => "en-US",
        _ => return Err(OcrError::LanguageUnavailable),
    };
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(OcrError::InvalidImage);
    };
    if bytes.len() > MAX_FILE_BYTES {
        return Err(OcrError::ImageTooLarge);
    }
    if !(bytes.starts_with(b"\x89PNG\r\n\x1a\n") || bytes.starts_with(b"\xff\xd8\xff")) {
        return Err(OcrError::InvalidImage);
    }
    Ok((bytes.clone(), language))
}

#[tauri::command]
pub async fn recognize_screenshot(
    app: tauri::AppHandle,
    request: Request<'_>,
) -> Result<OcrResult, OcrError> {
    let (bytes, language) = request_input(&request)?;
    #[cfg(windows)]
    if language == "zh-Hans-CN" {
        return recognize_from(move || {
            crate::game_ocr::recognize_screenshot(&app, bytes, language)
        })
        .await;
    }
    #[cfg(not(windows))]
    let _ = app;
    recognize_from(move || recognize(bytes, language)).await
}

pub async fn recognize_from(
    recognize: impl FnOnce() -> Result<OcrResult, OcrError> + Send + 'static,
) -> Result<OcrResult, OcrError> {
    if RUNNING.swap(true, Ordering::AcqRel) {
        return Err(OcrError::Busy);
    }
    let slot = OcrSlot;
    spawn_blocking(move || {
        let _slot = slot;
        recognize()
    })
    .await
    .map_err(|_| OcrError::Failed)?
}

#[cfg(not(windows))]
fn recognize(_: Vec<u8>, _: &str) -> Result<OcrResult, OcrError> {
    Err(OcrError::Unsupported)
}

#[cfg(windows)]
fn recognize(bytes: Vec<u8>, language: &str) -> Result<OcrResult, OcrError> {
    use windows::{
        core::HSTRING,
        Globalization::Language,
        Graphics::Imaging::{BitmapAlphaMode, BitmapDecoder, BitmapPixelFormat},
        Media::Ocr::OcrEngine,
        Storage::Streams::{DataWriter, InMemoryRandomAccessStream},
        Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
    };

    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            // SAFETY: paired with the successful initialization below on this worker thread.
            unsafe { RoUninitialize() }
        }
    }
    // SAFETY: this worker owns the lifetime of its WinRT initialization.
    unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.map_err(|_| OcrError::Failed)?;
    let _apartment = Apartment;
    let fail = |_| OcrError::Failed;
    let invalid = |_| OcrError::InvalidImage;
    let stream = InMemoryRandomAccessStream::new().map_err(fail)?;
    let writer = DataWriter::CreateDataWriter(&stream).map_err(fail)?;
    writer.WriteBytes(&bytes).map_err(fail)?;
    writer.StoreAsync().map_err(fail)?.join().map_err(fail)?;
    writer.DetachStream().map_err(fail)?;
    stream.Seek(0).map_err(fail)?;
    let decoder = BitmapDecoder::CreateAsync(&stream)
        .map_err(invalid)?
        .join()
        .map_err(invalid)?;
    let width = decoder.PixelWidth().map_err(invalid)?;
    let height = decoder.PixelHeight().map_err(invalid)?;
    let max_side = OcrEngine::MaxImageDimension().map_err(fail)?.min(4096);
    if width == 0 || height == 0 {
        return Err(OcrError::InvalidImage);
    }
    if width > max_side || height > max_side || u64::from(width) * u64::from(height) > 12_000_000 {
        return Err(OcrError::ImageTooLarge);
    }
    let language_option = Language::CreateLanguage(&HSTRING::from(language)).map_err(fail)?;
    if !OcrEngine::IsLanguageSupported(&language_option).map_err(fail)? {
        return Err(OcrError::LanguageUnavailable);
    }
    let engine = OcrEngine::TryCreateFromLanguage(&language_option).map_err(fail)?;
    let bitmap = decoder
        .GetSoftwareBitmapConvertedAsync(BitmapPixelFormat::Bgra8, BitmapAlphaMode::Ignore)
        .map_err(invalid)?
        .join()
        .map_err(invalid)?;
    let result = engine
        .RecognizeAsync(&bitmap)
        .map_err(fail)?
        .join()
        .map_err(fail)?;
    let mut lines = Vec::new();
    for line in result.Lines().map_err(fail)? {
        let text = line.Text().map_err(fail)?.to_string_lossy();
        if text.trim().is_empty() {
            continue;
        }
        let (mut left, mut top, mut right, mut bottom) =
            (f32::INFINITY, f32::INFINITY, 0.0f32, 0.0f32);
        for word in line.Words().map_err(fail)? {
            let b = word.BoundingRect().map_err(fail)?;
            left = left.min(b.X);
            top = top.min(b.Y);
            right = right.max(b.X + b.Width);
            bottom = bottom.max(b.Y + b.Height);
        }
        let bounds = left.is_finite().then_some(Bounds {
            x: left,
            y: top,
            width: right - left,
            height: bottom - top,
        });
        lines.push(Line {
            id: (lines.len() + 1).to_string(),
            text,
            bounds,
        });
    }
    Ok(OcrResult {
        engine: "Windows.Media.Ocr",
        language: language.into(),
        width,
        height,
        lines,
        announcements: None,
    })
}
