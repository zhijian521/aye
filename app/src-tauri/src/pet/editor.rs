//! A focus check for the optional external keycap display. No text properties.
use std::{sync::mpsc, time::Duration};
use tokio::sync::oneshot;
use windows::Win32::{
    System::{
        Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
            COINIT_MULTITHREADED,
        },
        Variant::VT_BOOL,
    },
    UI::Accessibility::{
        CUIAutomation8, IUIAutomation2, IUIAutomationCacheRequest, IUIAutomationElement,
        UIA_ControlTypePropertyId, UIA_DocumentControlTypeId, UIA_EditControlTypeId,
        UIA_HasKeyboardFocusPropertyId, UIA_IsPasswordPropertyId, UIA_ProcessIdPropertyId,
        UIA_CONTROLTYPE_ID,
    },
};

#[derive(PartialEq, Eq, Clone, Copy, Debug)]
pub(super) enum Focus {
    Unknown,
    New,
    Same,
}

type Request = (u32, oneshot::Sender<Focus>);

pub(super) struct Probe(mpsc::SyncSender<Request>);

impl Probe {
    pub(super) async fn start() -> std::io::Result<Self> {
        let (tx, rx) = mpsc::sync_channel(1);
        let (ready, started) = oneshot::channel();
        std::thread::Builder::new()
            .name("pet-focus".into())
            .spawn(move || {
                // Keep UI Automation outside Tauri's event loop and release all COM
                // references on the same thread when the preference is turned off.
                unsafe {
                    if CoInitializeEx(None, COINIT_MULTITHREADED).is_ok() {
                        let _ = run(rx, ready);
                        CoUninitialize();
                    }
                }
            })?;
        tokio::time::timeout(Duration::from_secs(2), started)
            .await
            .map_err(|_| std::io::Error::from(std::io::ErrorKind::TimedOut))?
            .map_err(|_| std::io::Error::other("pet focus check unavailable"))?;
        Ok(Self(tx))
    }

    pub(super) async fn check(&self, pid: u32) -> Focus {
        let (send, recv) = oneshot::channel();
        if self.0.try_send((pid, send)).is_err() {
            return Focus::Unknown;
        }
        tokio::time::timeout(Duration::from_millis(45), recv)
            .await
            .ok()
            .and_then(Result::ok)
            .unwrap_or(Focus::Unknown)
    }
}

fn run(rx: mpsc::Receiver<Request>, ready: oneshot::Sender<()>) -> windows::core::Result<()> {
    let automation: IUIAutomation2 =
        unsafe { CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER)? };
    let cache = unsafe {
        automation.SetConnectionTimeout(100)?;
        automation.SetTransactionTimeout(100)?;
        let cache = automation.CreateCacheRequest()?;
        for id in [
            UIA_ProcessIdPropertyId,
            UIA_ControlTypePropertyId,
            UIA_HasKeyboardFocusPropertyId,
            UIA_IsPasswordPropertyId,
        ] {
            cache.AddProperty(id)?;
        }
        cache
    };
    if ready.send(()).is_err() {
        return Ok(());
    }
    let mut previous: Option<IUIAutomationElement> = None;
    for (pid, reply) in rx {
        if reply.is_closed() {
            previous = None;
            continue;
        }
        let current = editor(&automation, &cache, pid).ok().flatten();
        let focus = match (&previous, &current) {
            (_, None) => Focus::Unknown,
            (Some(a), Some(b))
                if unsafe { automation.CompareElements(a, b) }.is_ok_and(|v| v.as_bool()) =>
            {
                Focus::Same
            }
            _ => Focus::New,
        };
        previous = if reply.send(focus).is_ok() {
            current
        } else {
            None
        };
    }
    Ok(())
}

fn editor(
    automation: &IUIAutomation2,
    cache: &IUIAutomationCacheRequest,
    pid: u32,
) -> windows::core::Result<Option<IUIAutomationElement>> {
    unsafe {
        let element = automation.GetFocusedElementBuildCache(cache)?;
        // Ignore the default false that UIA supplies for unsupported properties.
        let password = element.GetCachedPropertyValueEx(UIA_IsPasswordPropertyId, true)?;
        let protected = (password.vt() == VT_BOOL)
            .then(|| bool::try_from(&password).ok())
            .flatten();
        let allowed = ordinary_editor(
            pid,
            element.CachedProcessId()? as u32,
            element.CachedControlType()?,
            element.CachedHasKeyboardFocus()?.as_bool(),
            protected,
        );
        Ok(allowed.then_some(element))
    }
}

fn ordinary_editor(
    pid: u32,
    owner: u32,
    kind: UIA_CONTROLTYPE_ID,
    focused: bool,
    password: Option<bool>,
) -> bool {
    focused
        && pid != 0
        && pid == owner
        && password == Some(false)
        && (kind == UIA_EditControlTypeId || kind == UIA_DocumentControlTypeId)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn requires_an_explicit_non_password_editor_in_the_foreground_process() {
        let edit = UIA_EditControlTypeId;
        assert!(ordinary_editor(1, 1, edit, true, Some(false)));
        assert!(ordinary_editor(
            1,
            1,
            UIA_DocumentControlTypeId,
            true,
            Some(false)
        ));
        assert!(!ordinary_editor(1, 1, edit, true, Some(true)));
        assert!(!ordinary_editor(1, 1, edit, true, None));
        assert!(!ordinary_editor(1, 2, edit, true, Some(false)));
        assert!(!ordinary_editor(1, 1, edit, false, Some(false)));
        assert!(!ordinary_editor(
            1,
            1,
            UIA_CONTROLTYPE_ID(0),
            true,
            Some(false)
        ));
    }
}
