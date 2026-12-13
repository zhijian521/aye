use std::{io::Cursor, path::PathBuf};
use tauri::Manager;

use crate::ocr::{Bounds, Line, OcrError, OcrResult};

pub struct Frame {
    pub width: u32,
    pub height: u32,
    pub bgra: Vec<u8>,
}

pub struct TextLine {
    pub text: String,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub score: f32,
}

fn models_dir(app: &tauri::AppHandle) -> Result<PathBuf, OcrError> {
    if cfg!(debug_assertions) {
        Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("models"))
    } else {
        app.path()
            .resource_dir()
            .map(|dir| dir.join("models"))
            .map_err(|_| OcrError::VulkanUnavailable)
    }
}

pub fn recognize(
    app: &tauri::AppHandle,
    frame: Frame,
    task_dpi: Option<u32>,
) -> Result<OcrResult, OcrError> {
    recognize_image(app, frame, task_dpi, "zh-Hans-CN")
}

pub fn recognize_screenshot(
    app: &tauri::AppHandle,
    bytes: Vec<u8>,
    language: &str,
) -> Result<OcrResult, OcrError> {
    let reader = || {
        image::ImageReader::new(Cursor::new(&bytes))
            .with_guessed_format()
            .map_err(|_| OcrError::InvalidImage)
    };
    let (width, height) = reader()?
        .into_dimensions()
        .map_err(|_| OcrError::InvalidImage)?;
    if width > 4096 || height > 4096 || u64::from(width) * u64::from(height) > 12_000_000 {
        return Err(OcrError::ImageTooLarge);
    }
    let mut bgra = reader()?
        .decode()
        .map_err(|_| OcrError::InvalidImage)?
        .into_rgba8()
        .into_raw();
    for pixel in bgra.chunks_exact_mut(4) {
        pixel.swap(0, 2);
    }
    recognize_image(
        app,
        Frame {
            width,
            height,
            bgra,
        },
        None,
        language,
    )
}

fn recognize_image(
    app: &tauri::AppHandle,
    frame: Frame,
    task_dpi: Option<u32>,
    language: &str,
) -> Result<OcrResult, OcrError> {
    let (width, height) = (frame.width, frame.height);
    let (frame, x, y) =
        if let Some((x, y, w, h)) = task_dpi.and_then(|dpi| task_region(width, height, dpi)) {
            let pitch = width as usize * 4;
            let bgra = frame
                .bgra
                .chunks_exact(pitch)
                .skip(y as usize)
                .take(h as usize)
                .flat_map(|row| row[x as usize * 4..(x + w) as usize * 4].iter().copied())
                .collect();
            (
                Frame {
                    width: w,
                    height: h,
                    bgra,
                },
                x as f32,
                y as f32,
            )
        } else {
            (frame, 0.0, 0.0)
        };
    let scale = if frame.width.max(frame.height) <= 1200
        && u64::from(frame.width) * u64::from(frame.height) <= 1_000_000
    {
        2
    } else {
        1
    };
    let lines = crate::vulkan_ocr::recognize(&models_dir(app)?.join("chat-ncnn"), frame, scale)
        .map_err(|error| {
            eprintln!("Vulkan OCR unavailable: {error}");
            OcrError::VulkanUnavailable
        })?;
    Ok(OcrResult {
        engine: "ncnn / Vulkan",
        language: language.into(),
        width,
        height,
        announcements: None,
        lines: lines
            .into_iter()
            .filter(|line| line.score >= 0.5)
            .enumerate()
            .map(|(index, line)| Line {
                id: (index + 1).to_string(),
                text: line.text,
                bounds: Some(Bounds {
                    x: x + line.x as f32,
                    y: y + line.y as f32,
                    width: line.width as f32,
                    height: line.height as f32,
                }),
            })
            .collect(),
    })
}

fn task_region(width: u32, height: u32, dpi: u32) -> Option<(u32, u32, u32, u32)> {
    // The task panel follows the right edge. The original client calibration is at 125%.
    let scaled = |pixels| (pixels * dpi.clamp(96, 480) + 60) / 120;
    let crop_width = scaled(215);
    let x = width.checked_sub(scaled(6) + crop_width)?;
    let y = scaled(190);
    let crop_height = height.checked_sub(y)?.min(scaled(420));
    (crop_height >= scaled(100)).then_some((x, y, crop_width, crop_height))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn task_region_follows_right_edge_and_monitor_scaling() {
        assert_eq!(task_region(1015, 829, 120), Some((794, 190, 215, 420)));
        assert_eq!(task_region(1000, 600, 96), Some((823, 152, 172, 336)));
        assert_eq!(task_region(130, 100, 120), None);
    }
}
