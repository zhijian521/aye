use super::{Error, Result};
use ::windows::Win32::{
    Foundation::{GlobalFree, HANDLE, HWND},
    System::{
        DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData},
        Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE},
        Ole::CF_UNICODETEXT,
    },
};
use zeroize::Zeroizing;

pub(super) fn copy(window: HWND, key: &[u8]) -> Result<()> {
    // Credentials are validated as printable ASCII before they are sealed.
    let text = Zeroizing::new(
        key.iter()
            .copied()
            .map(u16::from)
            .chain([0])
            .collect::<Vec<_>>(),
    );
    unsafe {
        OpenClipboard(Some(window)).map_err(|_| Error::Clipboard)?;
        let result = (|| {
            let bytes = text.len() * size_of::<u16>();
            let data = GlobalAlloc(GMEM_MOVEABLE, bytes).map_err(|_| Error::Clipboard)?;
            let target = GlobalLock(data).cast::<u16>();
            if target.is_null() {
                let _ = GlobalFree(Some(data));
                return Err(Error::Clipboard);
            }
            target.copy_from_nonoverlapping(text.as_ptr(), text.len());
            let _ = GlobalUnlock(data);
            let result = EmptyClipboard()
                .and_then(|_| SetClipboardData(CF_UNICODETEXT.0.into(), Some(HANDLE(data.0))));
            if result.is_err() {
                let target = GlobalLock(data).cast::<u16>();
                if !target.is_null() {
                    std::slice::from_raw_parts_mut(target, text.len()).fill(0);
                    let _ = GlobalUnlock(data);
                }
                let _ = GlobalFree(Some(data));
            }
            result.map(|_| ()).map_err(|_| Error::Clipboard)
        })();
        let _ = CloseClipboard();
        result
    }
}
