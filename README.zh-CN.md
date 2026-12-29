# 拾句 · Kiteway Lens

[English](README.md) · **简体中文** · [所有版本](https://github.com/1181110317/kiteway-lens/releases)

**Rust + WebView2** · Windows x64 · v2.1.0 · [免安装版 · 565 KiB](https://github.com/1181110317/kiteway-lens/releases/download/v2.1.0/Kiteway-Lens-2.1.0-x64-Portable.exe) · [安装版 · 566 KiB](https://github.com/1181110317/kiteway-lens/releases/download/v2.1.0/Kiteway-Lens-2.1.0-x64-Setup.exe)

**拾句是一款桌面 AI 划词助手。** 在浏览器、PDF 阅读器或编辑器里选中文字，就能提问、解释、继续追问，或并排比较最多三个模型的回答。还可以总结笔记、提取待办、润色草稿、翻译和自定义操作。

划词工具栏和模型菜单由 Rust 原生绘制。主窗口收起到托盘约 5 秒后，空闲时会释放 WebView2。正在生成回答、打开网页或编辑设置时，拾句会保留所需的窗口。默认情况下，再次打开可接着编辑草稿或追问。

<p align="center">
  <img src="guide/zh-CN/home.png" width="49%" alt="拾句首页和划词工具栏">
  <img src="guide/zh-CN/reading.png" width="49%" alt="查看模型回答并继续追问">
</p>

## 快速开始

1. 下载 **Portable** 免安装版，或用 **Setup** 安装并创建开始菜单入口。两个 Windows x64 版本均未签名，使用系统的 [WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。
2. 在**偏好设置**中连接服务，选择常用模型并设为默认。
3. 在首页直接输入问题，或点击**开启自动划词**，到其他应用里选中文字。默认快捷键是 `Ctrl + Shift + 空格`。

| 连接方式 | 可以做什么 |
| --- | --- |
| **API 模型** | 在拾句里实时查看回答、继续追问。支持 Ollama、LM Studio 等本地服务及云端接口，可选择模型，按服务能力调整推理强度。 |
| **Agent** | 向本机的 Claude Code、Codex 或 ACP Agent 提问。可以跟随默认模型，也能切换到工具提供的其他模型。 |
| **网页模型** | 在拾句内登录官网，添加自定义网站，新建会话或继续上次对话。回答和网页历史由官网管理。 |

## 常用设置与隐私

- 在偏好设置顶部切换**简体中文**或 **English**。翻译方向单独设置，默认中文译成英语，外语译成简体中文。
- 右键工具可编辑提示词。在**偏好设置 → 操作与提示词**里调整顺序，前三项会显示在划词工具栏上。
- 自动划词和网页自动发送默认关闭。仅选中文字不会提交问题。只在官网允许时开启自动发送。请求使用你自己的账号和额度。
- 拾句默认将历史保存在内存中，锁屏或退出时清空。也可在**隐私与数据**中关闭历史或开启本机加密保存。

**从 1.x 升级**　Rust 版使用独立的 Windows 数据目录，需要重新配置服务并登录网页。旧版配置保持原样。

2.1.0 免安装版为 **565 KiB**，[2.0.0 免安装版](https://github.com/1181110317/kiteway-lens/releases/tag/v2.0.0) 为 **553 KiB**。均为压缩下载体积，不含系统 WebView2 运行时。

## 在 Windows 上编译 Rust 版

准备 Windows x64、Git、Node.js 24（含 npm）和稳定版 Rust。桌面主程序用 Rust 编写，Cargo 通过 `build.rs` 将 HTML、CSS、JavaScript 和图标嵌入程序。用户运行成品时无需安装 Node.js。

任选一套编译工具链。

- **MSVC**　安装 Visual Studio Build Tools，勾选「使用 C++ 的桌面开发」和 Windows SDK。安装 [Rust](https://rustup.rs/) 后打开 x64 开发者 PowerShell。
- **GNU**　如果使用 Rust GNU 工具链，将 MinGW-w64 的 `as`、`dlltool`、`windres` 和 `cpp` 加入 `PATH`。构建脚本会把 `WebView2Loader.dll` 复制到主程序旁边。

```powershell
git clone https://github.com/1181110317/kiteway-lens.git
cd kiteway-lens
npm.cmd ci
npm.cmd run build:rust
& ".\dist\2.1.0\app\Kiteway Lens.exe"
```

`build:rust` 会执行 `cargo build --release --locked`，并把运行所需文件放在 `dist/2.1.0/app/`。移动时请保留整个目录。开发时用 `npm.cmd start` 即可编译并启动。

<details>
<summary>直接使用 Cargo、打包与测试</summary>

完成 `npm.cmd ci` 后，可以直接用 Cargo 编译主程序。原始产物位于 `target/release/`。使用 GNU 工具链时，建议运行上面的 `build:rust` 一并复制加载组件。

```powershell
cargo build --release --locked
cargo test --release --locked
```

如需生成单文件免安装版和安装版，请安装 NSIS 3，将 `makensis.exe` 加入 `PATH`，或将 `$env:MAKENSIS` 设为它的完整路径，再执行打包命令。

```powershell
npm.cmd run build
```

在 `dist/2.1.0/` 下可以找到 `*-Portable.exe` 和 `*-Setup.exe`。用 `npm.cmd test` 运行 JavaScript 测试，`npm.cmd run test:native` 测试桌面功能，`npm.cmd run bench:native` 测量 CPU、内存和工具栏耗时。后两项使用独立配置、模拟选词和本机测试接口，请依次运行。

性能测试统计拾句和它启动的 WebView2 子进程。`PrivateWorkingSetMiB` 表示实际驻留的私有内存，`CPUPercent` 表示每个场景采样 5.5 秒期间的平均整机 CPU 占比。流式测试连续发送 300 段文字，真实网页和本地模型推理可能产生额外开销。 工具栏计时从取得选中文本开始。测试还会报告 20 次模型切换耗时的中位数和第 95 百分位数，以及正在回答时重新打开窗口的耗时。WebView2 释放后，重新打开回答页会先显示原生加载提示。测试会检查实际窗口是否可见，并验证恢复后的草稿、会话历史和追问上下文。

</details>

[ISC 许可证](LICENSE) · [第三方组件声明](THIRD_PARTY_NOTICES.md)
