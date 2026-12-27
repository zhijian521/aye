# Aye

Aye 是基于 Vue、TypeScript 和 Tauri 的 Windows 个人工作台，提供网页搜索、书签、待办清单、习惯打卡、日历和笔记。Windows 桌面版还提供 Agent 对话、工程开发和梦幻助手。

待办、习惯、笔记和书签可离线管理，桌面端登录后默认自动同步账号空间的数据，可按模块关闭，退出登录后仍可编辑当前空间的本机副本。梦幻助手优先读写本机资料，可按需开启账号同步。

## 快速开始

在根目录用 Node.js 22.12+ 运行 `npm ci`。前后端一起开发时可以共用 Node.js 24。按用途选择启动方式。

| 方式 | 命令 | 适合 |
| --- | --- | --- |
| Web 预览 | `npm run dev` | 开发工作台和组件库，无需 Rust 或数据库。 |
| Windows 桌面 | `npm run desktop:dev` | 测试窗口、原生 OCR、捕获和账本写入。另需 Rust MSVC、Visual Studio C++ 构建工具和 WebView2。 |

需要测试登录或同步时，按[本地联调](server/README.md#本地联调)启动接口；也可在「设置 → 通用 → 服务连接」填写自建服务地址。

## 开发入口

[客户端](app/)和[开发工具](.dev/)共用根目录的 npm 命令与锁文件。[服务端](server/)独立安装和部署。文件归属见[目录与依赖](docs/standards/architecture.md#目录与依赖)。

- [文档导航](docs/README.md)按任务查功能、样式、开发规范、计划与发布说明。
- [模块索引](docs/modules/README.md)按页面找代码和测试。运行 `npm run module:info -- agent.composer` 可查看 Agent 输入框的维护入口。
- [Aye 长期开发原则](AGENTS.md#aye-长期开发原则)说明如何控制改动和验证范围。
