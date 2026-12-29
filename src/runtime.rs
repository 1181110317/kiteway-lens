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
    _context: WebContext,
    ready: bool,
    rendering: bool,
}
impl Surface {
    fn new(hwnd: HWND, dir: &std::path::Path, instance: u64) -> Result<Self> {
        let mut context = WebContext::new(Some(dir.join("interface")));
        let view = local(hwnd, "panel", &mut context, instance)?;
        trace("panel");
        Ok(Self {
            view,
            _context: context,
            ready: false,
            rendering: false,
        })
    }
    fn post(&self, v: Value) {
        let _ = self
            .view
            .evaluate_script(&format!("window.__lensNative&&window.__lensNative({v})"));
    }
}
pub struct App {
    view: Option<Surface>,
    instance: u64,
    wanted: bool,
    pending: Option<(&'static str, Value)>,
    checkpoint: Option<String>,
    ticket: u64,
    park_at: Option<Instant>,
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
    toolbar_state: Value,
    selection: String,
    current: String,
    menu_kind: String,
    browser: bool,
    fresh: bool,
    from: Option<POINT>,
    point: POINT,
    last_click: Instant,
    hover: bool,
    expires: Instant,
    scan: Instant,
    locked: bool,
    #[cfg(feature = "smoke")]
    started: Instant,
}
impl App {
    pub fn new(panel: HWND, dir: PathBuf) -> Result<Self> {
        let bar = window("Lens Toolbar", "bar", 500, 44)?;
        let menu = window("Lens Menu", "menu", 320, 280)?;
        let view = Some(Surface::new(panel, &dir, 1)?);
        let now = Instant::now();
        Ok(Self {
            panel,
            bar,
            menu,
            dir,
            view,
            instance: 1,
            wanted: true,
            pending: None,
            checkpoint: None,
            ticket: 0,
            park_at: None,
            sites: Default::default(),
            agents: Default::default(),
            settings: Value::Null,
            requests: HashMap::new(),
            pinned: false,
            serial: 0,
            last_down: false,
            listening: false,
            polling: false,
            timer: 0,
            toolbar_state: Value::Null,
            selection: String::new(),
            current: String::new(),
            menu_kind: String::new(),
            browser: false,
            fresh: false,
            from: None,
            point: cursor(),
            last_click: now - Duration::from_secs(10),
            hover: false,
            expires: now,
            scan: now,
            locked: false,
            #[cfg(feature = "smoke")]
            started: now,
        })
    }
    fn send(&self, event: &str, data: Value) {
        if let Some(v) = &self.view {
            v.post(json!({"event":event,"data":data}));
        }
    }
    fn panel_rendering(&mut self, active: bool) {
        if let Some(v) = self
            .view
            .as_mut()
            .filter(|v| v.ready && v.rendering != active)
        {
            v.rendering = active;
            set_rendering(&v.view, active);
            self.send("visibility", json!(active));
        }
        self.sites.set_active(self.panel, active);
    }
    fn close_panel(&mut self) {
        self.dismiss();
        self.ticket += 1;
        self.wanted = false;
        self.pending = None;
        self.panel_rendering(false);
        unsafe {
            ShowWindow(self.panel, SW_HIDE);
        }
        if self.settings["clear"] == true {
            self.checkpoint = None;
            self.sites.clear();
            self.agents.clear();
            self.send("clear", Value::Null);
        }
        self.park_at = self
            .view
            .as_ref()
            .map(|_| Instant::now() + Duration::from_secs(5));
    }
    fn idle(&self) -> bool {
        !self.wanted
            && self.pending.is_none()
            && self.requests.is_empty()
            && self.agents.idle()
            && self.sites.idle()
            && !toolbar::visible(self.panel)
            && self.view.as_ref().is_some_and(|v| v.ready)
    }
    fn resume(&mut self, event: Option<(&'static str, Value)>) {
        if self.locked {
            return;
        }
        self.ticket += 1;
        self.park_at = None;
        self.wanted = true;
        if let Some(msg) = event {
            self.pending = Some(msg);
        }
        if self.view.is_none() {
            self.instance += 1;
            let action = self.pending.as_ref().map(|(_, d)| &d["data"]);
            toolbar::loading(self.panel, &self.toolbar_state, action);
            unhide(self.panel);
            unsafe {
                UpdateWindow(self.panel);
            }
            trace("native window painted");
            match Surface::new(self.panel, &self.dir, self.instance) {
                Ok(view) => self.view = Some(view),
                Err(e) => {
                    self.pending = None;
                    self.wanted = false;
                    toolbar::forget(self.panel);
                    unsafe {
                        ShowWindow(self.panel, SW_HIDE);
                        MessageBoxW(
                            null_mut(),
                            wide(&e).as_ptr(),
                            wide("Kiteway Lens").as_ptr(),
                            MB_ICONERROR,
                        );
                    }
                }
            }
        } else if self.view.as_ref().is_some_and(|v| v.ready) {
            self.present();
        }
    }
    fn present(&mut self) {
        if !self.wanted || self.locked {
            return;
        }
        // Keep the small native preview until the requested answer is laid
        // out. The renderer replies with "show" after mounting the chat.
        if self
            .pending
            .as_ref()
            .is_some_and(|(name, d)| *name == "action" && d["cmd"] == "begin")
        {
            if let Some((event, data)) = self.pending.take() {
                self.send(event, data);
            }
            return;
        }
        self.panel_rendering(true);
        toolbar::forget(self.panel);
        unhide(self.panel);
        if let Some((event, data)) = self.pending.take() {
            self.send(event, data);
        }
    }
    fn open(&mut self) {
        self.resume(None)
    }
    fn change_preference(&mut self, key: &str, value: Value) -> Result<()> {
        // When asleep, update only the requested preference in the latest
        // encrypted file. Don't reload a browser to star a model or toggle capture.
        if self.view.is_some() {
            self.ticket += 1;
            if key == "enabled" {
                self.send("toggleSelection", Value::Null);
            } else {
                self.send("action", json!({"cmd":"primary","data":value}));
            }
        } else {
            let mut profile = storage::read(&self.dir)?;
            profile["config"][key] = value.clone();
            storage::save(&self.dir, &profile)?;
            if key == "enabled" {
                self.settings[key] = value;
            } else {
                self.toolbar_state[key] = value;
            }
        }
        Ok(())
    }
    fn refresh_expiry(&mut self) {
        self.expires = Instant::now()
            + Duration::from_secs(
                self.toolbar_state["duration"]
                    .as_u64()
                    .unwrap_or(10)
                    .min(120),
            );
    }
    fn dismiss(&mut self) {
        self.selection.clear();
        self.current.clear();
        self.menu_kind.clear();
        self.hover = false;
        toolbar::hide(self.menu);
        toolbar::hide(self.bar);
    }
    fn paint_tools(&mut self) {
        if self.selection.is_empty() {
            return;
        }
        toolbar::draw_bar(
            self.bar,
            self.point,
            &self.toolbar_state,
            &self.current,
            &self.menu_kind,
            self.browser,
        );
        if self.menu_kind.is_empty() {
            toolbar::hide(self.menu);
        } else {
            toolbar::draw_menu(
                self.menu,
                self.bar,
                &self.toolbar_state,
                &self.current,
                &self.menu_kind,
                self.fresh,
            );
        }
        self.refresh_expiry();
    }
    fn offer(&mut self, d: &Value) {
        if d["serial"] != self.serial || self.locked || !resident::candidate(&self.settings, d) {
            return;
        }
        let id = strval(&self.toolbar_state, "primary");
        if id.is_empty() {
            return;
        }
        self.current = id.to_owned();
        self.selection = strval(d, "text").trim().to_owned();
        self.fresh = false;
        self.menu_kind.clear();
        self.hover = false;
        self.browser = resident::browser(&self.settings, strval(d, "programName"));
        trace("selection accepted");
        self.paint_tools();
    }
    fn tool(&mut self, op: &str) {
        if self.locked || self.selection.is_empty() {
            return;
        }
        let (cmd, id) = op.split_once(':').unwrap_or((op, ""));
        match cmd {
            "models" | "more" => {
                self.menu_kind = if self.menu_kind == cmd {
                    String::new()
                } else {
                    cmd.to_owned()
                };
                self.paint_tools();
            }
            "fresh" => {
                self.fresh = !self.fresh;
                self.paint_tools();
            }
            "star" | "use" => {
                if !self.toolbar_state["providers"]
                    .as_array()
                    .is_some_and(|list| list.iter().any(|p| p["id"] == id))
                {
                    return;
                }
                if cmd == "star" {
                    if let Err(error) = self.change_preference("primary", json!(id)) {
                        unsafe {
                            MessageBoxW(
                                self.panel,
                                wide(&error).as_ptr(),
                                wide("Kiteway Lens").as_ptr(),
                                MB_ICONERROR,
                            );
                        }
                        return;
                    }
                }
                self.current = id.to_owned();
                self.fresh = false;
                self.menu_kind.clear();
                self.paint_tools();
            }
            "copy" => {
                if unsafe { selection::copy(self.panel, &self.selection) } {
                    self.dismiss();
                }
            }
            "settings" | "edit" => {
                self.dismiss();
                let command = if cmd == "settings" {
                    "settings"
                } else {
                    "configureAction"
                };
                self.resume(Some(("action", json!({"cmd":command,"data":id}))));
            }
            "go" | "compare" => {
                let data = json!({"text":self.selection,"action":if id.is_empty(){"ask"}else{id},
                    "compare":cmd=="compare","provider":self.current,"fresh":self.fresh});
                self.dismiss();
                self.position_for_answer();
                trace("answer requested");
                self.resume(Some(("action", json!({"cmd":"begin","data":data}))));
            }
            "dismiss" => self.dismiss(),
            _ => (),
        }
    }
    fn position_for_answer(&self) {
        if unsafe { IsWindowVisible(self.panel) != 0 || IsZoomed(self.panel) != 0 } {
            return;
        }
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
    pub fn schedule(&mut self) {
        let enabled = self.settings["enabled"] == true && !self.locked;
        if enabled != self.listening {
            self.last_down = false;
            self.from = None;
            if enabled {
                self.polling = unsafe { GetSystemMetrics(SM_REMOTESESSION) != 0 }
                    || !watch_buttons(self.panel, true);
            } else {
                if !self.polling {
                    watch_buttons(self.panel, false);
                }
                self.polling = false;
                self.dismiss();
            }
            self.listening = enabled;
        }
        let expiring = !self.selection.is_empty()
            && self.toolbar_state["duration"] != 0
            && !self.hover
            && self.menu_kind.is_empty();
        let ms = timer_period(
            self.polling,
            expiring,
            self.park_at.is_some() || self.sites.needs_scan() || cfg!(feature = "smoke"),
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
        #[cfg(feature = "smoke")]
        if self.started.elapsed() > Duration::from_secs(150) {
            trace("timeout");
            unsafe { PostQuitMessage(1) };
            return;
        }
        if now.duration_since(self.scan) >= Duration::from_millis(850) {
            self.sites.scan();
            self.scan = now;
        }
        if self.park_at.is_some_and(|t| t <= now) {
            // Recheck after asynchronous writes / active streams. A later open
            // invalidates the ticket before the old renderer can be released.
            self.park_at = Some(now + Duration::from_secs(10));
            if self.idle() && !self.locked {
                self.send("suspend", json!(self.ticket));
            }
        }
        if self.locked {
            return;
        }
        if !self.selection.is_empty()
            && self.toolbar_state["duration"] != 0
            && !self.hover
            && self.menu_kind.is_empty()
            && now > self.expires
        {
            self.dismiss();
        }
        if self.polling && !cfg!(feature = "smoke") {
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
            if !self.selection.is_empty() {
                self.dismiss();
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

    fn action(&mut self, cmd: &str, data: &Value, key: i64) -> Result<Option<Value>> {
        let h = self.panel;
        if cmd == "ready" {
            if let Some(v) = self.view.as_mut() {
                if v.ready {
                    return Ok(None);
                }
                v.ready = true;
            }
            self.checkpoint = None;
            self.present();
            #[cfg(feature = "smoke")]
            self.test_ready();
            return Ok(None);
        }
        let id = strval(data, "id");
        let text = data.as_str().unwrap_or_default();
        let result = match cmd {
            "init" => {
                let saved = storage::read(&self.dir)?;
                self.agents.chosen.clear();
                if let Some(list) = saved["config"]["agents"].as_array() {
                    for a in list {
                        let b = strval(a, "bin");
                        if !b.is_empty() {
                            self.agents.chosen.push(b.to_owned());
                        }
                    }
                }
                json!({"resume":self.checkpoint,"pinned":self.pinned,"saved":saved,"paths":agents::paths(),"temp":std::env::temp_dir()})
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

            "suspended" => {
                if self.idle() && !self.locked && data["ticket"] == self.ticket {
                    let resume = strval(data, "value");
                    if !resume.is_empty() && resume.len() <= 16 * 1024 * 1024 {
                        self.checkpoint = Some(resume.to_string());
                        self.park_at = None;
                        self.view = None;
                        trace("panel released");
                        #[cfg(feature = "smoke")]
                        self.test_parked();
                    }
                }
                return Ok(None);
            }
            "toolbarState" => {
                self.toolbar_state = data.clone();
                if !self.selection.is_empty() {
                    if !data["providers"]
                        .as_array()
                        .is_some_and(|p| p.iter().any(|i| i["id"] == self.current))
                    {
                        self.current = strval(data, "primary").to_owned();
                    }
                    self.paint_tools();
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
            "show" if self.wanted => {
                self.open();
                trace("answer visible");
                Value::Null
            }
            "show" => Value::Null,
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
            "testToolbar" => self.test_step(text),
            _ => return Err("Operation unavailable".into()),
        };
        Ok(Some(result))
    }
    pub fn event(&mut self, name: &str, mut d: Value) {
        match name {
            "button" if !cfg!(feature = "smoke") => self.button(
                d["down"] == true,
                POINT {
                    x: as_int(&d, "x"),
                    y: as_int(&d, "y"),
                },
            ),
            "button" => (),
            "tool" => self.tool(d.as_str().unwrap_or("")),
            "hover" => {
                self.hover = d == true;
                self.refresh_expiry();
            }
            "consider" => {
                let exe = strval(&d, "program");
                if !self.locked
                    && d["serial"] == self.serial
                    && resident::allowed(&self.settings, exe)
                {
                    d["fallback"] = resident::fallback(&self.settings, exe).into();
                    selection::read(d);
                }
            }
            "selection" => self.offer(&d),
            #[cfg(feature = "smoke")]
            "benchmark" => {
                self.test_step(d.as_str().unwrap_or(""));
            }
            "ipc" => {
                if self.view.is_none() || d["instance"] != self.instance || d["sender"] != "panel" {
                    return;
                }
                let cmd = strval(&d, "cmd");
                let key = d["key"].as_i64().unwrap_or(0);
                #[cfg(feature = "smoke")]
                trace(&format!("panel {cmd}"));
                let result = self.action(cmd, &d["data"], key);
                if key != 0 {
                    if let Some(v) = self.view.as_ref() {
                        match result {
                            Ok(Some(data)) => v.post(json!({"key":key,"data":data})),
                            Err(error) => v.post(json!({"key":key,"error":error})),
                            Ok(None) => (),
                        }
                    }
                } else if let Err(error) = result {
                    trace(&error);
                }
            }
            "callback" => {
                if let Some(v) = &self.view {
                    v.post(d);
                }
            }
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
                if hwnd == self.panel && self.wanted {
                    self.panel_rendering(active);
                    if active {
                        self.send("maximized", json!(d["kind"] == SIZE_MAXIMIZED));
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

                    2 | 3 => self.resume(Some((
                        "view",
                        json!(if action == 2 { "history" } else { "settings" }),
                    ))),
                    4 => {
                        let _ = self
                            .change_preference("enabled", json!(self.settings["enabled"] != true));
                    }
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
                    self.checkpoint = None;
                    self.serial += 1;
                    self.park_at = None;
                    self.sites.clear();
                    self.agents.clear();
                    for (_, s) in self.requests.drain() {
                        s.store(true, Ordering::Release);
                    }
                } else if !self.wanted && self.view.is_some() {
                    self.park_at = Some(Instant::now() + Duration::from_secs(5));
                }
                self.send("lock", d);
            }
            "agent" => {
                if d["line"].is_null() {
                    self.agents.close(strval(&d, "id"));
                }
                self.send(name, d);
            }
            "http" => {
                if d["bytes"].is_null() && d["status"].is_null() {
                    self.requests.remove(strval(&d, "id"));
                }
                self.send(name, d);
            }

            _ => self.send(name, d),
        }
    }
}
fn timer_period(poll: bool, expiring: bool, upkeep: bool) -> u32 {
    if poll {
        25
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
    assert_eq!(timer_period(false, false, false), 0);
    assert_eq!(timer_period(false, false, true), 900);
    assert_eq!(timer_period(false, true, true), 200);
    assert_eq!(timer_period(true, true, true), 25);
}
#[cfg(feature = "smoke")]
include!("benchmark.rs");
