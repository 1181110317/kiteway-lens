//! Bounded WinHTTP transport for configured API connections and public favicon requests.
use crate::{emit, json, strval, wide, Value};
use std::{
    ffi::c_void,
    ptr::{null, null_mut},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};
use windows_sys::Win32::Networking::WinHttp::*;
struct Internet(*mut c_void);
impl Internet {
    fn new(p: *mut c_void) -> Option<Self> {
        (!p.is_null()).then(|| Self(p))
    }
}
impl Drop for Internet {
    fn drop(&mut self) {
        unsafe {
            WinHttpCloseHandle(self.0);
        }
    }
}
fn target(d: &Value) -> bool {
    let host = strval(d, "host");
    let path = strval(d, "path");
    !host.is_empty()
        && host.len() < 256
        && !host.contains(['@', '/', '\\', ' ', '\0', '\n', '\r'])
        && (d["secure"] == true || matches!(host, "localhost" | "127.0.0.1" | "[::1]"))
        && path.starts_with('/')
        && !path.starts_with("//")
        && path.len() < 8192
        && !path.contains(['\r', '\n', '\0'])
        && matches!(strval(d, "method"), "GET" | "POST")
}
pub fn start(d: Value, stop: Arc<AtomicBool>) {
    std::thread::spawn(move || {
        let ok = unsafe { request(&d, &stop) }.is_some();
        emit("http", json!({"id":d["id"],"error":!ok}));
    });
}
unsafe fn request(d: &Value, stop: &AtomicBool) -> Option<()> {
    if !target(d) {
        return None;
    }
    let host = strval(d, "host");
    let secure = d["secure"] == true;
    let mut port = d["port"].as_u64()? as u16;
    if port == 0 {
        port = if secure { 443 } else { 80 };
    }
    let body = strval(d, "body").as_bytes();
    if body.len() > 4 * 1024 * 1024 {
        return None;
    }
    let mut headers = String::new();
    for (key, v) in d["headers"].as_object()? {
        let value = v.as_str()?;
        if !matches!(
            key.to_lowercase().as_str(),
            "content-type"
                | "authorization"
                | "anthropic-version"
                | "x-api-key"
                | "x-goog-api-key"
                | "accept"
        ) || value.contains(['\0', '\r', '\n'])
        {
            return None;
        }
        headers.push_str(&format!("{key}: {value}\r\n"));
    }
    let session = Internet::new(WinHttpOpen(
        wide("KitewayLens/2").as_ptr(),
        if secure {
            WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY
        } else {
            WINHTTP_ACCESS_TYPE_NO_PROXY
        },
        null(),
        null(),
        0,
    ))?;
    WinHttpSetTimeouts(
        session.0,
        5000,
        7000,
        20000,
        if body.is_empty() { 15000 } else { 180000 },
    );
    let conn = Internet::new(WinHttpConnect(session.0, wide(host).as_ptr(), port, 0))?;
    let request = Internet::new(WinHttpOpenRequest(
        conn.0,
        wide(strval(d, "method")).as_ptr(),
        wide(strval(d, "path")).as_ptr(),
        null(),
        null(),
        null(),
        if secure { WINHTTP_FLAG_SECURE } else { 0 },
    ))?;
    let req = request.0;
    let opts = WINHTTP_DISABLE_REDIRECTS | WINHTTP_DISABLE_COOKIES | WINHTTP_DISABLE_AUTHENTICATION;
    if WinHttpSetOption(
        req,
        WINHTTP_OPTION_DISABLE_FEATURE,
        &opts as *const _ as _,
        4,
    ) == 0
    {
        return None;
    }
    if stop.load(Ordering::Relaxed)
        || WinHttpSendRequest(
            req,
            wide(&headers).as_ptr(),
            u32::MAX,
            if body.is_empty() {
                null_mut()
            } else {
                body.as_ptr() as _
            },
            body.len() as _,
            body.len() as _,
            0,
        ) == 0
        || WinHttpReceiveResponse(req, null_mut()) == 0
    {
        return None;
    }
    let mut code = 0u32;
    let mut len = 4;
    if WinHttpQueryHeaders(
        req,
        WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
        null(),
        &mut code as *mut _ as _,
        &mut len,
        null_mut(),
    ) == 0
        || !(200..600).contains(&code)
    {
        return None;
    }
    let mut mime = [0u16; 512];
    len = 1024;
    WinHttpQueryHeaders(
        req,
        WINHTTP_QUERY_CONTENT_TYPE,
        null(),
        mime.as_mut_ptr() as _,
        &mut len,
        null_mut(),
    );
    let kind = String::from_utf16_lossy(&mime[..mime.iter().position(|&x| x == 0).unwrap_or(512)]);
    let id = &d["id"];
    emit("http", json!({"id":id,"status":code,"mime":kind}));
    if code >= 300 {
        return Some(());
    }
    let mut buf = [0u8; 16384];
    let mut total = 0;
    while !stop.load(Ordering::Relaxed) {
        let mut n = 0;
        if WinHttpReadData(req, buf.as_mut_ptr() as _, buf.len() as _, &mut n) == 0 {
            return None;
        }
        if n == 0 {
            break;
        }
        total += n;
        if total > 8388608 {
            return None;
        }
        emit(
            "http",
            json!({"id":id,"bytes":wire_chunk(&buf[..n as usize])}),
        );
    }
    Some(())
}
// Text is the common case. Avoid a serde_json::Value and a JavaScript number
// per byte, but preserve exact bytes for binary data and split UTF-8 sequences.
fn wire_chunk(bytes: &[u8]) -> Value {
    match std::str::from_utf8(bytes) {
        Ok(text) => Value::String(text.to_owned()),
        Err(_) => json!(bytes),
    }
}
#[test]
fn transport_keeps_split_utf8_and_binary_bytes() {
    let text = "data: 你好\n\n";
    assert_eq!(wire_chunk(text.as_bytes()), text);
    assert_eq!(wire_chunk(&[0xe4, 0xbd]), json!([228, 189]));
    assert_eq!(wire_chunk(&[0xa0]), json!([160]));
    assert_eq!(wire_chunk(&[0xff, 0, 1]), json!([255, 0, 1]));
}
#[test]
fn rejects_cleartext_remote_services() {
    let mut d = json!({"host":"example.org","path":"/v1/models","method":"GET","secure":false});
    assert!(!target(&d));
    d["secure"] = true.into();
    assert!(target(&d));
    d["path"] = "//other".into();
    assert!(!target(&d));
    d["host"] = "127.0.0.1".into();
    d["path"] = "/api/tags".into();
    d["secure"] = false.into();
    assert!(target(&d));
}
