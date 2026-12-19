# Aye

Aye 是基于 Vue、TypeScript 和 Tauri 的 Windows 个人工作台，提供网页搜索、书签、待办清单、习惯打卡、日历和笔记。

待办、习惯、笔记和书签可离线管理，登录后支持账号同步。梦幻助手的账本等业务数据只保存在桌面本机。

## 快速开始

在根目录用 Node.js 22.12+ 运行 `npm ci`；前后端一起开发时可以共用 Node.js 24。按用途选择一个启动命令：

| 方式 | 命令 | 适合 |
| --- | --- | --- |
| Web 预览 | `npm run dev` | 开发工作台和组件库，无需 Rust 或数据库。 |
| Windows 桌面 | `npm run desktop:dev` | 测试窗口、原生 OCR、捕获和账本写入；另需 Rust MSVC、Visual Studio C++ 构建工具和 WebView2。 |

需要测试登录或同步时，按[本地联调](server/README.md#本地联调)启动接口；也可在「设置 → 通用 → 服务连接」填写自建服务地址。

## 仓库文档

从[开发导航](docs/README.md)按任务选择规范，或直接看 [Aye 长期开发原则](AGENTS.md#aye-长期开发原则)。

| 要做什么 | 从这里开始 |
| --- | --- |
| 了解目录、模块接入和数据归属 | [架构说明](docs/architecture.md) |
| 维护桌面 SQLite、离线归档、同步与备份 | [本机数据与云端同步规范](docs/local-first.md) |
| 修改某个功能，查找代码和测试入口 | [模块索引](docs/modules/README.md) · `npm run module:info -- <模块 ID>` |
| 检查、构建、验收和发布 | [开发指南](docs/development.md) |
| 审查规范、结构、交互与复用 | [代码与交互审查指南](docs/review.md) |
| 专项审查和后续界面优化 | [界面审查与后续优化指南](docs/ui-review-optimization.md) |
| 开发组件或使用组件包 | [设计系统](docs/design-system.md) · 应用内「组件库」提供交互示例 |
| 新增或优化页面、制作外观主题 | [主题规范](docs/theme.md) |
| 查看笔记编辑、恢复和同步规则 | [笔记文档](docs/notes.md) |
| 维护梦幻助手，确认本机账本和备份范围 | [梦幻助手维护指南](docs/fantasy-assistant.md) |
| 配置 MySQL、部署服务或查阅 API | [服务端指南](server/README.md) |
| 查看贡献约定和版本变更 | [项目约定](AGENTS.md)、[变更记录](docs/CHANGELOG.md) |
