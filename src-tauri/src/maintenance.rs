use serde::Deserialize;
#[cfg(any(windows, test))]
use tauri::Url;
use tauri::{async_runtime::Mutex, Manager, Webview};
#[cfg(windows)]
use tauri::{
    webview::{NewWindowResponse, PermissionResponse, WebviewBuilder},
    Emitter, EventTarget, LogicalPosition, LogicalSize, Rect, WebviewUrl,
};

#[cfg(any(windows, test))]
const NOTICE_URL: &str = "https://xyq.163.com/news/update/";
const NOTICE_VIEW: &str = "maintenance-notices";
const FAILED: &str = "notice-view-unavailable";
#[cfg(windows)]
// Aye 主 WebView 的 CSS 不会影响远程子视图；这里只调整公告网页自身的滚动条。
const NOTICE_SCROLLBAR: &str = r#"
(() => {
  if (window.top !== window || location.origin !== 'https://xyq.163.com') return;
  document.addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style');
    style.textContent = `
      @media (forced-colors: none) {
        :root { scrollbar-width: thin; scrollbar-color: #778780 transparent; }
        @supports not (scrollbar-color: auto) {
          :root::-webkit-scrollbar { width: 8px; height: 8px; }
          :root::-webkit-scrollbar-thumb {
            background: #778780;
            border: 2px solid transparent;
            background-clip: padding-box;
            border-radius: 8px;
          }
          :root::-webkit-scrollbar-track, :root::-webkit-scrollbar-corner { background: transparent; }
        }
      }
    `;
    document.head.append(style);
  }, { once: true });
})();
"#;
static VIEW_LOCK: Mutex<()> = Mutex::const_new(());

#[derive(Clone, Copy, Deserialize)]
pub struct NoticeBounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[cfg(any(windows, test))]
impl NoticeBounds {
    fn fits(self, area: Self) -> bool {
        self.width > 0.0
            && self.height > 0.0
            && self.x >= area.x
            && self.y >= area.y
            && self.x + self.width <= area.x + area.width
            && self.y + self.height <= area.y + area.height
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum NoticeViewAction {
    Show {
        bounds: NoticeBounds,
        close: NoticeBounds,
    },
    Hide,
    Focus,
}

#[cfg(any(windows, test))]
fn is_notice_url(url: &Url) -> bool {
    url.scheme() == "https"
        && url.host_str() == Some("xyq.163.com")
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && (url.path().starts_with("/news/update/") || url.path().starts_with("/wh/"))
}

#[tauri::command]
pub async fn set_maintenance_view(
    main: Webview,
    action: NoticeViewAction,
) -> Result<(), &'static str> {
    let _guard = VIEW_LOCK.lock().await;
    let child = main.app_handle().get_webview(NOTICE_VIEW);
    match action {
        NoticeViewAction::Show { bounds, close } => {
            #[cfg(windows)]
            {
                let rect = notice_bounds(&main, bounds, close)?;
                let child = match child {
                    Some(child) => {
                        child.set_bounds(rect).map_err(|_| FAILED)?;
                        child
                    }
                    None => mount_notice_view(&main, rect)?,
                };
                let result = clip_notice_close(&child, bounds, close).await;
                if result.is_err() {
                    let _ = child.close();
                    return result;
                }
                Ok(())
            }
            #[cfg(not(windows))]
            {
                let _ = (bounds, close);
                Err(FAILED)
            }
        }
        NoticeViewAction::Hide => {
            if let Some(child) = child {
                child.close().map_err(|_| FAILED)?;
            }
            Ok(())
        }
        NoticeViewAction::Focus => child.ok_or(FAILED)?.set_focus().map_err(|_| FAILED),
    }
}

#[cfg(windows)]
fn notice_bounds(
    main: &Webview,
    bounds: NoticeBounds,
    close: NoticeBounds,
) -> Result<Rect, &'static str> {
    let window = main.window();
    let scale = window.scale_factor().map_err(|_| FAILED)?;
    let size = window
        .inner_size()
        .map_err(|_| FAILED)?
        .to_logical::<f64>(scale);
    let area = NoticeBounds {
        x: 0.0,
        y: 0.0,
        width: size.width + 1.0,
        height: size.height + 1.0,
    };
    if !bounds.fits(area) || !close.fits(bounds) {
        return Err(FAILED);
    }
    Ok(Rect {
        position: LogicalPosition::new(bounds.x, bounds.y).into(),
        size: LogicalSize::new(bounds.width, bounds.height).into(),
    })
}

