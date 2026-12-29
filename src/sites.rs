//! Website views never have the Lens IPC bridge, UI scheme or application scripts.
use crate::{
    as_int, emit, eval_rect, json, scale, set_rendering, strval, window, Result, Value, Window,
};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
};
use windows_sys::Win32::{Foundation::*, UI::WindowsAndMessaging::*};
use wry::{PageLoadEvent, WebContext, WebView, WebViewBuilder};
static SERIAL: AtomicU64 = AtomicU64::new(1);
fn origin(raw: &str) -> Option<&str> {
    let (scheme, rest) = raw.split_once("://")?;
    let host = rest.split(['/', '?', '#']).next()?;
    if !matches!(scheme, "http" | "https")
        || host.is_empty()
        || host.contains(['@', '\\', '\r', '\n'])
    {
        return None;
    }
    Some(&raw[..scheme.len() + 3 + host.len()])
}
fn allowed(d: &Value, url: &str) -> bool {
    let Some(o) = origin(url) else { return false };
    if o == d["origin"] || o == d["loginOrigin"] {
        return true;
    }
    let Some(host) = o.strip_prefix("https://") else {
        return false;
    };
    matches!(
        host,
        "accounts.google.com"
            | "accounts.google.cn"
            | "appleid.apple.com"
            | "account.apple.com"
            | "login.live.com"
            | "login.microsoftonline.com"
            | "open.weixin.qq.com"
            | "graph.qq.com"
            | "xui.ptlogin2.qq.com"
            | "passport.alibaba.com"
            | "login.taobao.com"
            | "passport.aliyun.com"
            | "account.aliyun.com"
    ) || match strval(d, "adapter") {
        "gpt" => matches!(
            host,
            "auth.openai.com" | "auth0.openai.com" | "auth.chatgpt.com" | "openai.com"
        ),
        "claude" => matches!(
            host,
            "accounts.anthropic.com" | "auth.anthropic.com" | "www.claude.ai"
        ),
        "deepseek" => host == "accounts.deepseek.com",
        "yuanbao" => matches!(host, "open.qq.com" | "connect.qq.com"),
        "kimi" => matches!(host, "kimi.com" | "login.kimi.com"),
        "qwen" => matches!(host, "login.alibaba.com" | "qianwen.com"),
        _ => false,
    }
}
struct Page {
    view: WebView,
    parent: HWND,
    info: Value,
    number: Arc<AtomicU64>,
    visible: bool,
    rendering: bool,
    address: String,
}
impl Page {
    fn render(&mut self, active: bool) {
        if self.rendering != active {
            self.rendering = active;
            set_rendering(&self.view, active);
        }
    }
    fn signal(&mut self, ready: bool) {
        let url = self.view.url().unwrap_or_default();
        self.address = url.clone();
        emit(
            "page",
            json!({"id":self.info["id"],"login":self.info["login"],"url":url,"ready":ready,"serial":self.number.load(Ordering::Acquire)}),
        );
    }
}
#[derive(Default)]
pub struct Sites {
    pages: HashMap<String, Page>,
    sessions: HashMap<String, WebContext>,
}
fn key(d: &Value) -> String {
    format!(
        "{}{}",
        if d["login"] == true { "user-" } else { "" },
        strval(d, "id")
    )
}
impl Sites {
    fn show(&mut self, panel: HWND, dir: &std::path::Path, d: &Value) -> Result<()> {
        let id = strval(d, "id");
        let login = d["login"] == true;
        let k = key(d);
        if id.is_empty()
            || id.len() > 64
            || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            || origin(strval(d, "url")) != d["origin"].as_str()
            || d["origin"].as_str().is_none()
        {
            return Err("Invalid site".into());
        }
        if !self.pages.contains_key(&k) {
            let parent = if login {
                window(
                    &format!("{}  ·  {}", strval(d, "name"), strval(d, "origin")),
                    "login",
                    870,
                    710,
                )?
            } else {
                panel
            };
            let context = self
                .sessions
                .entry(id.to_owned())
                .or_insert_with(|| WebContext::new(Some(dir.join("web").join(id))));
            let n = Arc::new(AtomicU64::new(SERIAL.fetch_add(1, Ordering::Relaxed)));
            let num = n.clone();
            let nav = d.clone();
            let target = k.clone();
            let popup = k.clone();
            let popup_info = d.clone();
            let builder = WebViewBuilder::with_web_context(context)
                .with_url(strval(d, "url"))
                .with_devtools(false)
                .with_focused(false)
                .with_download_started_handler(|_, _| false)
                .with_navigation_handler(move |url| allowed(&nav, &url))
                .with_new_window_req_handler(move |url| {
                    if allowed(&popup_info, &url) {
                        emit("redirect", json!({"key":popup,"url":url}));
                    }
                    false
                })
                .with_on_page_load_handler(move |event, _| {
                    let done = matches!(event, PageLoadEvent::Finished);
                    if !done {
                        num.store(SERIAL.fetch_add(1, Ordering::Relaxed), Ordering::Release);
                    }
                    emit(
                        "loaded",
                        json!({"key":target,"ready":done,"serial":num.load(Ordering::Acquire)}),
                    );
                });
            let raw = Window(parent);
            let view = if login {
                builder.build(&raw)
            } else {
                builder.build_as_child(&raw)
            }
            .map_err(|e| {
                if login {
                    unsafe {
                        DestroyWindow(parent);
                    }
                }
                e.to_string()
            })?;
            let _ = view.zoom((as_int(d, "zoom") as f64 / 100.).clamp(0.75, 1.2));
            let mut page = Page {
                view,
                parent,
                info: d.clone(),
                number: n,
                visible: true,
                rendering: true,
                address: String::new(),
            };
            page.signal(false);
            self.pages.insert(k.clone(), page);
        }
        let page = self.pages.get_mut(&k).unwrap();
        if login {
            page.render(true);
            unsafe {
                ShowWindow(page.parent, SW_RESTORE);
                SetForegroundWindow(page.parent);
            }
        } else {
            let factor = scale(panel);
            let p = |k: &str| (as_int(d, k).max(0) as f64 * factor).round() as i32;
            let bounds = eval_rect(p("x"), p("y"), p("width"), p("height"));
            let _ = page.view.set_bounds(bounds);
            if !page.visible {
                let _ = page.view.set_visible(true);
                page.rendering = true;
            }
            page.visible = true;
            page.render(unsafe { IsWindowVisible(panel) != 0 && IsIconic(panel) == 0 });
        }
        Ok(())
    }
    pub fn login(&mut self, panel: HWND, dir: &std::path::Path, d: &Value) -> Result<()> {
        self.show(panel, dir, d)
    }
    pub fn display(&mut self, panel: HWND, dir: &std::path::Path, d: &Value) -> Result<Value> {
        let slots = d
            .as_array()
            .filter(|s| s.len() <= 3)
            .ok_or("Invalid site count")?;
        let mut shown = vec![];
        for (id, p) in &mut self.pages {
            if p.parent == panel && p.visible && !slots.iter().any(|s| s["id"] == *id) {
                let _ = p.view.set_visible(false);
                p.visible = false;
                p.render(false);
            }
        }
        for slot in slots {
            if self.show(panel, dir, slot).is_ok() {
                shown.push(slot["id"].clone());
            } else {
                emit("page", json!({"id":slot["id"],"failed":true}));
            }
        }
        Ok(Value::Array(shown))
    }
    pub fn operate(&self, d: &Value, reply: i64) -> Result<()> {
        let p = self.pages.get(&key(d)).ok_or("Page closed")?;
        let world = as_int(d, "world");
        let code = strval(d, "code");
        if !p.visible
            || !p.rendering
            || unsafe { IsWindowVisible(p.parent) == 0 || IsIconic(p.parent) != 0 }
            || d["serial"] != p.number.load(Ordering::Acquire)
            || !matches!(world, 1017 | 1018)
            || origin(&p.view.url().unwrap_or_default()) != p.info["origin"].as_str()
            || code.len() > 260000
            || (world == 1017
                && (p.info["login"] == true || unsafe { GetForegroundWindow() != p.parent }))
        {
            return Err("Page changed or hidden".into());
        }
        p.view
            .evaluate_script_with_callback(code, move |response| {
                let value = serde_json::from_str::<Value>(&response).unwrap_or(Value::Null);
                emit("callback", json!({"key":reply,"data":value}));
            })
            .map_err(|e| e.to_string())
    }
    pub fn update(&mut self, event: &str, msg: &Value) {
        if let Some(p) = self.pages.get_mut(strval(msg, "key")) {
            if event == "loaded" {
                if msg["serial"] == p.number.load(Ordering::Acquire) {
                    p.signal(msg["ready"] == true);
                }
            } else {
                let _ = p.view.load_url(strval(msg, "url"));
            }
        }
    }
    pub fn set_active(&mut self, parent: HWND, active: bool) {
        for page in self.pages.values_mut().filter(|p| p.parent == parent) {
            page.render(active && page.visible);
        }
    }
    pub fn needs_scan(&self) -> bool {
        self.pages.values().any(|p| p.rendering)
    }
    pub fn scan(&mut self) {
        for page in self.pages.values_mut() {
            if page.rendering && page.view.url().is_ok_and(|u| u != page.address) {
                page.signal(true);
            }
        }
    }
    pub fn zoom(&mut self, d: &Value) {
        if let Some(page) = self.pages.get_mut(strval(d, "id")) {
            let _ = page
                .view
                .zoom((as_int(d, "zoom") as f64 / 100.).clamp(0.75, 1.2));
        }
    }
    pub fn close_window(&mut self, h: HWND) {
        let key = self
            .pages
            .iter()
            .find(|(_, p)| p.parent == h && p.info["login"] == true)
            .map(|(k, _)| k.clone());
        if let Some(k) = key {
            self.close(&k, false);
        }
    }
    pub fn close(&mut self, k: &str, logout: bool) {
        if let Some(p) = self.pages.remove(k) {
            if logout {
                let _ = p.view.clear_all_browsing_data();
            }
            let window = p.parent;
            let login = p.info["login"] == true;
            emit(
                "page",
                json!({"id":p.info["id"],"closed":true,"login":login}),
            );
            drop(p);
            if login {
                unsafe {
                    DestroyWindow(window);
                }
            }
        }
    }
    pub fn clear(&mut self) {
        for k in self.pages.keys().cloned().collect::<Vec<_>>() {
            self.close(&k, false)
        }
    }
    pub fn logout(&mut self, panel: HWND, dir: &std::path::Path, d: &Value) -> Result<()> {
        let id = strval(d, "id");
        let account = format!("user-{id}");
        if !self.pages.contains_key(id) && !self.pages.contains_key(&account) {
            if !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') || id.is_empty() {
                return Err("Invalid profile".into());
            }
            let context = self
                .sessions
                .entry(id.to_owned())
                .or_insert_with(|| WebContext::new(Some(dir.join("web").join(id))));
            let view = WebViewBuilder::with_web_context(context)
                .with_visible(false)
                .with_html("<body></body>")
                .build_as_child(&Window(panel))
                .map_err(|e| e.to_string())?;
            view.clear_all_browsing_data().map_err(|e| e.to_string())?;
        }
        self.close(id, true);
        self.close(&account, true);
        self.sessions.remove(id);
        Ok(())
    }
}
#[test]
fn site_boundaries() {
    let d = json!({"origin":"https://chatgpt.com","adapter":"gpt"});
    assert!(allowed(&d, "https://chatgpt.com/c/example"));
    assert!(allowed(&d, "https://auth.openai.com/"));
    for address in [
        "https://chatgpt.com.example.com",
        "file:///test",
        "https://attacker@chatgpt.com/",
        "javascript:1",
    ] {
        assert!(!allowed(&d, address));
    }
}
