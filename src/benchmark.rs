// Only included in test builds. The driver lives in the host because the
// HTML panel and its JavaScript context must actually exit during this test.
fn step_later(ms: u64, action: &'static str) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(ms));
        emit("benchmark", json!(action));
    });
}
fn bench_phase(name: &str, next: &'static str) {
    trace(&format!("benchmark:{name}"));
    step_later(10500, next);
}
impl App {
    fn test_ready(&mut self) {
        let benchmark = std::env::var_os("LENS_BENCHMARK").is_some();
        let script = if benchmark {
            include_str!("../native/bench.js")
        } else {
            include_str!("../native/smoke.js")
        };
        if let Some(v) = self.view.as_ref() {
            let _ = v
                .view
                .evaluate_script(&format!("window.__instance={};\n{}", self.instance, script));
        }
    }
    fn test_parked(&self) {
        if std::env::var_os("LENS_BENCHMARK").is_some() {
            step_later(
                1800,
                if self.instance == 1 {
                    "tray"
                } else {
                    "restore"
                },
            );
        }
    }
    fn test_step(&mut self, s: &str) -> Value {
        match s {
            "home" => bench_phase("home", "sleep"),
            "sleep" => self.close_panel(),
            "tray" => bench_phase("tray", "enabled"),
            "enabled" => {
                let _ = self.change_preference("enabled", json!(true));
                bench_phase("enabled", "select");
            }
            "select" | "smokeSelect" | "answer" => {
                let text = if s == "answer" {
                    "local-stream-benchmark"
                } else {
                    "Selection"
                };
                self.offer(&json!({"serial":self.serial,"programName":"example.exe","text":text}));
                if s == "select" {
                    step_later(1200, "menu");
                }
                if s == "answer" {
                    self.tool("go:direct");
                }
            }
            "models" => self.tool("models"),
            "switch" => {
                let before = self.current.clone();
                let other = if before == "deepseek" {
                    "gpt"
                } else {
                    "deepseek"
                };
                let rounds = if std::env::var_os("LENS_BENCHMARK").is_some() {
                    10
                } else {
                    1
                };
                let mut samples = Vec::new();
                let mut valid = true;
                for _ in 0..rounds {
                    for id in [other, before.as_str()] {
                        if self.menu_kind.is_empty() {
                            self.tool("models");
                        }
                        valid &= toolbar::visible(self.menu) && self.current != id;
                        let op = format!("use:{id}");
                        let start = Instant::now();
                        self.tool(&op);
                        samples.push(start.elapsed().as_micros());
                        valid &= self.current == id
                            && self.menu_kind.is_empty()
                            && toolbar::visible(self.bar)
                            && !toolbar::visible(self.menu);
                    }
                }
                samples.sort_unstable();
                if !valid || self.current != before {
                    trace("FAIL switch");
                } else {
                    let n = samples.len();
                    trace(&format!(
                        "model switches {n} median_us {} p95_us {}",
                        (samples[n / 2 - 1] + samples[n / 2]) / 2,
                        samples[(n * 95).div_ceil(100) - 1]
                    ));
                    trace("PASS switch");
                }
            }
            "menu" => {
                trace("menu click");
                self.tool("models");
                if std::env::var_os("LENS_BENCHMARK").is_some() {
                    bench_phase("menu", "after");
                }
            }
            "more" => self.tool("more"),
            "done" => self.dismiss(),
            "after" => {
                self.test_step("switch");
                self.tool("more");
                self.dismiss();
                let _ = self.change_preference("enabled", json!(false));
                bench_phase("after", "wake");
            }
            "wake" => {
                let _ = self.change_preference("enabled", json!(true));
                self.test_step("answer");
            }
            "hideStream" => {
                self.close_panel();
                step_later(350, "quick");
            }
            "quick" => {
                trace("quick reopen");
                self.open();
                trace("quick display");
            }
            "restore" => self.open(),
            _ => (),
        }
        let child =
            unsafe { FindWindowExW(self.panel, null_mut(), wide("WRY_WEBVIEW").as_ptr(), null()) };
        let panel_visible = !child.is_null() && toolbar::visible(child) && {
            let r = bounds(child);
            r.right > r.left && r.bottom > r.top
        };
        json!({"bar":toolbar::visible(self.bar),"menu":toolbar::visible(self.menu),"panel":panel_visible,
            "model":self.current,"instance":self.instance,"enabled":self.listening})
    }
}