#[cfg(windows)]
fn mount_notice_view(main: &Webview, bounds: Rect) -> Result<Webview, &'static str> {
    let app = main.app_handle().clone();
    let url = NOTICE_URL.parse().map_err(|_| FAILED)?;
    // 只将网页正文放入无 capability 的子 WebView；关闭按钮和遮罩仍属于 Aye。
    let builder = WebviewBuilder::new(NOTICE_VIEW, WebviewUrl::External(url))
        .focused(false)
        .incognito(true)
        .devtools(false)
        .disable_drag_drop_handler()
        .initialization_script(NOTICE_SCROLLBAR)
        .on_navigation(is_notice_url)
        .on_download(|_, _| false)
        .on_permission_request(|_, _| PermissionResponse::Deny)
        .on_new_window(move |url, _| {
            if is_notice_url(&url) {
                if let Some(child) = app.get_webview(NOTICE_VIEW) {
                    // 官网正文的新标签链接在同一子视图内打开，不创建窗口。
                    tauri::async_runtime::spawn(async move {
                        let _ = child.navigate(url);
                    });
                }
            }
            NewWindowResponse::Deny
        });
    let child = main
        .window()
        .add_child(builder, bounds.position, bounds.size)
        .map_err(|_| FAILED)?;
    if connect_notice_keyboard(main, &child).is_err() {
        let _ = child.close();
        return Err(FAILED);
    }
    Ok(child)
}

#[cfg(windows)]
async fn clip_notice_close(
    child: &Webview,
    bounds: NoticeBounds,
    close: NoticeBounds,
) -> Result<(), &'static str> {
    use tauri::async_runtime::channel;
    use windows::Win32::{
        Foundation::{HWND, RECT},
        Graphics::Gdi::{
            CombineRgn, CreateEllipticRgn, CreateRectRgn, DeleteObject, SetWindowRgn, RGN_DIFF,
            RGN_ERROR,
        },
        UI::WindowsAndMessaging::GetClientRect,
    };

    let scale = child.window().scale_factor().map_err(|_| FAILED)?;
    let (result, mut completion) = channel(1);
    child
        .with_webview(move |platform| {
            let apply = || {
                let controller = platform.controller();
                let mut hwnd = HWND::default();
                let mut rect = RECT::default();
                let pixel = |value: f64| (value * scale).round() as i32;
                let x = pixel(close.x) - pixel(bounds.x);
                let y = pixel(close.y) - pixel(bounds.y);
                // 只裁掉按钮的圆形区域，让 Aye 的按钮接收点击；网页仍用完整矩形布局和滚动。
                unsafe {
                    controller.ParentWindow(&mut hwnd).map_err(|_| FAILED)?;
                    GetClientRect(hwnd, &mut rect).map_err(|_| FAILED)?;
                    let region = CreateRectRgn(0, 0, rect.right, rect.bottom);
                    if region.is_invalid() {
                        return Err(FAILED);
                    }
                    let button =
                        CreateEllipticRgn(x, y, x + pixel(close.width), y + pixel(close.height));
                    if !button.is_invalid() {
                        let combined =
                            CombineRgn(Some(region), Some(region), Some(button), RGN_DIFF);
                        let _ = DeleteObject(button.into());
                        // SetWindowRgn 成功后由系统释放 region。
                        if combined != RGN_ERROR && SetWindowRgn(hwnd, Some(region), true) != 0 {
                            return Ok(());
                        }
                    }
                    let _ = DeleteObject(region.into());
                }
                Err(FAILED)
            };
            let _ = result.try_send(apply());
        })
        .map_err(|_| FAILED)?;
    completion.recv().await.ok_or(FAILED)?
}

