use tauri::{App, LogicalSize, Manager, PhysicalPosition};

// Tauri 的窗口配置使用逻辑像素，显示器的工作区使用物理像素。
fn initial_length(available: u32, scale: f64, minimum: Option<f64>, default: f64) -> f64 {
    (f64::from(available) / scale * 0.9)
        .floor()
        .max(minimum.unwrap_or_default())
        .min(default)
}

pub fn show_main(app: &App) -> tauri::Result<()> {
    let Some(window) = app.get_webview_window("main") else {
        return Ok(());
    };
    let config = app.config().app.windows.iter().find(|w| w.label == "main");
    if let (Some(config), Ok(Some(monitor))) = (config, window.current_monitor()) {
        let area = monitor.work_area();
        let scale = monitor.scale_factor();
        let size = LogicalSize::new(
            initial_length(area.size.width, scale, config.min_width, config.width),
            initial_length(area.size.height, scale, config.min_height, config.height),
        );
        // 调整失败仍显示原窗口。只在启动时定位，后续缩放和跨屏移动由用户控制。
        if window.set_size(size).is_ok() {
            let pixels = size.to_physical::<u32>(scale);
            let position = PhysicalPosition::new(
                area.position.x + (area.size.width.saturating_sub(pixels.width) / 2) as i32,
                area.position.y + (area.size.height.saturating_sub(pixels.height) / 2) as i32,
            );
            let _ = window.set_position(position);
        }
    }
    window.show()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn startup_respects_work_area_scaling_and_configured_limits() {
        assert_eq!(initial_length(1920, 1.0, Some(1000.), 1280.), 1280.);
        assert_eq!(initial_length(1366, 1.0, Some(1000.), 1280.), 1229.);
        assert_eq!(initial_length(1040, 1.25, Some(640.), 900.), 748.);
        assert_eq!(initial_length(1040, 1.5, Some(640.), 900.), 640.);
    }
}
