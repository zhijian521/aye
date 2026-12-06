# Aye

Aye 是基于 Vue、TypeScript 和 Tauri 的 Windows 桌面工作台。工作台和梦幻助手的本机功能不要求登录。代办清单未登录时保存在当前客户端，登录后会同步同一份清单。两边都有不同修改时，在「设置 → 清单同步」比较并选择使用哪一份。独立账号服务可选，用于注册码注册、登录、个人资料、清单同步和管理。组件库可单独构建，Agent 目前是占位页。账号服务未实现梦幻账本或 Agent 数据同步。

## 快速开始

前端使用 Node.js `20.19+`（20.x）或 `22.12+`；桌面开发另需 Rust MSVC、Visual Studio C++ 构建工具和 WebView2。只开发网页或组件库不需要 Rust。

```powershell
npm ci
npm run dev          # Web 预览；不要求数据库
npm run desktop:dev  # 可选：启动 Windows 原生窗口
```

网页可开发和预览工作台、组件库及账号界面，不提供梦幻账本写入、原生 OCR 或窗口捕获。需要联调账号时，按[服务端指南](server/README.md)启动本地服务，或在「设置 → 通用 → 服务连接」填写自己的 HTTPS 根地址，测试后保存。

## 开发入口

| 要做什么 | 从这里开始 |
| --- | --- |
| 查看模块及数据边界、接入新页面 | [架构与模块接入](docs/architecture.md) |
| 运行检查、构建、桌面验收和发布 | [开发与发布](docs/development.md) |
| 开发组件或调整主题 | [设计系统与字体](docs/design-system.md)；应用内「组件库」有交互示例 |
| 修改梦幻助手、确认账本和备份范围 | [梦幻助手维护指南](docs/fantasy-assistant.md) |
| 配置 MySQL、初始化管理员、部署服务或改 API | [账号服务](server/README.md) |
| 了解仓库约定和历史版本 | [AGENTS.md](AGENTS.md)、[变更记录](CHANGELOG.md) |