#[cfg(windows)]
fn connect_notice_keyboard(main: &Webview, child: &Webview) -> tauri::Result<()> {
    use webview2_com::{
        AcceleratorKeyPressedEventHandler,
        Microsoft::Web::WebView2::Win32::COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN,
        MoveFocusRequestedEventHandler,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::VK_ESCAPE;

    let main = main.clone();
    child.with_webview(move |platform| {
        let controller = platform.controller();
        let escape_main = main.clone();
        let escape = AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut key = 0;
            let mut kind = Default::default();
            unsafe {
                args.VirtualKey(&mut key)?;
                args.KeyEventKind(&mut kind)?;
                if key == u32::from(VK_ESCAPE.0) && kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN {
                    args.SetHandled(true)?;
                    notify_notice_keyboard(&escape_main, "dismiss");
                }
            }
            Ok(())
        }));
        let tab = MoveFocusRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            unsafe { args.SetHandled(true)? };
            notify_notice_keyboard(&main, "return-focus");
            Ok(())
        }));
        unsafe {
            let _ = controller.add_AcceleratorKeyPressed(&escape, &mut 0);
            let _ = controller.add_MoveFocusRequested(&tab, &mut 0);
        }
    })
}

#[cfg(windows)]
fn notify_notice_keyboard(main: &Webview, action: &'static str) {
    let main = main.clone();
    // WebView2 键盘回调返回后再切换焦点或执行弹窗关闭。
    tauri::async_runtime::spawn(async move {
        let _ = main.set_focus();
        let _ = main.emit_to(
            EventTarget::webview(main.label()),
            "maintenance-view-keyboard",
            action,
        );
    });
}

#[tauri::command]
pub fn open_maintenance_notices() -> Result<(), &'static str> {
    #[cfg(windows)]
    {
        use windows::{
            core::w,
            Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
        };
        // 固定官网地址；不接收 URL、文件路径或命令参数。
        let result = unsafe {
            ShellExecuteW(
                None,
                w!("open"),
                w!("https://xyq.163.com/news/update/"),
                None,
                None,
                SW_SHOWNORMAL,
            )
        };
        if result.0 as isize > 32 {
            return Ok(());
        }
    }
    Err("browser-open-failed")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn floating_control_bounds_must_stay_inside_the_webview() {
        let body = NoticeBounds {
            x: 30.0,
            y: 34.0,
            width: 640.0,
            height: 530.0,
        };
        let button = NoticeBounds {
            x: 622.0,
            y: 50.0,
            width: 32.0,
            height: 32.0,
        };
        assert!(button.fits(body));
        for invalid in [
            NoticeBounds { x: 660.0, ..button },
            NoticeBounds { y: 10.0, ..button },
            NoticeBounds {
                width: 0.0,
                ..button
            },
            NoticeBounds {
                height: f64::INFINITY,
                ..button
            },
            NoticeBounds {
                x: f64::NAN,
                ..button
            },
        ] {
            assert!(!invalid.fits(body));
        }
    }

    #[test]
    fn notice_navigation_stays_on_the_official_list_and_articles() {
        for url in [
            NOTICE_URL,
            "https://xyq.163.com/news/update/index_2.html",
            "https://xyq.163.com/wh/20261127/4907_1321247.html",
        ] {
            assert!(is_notice_url(&url.parse().unwrap()), "{url}");
        }
        for url in [
            "http://xyq.163.com/news/update/",
            "https://xyq.163.com.evil.example/news/update/",
            "https://xyq.163.com:9000/news/update/",
            "https://user@xyq.163.com/news/update/",
            "https://xyq.163.com/news/update-notices/",
            "http://tauri.localhost/",
            "file:///C:/index.html",
            "about:blank",
        ] {
            assert!(!is_notice_url(&url.parse().unwrap()), "{url}");
        }
    }
}
