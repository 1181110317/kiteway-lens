//! Query only the selected ranges, and only after checking the foreground
//! executable against the user's scope. Never inspect password controls.
use crate::{emit, json, strval, Value};
use std::{
    ptr::null_mut,
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::Duration,
};
use windows::Win32::{
    System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_MULTITHREADED,
    },
    UI::Accessibility::*,
};
use windows_sys::Win32::{
    Foundation::*,
    System::{DataExchange::*, Memory::*, Threading::*},
    UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
};
static BUSY: AtomicBool = AtomicBool::new(false);
pub fn foreground() -> Option<(HWND, u32, String)> {
    unsafe {
        let h = GetForegroundWindow();
        let mut pid = 0;
        if h.is_null() || GetWindowThreadProcessId(h, &mut pid) == 0 || pid == GetCurrentProcessId()
        {
            return None;
        }
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() {
            return None;
        }
        let mut buf = [0u16; 4096];
        let mut n = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(process, 0, buf.as_mut_ptr(), &mut n);
        CloseHandle(process);
        if ok == 0 {
            return None;
        }
        let exe = String::from_utf16_lossy(&buf[..n as usize])
            .rsplit('\\')
            .next()?
            .to_lowercase();
        Some((h, pid, exe))
    }
}
pub fn consider(start: POINT, end: POINT, serial: u64, hotkey: bool) {
    if let Some((h, pid, program)) = foreground() {
        if !hotkey && unsafe { GetAncestor(WindowFromPoint(start), GA_ROOT) != h } {
            return;
        }
        emit(
            "consider",
            json!({"serial":serial,"program":program,"pid":pid,"hotkey":hotkey,"ax":start.x,"ay":start.y,"bx":end.x,"by":end.y}),
        );
    }
}
pub fn read(d: Value) {
    let Some((_, pid, name)) = foreground() else {
        return;
    };
    if d["pid"] != pid || strval(&d, "program") != name || BUSY.swap(true, Ordering::AcqRel) {
        return;
    }
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(45));
        let hot = d["hotkey"] == true;
        let pt = |x: &str, y: &str| windows::Win32::Foundation::POINT {
            x: d[x].as_i64().unwrap_or(0) as _,
            y: d[y].as_i64().unwrap_or(0) as _,
        };
        let valid = || foreground().is_some_and(|(_, p, _)| p == pid);
        let text = unsafe {
            let mut result = None;
            if valid() && CoInitializeEx(None, COINIT_MULTITHREADED).is_ok() {
                if let Ok(automation) =
                    CoCreateInstance::<_, IUIAutomation>(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
                {
                    let mut permitted = true;
                    for pass in 0..2 {
                        if !valid() {
                            break;
                        }
                        if pass > 0 {
                            thread::sleep(Duration::from_millis(110));
                        }
                        let mut starts = vec![];
                        if !hot {
                            starts.push(automation.ElementFromPoint(pt("ax", "ay")));
                            starts.push(automation.ElementFromPoint(pt("bx", "by")));
                        }
                        starts.push(automation.GetFocusedElement());
                        for element in starts.into_iter().flatten() {
                            let Ok(walker) = automation.RawViewWalker() else {
                                continue;
                            };
                            let mut current = element;
                            for _ in 0..16 {
                                if current.CurrentProcessId().ok() != Some(pid as i32) {
                                    break;
                                }
                                if current.CurrentIsPassword().map_or(true, |b| b.as_bool()) {
                                    permitted = false;
                                    break;
                                }
                                if let Ok(pattern) = current
                                    .GetCurrentPatternAs::<IUIAutomationTextPattern>(
                                        UIA_TextPatternId,
                                    )
                                {
                                    if let Ok(ranges) = pattern.GetSelection() {
                                        if ranges.Length().unwrap_or(0) > 0 {
                                            if let Ok(value) =
                                                ranges.GetElement(0).and_then(|r| r.GetText(24001))
                                            {
                                                let text = value
                                                    .to_string()
                                                    .replace('\u{fffc}', "")
                                                    .trim()
                                                    .to_owned();
                                                if !text.is_empty()
                                                    && text.encode_utf16().count() <= 24000
                                                {
                                                    result = Some(text);
                                                    break;
                                                }
                                            }
                                        }
                                    }
                                }
                                if current.CurrentControlType().ok()
                                    == Some(UIA_DocumentControlTypeId)
                                {
                                    break;
                                }
                                let Ok(parent) = walker.GetParentElement(&current) else {
                                    break;
                                };
                                current = parent;
                            }
                            if result.is_some() || !permitted {
                                break;
                            }
                        }
                        if result.is_some() || !permitted {
                            break;
                        }
                    }
                    if permitted && result.is_none() && d["fallback"] == true && valid() {
                        result = opt_in_copy(pid);
                    }
                }
                CoUninitialize();
            }
            result
        };
        if let Some(text) = text.filter(|_| valid()) {
            emit(
                "selection",
                json!({"serial":d["serial"],"programName":name,"text":text}),
            );
        }
        BUSY.store(false, Ordering::Release);
    });
}
const UNICODE: u32 = 13;
unsafe fn opt_in_copy(pid: u32) -> Option<String> {
    if [VK_SHIFT, VK_MENU, VK_CONTROL, VK_LBUTTON, VK_LWIN, VK_RWIN]
        .iter()
        .any(|k| GetAsyncKeyState(*k as i32) < 0)
    {
        return None;
    }
    if foreground()?.1 != pid {
        return None;
    }
    let seq = GetClipboardSequenceNumber();
    for (vk, flags) in [
        (VK_CONTROL, 0),
        (VK_C, 0),
        (VK_C, KEYEVENTF_KEYUP),
        (VK_CONTROL, KEYEVENTF_KEYUP),
    ] {
        keybd_event(vk as u8, 0, flags, 0);
    }
    for _ in 0..16 {
        thread::sleep(Duration::from_millis(18));
        if GetClipboardSequenceNumber() == seq || OpenClipboard(null_mut()) == 0 {
            continue;
        }
        let mut owner = 0;
        GetWindowThreadProcessId(GetClipboardOwner(), &mut owner);
        let h = GetClipboardData(UNICODE);
        let value = if owner == pid && !h.is_null() && GlobalSize(h) <= 48004 {
            let p = GlobalLock(h) as *const u16;
            if p.is_null() {
                None
            } else {
                let slice = std::slice::from_raw_parts(p, GlobalSize(h) / 2);
                let text = String::from_utf16_lossy(
                    &slice[..slice.iter().position(|v| *v == 0).unwrap_or(slice.len())],
                );
                GlobalUnlock(h);
                Some(text)
            }
        } else {
            None
        };
        CloseClipboard();
        return value;
    }
    None
}
pub unsafe fn copy(hwnd: HWND, text: &str) -> bool {
    if text.len() > 1_500_000 || OpenClipboard(hwnd) == 0 {
        return false;
    }
    let buf = crate::wide(text);
    let handle = GlobalAlloc(GMEM_MOVEABLE, buf.len() * 2);
    let mut result = false;
    if !handle.is_null() {
        let p = GlobalLock(handle) as *mut u16;
        if !p.is_null() {
            std::ptr::copy_nonoverlapping(buf.as_ptr(), p, buf.len());
            GlobalUnlock(handle);
            result = EmptyClipboard() != 0 && !SetClipboardData(UNICODE, handle).is_null();
        }
        if !result {
            GlobalFree(handle);
        }
    }
    CloseClipboard();
    result
}
