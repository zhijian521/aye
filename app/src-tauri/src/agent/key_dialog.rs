use super::provider::{Error, Result};
use ::windows::{
    core::{w, HSTRING},
    Win32::{
        Foundation::{HWND, LPARAM, WPARAM},
        System::LibraryLoader::GetModuleHandleW,
        UI::Input::KeyboardAndMouse::SetFocus,
        UI::WindowsAndMessaging::{
            DialogBoxParamW, EndDialog, GetDlgItem, GetDlgItemTextW, GetWindowLongPtrW,
            SetDlgItemTextW, SetWindowLongPtrW, GWLP_USERDATA, IDCANCEL, IDOK, WM_COMMAND,
            WM_INITDIALOG,
        },
    },
};
use zeroize::Zeroizing;

struct Prompt {
    address: HSTRING,
    english: bool,
    input: Zeroizing<Vec<u16>>,
}

// DialogBoxParamW is synchronous. The callback borrows the prompt on this worker only
// until EndDialog. The edit control and its contents never pass through WebView.
unsafe extern "system" fn dialog(hwnd: HWND, message: u32, w: WPARAM, l: LPARAM) -> isize {
    match message {
        WM_INITDIALOG => {
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, l.0);
            let prompt = &*(l.0 as *const Prompt);
            let label = if prompt.english {
                w!("API key for this service")
            } else {
                w!("请输入以下服务的 API Key")
            };
            let _ = SetDlgItemTextW(hwnd, 101, label);
            if SetDlgItemTextW(hwnd, 102, &prompt.address).is_err() {
                let _ = EndDialog(hwnd, -1);
                return 1;
            }
            if !prompt.english {
                let _ = SetDlgItemTextW(hwnd, IDOK.0, w!("确认"));
                let _ = SetDlgItemTextW(hwnd, IDCANCEL.0, w!("取消"));
            }
            if let Ok(edit) = GetDlgItem(Some(hwnd), 103) {
                let _ = SetFocus(Some(edit));
            }
            0
        }
        WM_COMMAND => {
            let command = (w.0 & 0xffff) as i32;
            if command == IDOK.0 {
                let ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut Prompt;
                if let Some(prompt) = ptr.as_mut() {
                    GetDlgItemTextW(hwnd, 103, &mut prompt.input);
                    let _ = EndDialog(hwnd, 1);
                }
            } else if command == IDCANCEL.0 {
                let _ = EndDialog(hwnd, 0);
            } else {
                return 0;
            }
            1
        }
        _ => 0,
    }
}

pub(super) fn ask(
    parent: isize,
    address: &str,
    english: bool,
) -> Result<Option<Zeroizing<String>>> {
    let mut prompt = Prompt {
        address: HSTRING::from(address),
        english,
        // Leave room for a sentinel so an oversized paste is rejected, never truncated.
        input: Zeroizing::new(vec![0; 4098]),
    };
    let result = unsafe {
        let module = GetModuleHandleW(None).map_err(|_| Error::KeyDialog)?;
        DialogBoxParamW(
            Some(module.into()),
            w!("AYE_AGENT_KEY"),
            Some(HWND(parent as _)),
            Some(dialog),
            LPARAM(std::ptr::from_mut(&mut prompt) as isize),
        )
    };
    match result {
        0 => Ok(None),
        1 => {
            let end = prompt
                .input
                .iter()
                .position(|&c| c == 0)
                .ok_or(Error::InvalidKey)?;
            let key = String::from_utf16(&prompt.input[..end]).map_err(|_| Error::InvalidKey)?;
            Ok(Some(Zeroizing::new(key)))
        }
        _ => Err(Error::KeyDialog),
    }
}
