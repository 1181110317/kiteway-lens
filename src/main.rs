#![windows_subsystem = "windows"]
mod agents;
mod desktop;
mod http;
mod resident;
mod runtime;
mod selection;
mod sites;
mod storage;
mod toolbar;
use desktop::*;
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    ptr::{null, null_mut},
    sync::{mpsc, OnceLock},
};
use windows_sys::Win32::{
    Foundation::*,
    Graphics::Gdi::UpdateWindow,
    System::{Com::*, RemoteDesktop::*},
    UI::{HiDpi::*, WindowsAndMessaging::*},
};
type Result<T> = std::result::Result<T, String>;
static CHANNEL: OnceLock<(mpsc::Sender<(&'static str, Value)>, usize)> = OnceLock::new();
fn emit(kind: &'static str, d: Value) {
    if let Some((tx, h)) = CHANNEL.get() {
        if tx.send((kind, d)).is_ok() {
            unsafe {
                PostMessageW(*h as HWND, WAKE, 0, 0);
            }
        }
    }
}
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}
fn strval<'a>(d: &'a Value, k: &str) -> &'a str {
    d[k].as_str().unwrap_or("")
}
fn as_int(d: &Value, k: &str) -> i32 {
    d[k].as_i64().unwrap_or_default() as i32
}
#[cfg(feature = "smoke")]
fn trace(s: &str) {
    use std::io::Write;
    use std::time::Instant;
    static START: OnceLock<Instant> = OnceLock::new();
    let t = START.get_or_init(Instant::now).elapsed();
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open("target/smoke.log")
    {
        let _ = writeln!(f, "{} {s}", t.as_millis());
    }
}
#[cfg(not(feature = "smoke"))]
fn trace(_: &str) {}
fn main() {
    if let Err(message) = run() {
        trace(&message);
        if !cfg!(feature = "smoke") {
            unsafe {
                MessageBoxW(
                    null_mut(),
                    wide(&message).as_ptr(),
                    wide("Kiteway Lens").as_ptr(),
                    MB_ICONERROR,
                );
            }
        }
        std::process::exit(1);
    }
}
fn run() -> Result<()> {
    unsafe {
        SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        if !cfg!(feature = "smoke") {
            let other = FindWindowW(wide(CLASS).as_ptr(), null());
            if !other.is_null() {
                PostMessageW(other, ACTIVATE, 0, 0);
                return Ok(());
            }
        }
        CoInitializeEx(null(), COINIT_APARTMENTTHREADED as _);
    }
    let dir = if cfg!(feature = "smoke") {
        std::env::temp_dir().join(format!("lens-qa-{}", std::process::id()))
    } else {
        PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or("Windows profile not found")?)
            .join("KitewayLens")
    };
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let (tx, rx) = mpsc::channel();
    let panel = window("Kiteway Lens", "panel", 718, 586)?;
    let _ = CHANNEL.set((tx, panel as usize));
    trace("window");
    let mut app = runtime::App::new(panel, dir)?;
    if !cfg!(feature = "smoke") {
        tray(panel, true);
    }
    unsafe {
        WTSRegisterSessionNotification(panel, 0);
        app.schedule();
        let mut msg: MSG = std::mem::zeroed();
        while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
            let mut changed = msg.message == WM_TIMER && msg.hwnd == panel && msg.wParam == 17;
            if changed {
                app.tick();
            } else if msg.message != WAKE {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            for _ in 0..80 {
                let Ok((name, d)) = rx.try_recv() else { break };
                app.event(name, d);
                changed = true;
            }
            if changed {
                app.schedule();
            }
        }
        KillTimer(panel, 17);
        tray(panel, false);
        WTSUnRegisterSessionNotification(panel);
        drop(app);
        DestroyWindow(panel);
        CoUninitialize();
    }
    Ok(())
}
