//! Small, read-only subset of settings used while the panel is unloaded.
//! Program lists are normalized once by scope.cjs for all renderers.
use crate::{strval, Value};
pub fn browser(settings: &Value, name: &str) -> bool {
    settings["browsers"]
        .as_array()
        .is_some_and(|rows| rows.iter().any(|s| s == name))
}
pub fn allowed(settings: &Value, name: &str) -> bool {
    if settings["enabled"] != true || name.is_empty() {
        return false;
    }
    let Some(names) = settings["scope"]["list"].as_array() else {
        return false;
    };
    let Some(include) = settings["scope"]["include"].as_bool() else {
        return false;
    };
    let key = name
        .strip_suffix(".exe")
        .or_else(|| name.strip_suffix(".app"))
        .unwrap_or(name);
    names.iter().any(|n| n == key) == include
}
pub fn candidate(settings: &Value, d: &Value) -> bool {
    let s = strval(d, "text").trim();
    let len = s.encode_utf16().count();
    len >= settings["minimum"].as_u64().unwrap_or(1).max(1) as usize
        && len <= 24000
        && allowed(settings, strval(d, "programName"))
}
pub fn fallback(settings: &Value, name: &str) -> bool {
    settings["fallback"] == true || settings["browserFallback"] == true && browser(settings, name)
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::json;
    #[test]
    fn match_scope_again_before_offering_text() {
        let mut c = json!({"enabled":true,"minimum":2,"scope":{"include":true,"list":["chrome","word"]},
        "browsers":["chrome.exe"],"browserFallback":true});
        assert!(allowed(&c, "chrome.exe"));
        assert!(!allowed(&c, "chrome-beta.exe"));
        assert!(fallback(&c, "chrome.exe"));
        assert!(!fallback(&c, "word.exe"));
        assert!(!candidate(
            &c,
            &json!({"programName":"word.exe","text":" a "})
        ));
        assert!(candidate(
            &c,
            &json!({"programName":"word.exe","text":"📕"})
        ));
        c["scope"] = json!({"include":false,"list":["keepassxc","bitwarden"]});
        assert!(allowed(&c, "firefox.exe"));
        assert!(!allowed(&c, "bitwarden.exe"));
        c["enabled"] = false.into();
        assert!(!allowed(&c, "firefox.exe"));
        assert!(!allowed(&json!({"enabled":true}), "word.exe"));
    }
}
