# 开发与发布

前端、组件库和桌面命令从仓库根目录执行，先运行 `npm ci`。账号服务独立安装和部署，见[服务端指南](../server/README.md)。具体 Node 和 Windows 工具链要求见[快速开始](../README.md#快速开始)。

## 常用命令

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | Web 开发预览；账号 API 转发到本机服务，桌面能力不会模拟写入。 |
| `npm run desktop:dev` | Windows 原生开发，前端固定使用 `127.0.0.1:1420`。首次可先运行 `cargo fetch --locked --manifest-path src-tauri/Cargo.toml`。 |
| `npm run check` | 应用与 Playwright 用例类型检查、导入边界、组件包构建、消费端类型与运行测试。 |
| `npm run test:workbench` | 构建并用 Playwright 测试生产 Web 预览；首次执行 `npx playwright install --only-shell chromium`。 |
| `npm run build:frontend` / `npm run preview` | 构建工作台到 `dist/`，或预览已有的工作台产物。 |
| `npm run build:lib` / `npm pack --dry-run` | 构建 `dist-lib/`，或检查组件包分发清单；`npm run build` 同时构建工作台和组件包。 |
| `npm --prefix server run check` | 服务端格式、类型与测试；先独立运行 `npm --prefix server ci`。数据库集成用例默认跳过。 |
| `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` | Rust 格式检查。 |
| `cargo test --manifest-path src-tauri/Cargo.toml --release --locked` | Windows 原生单元与存储回归，包括账本升级、备份和账号连接参数。 |
| `npm run desktop:build -- -- --locked` | 使用锁文件构建 Windows 桌面正式版与 NSIS 安装器。 |

EXE 默认在 `src-tauri/target/release/aye.exe`，安装器在同目录的 `bundle/nsis/`。旧 EXE 占用文件时，请用户关闭该实例，或给本次构建指定独立的 `CARGO_TARGET_DIR`，不强制结束现有应用。

## 质量门禁

- **提交前**：运行 `npm run check`、`npm run build:frontend`、`git diff --check`。桌面边界或打包有变化时，另外检查 Rust 格式、构建桌面正式版并完成 Windows 原生冒烟。涉及服务端时运行 `npm --prefix server run check`，MySQL 集成使用独立空测试库。
- **工作台与 UI**：改动导航、组件或页面交互时跑 `npm run test:workbench`，检查入口、选中状态、搜索、焦点、键盘、700×600 窄窗和减少动态效果。生产首屏不应加载组件示例、Agent 或账本页面的分块；打开后验证加载中和失败时仍可回首页。
- **同级视图布局稳定性**：切换 Tabs 或同级视图时，公共标题、搜索框及标签栏不因某个视图独有的按钮或计数而改变位置、宽度或换行。将局部操作放在该视图的面板内，或为共享工具栏的条件操作保留可自适应的固定布局空间；不可见的操作不能响应点击、进入键盘焦点顺序或暴露给辅助技术。添加或修改这类操作时，在常规窗口与 700×600 窄窗下切换视图，回归检查共享区域的边界尺寸、位置和键盘焦点。
- **待办快录与焦点**：页面级新增操作共用标题右侧的固定入口，切换分段只更换文字和动作；搜索时隐藏而不改变布局。关闭快录弹窗后焦点回到入口。草稿按视图或项目独立保存于待办页面，切换分段或搜索不清空，切换账号会话时清空。项目快录用同一标题重试时沿用请求 ID；删除后撤销时，优先聚焦恢复的任务，不适用时回到搜索框或当前分段。
- **响应式卡片网格**：按内容容器的可用宽度换列，不用窗口宽度硬编码列数。检查同一窗口展开／收起侧栏时卡片自然重排，窄窗不出现横向溢出，阅读与键盘顺序不变。
- **桌面冒烟**：检查透明外圈、标题栏拖动、双击、最小化、最大化／还原与关闭；还原状态拖动四边及四角可缩放，窗口最小为 700 × 600 逻辑像素。涉及权限时确认 Web 不暴露原生操作，远程公告弹窗不拥有主窗权限；检查公告位置、滚动、Esc 和焦点还原。涉及账号时用独立 WebView 配置及测试服务验证测试连接、登录退出、切服务重新登录和本机功能仍可用。账本与 OCR 验收见[梦幻助手维护指南](fantasy-assistant.md#验收重点)。
- **组件包**：验证离线字体、罕见字回退、400 字重及两份 OFL 授权；用 `npm pack --dry-run` 确认没有打包工作台构建、Tauri 代码、服务端或游戏资源。

CI 的三项验证分别是前端／组件包与 Chromium 回归（同时查 Rust 格式）、Windows Rust 测试、服务端与隔离 MySQL。CI 不发布产物，也不替代原生手测。配置见 [verify.yml](../.github/workflows/verify.yml)。

## 发布约定

1. 更新 `CHANGELOG.md`；变更版本时核对前端及 Cargo 锁文件、各自的版本清单和 Tauri 配置。服务端独立部署，不跟随桌面版本自动升级。
2. 对外分发 Web 构建或 Windows 安装包前，按[梦幻助手素材说明](fantasy-assistant.md#代码地图)核对实际打包的地图、角色与速记图片及其再分发授权。组件包以 `npm pack --dry-run` 的清单核对组件、文档及字体授权。
3. Windows x64 完整构建后验证安装、启动、升级与卸载。保持应用标识 `com.zhijian.workbench` 不变，避免割裂既有安装和数据；早期 Reagle 使用不同的标识，不自动迁移。若重制 Windows 图标，从 `src/app/brand.svg` 生成，只同步 `icon.ico` 到 `src-tauri/icons/`。
4. 发布时记录版本、对应 Git 提交和安装器 SHA-256 值；若分发组件包，记录包名与版本。不要提交构建产物、真实 `.env` 或用户库。提交、打 tag、部署和发布是不同动作。
