# 拾句 · Kiteway Lens

[English](README.md) · **简体中文** · [下载 Windows 版](https://github.com/1181110317/kiteway-lens/releases/latest)

在浏览器、文档或其他支持的桌面应用里选中文字，就能翻译、解释、总结或提问。可以接着追问，也可以并排对比最多三个模型的回答。

<p align="center">
  <img src="guide/zh-CN/home.png" width="49%" alt="拾句首页和划词工具栏">
  <img src="guide/zh-CN/reading.png" width="49%" alt="包含对比表格和追问输入框的示例回答">
</p>

## 快速开始

1. 下载 Windows x64 安装版（**Setup**）或免安装版（**Portable**）。两个版本均未签名。
2. 在**偏好设置**里选择服务，打开模型选择器，勾选**设为默认**。
3. 在首页输入问题，或点击**开启自动划词**，在其他应用中选中文字。如果工具栏没有弹出，按 `Ctrl + Shift + 空格`。

| 服务 | 使用方式 |
| --- | --- |
| **网页模型** | 在拾句内登录官网，在原网页发送和追问。网站管理自己的会话和历史记录。 |
| **API 模型** | 连接 Ollama、LM Studio 或兼容的云端接口，选择模型。支持的模型还可调整推理强度。 |
| **Agent** | 使用本机的 Claude Code、Codex 等命令行工具，可跟随默认模型或切换可用模型。 |

希望在拾句里直接看答案和追问，可以选择 API 或 Agent。请求使用你自己的账号和额度。拾句可以独立运行，无需启动 Kiteway Studio。

## 常用设置

- **界面语言**　点击偏好设置顶部的 **English** 或 **简体中文**。翻译方向单独设置，默认中文译成英语，英语及其他外语译成简体中文。
- **操作与提示词**　右键工具可以修改提示词。在**偏好设置 → 操作与提示词**里调整顺序，前三项显示在划词工具栏上。
- **隐私与数据**　自动划词和网页自动发送默认关闭。仅选中文字不会提交问题。请只在官网允许时开启自动发送。拾句默认将历史保存在内存中，锁屏或退出时清空，可在**隐私与数据**里调整。

## 从源码运行

使用 Node.js 24 和 npm。Windows 下还需要 .NET Framework 4.x 编译器及 WPF 程序集。

```sh
git clone https://github.com/1181110317/kiteway-lens.git
cd kiteway-lens
npm ci
npm start
```

运行 `npm test` 执行单元测试，`npm run test:ui` 测试桌面交互，`npm run build` 打包到 `dist/` 目录。

[ISC 许可证](LICENSE) · [第三方组件声明](THIRD_PARTY_NOTICES.md)
