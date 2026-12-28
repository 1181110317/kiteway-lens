use crate::*;
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
use wry::{WebContext, WebView};
struct Surface {
    view: WebView,
    hwnd: HWND,
    ready: bool,
    deferred: Option<Value>,
}
impl Surface {
    fn post(&self, v: Value) {
        let _ = self
            .view
            .evaluate_script(&format!("window.__lensNative&&window.__lensNative({v})"));
    }
    fn send(&mut self, event: &str, data: Value) {
        let msg = json!({"event":event,"data":data});
        if self.ready {
            self.post(msg)
        } else {
            self.deferred = Some(msg)
        }
    }
    fn available(&mut self) {
        self.ready = true;
        if let Some(msg) = self.deferred.take() {
            self.post(msg)
        }
    }
    fn hide(&self) {
        unsafe {
            ShowWindow(self.hwnd, SW_HIDE);
        }
    }
}
pub struct App {
    views: HashMap<&'static str, Surface>,
    _context: WebContext,
    sites: sites::Sites,
    agents: agents::Agents,
    panel: HWND,
    bar: HWND,
    menu: HWND,
    dir: PathBuf,
    settings: Value,
    requests: HashMap<String, Arc<AtomicBool>>,
    pinned: bool,
    serial: u64,
    last_down: bool,
    from: Option<POINT>,
    point: POINT,
    last_click: Instant,
    rail: Option<Value>,
    epoch: u64,
    hover: bool,
    expires: Instant,
    delay: u64,
    scan: Instant,
    locked: bool,
    started: Instant,
}
impl App {
    pub fn new(panel: HWND, dir: PathBuf) -> Result<Self> {
        let bar = window("Lens Toolbar", "bar", 500, 44)?;
        let menu = window("Lens Menu", "menu", 320, 280)?;
        let mut context = WebContext::new(Some(dir.join("interface")));
        let mut views = HashMap::new();
        for (name, h) in [("panel", panel), ("bar", bar), ("menu", menu)] {
            let view = local(h, name, &mut context)?;
            views.insert(
                name,
                Surface {
                    hwnd: h,
                    view,
                    ready: false,
                    deferred: None,
                },
            );
            trace(name);
        }
        let now = Instant::now();
        Ok(Self {
            views,
            _context: context,
            panel,
            bar,
            menu,
            dir,
            settings: Value::Null,
            sites: Default::default(),
            requests: HashMap::new(),
            agents: Default::default(),
            pinned: false,
            serial: 0,
            last_down: false,
            from: None,
            point: cursor(),
            last_click: now - Duration::from_secs(10),
            rail: None,
            epoch: 0,
            hover: false,
            expires: now,
            delay: 10,
            scan: now,
            locked: false,
            started: now,
        })
    }
    fn send(&mut self, name: &str, event: &str, d: Value) {
        if let Some(view) = self.views.get_mut(name) {
            view.send(event, d);
        }
    }
    fn dismiss(&mut self) {
        self.rail = None;
        self.hover = false;
        self.epoch += 1;
        self.views["menu"].hide();
        self.views["bar"].hide();
    }
    fn close_panel(&mut self) {
        self.dismiss();
        self.views["panel"].hide();
        self.send("panel", "visibility", json!(false));
        if self.settings["clear"] == true {
            self.sites.clear();
            self.agents.clear();
            self.send("panel", "clear", Value::Null);
        }
    }
    fn open(&mut self) {
        unhide(self.panel);
        self.send("panel", "visibility", json!(true));
    }
    pub fn tick(&mut self) {
        let now = Instant::now();
        if cfg!(feature = "smoke") && self.started.elapsed() > Duration::from_secs(70) {
            trace("timeout");
            unsafe { PostQuitMessage(1) };
            return;
        }
        if now.duration_since(self.scan) > Duration::from_millis(900) {
            self.sites.scan();
            self.scan = now;
        }
        if self.locked {
            return;
        }
        let visible = self.rail.is_some();
        if !visible && self.settings["enabled"] != true {
            return;
        }
        if visible
            && self.delay > 0
            && !self.hover
            && now > self.expires
            && unsafe { IsWindowVisible(self.menu) == 0 }
        {
            self.dismiss();
        }
        let down = unsafe { GetAsyncKeyState(VK_LBUTTON as i32) < 0 };
        if down == self.last_down {
            return;
        }
        let pt = cursor();
        self.last_down = down;
        if down {
            self.from = None;
            let owner = unsafe { GetAncestor(WindowFromPoint(pt), GA_ROOT) };
            if owner == self.menu || owner == self.bar {
                return;
            }
            self.serial += 1;
            if visible {
                self.dismiss();
                self.send("panel", "action", json!({"cmd":"dismiss"}));
            }
            if owner != self.panel && self.settings["enabled"] == true {
                self.from = Some(pt);
            }
        } else if let Some(from) = self.from.take() {
            let far = from.x.abs_diff(pt.x) + from.y.abs_diff(pt.y) > 4;
            let double = now.duration_since(self.last_click).as_millis()
                <= unsafe { GetDoubleClickTime() } as u128
                && pt.x.abs_diff(self.point.x) + pt.y.abs_diff(self.point.y) < 8;
            self.last_click = now;
            self.point = pt;
            if far || double {
                selection::consider(from, pt, self.serial, false);
            }
        }
    }
    fn toolbar(&mut self, d: &Value) {
        if d["serial"] != self.serial {
            return;
        }
        let p = self.point;
        let area = work_area(p);
        let factor = scale(self.bar);
        let px = |k: &str| (d[k].as_f64().unwrap_or(0.) * factor).ceil() as i32;
        let w = px("w").clamp(35, (area.right - area.left).max(35));
        let h = px("h").clamp(20, 180);
        let x = (p.x - w / 2).clamp(area.left, area.right - w);
        let gap = (18. * factor) as i32;
        let y = if p.y + h + gap > area.bottom {
            p.y - gap - h
        } else {
            p.y + gap
        };
        if self.rail.is_none() {
            place(self.bar, x, y, w, h);
        }
        self.rail = Some(d.clone());
        self.epoch += 1;
        self.expires = Instant::now() + Duration::from_secs(self.delay);
        if strval(d, "menu").is_empty() {
            self.views["menu"].hide();
            return;
        }
        let top = (y - area.top).max(area.bottom - y - h) - 12;
        self.send("panel","menuNeeded",json!({"current":d["current"],"menu":d["menu"],"fresh":d["fresh"],"epoch":self.epoch,"maxHeight":((top as f64/factor)as i32).min(480),"maxWidth":340}));
    }
    fn menu_size(&mut self, d: &Value) {
        if d["epoch"] != self.epoch {
            return;
        }
        let Some(rail) = &self.rail else { return };
        let r = bounds(self.bar);
        let a = work_area(self.point);
        let factor = scale(self.bar);
        let px = |k: &str| (d[k].as_f64().unwrap_or(0.) * factor).ceil() as i32;
        let w = px("width").clamp(40, (a.right - a.left).max(40));
        let h = px("height").clamp(20, (a.bottom - a.top).max(20));
        let gap = (6. * factor) as i32;
        let right = r.left + (rail["anchor"].as_f64().unwrap_or(0.) * factor) as i32;
        let x = (right - w).clamp(a.left, a.right - w);
        let y = if r.bottom + gap + h > a.bottom {
            r.top - gap - h
        } else {
            r.bottom + gap
        };
        place(self.menu, x, y.max(a.top), w, h);
    }
    fn auxiliary(&mut self, sender: &str, cmd: &str, data: &Value) -> Result<Value> {
        match (sender, cmd) {
            ("bar", "layout") => self.toolbar(data),
            ("menu", "menuSize") => self.menu_size(data),
            ("menu", "menuCommand") if data["epoch"] == self.epoch => {
                self.send(
                    "bar",
                    "menu-command",
                    json!({"serial":self.serial,"command":data["command"],"id":data["id"]}),
                );
            }
            (_, "hover") => {
                self.hover = data == true;
                self.expires = Instant::now() + Duration::from_secs(self.delay);
            }
            (_, "dismiss")
            | ("bar", "copy" | "configureAction" | "settings" | "begin" | "primary") => {
                if cmd != "primary" {
                    self.dismiss();
                }
                if matches!(cmd, "settings" | "configureAction") {
                    self.open();
                }
                if cmd == "begin"
                    && unsafe { IsWindowVisible(self.panel) == 0 && IsZoomed(self.panel) == 0 }
                {
                    let a = work_area(self.point);
                    let factor = scale(self.panel);
                    let w = ((742. * factor) as i32).min(a.right - a.left);
                    let h = ((674. * factor) as i32).min(a.bottom - a.top);
                    let x = (self.point.x - w / 3).clamp(a.left, a.right - w);
                    let y = (self.point.y + 18).clamp(a.top, a.bottom - h);
                    unsafe {
                        SetWindowPos(
                            self.panel,
                            null_mut(),
                            x,
                            y,
                            w,
                            h,
                            SWP_NOACTIVATE | SWP_NOZORDER,
                        );
                    }
                }
                self.send("panel", "action", json!({"cmd":cmd,"data":data}));
            }
            _ => (),
        }
        Ok(Value::Null)
    }
    fn action(&mut self, sender: &str, cmd: &str, data: &Value, key: i64) -> Result<Option<Value>> {
        let h = self.panel;
        if cmd == "ready" {
            self.views.get_mut(sender).unwrap().available();
            if sender == "panel" {
                self.open();
                #[cfg(feature = "smoke")]
                {
                    let _ = self.views["panel"]
                        .view
                        .evaluate_script(include_str!("../native/smoke.js"));
                }
            }
            return Ok(Some(Value::Null));
        }
        if sender != "panel" {
            return self.auxiliary(sender, cmd, data).map(Some);
        }
        let id = strval(data, "id");
        let text = data.as_str().unwrap_or_default();
        let result = match cmd {
            "init" => {
                let saved = storage::read(&self.dir)?;
                if let Some(list) = saved["config"]["agents"].as_array() {
                    for a in list {
                        let b = strval(a, "bin");
                        if !b.is_empty() {
                            self.agents.chosen.push(b.to_owned());
                        }
                    }
                }
                json!({"saved":saved,"paths":agents::paths(),"temp":std::env::temp_dir()})
            }
            "save" => {
                storage::save(&self.dir, data)?;
                Value::Null
            }
            "paths" => agents::paths(),
            "configure" => {
                if data["enabled"] != true {
                    self.dismiss();
                }
                self.settings = data.clone();
                json!(shortcut(
                    h,
                    if cfg!(feature = "smoke") {
                        ""
                    } else {
                        strval(data, "shortcut")
                    }
                ))
            }
            "readRange" if data["serial"] == self.serial && !self.locked => {
                selection::read(data.clone());
                Value::Null
            }
            "offer" if data["serial"] == self.serial && !self.locked => {
                self.delay = data["duration"].as_u64().unwrap_or(10);
                self.dismiss();
                self.send("bar", "offer", data.clone());
                Value::Null
            }
            "relay" => {
                let target = strval(data, "to");
                if matches!(target, "bar" | "menu") {
                    self.send(target, strval(data, "event"), data["data"].clone());
                }
                Value::Null
            }
            "pickAgent" => {
                let p = pick(h, false);
                if let Some(s) = p.as_str().filter(|s| !s.is_empty()) {
                    self.agents.chosen.push(s.to_owned());
                }
                p
            }
            "pickScopeApps" => pick(h, true),
            "agentOpen" if !self.locked => {
                self.agents.launch(data)?;
                Value::Null
            }
            "agentWrite" => {
                self.agents.write(data);
                Value::Null
            }
            "agentClose" => {
                self.agents.close(text);
                Value::Null
            }
            "http" if !self.locked => {
                let stop = Arc::new(AtomicBool::new(false));
                self.requests.insert(id.to_owned(), stop.clone());
                http::start(data.clone(), stop);
                Value::Null
            }
            "httpStop" => {
                if let Some(s) = self.requests.remove(text) {
                    s.store(true, Ordering::Release);
                }
                Value::Null
            }
            "webDisplay" if !self.locked => self.sites.display(h, &self.dir, data)?,
            "webLogin" if !self.locked => {
                self.sites.login(h, &self.dir, data)?;
                Value::Null
            }
            "webZoom" => {
                self.sites.zoom(data);
                Value::Null
            }
            "webClose" => {
                self.sites.close(text, false);
                Value::Null
            }
            "webLogout" => {
                self.sites.logout(h, &self.dir, data)?;
                Value::Null
            }
            "webOperation" if !self.locked => {
                self.sites.operate(data, key)?;
                return Ok(None);
            }
            "copy" => {
                if !unsafe { selection::copy(h, text) } {
                    return Err("Clipboard unavailable".into());
                }
                Value::Null
            }
            "pin" => {
                self.pinned = !self.pinned;
                unsafe {
                    SetWindowPos(
                        h,
                        if self.pinned {
                            HWND_TOPMOST
                        } else {
                            HWND_NOTOPMOST
                        },
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                    );
                }
                json!(self.pinned)
            }
            "minimize" => {
                unsafe {
                    ShowWindow(h, SW_MINIMIZE);
                }
                Value::Null
            }
            "maximize" => unsafe {
                ShowWindow(
                    h,
                    if IsZoomed(h) == 0 {
                        SW_MAXIMIZE
                    } else {
                        SW_RESTORE
                    },
                );
                json!(IsZoomed(h) != 0)
            },
            "drag" | "resize" => {
                let hit = if cmd == "drag" {
                    HTCAPTION
                } else {
                    let row = (data[1].as_i64().unwrap_or(0) + 1).clamp(0, 2) as usize;
                    let col = (data[0].as_i64().unwrap_or(0) + 1).clamp(0, 2) as usize;
                    [
                        [HTTOPLEFT, HTTOP, HTTOPRIGHT],
                        [HTLEFT, HTCLIENT, HTRIGHT],
                        [HTBOTTOMLEFT, HTBOTTOM, HTBOTTOMRIGHT],
                    ][row][col]
                };
                unsafe {
                    ReleaseCapture();
                    PostMessageW(h, WM_NCLBUTTONDOWN, hit as _, GetMessagePos() as _);
                }
                Value::Null
            }
            "columns" => {
                let a = work_area(cursor());
                let r = bounds(h);
                let w = ((if data == 3 { 1080. } else { 808. }) * scale(h)) as i32;
                let w = w.min(a.right - a.left);
                if r.right - r.left < w && unsafe { IsZoomed(h) == 0 } {
                    unsafe {
                        SetWindowPos(
                            h,
                            null_mut(),
                            r.left.clamp(a.left, a.right - w),
                            r.top,
                            w,
                            r.bottom - r.top,
                            SWP_NOZORDER,
                        );
                    }
                }
                Value::Null
            }
            "show" => {
                self.open();
                Value::Null
            }
            "hide" => {
                self.close_panel();
                Value::Null
            }
            "quit" => {
                unsafe {
                    PostQuitMessage(0);
                }
                Value::Null
            }
            #[cfg(feature = "smoke")]
            "testLog" => {
                trace(text);
                Value::Null
            }
            #[cfg(feature = "smoke")]
            "testToolbar" => {
                if text == "menu" {
                    let _ = self.views["bar"].view.evaluate_script(
                        "document.querySelector('[data-do=\"toggle:more\"]').click()",
                    );
                }
                if text == "done" {
                    self.dismiss();
                }
                json!({"bar":unsafe{IsWindowVisible(self.bar)!=0},"menu":unsafe{IsWindowVisible(self.menu)!=0}})
            }
            _ => return Err("Operation unavailable".into()),
        };
        Ok(Some(result))
    }
    pub fn event(&mut self, name: &str, d: Value) {
        match name {
            "ipc" => {
                let sender = strval(&d, "sender");
                let cmd = strval(&d, "cmd");
                let key = d["key"].as_i64().unwrap_or(0);
                #[cfg(feature = "smoke")]
                trace(&format!("{sender} {cmd}"));
                let result = self.action(sender, cmd, &d["data"], key);
                let payload = match result {
                    Ok(Some(value)) => json!({"key":key,"data":value}),
                    Ok(None) => return,
                    Err(error) => {
                        trace(&error);
                        json!({"key":key,"error":error})
                    }
                };
                if key != 0 {
                    self.views[sender].post(payload);
                }
            }
            "callback" => self.views["panel"].post(d),
            "loaded" | "redirect" => self.sites.update(name, &d),
            "close" => {
                let h = d.as_u64().unwrap_or_default() as HWND;
                if h == self.panel {
                    self.close_panel()
                } else {
                    self.sites.close_window(h)
                }
            }
            "sized" => {
                if d["hwnd"] == self.panel as usize {
                    self.send("panel", "maximized", json!(d["kind"] == SIZE_MAXIMIZED));
                    self.send("panel", "web-resize", Value::Null);
                }
            }
            "hotkey" if !self.locked => {
                if self.settings["enabled"] == true && selection::foreground().is_some() {
                    self.serial += 1;
                    self.point = cursor();
                    selection::consider(self.point, self.point, self.serial, true);
                } else {
                    self.open();
                }
            }
            "show" => self.open(),
            "tray" => {
                let action = if d == true {
                    tray_menu(
                        self.panel,
                        self.settings["locale"] == "zh-CN",
                        self.settings["enabled"] == true,
                    )
                } else {
                    1
                };
                match action {
                    1 => self.open(),
                    2 | 3 => {
                        self.open();
                        self.send(
                            "panel",
                            "view",
                            json!(if action == 2 { "history" } else { "settings" }),
                        );
                    }
                    4 => self.send("panel", "toggleSelection", Value::Null),
                    5 => unsafe {
                        PostQuitMessage(0);
                    },
                    _ => (),
                }
            }
            "lock" => {
                self.locked = d == true;
                if self.locked {
                    self.close_panel();
                    self.sites.clear();
                    self.agents.clear();
                    for (_, s) in self.requests.drain() {
                        s.store(true, Ordering::Release);
                    }
                }
                self.send("panel", "lock", d);
            }
            "agent" => {
                if d["line"].is_null() {
                    self.agents.close(strval(&d, "id"));
                }
                self.send("panel", name, d);
            }
            "http" => {
                if d["bytes"].is_null() && d["status"].is_null() {
                    self.requests.remove(strval(&d, "id"));
                }
                self.send("panel", name, d);
            }
            "selection" if d["serial"] != self.serial => (),
            _ => self.send("panel", name, d),
        }
    }
}
