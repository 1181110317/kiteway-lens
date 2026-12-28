//! Windows user profile. Never put API keys or remembered links in plaintext on disk.
use crate::{wide, Result, Value};
use std::{
    fs,
    path::Path,
    ptr::{null, null_mut},
};
use windows_sys::Win32::{
    Foundation::LocalFree, Security::Cryptography::*, Storage::FileSystem::*,
};
fn crypt(bytes: &[u8], protect: bool) -> Result<Vec<u8>> {
    if bytes.is_empty() || bytes.len() > 32 * 1024 * 1024 {
        return Err("Invalid profile length".into());
    }
    unsafe {
        let input = CRYPT_INTEGER_BLOB {
            cbData: bytes.len() as _,
            pbData: bytes.as_ptr() as _,
        };
        let mut out = std::mem::zeroed();
        let success = if protect {
            CryptProtectData(
                &input,
                null(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        } else {
            CryptUnprotectData(
                &input,
                null_mut(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        if success == 0 {
            return Err("Cannot open the Windows user profile".into());
        }
        let data = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_owned();
        LocalFree(out.pbData as _);
        Ok(data)
    }
}
pub fn read(dir: &Path) -> Result<Value> {
    let path = dir.join("profile.dat");
    match fs::read(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Value::Null),
        Err(e) => Err(e.to_string()),
        Ok(data) => serde_json::from_slice(&crypt(&data, false)?).map_err(|e| e.to_string()),
    }
}
pub fn save(dir: &Path, data: &Value) -> Result<()> {
    let file = dir.join("profile.dat");
    let temp = dir.join("profile.new");
    let buf = crypt(data.to_string().as_bytes(), true)?;
    fs::write(&temp, buf).map_err(|e| e.to_string())?;
    if unsafe {
        MoveFileExW(
            wide(&temp.to_string_lossy()).as_ptr(),
            wide(&file.to_string_lossy()).as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    } == 0
    {
        return Err("Could not save Lens preferences".into());
    }
    Ok(())
}
#[test]
fn protected_round_trip() {
    let raw = b"sample profile";
    let mut protected = crypt(raw, true).unwrap();
    assert_ne!(protected, raw);
    assert_eq!(crypt(&protected, false).unwrap(), raw);
    protected.truncate(20);
    assert!(crypt(&protected, false).is_err());
}
