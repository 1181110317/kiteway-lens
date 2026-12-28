# Kiteway Lens

**English** · [简体中文](README.zh-CN.md) · [Download for Windows x64](https://github.com/1181110317/kiteway-lens/releases/latest)

**A desktop AI assistant for selected text.** Highlight a passage in your browser, PDF reader or editor. Ask a question, follow up, or compare up to three models side by side. You can also summarize notes, extract tasks, rewrite a draft, translate text or create your own actions.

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

## Build from source

The desktop host uses Rust, Win32 and WebView2. HTML, CSS and JavaScript provide the interface and shared model adapters. Node.js is used at build time.

On Windows x64, install stable Rust with a Windows linker, Node.js 24 and npm. Packaging also needs NSIS 3 on `PATH` or the `MAKENSIS` environment variable.

```sh
npm ci
npm start
```

Run `npm test`, `npm run test:rust` and `npm run test:native` for the unit and desktop tests. Run `npm run build` to create the Windows packages under `dist/`.

[ISC license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
