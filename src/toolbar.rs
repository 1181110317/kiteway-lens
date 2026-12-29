//! Non-activating Win32 toolbar and flyouts. Nothing in the paint model
//! contains the selected passage, API credentials or prompt bodies.
use crate::{bounds, emit, json, place, scale, strval, wide, work_area, Value};
use std::{
    cell::RefCell,
    collections::HashMap,
    mem::{size_of, zeroed},
    ptr::{null, null_mut},
};
use windows_sys::Win32::{
    Foundation::*,
    Graphics::Gdi::*,
    UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
};
include!(concat!(env!("OUT_DIR"), "/sprites.rs"));

#[derive(Copy, Clone)]
struct Palette {
    bg: u32,
    ink: u32,
    sub: u32,
    line: u32,
    hover: u32,
    tint: u32,
    accent: u32,
}
fn palette(s: &Value) -> Palette {
    if s["dark"] == true {
        Palette {
            bg: 0x20232d,
            ink: 0xf1f3fa,
            sub: 0xb3bacc,
            line: 0x393e4f,
            hover: 0x303545,
            tint: 0x373456,
            accent: 0xbab2ff,
        }
    } else {
        let (accent, tint) = match strval(s, "theme") {
            "sand" => (0x995024, 0xfcf1e5),
            "mint" => (0x007a60, 0xe2f6ee),
            _ => (0x5044d9, 0xefeeff),
        };
        Palette {
            bg: 0xffffff,
            ink: 0x20283c,
            sub: 0x626e85,
            line: 0xe1e5ee,
            hover: 0xf2f5fa,
            tint,
            accent,
        }
    }
}
fn rgb(n: u32) -> u32 {
    (n & 255) << 16 | (n & 0xff00) | (n >> 16)
}
fn label<'a>(zh: bool, cn: &'a str, en: &'a str) -> &'a str {
    if zh {
        cn
    } else {
        en
    }
}
fn rows<'a>(s: &'a Value, name: &str) -> &'a [Value] {
    s[name].as_array().map(Vec::as_slice).unwrap_or_default()
}
fn logo(p: &Value) -> &str {
    match strval(p, "logo") {
        "" => match strval(p, "kind") {
            "agent" => "bot",
            "api" => "plug-zap",
            _ => "globe",
        },
        l => l,
    }
}
fn action_color(key: &str, p: Palette) -> u32 {
    if p.bg != 0xffffff {
        return p.accent;
    }
    match key {
        "ask" => 0x008169,
        "explain" => 0xad561b,
        "summary" => 0x3065bc,
        "rewrite" => 0x8c4bc4,
        _ => p.accent,
    }
}

