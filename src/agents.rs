//! The shared JS bridge speaks the providers' JSON line protocols. Rust owns
//! the trusted executable selection, process lifetime, stdio and scratch folders.
use crate::{emit, json, strval, Result, Value};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    os::windows::{io::AsRawHandle, process::CommandExt},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    ptr::null,
    thread,
};
use windows_sys::Win32::{
    Foundation::{CloseHandle, HANDLE},
    System::JobObjects::*,
};

pub fn paths() -> Value {
    let mut dirs: Vec<_> =
        std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).collect();
    if let Some(p) = std::env::var_os("APPDATA") {
        dirs.push(PathBuf::from(p).join("npm"));
    }
    if let Some(p) = std::env::var_os("USERPROFILE") {
        dirs.push(PathBuf::from(p).join(".local/bin"));
    }
    let mut map = json!({});
    for name in ["claude", "codex", "opencode", "gemini", "qwen"] {
        let found = dirs.iter().filter(|d| d.is_absolute()).find_map(|dir| {
            ["exe", "cmd", "bat"]
                .iter()
                .map(|ext| dir.join(format!("{name}.{ext}")))
                .find(|p| p.is_file())
        });
        if let Some(bin) = found {
            map[name] = json!(bin);
        }
    }
    map
}
struct Session {
    child: Child,
    dir: PathBuf,
    job: HANDLE,
}
impl Drop for Session {
    fn drop(&mut self) {
        unsafe {
            CloseHandle(self.job);
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
        // Only remove our own empty working directory.
        let _ = std::fs::remove_dir(&self.dir);
    }
}
#[derive(Default)]
pub struct Agents {
    sessions: HashMap<String, Session>,
    pub chosen: Vec<String>,
}
impl Agents {
    pub fn idle(&self) -> bool {
        self.sessions.is_empty()
    }
    pub fn close(&mut self, id: &str) {
        self.sessions.remove(id);
    }
    pub fn clear(&mut self) {
        self.sessions.clear();
    }
    pub fn write(&mut self, msg: &Value) {
        let id = strval(msg, "id");
        if let Some(session) = self.sessions.get_mut(id) {
            if let Some(stdin) = session.child.stdin.as_mut() {
                if stdin.write_all(strval(msg, "line").as_bytes()).is_err() {
                    emit("agent", json!({"id":id}));
                    self.sessions.remove(id);
                }
            }
        }
    }
    pub fn launch(&mut self, msg: &Value) -> Result<()> {
        let id = strval(msg, "id").to_owned();
        let program = strval(msg, "bin");
        if id.len() != 36
            || self.sessions.len() >= 12
            || self.sessions.contains_key(&id)
            || !Path::new(program).is_absolute()
            || !self.chosen.iter().any(|v| program.eq_ignore_ascii_case(v))
                && !paths().as_object().unwrap().values().any(|p| p == program)
        {
            return Err("Unrecognized agent".into());
        }
        let dir = PathBuf::from(strval(msg, "cwd"));
        let name = dir.file_name().and_then(|s| s.to_str()).unwrap_or("");
        if dir.parent() != Some(std::env::temp_dir().as_path())
            || !name.strip_prefix("kiteway-lens-").is_some_and(|s| {
                s.len() == 36 && s.bytes().all(|b| b == b'-' || b.is_ascii_hexdigit())
            })
        {
            return Err("Invalid agent directory".into());
        }
        let mut command = Command::new(program);
        let args = msg["args"].as_array().ok_or("Invalid agent arguments")?;
        for arg in args {
            let value = arg.as_str().ok_or("Invalid agent arguments")?;
            if value.contains(['\r', '\n', '\0']) || value.len() > 2048 {
                return Err("Invalid argument".into());
            }
            command.arg(value);
        }
        std::fs::create_dir(&dir).map_err(|e| e.to_string())?;
        let child = command
            .current_dir(&dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .creation_flags(0x08000000)
            .spawn()
            .map_err(|e| {
                let _ = std::fs::remove_dir(&dir);
                e.to_string()
            })?;
        let mut session = Session {
            child,
            dir,
            job: unsafe { CreateJobObjectW(null(), null()) },
        };
        unsafe {
            let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if session.job.is_null()
                || SetInformationJobObject(
                    session.job,
                    JobObjectExtendedLimitInformation,
                    &limits as *const _ as _,
                    std::mem::size_of_val(&limits) as _,
                ) == 0
                || AssignProcessToJobObject(session.job, session.child.as_raw_handle()) == 0
            {
                return Err("Agent isolation failed".into());
            }
        }
        let stdout = session.child.stdout.take().ok_or("Missing agent stdout")?;
        self.sessions.insert(id.clone(), session);
        thread::spawn(move || {
            let mut stream = BufReader::new(stdout);
            loop {
                let mut line = String::new();
                match stream.by_ref().take(8388609).read_line(&mut line) {
                    Ok(1..=8388608) => {
                        if line.trim_start().starts_with('{') {
                            emit("agent", json!({"id":id,"line":line.trim_end()}));
                        }
                    }
                    _ => break,
                }
            }
            emit("agent", json!({"id":id}));
        });
        Ok(())
    }
}
