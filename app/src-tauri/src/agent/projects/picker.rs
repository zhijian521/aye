use std::{ffi::OsString, os::windows::ffi::OsStringExt, path::PathBuf};

use windows::{
    core::Result,
    Win32::{
        Foundation::{ERROR_CANCELLED, HWND},
        System::Com::{
            CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER,
            COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
        },
        UI::Shell::{
            FileOpenDialog, IFileOpenDialog, FOS_DONTADDTORECENT, FOS_FORCEFILESYSTEM,
            FOS_NOCHANGEDIR, FOS_NODEREFERENCELINKS, FOS_PATHMUSTEXIST, FOS_PICKFOLDERS,
            SIGDN_FILESYSPATH,
        },
    },
};

pub(super) fn choose(owner: isize) -> Result<Option<PathBuf>> {
    pick(owner, true)
}
pub(in crate::agent) fn pick(owner: isize, folder: bool) -> Result<Option<PathBuf>> {
    struct Apartment;

    impl Drop for Apartment {
        fn drop(&mut self) {
            unsafe { CoUninitialize() }
        }
    }

    // The dialog and the COM string belong to this thread.
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE).ok()?;
        let _apartment = Apartment;
        let dialog: IFileOpenDialog =
            CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
        dialog.SetOptions(
            dialog.GetOptions()?
                | if folder {
                    FOS_PICKFOLDERS
                } else {
                    windows::Win32::UI::Shell::FOS_FILEMUSTEXIST
                }
                | FOS_FORCEFILESYSTEM
                | FOS_PATHMUSTEXIST
                | FOS_NODEREFERENCELINKS
                | FOS_NOCHANGEDIR
                | FOS_DONTADDTORECENT,
        )?;
        if let Err(error) = dialog.Show(Some(HWND(owner as _))) {
            return if error.code() == ERROR_CANCELLED.to_hresult() {
                Ok(None)
            } else {
                Err(error)
            };
        }
        let path = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
        let result = OsString::from_wide(path.as_wide()).into();
        CoTaskMemFree(Some(path.0.cast()));
        Ok(Some(result))
    }
}