#[derive(Default)]
struct Item {
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    op: String,
    title: String,
    detail: String,
    icon: String,
    active: bool,
    tail: String,
    tone: u32,
    header: bool,
    separator: bool,
    divider: bool,
    custom: Option<Vec<u8>>,
}
impl Item {
    fn new(x: i32, y: i32, w: i32, h: i32, op: &str, title: &str, icon: &str) -> Self {
        Self {
            x,
            y,
            w,
            h,
            op: op.into(),
            title: title.into(),
            icon: icon.into(),
            ..Default::default()
        }
    }
    fn provider(mut self, p: &Value) -> Self {
        if let Some(v) = p["bitmap"].as_array().filter(|a| a.len() == 4096) {
            self.custom = Some(v.iter().map(|b| b.as_u64().unwrap_or(0) as u8).collect());
        }
        self
    }
}
struct Layout {
    items: Vec<Item>,
    colors: Palette,
    density: f64,
    w: i32,
    h: i32,
    scroll: i32,
    full: i32,
    hover: Option<usize>,
    pressed: Option<usize>,
    loading: bool,
}
impl Layout {
    fn new(h: HWND, s: &Value) -> Self {
        Self {
            items: Vec::new(),
            colors: palette(s),
            density: scale(h),
            w: 0,
            h: 0,
            full: 0,
            scroll: 0,
            hover: None,
            pressed: None,
            loading: false,
        }
    }
    fn px(&self, x: i32) -> i32 {
        (x as f64 * self.density).round() as i32
    }
    fn hit(&self, x: i32, y: i32) -> Option<usize> {
        let y = y + self.px(self.scroll);
        self.items.iter().position(|i| {
            !i.op.is_empty()
                && x >= self.px(i.x)
                && x < self.px(i.x + i.w)
                && y >= self.px(i.y)
                && y < self.px(i.y + i.h)
        })
    }
    unsafe fn paint(&self, hwnd: HWND) {
        let mut ps: PAINTSTRUCT = zeroed();
        let target = BeginPaint(hwnd, &mut ps);
        let mut r: RECT = zeroed();
        GetClientRect(hwnd, &mut r);
        if !target.is_null() && r.right > 0 && r.bottom > 0 {
            let dc = CreateCompatibleDC(target);
            let bmp = CreateCompatibleBitmap(target, r.right, r.bottom);
            if !dc.is_null() && !bmp.is_null() {
                let old = SelectObject(dc, bmp);
                let c = Canvas::new(dc, self.density);
                let p = self.colors;
                c.fill(0, 0, r.right, r.bottom, p.bg, 0);
                if self.loading {
                    let (x, y) = (r.right / 2, r.bottom / 2);
                    c.icon(
                        &self.items[0].icon,
                        self.items[0].custom.as_deref(),
                        x - self.px(16),
                        y - self.px(35),
                        self.px(32),
                        p.accent,
                    );
                    c.text(
                        &self.items[0].title,
                        0,
                        y + self.px(5),
                        r.right,
                        self.px(28),
                        p.sub,
                        0,
                        true,
                    );
                } else {
                    c.fill(0, 0, r.right, r.bottom, p.line, self.px(20));
                    c.fill(1, 1, r.right - 2, r.bottom - 2, p.bg, self.px(19));
                    for (idx, i) in self.items.iter().enumerate() {
                        let (x, y, w, h) = (
                            self.px(i.x),
                            self.px(i.y - self.scroll),
                            self.px(i.w),
                            self.px(i.h),
                        );
                        if y + h < 0 || y > r.bottom {
                            continue;
                        }
                        let unit = |n| self.px(n);
                        if i.divider {
                            c.fill(x, y, 1, h, p.line, 0);
                            continue;
                        }
                        if i.separator {
                            c.fill(x, y, w, 1, p.line, 0);
                            continue;
                        }
                        if i.header {
                            c.text(&i.title, x + unit(9), y, w - unit(12), h, p.sub, 2, false);
                            continue;
                        }
                        let hot = self.hover == Some(idx);
                        if hot || i.active {
                            c.fill(
                                x,
                                y,
                                w,
                                h,
                                if i.active || self.pressed == Some(idx) {
                                    p.tint
                                } else {
                                    p.hover
                                },
                                unit(14),
                            );
                        }
                        let ink = if i.active { p.accent } else { p.ink };
                        let tone = if i.tone != 0 {
                            i.tone
                        } else if i.active {
                            p.accent
                        } else if i.icon == "openai" {
                            p.ink
                        } else {
                            p.sub
                        };
                        let size = unit(if i.icon == "star" { 15 } else { 17 });
                        let ix = if i.title.is_empty() {
                            x + (w - size) / 2
                        } else {
                            x + unit(9)
                        };
                        c.icon(
                            &i.icon,
                            i.custom.as_deref(),
                            ix,
                            y + (h - size) / 2,
                            size,
                            tone,
                        );
                        if !i.title.is_empty() {
                            let left = ix + size + unit(7);
                            let space = if i.tail.is_empty() { unit(8) } else { unit(24) };
                            let width = (x + w - left - space).max(0);
                            if i.detail.is_empty() {
                                c.text(
                                    &i.title,
                                    left,
                                    y,
                                    width,
                                    h,
                                    ink,
                                    if i.active { 1 } else { 0 },
                                    false,
                                );
                            } else {
                                c.text(&i.title, left, y + unit(2), width, unit(20), ink, 1, false);
                                c.text(
                                    &i.detail,
                                    left,
                                    y + unit(22),
                                    width,
                                    unit(17),
                                    p.sub,
                                    2,
                                    false,
                                );
                            }
                            if !i.tail.is_empty() {
                                c.icon(
                                    &i.tail,
                                    None,
                                    x + w - unit(20),
                                    y + (h - unit(13)) / 2,
                                    unit(13),
                                    if i.tail == "zap" { p.accent } else { ink },
                                );
                            }
                        }
                    }
                    if self.full > self.h {
                        let h = (self.h * self.h / self.full).max(16).min(self.h - 8);
                        let y = 4 + (self.h - h - 8) * self.scroll / (self.full - self.h);
                        c.fill(
                            r.right - self.px(4),
                            self.px(y),
                            self.px(2),
                            self.px(h),
                            p.sub,
                            unit_radius(self.density),
                        );
                    }
                }
                BitBlt(target, 0, 0, r.right, r.bottom, dc, 0, 0, SRCCOPY);
                #[cfg(feature = "smoke")]
                if !self.loading
                    && self.hover.is_none()
                    && std::env::var_os("LENS_BENCHMARK").is_none()
                {
                    capture(dc, bmp, r.right, r.bottom, old);
                }
                drop(c);
                SelectObject(dc, old);
            }
            if !bmp.is_null() {
                DeleteObject(bmp);
            }
            if !dc.is_null() {
                DeleteDC(dc);
            }
        }
        EndPaint(hwnd, &ps);
    }
}
fn unit_radius(d: f64) -> i32 {
    (d * 2.) as i32
}

