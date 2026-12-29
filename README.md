# Kiteway Lens

**English** · [简体中文](README.zh-CN.md) · [All releases](https://github.com/1181110317/kiteway-lens/releases)

**Rust + WebView2** · Windows x64 · v2.1.0 · [Portable · 565 KiB](https://github.com/1181110317/kiteway-lens/releases/download/v2.1.0/Kiteway-Lens-2.1.0-x64-Portable.exe) · [Setup · 566 KiB](https://github.com/1181110317/kiteway-lens/releases/download/v2.1.0/Kiteway-Lens-2.1.0-x64-Setup.exe)

**A desktop AI assistant for selected text.** Highlight a passage in your browser, PDF reader or editor. Ask a question, follow up, or compare up to three models side by side. You can also summarize notes, extract tasks, rewrite a draft, translate text or create your own actions.

Rust draws the selection toolbar and model menu directly. About five seconds after you close the window to the tray, Lens releases WebView2 if idle. Active replies, open sites and unsaved settings can keep it running. By default, you can reopen the window to finish a draft or continue a chat.

<p align="center">
  <img src="guide/en/home.png" width="49%" alt="Select a service and an action on the home screen">
  <img src="guide/en/reading.png" width="49%" alt="Read an answer and ask a follow-up">
</p>

## Get started

1. Download **Portable** to run without installing, or **Setup** for a Start menu shortcut. Both Windows x64 builds are unsigned and use the system [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/).
2. Open **Settings**, choose a service and set your default model.
3. Enter a question on the home screen or click **Enable selection** and highlight text in another app. The default shortcut is `Ctrl + Shift + Space`.

| Connect | What you can do |
| --- | --- |
| **API models** | Get streaming answers and follow up in Lens. Connect a local service such as Ollama or LM Studio, or a supported cloud API. Choose a model and adjust reasoning effort where available. |
| **Agent** | Ask an installed CLI such as Claude Code, Codex or an ACP agent. Use its default model or select another model it offers. |
| **Web models** | Sign in on the original website inside Lens. Add custom sites, start a new chat or reuse a conversation. Replies and history stay on the website. |

## Preferences and privacy

- Switch between **English** and **简体中文** at the top of Settings. Translation direction is independent of the interface language.
- Right-click a tool to edit its prompt. Reorder tools in **Settings → Actions** to change the first three shortcuts.
- Selection capture and site auto-send start off. Highlighting text alone sends no question. Only enable auto-send on sites that allow it. Requests use your own account and quota.
- History stays in memory until lock or exit by default. You can disable it or enable encrypted local storage under **Privacy & data**.

**Upgrading from 1.x** — The Rust app uses its own Windows profile. Set up connections and sign in again. Your previous profile is left untouched.

The 2.1.0 portable download is **565 KiB**. The [2.0.0 portable download](https://github.com/1181110317/kiteway-lens/releases/tag/v2.0.0) was **553 KiB**. Both sizes exclude the system WebView2 Runtime.

## Build the Rust app on Windows

Use Windows x64, Git, Node.js 24 with npm, and stable Rust. The desktop host is written in Rust. Cargo runs `build.rs` to embed the HTML, CSS, JavaScript and icons. Node.js is only used for development and packaging.

- **MSVC** — Install Visual Studio Build Tools with **Desktop development with C++** and the Windows SDK. Install [Rust](https://rustup.rs/) and open Developer PowerShell for x64.
- **GNU** — If you use the Rust GNU toolchain, add MinGW-w64 tools including `as`, `dlltool`, `windres` and `cpp` to `PATH`. The build script copies `WebView2Loader.dll` beside the program.

```powershell
git clone https://github.com/1181110317/kiteway-lens.git
cd kiteway-lens
npm.cmd ci
npm.cmd run build:rust
& ".\dist\2.1.0\app\Kiteway Lens.exe"
```

`build:rust` runs `cargo build --release --locked` and collects the runtime files in `dist/2.1.0/app/`. Keep this folder together. For development, `npm.cmd start` builds and opens the app.

<details>
<summary>Using Cargo directly, packaging and testing</summary>

After `npm.cmd ci`, use these commands to compile the host with Cargo. The raw executable is in `target/release/`. For GNU, use `build:rust` above to include the loader.

```powershell
cargo build --release --locked
cargo test --release --locked
```

To make the two single-file downloads, install NSIS 3. Put `makensis.exe` on `PATH` or set `$env:MAKENSIS` to its full path.

```powershell
npm.cmd run build
```

Find `*-Portable.exe` and `*-Setup.exe` under `dist/2.1.0/`. For additional checks, run `npm.cmd test` for JavaScript, `npm.cmd run test:native` for a local desktop smoke test, or `npm.cmd run bench:native` for CPU, memory and toolbar timings. Run the last two separately. Both use a fresh profile, simulated selection and a loopback API.

The benchmark totals the app and its WebView2 processes. `PrivateWorkingSetMiB` is private RAM in use. `CPUPercent` is the average share of total CPU over 5.5 seconds per scene. The streaming test sends 300 chunks of text. External websites and local model inference can use additional resources. Toolbar timing starts after text capture. The benchmark also reports median and 95th percentile times for 20 model switches, plus the time to reopen a streaming answer. When WebView2 has been released, a native preview appears while the answer window loads. The benchmark checks window visibility and verifies that drafts, history and conversation context survive a reload.

</details>

[ISC license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
