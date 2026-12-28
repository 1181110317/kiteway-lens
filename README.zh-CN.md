# 拾句 · Kiteway Lens

[English](README.md) · **简体中文** · [下载 Windows x64 版](https://github.com/1181110317/kiteway-lens/releases/latest)

**拾句是一款桌面 AI 划词助手。** 在浏览器、PDF 阅读器或编辑器里选中文字，就能提问、解释、继续追问，或并排比较最多三个模型的回答。还可以总结笔记、提取待办、润色草稿、翻译和自定义操作。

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

## 从源码运行

桌面端采用 Rust、Win32 和系统 WebView2。界面和模型协议处理复用 HTML、CSS 与 JavaScript。Node.js 只在构建和测试时使用。

在 Windows x64 上准备稳定版 Rust、Windows 链接工具、Node.js 24 和 npm。打包还需安装 NSIS 3，将 `makensis.exe` 加入 `PATH` 或设置 `MAKENSIS` 环境变量。

```sh
npm ci
npm start
```

运行 `npm test`、`npm run test:rust` 和 `npm run test:native` 进行单元及桌面测试。运行 `npm run build` 后，安装包和免安装版会生成在 `dist/` 目录。

[ISC 许可证](LICENSE) · [第三方组件声明](THIRD_PARTY_NOTICES.md)