// A paint-scoped set of GDI objects. Draw into one offscreen bitmap and blit
// once, so changes to the current model don't flash a blank background.
struct Canvas {
    dc: HDC,
    fonts: [HFONT; 3],
    src: HDC,
    bitmap: HBITMAP,
    saved: HGDIOBJ,
    pixels: *mut u8,
}
impl Canvas {
    unsafe fn new(dc: HDC, d: f64) -> Self {
        let family = wide("Microsoft YaHei UI");
        let font = |height: f64, weight| {
            CreateFontW(
                -(height * d).round() as i32,
                0,
                0,
                0,
                weight,
                0,
                0,
                0,
                DEFAULT_CHARSET as u32,
                0,
                0,
                CLEARTYPE_QUALITY as u32,
                0,
                family.as_ptr(),
            )
        };
        let mut bi: BITMAPINFO = zeroed();
        bi.bmiHeader = BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: 32,
            biHeight: -32,
            biPlanes: 1,
            biBitCount: 32,
            ..zeroed()
        };
        let src = CreateCompatibleDC(dc);
        let mut ptr = null_mut();
        let bitmap = CreateDIBSection(dc, &bi, DIB_RGB_COLORS, &mut ptr, null_mut(), 0);
        let saved = SelectObject(src, bitmap);
        SetBkMode(dc, TRANSPARENT as _);
        Self {
            dc,
            fonts: [font(13.5, 400), font(13.5, 600), font(11.5, 400)],
            src,
            bitmap,
            saved,
            pixels: ptr.cast(),
        }
    }
    unsafe fn fill(&self, x: i32, y: i32, w: i32, h: i32, tone: u32, radius: i32) {
        if w <= 0 || h <= 0 {
            return;
        }
        let brush = CreateSolidBrush(rgb(tone));
        if radius == 0 {
            FillRect(
                self.dc,
                &RECT {
                    left: x,
                    top: y,
                    right: x + w,
                    bottom: y + h,
                },
                brush,
            );
        } else {
            let orig = SelectObject(self.dc, brush);
            let pen = SelectObject(self.dc, GetStockObject(NULL_PEN));
            RoundRect(self.dc, x, y, x + w + 1, y + h + 1, radius, radius);
            SelectObject(self.dc, pen);
            SelectObject(self.dc, orig);
        }
        DeleteObject(brush);
    }
    unsafe fn text(
        &self,
        text: &str,
        x: i32,
        y: i32,
        w: i32,
        h: i32,
        color: u32,
        font: usize,
        center: bool,
    ) {
        let mut rect = RECT {
            left: x,
            top: y,
            right: x + w,
            bottom: y + h,
        };
        let orig = SelectObject(self.dc, self.fonts[font]);
        SetTextColor(self.dc, rgb(color));
        let flags = DT_VCENTER
            | DT_SINGLELINE
            | DT_NOPREFIX
            | DT_END_ELLIPSIS
            | if center { DT_CENTER } else { 0 };
        DrawTextW(self.dc, wide(text).as_ptr(), -1, &mut rect, flags);
        SelectObject(self.dc, orig);
    }
    unsafe fn icon(&self, key: &str, custom: Option<&[u8]>, x: i32, y: i32, size: i32, color: u32) {
        if self.pixels.is_null() {
            return;
        }
        let mut src = custom.unwrap_or_else(|| sprite(key));
        if src.is_empty() {
            src = sprite("globe")
        }
        GdiFlush();
        let out = std::slice::from_raw_parts_mut(self.pixels, 4096);
        if src.len() == 4096 {
            out.copy_from_slice(src);
        } else {
            for (p, a) in out.chunks_exact_mut(4).zip(src) {
                for (k, v) in p[..3].iter_mut().enumerate() {
                    *v = (((color >> (k * 8)) & 255) * (*a as u32) / 255) as u8;
                }
                p[3] = *a;
            }
        }
        AlphaBlend(
            self.dc,
            x,
            y,
            size,
            size,
            self.src,
            0,
            0,
            32,
            32,
            BLENDFUNCTION {
                BlendOp: 0,
                BlendFlags: 0,
                SourceConstantAlpha: 255,
                AlphaFormat: 1,
            },
        );
    }
}
impl Drop for Canvas {
    fn drop(&mut self) {
        unsafe {
            SelectObject(self.src, self.saved);
            DeleteObject(self.bitmap);
            DeleteDC(self.src);
            for font in self.fonts {
                DeleteObject(font);
            }
        }
    }
}

