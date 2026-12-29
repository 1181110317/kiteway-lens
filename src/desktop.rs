use crate::{emit, json, wide, Result, Value};
use raw_window_handle::{
    HandleError, HasWindowHandle, RawWindowHandle, Win32WindowHandle, WindowHandle,
};
use std::borrow::Cow;
use std::{
    mem::{size_of, zeroed},
    num::NonZeroIsize,
    ptr::{null, null_mut},
};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
};
use windows::core::Interface;
use windows_sys::Win32::{
    Foundation::*,
    Graphics::{Dwm::*, Gdi::*},
    System::LibraryLoader::*,
    UI::{
        Controls::Dialogs::*,
        HiDpi::*,
        Input::{KeyboardAndMouse::*, *},
        Shell::*,
        WindowsAndMessaging::*,
    },
};
use wry::{
    dpi::{PhysicalPosition, PhysicalSize},
    Rect, WebContext, WebView, WebViewBuilder, WebViewExtWindows,
};
include!(concat!(env!("OUT_DIR"), "/resources.rs"));
pub struct Window(pub HWND);
impl HasWindowHandle for Window {
    fn window_handle(&self) -> std::result::Result<WindowHandle<'_>, HandleError> {
        let hwnd = NonZeroIsize::new(self.0 as isize).ok_or(HandleError::Unavailable)?;
        Ok(unsafe {
            WindowHandle::borrow_raw(RawWindowHandle::Win32(Win32WindowHandle::new(hwnd)))
        })
    }
}
pub fn eval_rect(x: i32, y: i32, w: i32, h: i32) -> Rect {
    Rect {
        position: PhysicalPosition::new(x, y).into(),
        size: PhysicalSize::new(w as u32, h as u32).into(),
    }
}
pub fn scale(hwnd: HWND) -> f64 {
    (unsafe { GetDpiForWindow(hwnd) }.max(96) as f64) / 96.
}
pub fn work_area(p: POINT) -> RECT {
    unsafe {
        let mut m: MONITORINFO = zeroed();
        m.cbSize = size_of::<MONITORINFO>() as _;
        GetMonitorInfoW(MonitorFromPoint(p, MONITOR_DEFAULTTONEAREST), &mut m);
        m.rcWork
    }
}
pub fn cursor() -> POINT {
    unsafe {
        let mut p = zeroed();
        GetCursorPos(&mut p);
        p
    }
}
pub fn bounds(h: HWND) -> RECT {
    unsafe {
        let mut r = zeroed();
        GetWindowRect(h, &mut r);
        r
    }
}
const ICON: u32 = WM_APP + 7;
pub const WAKE: u32 = WM_APP + 9;
pub const ACTIVATE: u32 = WM_APP + 10;
pub const CLASS: &str = "KitewayLensRust";
// Use background mouse button notifications only while automatic selection is
// enabled. No global hook, cursor tracking or keyboard input registration.
pub fn watch_buttons(h: HWND, enabled: bool) -> bool {
    let mouse = RAWINPUTDEVICE {
        usUsagePage: 1,
        usUsage: 2,
        dwFlags: if enabled {
            RIDEV_INPUTSINK
        } else {
            RIDEV_REMOVE
        },
        hwndTarget: if enabled { h } else { null_mut() },
    };
    unsafe { RegisterRawInputDevices(&mouse, 1, size_of::<RAWINPUTDEVICE>() as u32) != 0 }
}
unsafe fn mouse_button(input: HRAWINPUT) {
    let mut data: RAWINPUT = zeroed();
    let mut size = size_of::<RAWINPUT>() as u32;
    if GetRawInputData(
        input,
        RID_INPUT,
        &mut data as *mut _ as _,
        &mut size,
        size_of::<RAWINPUTHEADER>() as u32,
    ) == u32::MAX
        || data.header.dwType != RIM_TYPEMOUSE
    {
        return;
    }
    let flags = data.data.mouse.Anonymous.Anonymous.usButtonFlags as u32;
    if flags & (RI_MOUSE_LEFT_BUTTON_DOWN | RI_MOUSE_LEFT_BUTTON_UP) != 0 {
        let p = cursor();
        emit(
            "button",
            json!({"down":flags & RI_MOUSE_LEFT_BUTTON_DOWN != 0,"x":p.x,"y":p.y}),
        );
    }
}
unsafe extern "system" fn proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    if let Some(result) = crate::toolbar::message(hwnd, msg, wp, lp) {
        return result;
    }
    match msg {
        WM_INPUT => mouse_button(lp as _),
        WM_NCCALCSIZE if GetWindowLongW(hwnd, GWL_STYLE) as u32 & WS_POPUP != 0 => return 0,
        WM_GETMINMAXINFO => {
            let m = &mut *(lp as *mut MINMAXINFO);
            let factor = scale(hwnd);
            m.ptMinTrackSize = POINT {
                x: (384. * factor) as _,
                y: (394. * factor) as _,
            };
            if GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW != 0 {
                m.ptMinTrackSize = POINT { x: 20, y: 20 };
            }
            let mut mi: MONITORINFO = zeroed();
            mi.cbSize = size_of::<MONITORINFO>() as _;
            if GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &mut mi) != 0 {
                m.ptMaxPosition = POINT {
                    x: mi.rcWork.left - mi.rcMonitor.left,
                    y: mi.rcWork.top - mi.rcMonitor.top,
                };
                m.ptMaxSize = POINT {
                    x: mi.rcWork.right - mi.rcWork.left,
                    y: mi.rcWork.bottom - mi.rcWork.top,
                };
            }
            return 0;
        }
        WM_CLOSE => {
            emit("close", json!(hwnd as usize));
            return 0;
        }
        WM_SIZE => emit("sized", json!({"hwnd":hwnd as usize,"kind":wp})),
        WM_DPICHANGED => {
            let r = &*(lp as *const RECT);
            SetWindowPos(
                hwnd,
                null_mut(),
                r.left,
                r.top,
                r.right - r.left,
                r.bottom - r.top,
                SWP_NOZORDER | SWP_NOACTIVATE,
            );
            return 0;
        }
        WM_HOTKEY => emit("hotkey", Value::Null),
        WM_WTSSESSION_CHANGE if wp == 7 || wp == 8 => emit("lock", json!(wp == 7)),
        ICON => {
            if lp as u32 == WM_LBUTTONUP || lp as u32 == WM_RBUTTONUP {
                emit("tray", json!(lp as u32 == WM_RBUTTONUP));
            }
        }
        ACTIVATE => emit("show", Value::Null),
        _ => (),
    }
    DefWindowProcW(hwnd, msg, wp, lp)
}
unsafe fn icon() -> HICON {
    let icon = include_bytes!("../assets/icon32.png");
    CreateIconFromResourceEx(
        icon.as_ptr(),
        icon.len() as _,
        1,
        0x30000,
        32,
        32,
        LR_DEFAULTCOLOR,
    )
}
pub fn window(title: &str, kind: &str, width: i32, height: i32) -> Result<HWND> {
    unsafe {
        let instance = GetModuleHandleW(null());
        let class = wide(if kind == "panel" && !cfg!(feature = "smoke") {
            CLASS
        } else {
            "LensAuxiliary"
        });
        let i = icon();
        let wc = WNDCLASSW {
            lpfnWndProc: Some(proc),
            hInstance: instance,
            hIcon: i,
            hCursor: LoadCursorW(null_mut(), IDC_ARROW),
            hbrBackground: (COLOR_WINDOW + 1) as _,
            lpszClassName: class.as_ptr(),
            ..zeroed()
        };
        RegisterClassW(&wc);
        let (ex, style) = match kind {
            "login" => (WS_EX_APPWINDOW, WS_OVERLAPPEDWINDOW),
            "panel" => (
                WS_EX_APPWINDOW,
                WS_POPUP | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX,
            ),
            _ => (
                WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TOPMOST,
                WS_POPUP,
            ),
        };
        let factor = GetDpiForSystem() as f64 / 96.;
        let area = work_area(cursor());
        let w = ((width as f64 * factor) as i32).min(area.right - area.left);
        let h = ((height as f64 * factor) as i32).min(area.bottom - area.top);
        let handle = CreateWindowExW(
            ex,
            class.as_ptr(),
            wide(title).as_ptr(),
            style | WS_CLIPCHILDREN,
            (area.left + area.right - w) / 2,
            (area.top + area.bottom - h) / 2,
            w,
            h,
            null_mut(),
            null_mut(),
            instance,
            null(),
        );
        if handle.is_null() {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let corners = 2u32;
        DwmSetWindowAttribute(handle, 33, &corners as *const _ as _, 4);
        Ok(handle)
    }
}
pub fn local(
    h: HWND,
    name: &'static str,
    context: &mut WebContext,
    instance: u64,
) -> Result<WebView> {
    let url = format!("lens://localhost/ui/{name}.html");
    let trusted = format!("http://lens.localhost/ui/{name}.html");
    let allowed = trusted.clone();
    let view = WebViewBuilder::with_web_context(context)
        .with_custom_protocol("lens".to_owned(), |_, request| {
            let (mime, bytes) = resource(request.uri().path()).unwrap_or(("text/plain", b""));
            wry::http::Response::builder()
                .status(if bytes.is_empty() { 404 } else { 200 })
                .header("Content-Type", mime)
                .header("X-Content-Type-Options", "nosniff")
                .header("Cache-Control", "no-store")
                .body(Cow::Borrowed(bytes))
                .unwrap()
        })
        .with_url(&url)
        .with_visible(false)
        .with_devtools(false)
        .with_hotkeys_zoom(false)
        .with_focused(name == "panel")
        .with_navigation_handler(move |uri| uri == allowed)
        .with_new_window_req_handler(|_| false)
        .with_download_started_handler(|_, _| false)
        .with_ipc_handler(move |message| {
            if message.uri().to_string() != trusted || message.body().len() > 32 * 1024 * 1024 {
                return;
            }
            if let Ok(mut data) = serde_json::from_str::<Value>(message.body()) {
                if data.is_object() {
                    data["sender"] = json!(name);
                    data["instance"] = json!(instance);
                    emit("ipc", data);
                }
            }
        })
        .build(&Window(h))
        .map_err(|e| e.to_string())?;
    unsafe {
        if let Ok(web) = view.controller().CoreWebView2() {
            if let Ok(s) = web.Settings() {
                let _ = s.SetAreDefaultContextMenusEnabled(false);
                let _ = s.SetIsStatusBarEnabled(false);
                let _ = s.SetAreDevToolsEnabled(false);
                let _ = s.SetIsZoomControlEnabled(false);
            }
        }
    }
    Ok(view)
}
// Wry creates a child HWND even for the main view. Toggling only the
// controller leaves that child hidden while the DOM still appears healthy.
// Keep JS awake for streaming answers and pending work.
pub fn set_rendering(view: &WebView, visible: bool) {
    let _ = view.set_visible(visible);
    unsafe {
        let controller = view.controller();
        if let Ok(web) = controller
            .CoreWebView2()
            .and_then(|web| web.cast::<ICoreWebView2_19>())
        {
            let _ = web.SetMemoryUsageTargetLevel(if visible {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
            } else {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
            });
        }
    }
}
pub fn place(h: HWND, x: i32, y: i32, w: i32, height: i32) {
    unsafe {
        SetWindowPos(h, HWND_TOPMOST, x, y, w, height, SWP_NOACTIVATE);
        let radius = (22. * scale(h)) as i32;
        let region = CreateRoundRectRgn(0, 0, w + 1, height + 1, radius, radius);
        if SetWindowRgn(h, region, 1) == 0 {
            DeleteObject(region);
        }
        ShowWindow(h, SW_SHOWNOACTIVATE);
    }
}
pub fn unhide(h: HWND) {
    unsafe {
        ShowWindow(
            h,
            if IsIconic(h) != 0 {
                SW_RESTORE
            } else {
                SW_SHOW
            },
        );
        SetForegroundWindow(h);
    }
}
pub fn shortcut(h: HWND, s: &str) -> bool {
    unsafe {
        UnregisterHotKey(h, 1);
        let (mods, key) = match s {
            "CommandOrControl+Shift+Space" => (MOD_CONTROL | MOD_SHIFT, VK_SPACE),
            "Alt+Shift+Q" => (MOD_ALT | MOD_SHIFT, VK_Q),
            "Alt+Space" => (MOD_ALT, VK_SPACE),
            "CommandOrControl+Shift+L" => (MOD_CONTROL | MOD_SHIFT, VK_L),
            _ => return false,
        };
        RegisterHotKey(h, 1, mods | MOD_NOREPEAT, key as _) != 0
    }
}
pub fn pick(h: HWND, multi: bool) -> Value {
    unsafe {
        let mut names = vec![0u16; 32768];
        let pattern = wide(if multi {
            "Apps\0*.exe\0\0"
        } else {
            "Agent\0*.exe;*.cmd;*.bat\0\0"
        });
        let mut d: OPENFILENAMEW = zeroed();
        d.lStructSize = size_of::<OPENFILENAMEW>() as u32;
        d.hwndOwner = h;
        d.lpstrFilter = pattern.as_ptr();
        d.lpstrFile = names.as_mut_ptr();
        d.nMaxFile = names.len() as _;
        d.Flags = OFN_NOCHANGEDIR
            | OFN_FILEMUSTEXIST
            | OFN_EXPLORER
            | if multi { OFN_ALLOWMULTISELECT } else { 0 };
        if GetOpenFileNameW(&mut d) == 0 {
            return if multi { json!([]) } else { json!("") };
        }
        let mut list: Vec<_> = names
            .split(|c| *c == 0)
            .take_while(|s| !s.is_empty())
            .map(String::from_utf16_lossy)
            .collect();
        if !multi {
            return json!(list.first());
        }
        if list.len() > 1 {
            list.remove(0);
        }
        json!(list
            .iter()
            .map(|p| p.rsplit('\\').next().unwrap())
            .collect::<Vec<_>>())
    }
}
pub fn tray(h: HWND, add: bool) {
    unsafe {
        let mut d: NOTIFYICONDATAW = zeroed();
        d.cbSize = size_of::<NOTIFYICONDATAW>() as _;
        d.hWnd = h;
        d.uID = 1;
        d.uFlags = NIF_ICON | NIF_TIP | NIF_MESSAGE;
        d.uCallbackMessage = ICON;
        d.hIcon = icon();
        let tip = wide("拾句 · Kiteway Lens");
        d.szTip[..tip.len()].copy_from_slice(&tip);
        Shell_NotifyIconW(if add { NIM_ADD } else { NIM_DELETE }, &d);
    }
}
pub fn tray_menu(h: HWND, zh: bool, enabled: bool) -> i32 {
    unsafe {
        let menu = CreatePopupMenu();
        let names = if zh {
            [
                "打开拾句",
                "历史记录",
                "偏好设置",
                if enabled {
                    "暂停自动划词"
                } else {
                    "开启自动划词"
                },
                "退出拾句",
            ]
        } else {
            [
                "Open Lens",
                "History",
                "Settings",
                if enabled {
                    "Pause selection"
                } else {
                    "Enable selection"
                },
                "Quit Lens",
            ]
        };
        for (i, s) in names.iter().enumerate() {
            AppendMenuW(menu, MF_STRING, i + 1, wide(s).as_ptr());
        }
        let p = cursor();
        SetForegroundWindow(h);
        let n = TrackPopupMenu(
            menu,
            TPM_RETURNCMD | TPM_RIGHTBUTTON,
            p.x,
            p.y,
            0,
            h,
            null(),
        );
        DestroyMenu(menu);
        n
    }
}
