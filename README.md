# Aye

基于 **Vue 3 + TypeScript + Rust/Tauri** 的本地桌面工作台。当前提供工作台首页、原版首页、交互组件库和外观设置；尚未接入外部服务，也不保存个人工作数据。Windows 是当前验证和交付的平台，浏览器可用于前端开发和组件预览。

## 快速开始

- JavaScript：Node.js 20.19+（20.x）或 22.12+，使用 npm 和提交的锁文件。
- Windows 桌面：另需 Rust MSVC 工具链、Visual Studio C++ 构建工具和 WebView2 Runtime。

```powershell
npm ci
npm run dev          # Web 预览
npm run check        # 类型检查、依赖边界和组件包测试
```

只开发 Web 或组件库时无须安装 Rust。准备好桌面工具链后，可提前下载 Rust 依赖，再启动原生开发窗口：

```powershell
cargo fetch --locked --manifest-path src-tauri/Cargo.toml
npm run desktop:dev  # 原生桌面；使用 127.0.0.1:1420
```

最左窄栏切换工作台、原版首页、组件库和设置。每个页面都可以从内容面板上方的左侧按钮收起或展开二级侧栏。二级侧栏随一级入口切换；组件库直接显示组件分类，头像和名称只在工作台显示。桌面支持 `Ctrl+1` 回到工作台首页、`Ctrl+2` 打开组件库；顶部留白可拖动窗口，双击可最大化／还原。左侧图标栏和内容壳之间是透明留白，不代表鼠标可点击穿透。设置中的侧栏开关仅在当前会话生效。

## 维护入口

| 需要做什么 | 文档 |
| --- | --- |
| 了解分层、给工作台接入一个新模块 | [架构与模块接入](docs/architecture.md) |
| 了解构建、测试和发布规范 | [开发与发布](docs/development.md) |
| 复用组件、调整设计变量和字体 | [设计系统与字体](docs/design-system.md) |
| 查看变更及旧原型迁移说明 | [变更记录](CHANGELOG.md) |
| 修改代码前查看仓库约定 | [AGENTS.md](AGENTS.md) |

点击最左窄栏的「原版首页」可直接查看用于对照的 Dashboard 布局、指标和交互演示。原版首页保留自己的侧栏，不在工作台二级菜单中；点击最左窄栏的「工作台」即可返回新版。组件示例从最左窄栏的「组件库」直接打开。对照页只使用演示数据，并与正式模块隔离；专用于截图的旧 `?reference` 模式不随工作台运行，可从 Git 基线 `0e4b5ef` 查阅。