thread_local! {static LAYOUTS:RefCell<HashMap<usize,Layout>>=RefCell::new(HashMap::new());}
fn set(h: HWND, v: Layout) {
    LAYOUTS.with(|l| {
        l.borrow_mut().insert(h as usize, v);
    });
}
pub fn forget(h: HWND) {
    LAYOUTS.with(|l| {
        l.borrow_mut().remove(&(h as usize));
    });
}
pub fn loading(h: HWND, s: &Value, action: Option<&Value>) {
    let mut v = Layout::new(h, s);
    let text = label(
        strval(s, "locale") == "zh-CN",
        "正在打开拾句…",
        "Opening Kiteway Lens…",
    );
    let provider = action.and_then(|data| {
        rows(s, "providers")
            .iter()
            .find(|p| p["id"] == data["provider"] && data["compare"] != true)
    });
    if let Some(p) = provider {
        let title = format!(
            "{}  ·  {}",
            strval(p, "name"),
            label(
                s["locale"] == "zh-CN",
                "正在打开对话…",
                "Opening conversation…"
            )
        );
        v.items
            .push(Item::new(0, 0, 0, 0, "", &title, logo(p)).provider(p));
    } else {
        v.items.push(Item::new(0, 0, 0, 0, "", text, "lens"));
    }
    v.loading = true;
    set(h, v);
    unsafe {
        InvalidateRect(h, null(), 0);
        UpdateWindow(h);
    }
}
fn point(l: LPARAM) -> (i32, i32) {
    ((l as i16) as i32, ((l >> 16) as i16) as i32)
}
pub unsafe fn message(h: HWND, m: u32, wp: WPARAM, lp: LPARAM) -> Option<LRESULT> {
    const LEAVE: u32 = 0x02a3;
    if !matches!(
        m,
        WM_PAINT
            | WM_ERASEBKGND
            | WM_MOUSEMOVE
            | LEAVE
            | WM_LBUTTONDOWN
            | WM_LBUTTONUP
            | WM_RBUTTONUP
            | WM_MOUSEWHEEL
            | WM_MOUSEACTIVATE
            | WM_KEYDOWN
            | WM_SETCURSOR
    ) {
        return None;
    }
    LAYOUTS.with(|l| {
        let mut all = l.try_borrow_mut().ok()?;
        let v = all.get_mut(&(h as usize))?;
        match m {
            WM_ERASEBKGND => return Some(1),
            WM_PAINT => v.paint(h),
            _ if v.loading => return None,
            WM_MOUSEACTIVATE => return Some(MA_NOACTIVATE as _),
            WM_SETCURSOR => {
                SetCursor(LoadCursorW(
                    null_mut(),
                    if v.hover.is_some() {
                        IDC_HAND
                    } else {
                        IDC_ARROW
                    },
                ));
                return Some(1);
            }
            WM_MOUSEMOVE | LEAVE | WM_LBUTTONDOWN | WM_LBUTTONUP | WM_RBUTTONUP => {
                let (x, y) = point(lp);
                let next = if m == LEAVE { None } else { v.hit(x, y) };
                if m == WM_MOUSEMOVE {
                    let mut track = TRACKMOUSEEVENT {
                        cbSize: size_of::<TRACKMOUSEEVENT>() as _,
                        dwFlags: TME_LEAVE,
                        hwndTrack: h,
                        dwHoverTime: 0,
                    };
                    TrackMouseEvent(&mut track);
                }
                if m == WM_LBUTTONDOWN {
                    v.pressed = next;
                }
                if m == WM_RBUTTONUP || (m == WM_LBUTTONUP && v.pressed == next) {
                    if let Some(n) = next {
                        let op = &v.items[n].op;
                        if m == WM_LBUTTONUP {
                            emit("tool", json!(op));
                        } else if let Some(action) = op.strip_prefix("go:") {
                            emit("tool", json!(format!("edit:{action}")));
                        }
                    }
                }
                if m == LEAVE || m == WM_LBUTTONUP {
                    v.pressed = None;
                }
                if next != v.hover || m != WM_MOUSEMOVE {
                    v.hover = next;
                    InvalidateRect(h, null(), 0);
                    emit("hover", json!(m != LEAVE));
                }
            }
            WM_MOUSEWHEEL => {
                let delta = ((wp >> 16) as i16) as i32;
                v.scroll = (v.scroll - delta * 84 / 120).clamp(0, (v.full - v.h).max(0));
                v.hover = None;
                InvalidateRect(h, null(), 0);
            }
            WM_KEYDOWN if wp == VK_ESCAPE as usize => emit("tool", json!("dismiss")),
            _ => return None,
        }
        Some(0)
    })
}

