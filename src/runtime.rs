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
    rendering: bool,
}
impl Surface {
    fn new(hwnd: HWND, name: &'static str, context: &mut WebContext) -> Result<Self> {
        let view = local(hwnd, name, context)?;
        trace(name);
        Ok(Self {
            hwnd,
            view,
            ready: false,
            deferred: None,
            rendering: false,
        })
    }
    fn rendering(&mut self, active: bool) {
        if self.rendering != active {
            self.rendering = active;
            set_rendering(&self.view, active);
        }
    }
    fn post(&self, v: Value) {
        let _ = self
            .view
            .evaluate_script(&format!("window.__lensNative&&window.__lensNative({v})"));
    }
    fn send(&mut self, event: &str, data: Value) {
        let msg = json!({"event":event,"data":data});
        if self.ready {
            self.post(msg)
        } else if event != "state" || self.deferred.is_none() {
            self.deferred = Some(msg)
        }
    }
    fn available(&mut self) {
        self.ready = true;
        if let Some(msg) = self.deferred.take() {
            self.post(msg)
        }
    }
    fn hide(&mut self) {
        self.rendering(false);
        unsafe {
            ShowWindow(self.hwnd, SW_HIDE);
        }
    }
}
pub struct App {
    views: HashMap<&'static str, Surface>,
    context: WebContext,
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
    listening: bool,
    polling: bool,
    timer: u32,
    release_at: Option<Instant>,
    warm_bar: bool,
    warm_menu: bool,
    toolbar_state: Value,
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
        views.insert("panel", Surface::new(panel, "panel", &mut context)?);
        let now = Instant::now();
        Ok(Self {
            views,
            context,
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
            listening: false,
            polling: false,
            timer: 0,
            release_at: None,
            warm_bar: false,
            warm_menu: false,
            toolbar_state: Value::Null,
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
    fn prepare(&mut self, name: &'static str) -> Result<()> {
        if !self.views.contains_key(name) {
            let h = match name {
                "bar" => self.bar,
                "menu" => self.menu,
                _ => return Err("Unknown surface".into()),
            };
            self.views
                .insert(name, Surface::new(h, name, &mut self.context)?);
        }
        Ok(())
    }
    fn hide(&mut self, name: &str) {
        if let Some(view) = self.views.get_mut(name) {
            view.hide();
        }
    }
    fn send(&mut self, name: &str, event: &str, d: Value) {
        if let Some(view) = self.views.get_mut(name) {
            view.send(event, d);
        }
    }
    fn dismiss(&mut self) {
        self.rail = None;
        self.warm_menu = false;
        self.toolbar_state = Value::Null;
        self.hover = false;
        self.epoch += 1;
        self.hide("menu");
        self.hide("bar");
        if self.views.contains_key("menu")
            || self.views.contains_key("bar") && (self.settings["enabled"] != true || self.locked)
        {
            // Keep the menu hot between consecutive selections.
            let seconds = if self.settings["enabled"] == true && !self.locked {
                45
            } else {
                2
            };
            self.release_at = Some(Instant::now() + Duration::from_secs(seconds));
        }
    }
    fn panel_rendering(&mut self, active: bool) {
        if let Some(v) = self.views.get_mut("panel") {
            if v.rendering != active {
                v.rendering(active);
                v.send("visibility", json!(active));
            }
        }
        self.sites.set_active(self.panel, active);
    }
    fn close_panel(&mut self) {
        self.dismiss();
        self.panel_rendering(false);
        self.hide("panel");
        if self.settings["clear"] == true {
            self.sites.clear();
            self.agents.clear();
            self.send("panel", "clear", Value::Null);
        }
    }
    fn open(&mut self) {
        self.panel_rendering(true);
        unhide(self.panel);
    }
    // No periodic wakeups on an idle desktop. Poll only when the OS declines
    // mouse registration, e.g. in a remote desktop session.
    pub fn schedule(&mut self) {
        let enabled = self.settings["enabled"] == true && !self.locked;
        if enabled != self.listening {
            self.last_down = false;
            self.from = None;
            if enabled {
                self.polling = !cfg!(feature = "smoke")
                    && (unsafe { GetSystemMetrics(SM_REMOTESESSION) != 0 }
                        || !watch_buttons(self.panel, true));
                self.warm_bar = !self.views.contains_key("bar");
            } else {
                if !self.polling && !cfg!(feature = "smoke") {
                    watch_buttons(self.panel, false);
                }
                self.polling = false;
                self.warm_bar = false;
            }
            self.listening = enabled;
        }
        let expiring = self.rail.is_some()
            && self.delay > 0
            && !self.hover
            && unsafe { IsWindowVisible(self.menu) == 0 };
        let ms = timer_period(
            self.polling,
            self.warm_bar || self.warm_menu,
            expiring,
            self.release_at.is_some() || self.sites.needs_scan() || cfg!(feature = "smoke"),
        );
        if self.timer != ms {
            unsafe {
                if self.timer != 0 {
                    KillTimer(self.panel, 17);
                }
                if ms != 0 {
                    SetTimer(self.panel, 17, ms, None);
                }
            }
            self.timer = ms;
        }
    }
    pub fn tick(&mut self) {
        let now = Instant::now();
        if cfg!(feature = "smoke") && self.started.elapsed() > Duration::from_secs(90) {
            trace("timeout");
            unsafe { PostQuitMessage(1) };
            return;
        }
        if self.warm_bar {
            self.warm_bar = false;
            let _ = self.prepare("bar");
        }
        if self.warm_menu {
            self.warm_menu = false;
            let _ = self.prepare("menu");
        }
        if self.release_at.is_some_and(|deadline| now >= deadline) && self.rail.is_none() {
            self.release_at = None;
            self.views.remove("menu");
            if !self.listening {
                self.views.remove("bar");
            }
        }
        if now.duration_since(self.scan) >= Duration::from_millis(850) {
            self.sites.scan();
            self.scan = now;
        }
        if self.locked {
            return;
        }
        if self.rail.is_some()
            && self.delay > 0
            && !self.hover
            && now > self.expires
            && unsafe { IsWindowVisible(self.menu) == 0 }
        {
            self.dismiss();
            self.send("panel", "action", json!({"cmd":"dismiss"}));
        }
        if self.polling {
            let down = unsafe { GetAsyncKeyState(VK_LBUTTON as i32) < 0 };
            if down != self.last_down {
                self.button(down, cursor());
            }
        }
    }
    fn button(&mut self, down: bool, pt: POINT) {
        if !self.listening || self.locked || down == self.last_down {
            return;
        }
        let now = Instant::now();
        self.last_down = down;
        if down {
            self.from = None;
            let owner = unsafe { GetAncestor(WindowFromPoint(pt), GA_ROOT) };
            if owner == self.menu || owner == self.bar {
                return;
            }
            self.serial += 1;
            if self.rail.is_some() {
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
    fn toolbar(&mut self, d: &Value) -> Result<()> {
        if d["serial"] != self.serial || self.toolbar_state.is_null() || self.locked {
            return Ok(());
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
            if let Some(v) = self.views.get_mut("bar") {
                v.rendering(true);
            }
            place(self.bar, x, y, w, h);
            self.warm_menu = !self.views.contains_key("menu");
        }
        self.rail = Some(d.clone());
        self.epoch += 1;
        self.expires = Instant::now() + Duration::from_secs(self.delay);
        if strval(d, "menu").is_empty() {
            self.hide("menu");
            return Ok(());
        }
        let top = (y - area.top).max(area.bottom - y - h) - 12;
        self.warm_menu = false;
        self.prepare("menu")?;
        self.send(
            "menu",
            "menu",
            json!({
                "current":d["current"],"menu":d["menu"],"fresh":d["fresh"],"epoch":self.epoch,
                "maxHeight":((top as f64/factor)as i32).min(480),"maxWidth":340,
                "settings":self.toolbar_state,
            }),
        );
        Ok(())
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
        if let Some(v) = self.views.get_mut("menu") {
            v.rendering(true);
        }
        place(self.menu, x, y.max(a.top), w, h);
    }
    fn auxiliary(&mut self, sender: &str, cmd: &str, data: &Value) -> Result<Value> {
        match (sender, cmd) {
            ("bar", "layout") => self.toolbar(data)?,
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
            if let Some(surface) = self.views.get_mut(sender) {
                surface.available();
            }
            if sender == "panel" {
                self.open();
                #[cfg(feature = "smoke")]
                {
                    let script = if std::env::var_os("LENS_BENCHMARK").is_some() {
                        include_str!("../native/bench.js")
                    } else {
                        include_str!("../native/smoke.js")
                    };
                    let _ = self.views["panel"].view.evaluate_script(script);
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
                self.settings = data.clone();
                if data["enabled"] != true {
                    self.dismiss();
                }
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
                self.release_at = None;
                self.prepare("bar")?;
                self.toolbar_state = data.clone();
                self.send("bar", "offer", data.clone());
                Value::Null
            }
            "relay" => {
                let target = strval(data, "to");
                let payload = &data["data"];
                if target == "bar" && self.rail.is_some() {
                    self.toolbar_state = payload.clone();
                    self.send("bar", strval(data, "event"), payload.clone());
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
                if text == "menu" && self.views.contains_key("bar") {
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
            "button" => self.button(
                d["down"] == true,
                POINT {
                    x: as_int(&d, "x"),
                    y: as_int(&d, "y"),
                },
            ),
            "ipc" => {
                let sender = strval(&d, "sender");
                if !self.views.contains_key(sender) {
                    return;
                }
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
                let hwnd = d["hwnd"].as_u64().unwrap_or_default() as HWND;
                let active = d["kind"] != SIZE_MINIMIZED && unsafe { IsWindowVisible(hwnd) != 0 };
                if hwnd == self.panel {
                    self.panel_rendering(active);
                    if active {
                        self.send("panel", "maximized", json!(d["kind"] == SIZE_MAXIMIZED));
                    }
                } else if hwnd != self.bar && hwnd != self.menu {
                    self.sites.set_active(hwnd, active);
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

fn timer_period(poll: bool, warm: bool, expiring: bool, upkeep: bool) -> u32 {
    if poll {
        25
    } else if warm {
        120
    } else if expiring {
        200
    } else if upkeep {
        900
    } else {
        0
    }
}
#[test]
fn idle_has_no_tick_and_timers_are_prioritized() {
    assert_eq!(timer_period(false, false, false, false), 0);
    assert_eq!(timer_period(false, false, false, true), 900);
    assert_eq!(timer_period(false, false, true, true), 200);
    assert_eq!(timer_period(false, true, true, true), 120);
    assert_eq!(timer_period(true, true, true, true), 25);
}
