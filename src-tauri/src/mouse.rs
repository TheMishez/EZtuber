//! Global mouse-button triggers (Middle, Mouse4, Mouse5) on Windows via a low-level
//! mouse hook. It only watches button presses, never blocks or changes input, and is
//! only started once a state actually uses a mouse button (or you press Learn).

use std::sync::mpsc::Sender;
use std::sync::OnceLock;

static TX: OnceLock<Sender<&'static str>> = OnceLock::new();

/// Starts the listener once; later calls do nothing. Returns false if unsupported.
pub fn start(tx: Sender<&'static str>) -> bool {
    if TX.set(tx).is_err() {
        return true; // already running
    }
    imp::run()
}

#[cfg(windows)]
mod imp {
    use super::TX;
    use windows_sys::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, GetMessageW, SetWindowsHookExW, MSG, MSLLHOOKSTRUCT, WH_MOUSE_LL, WM_MBUTTONDOWN,
        WM_XBUTTONDOWN,
    };

    unsafe extern "system" fn hook(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code >= 0 {
            let name = match wparam as u32 {
                WM_MBUTTONDOWN => Some("Middle"),
                WM_XBUTTONDOWN => {
                    let info = &*(lparam as *const MSLLHOOKSTRUCT);
                    match (info.mouseData >> 16) & 0xFFFF {
                        1 => Some("Mouse4"),
                        2 => Some("Mouse5"),
                        _ => None,
                    }
                }
                _ => None,
            };
            // Hand off and return immediately: a slow hook would add input lag.
            if let (Some(n), Some(tx)) = (name, TX.get()) {
                let _ = tx.send(n);
            }
        }
        CallNextHookEx(std::ptr::null_mut(), code, wparam, lparam)
    }

    pub fn run() -> bool {
        std::thread::Builder::new()
            .name("ez-mouse".into())
            .spawn(|| unsafe {
                let module = GetModuleHandleW(std::ptr::null());
                let h = SetWindowsHookExW(WH_MOUSE_LL, Some(hook), module, 0);
                if h.is_null() {
                    return;
                }
                // The hook needs a message loop on the thread that installed it.
                let mut msg: MSG = std::mem::zeroed();
                while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {}
            })
            .is_ok()
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn run() -> bool {
        false
    }
}
