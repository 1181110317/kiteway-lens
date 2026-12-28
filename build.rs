use std::{env, fs, path::PathBuf, process::Command};
fn main() {
    for dir in [
        "native",
        "ui",
        "vendor",
        "kiteway",
        "lens.svg",
        "scripts.cjs",
        "package.json",
        "Cargo.toml",
    ] {
        println!("cargo:rerun-if-changed={dir}");
    }
    for entry in fs::read_dir(".").unwrap().flatten() {
        if entry.file_name().to_string_lossy().ends_with(".cjs") {
            println!("cargo:rerun-if-changed={}", entry.path().display());
        }
    }
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let status = Command::new("node")
        .arg("native/prepare.cjs")
        .arg(&out)
        .status()
        .expect("Install Node.js and run npm ci for the front-end assets.");
    assert!(status.success(), "Failed to prepare desktop resources");
    let rc = out.join("lens.rc");
    fs::write(
        &rc,
        format!(
            "1 ICON \"{}\"\n",
            out.join("lens.ico")
                .display()
                .to_string()
                .replace('\\', "/")
        ),
    )
    .unwrap();
    let gnu = env::var("CARGO_CFG_TARGET_ENV").unwrap() == "gnu";
    let res = out.join(if gnu { "app.o" } else { "app.res" });
    let mut cmd = Command::new(if gnu { "windres" } else { "rc.exe" });
    if gnu {
        cmd.arg("--preprocessor=cpp")
            .arg(&rc)
            .args(["-O", "coff", "-o"])
            .arg(&res);
    } else {
        cmd.arg("/nologo")
            .arg(format!("/fo{}", res.display()))
            .arg(&rc);
    }
    if cmd.status().is_ok_and(|s| s.success()) {
        println!("cargo:rustc-link-arg={}", res.display());
    }
}
