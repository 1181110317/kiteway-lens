# Kiteway Lens

**English** · [简体中文](README.zh-CN.md) · [Download for Windows](https://github.com/1181110317/kiteway-lens/releases/latest)

Select text in any supported desktop app to translate it, explain a phrase or ask a question. Keep asking follow-ups in Lens, or compare answers from up to three models side by side.

<p align="center">
  <img src="guide/en/home.png" width="49%" alt="Home screen with a selection toolbar and model picker">
  <img src="guide/en/reading.png" width="49%" alt="An example answer with a comparison table and a follow-up field">
</p>

## Get started

1. Download the **Setup** or **Portable** build for Windows x64. Both are unsigned.
2. Choose a service in **Settings**. Use **Set as default** in the model picker to reuse it.
3. Paste a question on the home screen, or turn on **Enable selection** and highlight text in another app. If the toolbar stays hidden, press `Ctrl + Shift + Space`.

| Service | How it works |
| --- | --- |
| **Web models** | Sign in on the provider’s site inside Lens. Send and follow up there. Each site manages its own chat history. |
| **API models** | Connect Ollama, LM Studio or a compatible cloud endpoint. Pick a model and adjust reasoning effort where supported. |
| **Agent** | Use an installed CLI such as Claude Code or Codex. Keep its default model or select another available model. |

For answers directly in Lens, choose an API or agent. These use your own account and quota. Lens runs independently of Kiteway Studio.

## Make it yours

- **Language** — Click **English** or **简体中文** at the top of Settings. Translation direction is separate. Chinese translates to English by default, other languages to Simplified Chinese.
- **Actions** — Right-click a tool to edit its prompt. Reorder tools in **Settings → Actions**. The first three appear on the toolbar.
- **Privacy** — Selection capture and website auto-send start off. Selecting text alone sends no question. Only enable auto-send where the site allows it. Lens keeps local history in memory until lock or exit by default. Change this under **Privacy & data**.

## Run from source

Use Node.js 24 and npm. Windows builds also use the .NET Framework 4.x compiler and WPF assemblies.

```sh
git clone https://github.com/1181110317/kiteway-lens.git
cd kiteway-lens
npm ci
npm start
```

Run `npm test` for unit tests, `npm run test:ui` for desktop tests, or `npm run build` to package the app in `dist/`.

[ISC license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