fn text_width(h: HWND, s: &str) -> i32 {
    let factor = scale(h);
    unsafe {
        let dc = GetDC(h);
        let font = CreateFontW(
            -(14. * factor).round() as i32,
            0,
            0,
            0,
            550,
            0,
            0,
            0,
            DEFAULT_CHARSET as u32,
            0,
            0,
            CLEARTYPE_QUALITY as u32,
            0,
            wide("Microsoft YaHei UI").as_ptr(),
        );
        let old = SelectObject(dc, font);
        let mut size: SIZE = zeroed();
        let text = wide(s);
        GetTextExtentPoint32W(dc, text.as_ptr(), (text.len() - 1) as _, &mut size);
        SelectObject(dc, old);
        DeleteObject(font);
        ReleaseDC(h, dc);
        (size.cx as f64 / factor).ceil() as i32
    }
}
pub fn draw_bar(h: HWND, at: POINT, s: &Value, current: &str, menu: &str, browser: bool) {
    let mut v = Layout::new(h, s);
    let a = work_area(at);
    let mut x = 5;
    let labels = s["labels"] != false;
    let named = |i: &Value| {
        if labels {
            strval(i, "name").to_owned()
        } else {
            String::new()
        }
    };
    for action in rows(s, "actions").iter().take(3) {
        let name = named(action);
        let id = strval(action, "id");
        let w = if labels {
            44 + text_width(h, &name).min(86)
        } else {
            36
        };
        let mut item = Item::new(
            x,
            5,
            w,
            32,
            &format!("go:{id}"),
            &name,
            strval(action, "icon"),
        );
        item.tone = action_color(id, v.colors);
        v.items.push(item);
        x += w + 1;
    }
    v.items.push(Item {
        divider: true,
        x: x + 4,
        y: 11,
        w: 1,
        h: 20,
        ..Default::default()
    });
    x += 10;
    if let Some(p) = rows(s, "providers").iter().find(|i| i["id"] == current) {
        let mut name = named(p);
        if labels && strval(p, "kind") == "api" {
            name.push_str(" · API");
        }
        if labels && strval(p, "kind") == "agent" && !name.contains("Agent") {
            name.push_str(" · Agent");
        }
        let w = if labels {
            60 + text_width(h, &name).min(148)
        } else {
            40
        };
        let mut item = Item::new(x, 5, w, 32, "models", &name, logo(p)).provider(p);
        item.tail = if menu == "models" {
            "chevron-up"
        } else {
            "chevron-down"
        }
        .into();
        item.active = menu == "models";
        v.items.push(item);
        x += w + 2;
    }
    let mut more = Item::new(x, 5, 32, 32, "more", "", "ellipsis");
    more.active = menu == "more";
    v.items.push(more);
    x += 33;
    v.items.push(Item::new(x, 5, 30, 32, "dismiss", "", "x"));
    v.w = x + 35;
    v.h = 42;
    let w = v.px(v.w).min(a.right - a.left);
    let height = v.px(v.h);
    let gap = v.px(17);
    let x = (at.x - w / 2).clamp(a.left, a.right - w);
    let y = if (browser || at.y + gap + height > a.bottom) && at.y - gap - height >= a.top {
        at.y - gap - height
    } else {
        at.y + gap
    };
    let y = y.clamp(a.top, (a.bottom - height).max(a.top));
    set(h, v);
    place_or_refresh(h, x, y, w, height);
    crate::trace("bar layout");
}
fn place_or_refresh(h: HWND, x: i32, y: i32, w: i32, height: i32) {
    let r = bounds(h);
    if unsafe { IsWindowVisible(h) == 0 }
        || r.left != x
        || r.top != y
        || r.right - x != w
        || r.bottom - y != height
    {
        place(h, x, y, w, height);
    }
    unsafe {
        InvalidateRect(h, null(), 0);
        UpdateWindow(h);
    }
}
fn section(v: &mut Layout, y: &mut i32) {
    *y += 4;
    v.items.push(Item {
        x: 13,
        y: *y,
        w: v.w - 26,
        h: 1,
        separator: true,
        ..Default::default()
    });
    *y += 5;
}
fn more(v: &mut Layout, s: &Value, current: &str, fresh: bool) {
    let zh = strval(s, "locale") == "zh-CN";
    let mut y = 6;
    let reusable = rows(s, "providers").iter().any(|p| {
        p["id"] == current
            && p["kind"] == "web"
            && p["webMode"] != "new"
            && !s["webChats"][current].is_null()
    });
    if reusable {
        let caption = if fresh {
            label(zh, "本次新建会话", "New conversation")
        } else {
            label(zh, "沿用上次会话", "Continue chat")
        };
        let mut item = Item::new(6, y, v.w - 12, 33, "fresh", caption, "arrow-left-right");
        item.active = fresh;
        v.items.push(item);
        y += 34;
        section(v, &mut y);
    }
    for a in rows(s, "actions").iter().skip(3) {
        let id = strval(a, "id");
        let mut item = Item::new(
            6,
            y,
            v.w - 12,
            33,
            &format!("go:{id}"),
            strval(a, "name"),
            strval(a, "icon"),
        );
        item.tone = action_color(id, v.colors);
        v.items.push(item);
        y += 34;
    }
    v.items.push(Item::new(
        6,
        y,
        v.w - 12,
        33,
        "compare",
        label(zh, "多模型对比", "Compare models"),
        "columns-2",
    ));
    y += 34;
    section(v, &mut y);
    v.items.push(Item::new(
        6,
        y,
        v.w - 12,
        33,
        "copy",
        label(zh, "复制原文", "Copy selection"),
        "copy",
    ));
    y += 34;
    v.items.push(Item::new(
        6,
        y,
        v.w - 12,
        33,
        "settings",
        label(zh, "偏好设置", "Settings"),
        "settings-2",
    ));
    v.full = y + 39;
}
fn models(v: &mut Layout, s: &Value, current: &str) {
    let zh = strval(s, "locale") == "zh-CN";
    let options = rows(s, "providers");
    let group = options
        .iter()
        .find(|i| i["id"] == current)
        .map(|p| strval(p, "kind"))
        .unwrap_or("");
    let mut kinds = [
        ("web", label(zh, "网页模型", "Web models")),
        ("api", label(zh, "API 模型", "API models")),
        ("agent", "Agent"),
    ];
    kinds.sort_by_key(|row| row.0 != group);
    let mut y = 6;
    for (key, caption) in kinds {
        let mut items = options
            .iter()
            .filter(|p| p["kind"] == key)
            .collect::<Vec<_>>();
        if items.is_empty() {
            continue;
        }
        if y > 6 {
            section(v, &mut y);
        }
        let mut title = Item::new(6, y, v.w - 12, 25, "", caption, "");
        title.header = true;
        v.items.push(title);
        y += 26;
        items.sort_by_key(|p| p["id"] != current);
        for p in items {
            let id = strval(p, "id");
            let detail = if key == "web" {
                let name = strval(&p["account"], "name");
                if !name.is_empty() {
                    name
                } else if p["account"]["state"] == "signed" {
                    label(zh, "已登录", "Signed in")
                } else {
                    ""
                }
            } else {
                let m = strval(p, "model");
                if m.is_empty() {
                    label(zh, "跟随默认模型", "Default model")
                } else {
                    m
                }
            };
            let h = if detail.is_empty() { 34 } else { 43 };
            let mut item = Item::new(
                6,
                y,
                v.w - 49,
                h,
                &format!("use:{id}"),
                strval(p, "name"),
                logo(p),
            )
            .provider(p);
            item.detail = detail.into();
            item.active = id == current;
            if !strval(p, "effort").is_empty() {
                item.detail.push_str(" · ");
                item.detail.push_str(strval(p, "effort"));
            }
            if item.active {
                item.tail = "check".into()
            } else if p["autoSend"] == true {
                item.tail = "zap".into()
            }
            v.items.push(item);
            let mut star = Item::new(
                v.w - 40,
                y + (h - 30) / 2,
                30,
                30,
                &format!("star:{id}"),
                "",
                "star",
            );
            if s["primary"] == id {
                star.active = true;
                star.tone = v.colors.accent
            }
            v.items.push(star);
            y += h + 1;
        }
    }
    v.full = y + 5;
}
pub fn draw_menu(menu: HWND, bar: HWND, s: &Value, current: &str, kind: &str, fresh: bool) {
    let r = bounds(bar);
    let a = work_area(POINT {
        x: r.left,
        y: r.top,
    });
    let mut v = Layout::new(menu, s);
    let gap = v.px(6);
    let available = (r.top - a.top).max(a.bottom - r.bottom) - 2 * gap;
    v.w = if kind == "models" {
        286
    } else if s["locale"] == "en" {
        219
    } else {
        197
    };
    if kind == "models" {
        models(&mut v, s, current)
    } else {
        more(&mut v, s, current, fresh)
    }
    v.h = v
        .full
        .min(((available as f64 / v.density).floor() as i32).clamp(76, 492));
    let w = v.px(v.w).min(a.right - a.left);
    let height = v.px(v.h);
    let x = (r.right - v.px(if kind == "models" { 66 } else { 33 }) - w).clamp(a.left, a.right - w);
    let y = if r.bottom + gap + height > a.bottom {
        r.top - gap - height
    } else {
        r.bottom + gap
    };
    set(menu, v);
    place_or_refresh(menu, x, y, w, height);
    crate::trace("menu menuSize");
}
pub fn visible(h: HWND) -> bool {
    unsafe { IsWindowVisible(h) != 0 }
}
pub fn hide(h: HWND) {
    forget(h);
    unsafe {
        ShowWindow(h, SW_HIDE);
    }
}
#[cfg(feature = "smoke")]
unsafe fn capture(dc: HDC, bitmap: HBITMAP, w: i32, h: i32, old: HGDIOBJ) {
    if w <= 0 || h <= 0 || w > 2000 || h > 1600 {
        return;
    }
    let name = if h < 100 {
        "bar"
    } else if w >= (h / 2) && w > 260 && w > h - 100 {
        "models"
    } else {
        "actions"
    };
    let mut bi: BITMAPINFO = zeroed();
    bi.bmiHeader = BITMAPINFOHEADER {
        biSize: 40,
        biWidth: w,
        biHeight: h,
        biPlanes: 1,
        biBitCount: 32,
        ..zeroed()
    };
    let mut out = vec![0u8; 54 + (w * h * 4) as usize];
    let len = out.len() as u32;
    out[..2].copy_from_slice(b"BM");
    out[2..6].copy_from_slice(&len.to_le_bytes());
    out[10] = 54;
    out[14] = 40;
    out[18..22].copy_from_slice(&w.to_le_bytes());
    out[22..26].copy_from_slice(&h.to_le_bytes());
    out[26] = 1;
    out[28] = 32;
    SelectObject(dc, old);
    if GetDIBits(
        dc,
        bitmap,
        0,
        h as _,
        out[54..].as_mut_ptr().cast(),
        &mut bi,
        DIB_RGB_COLORS,
    ) > 0
    {
        let _ = std::fs::write(format!("target/{name}-{w}x{h}.bmp"), out);
    }
    SelectObject(dc, bitmap);
}
