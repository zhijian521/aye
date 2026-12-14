# 开发与发布

从[模块索引](modules/README.md)找功能入口。下列命令在仓库根目录执行；应用使用 Node.js 22.12+，账号服务使用 Node.js 24+。同时开发两端可统一用 Node.js 24。

## 本地启动

| 目标 | 操作 | 如何确认 |
| --- | --- | --- |
| Web 工作台 | 首次运行 `npm ci`，再运行 `npm run dev` | 打开 Vite 输出的地址。基础页面不需要 API，浏览器不提供原生写入、窗口捕获等能力。 |
| Windows 桌面 | 安装[桌面工具链](../README.md#快速开始)后运行 `npm run desktop:dev` | Tauri 自动启动 `127.0.0.1:1420` 的 Vite 服务，不要另开一个进程占用该端口。实时识别另需 [OCR 资源](../tools/chat-ocr/README.md)。 |
| 登录与同步 | 另开终端，首次 `npm --prefix server ci`，按[本地联调](../server/README.md#本地联调)配置 `server/.env`；运行 `npm --prefix server run build`，再运行 `npm --prefix server start` | 默认访问 `http://127.0.0.1:3100/api/v1/health`，返回 `status: ready` 表示服务和数据库结构检查通过。修改服务源码后重新构建、重启。 |

开发时清空「设置 → 通用 → 服务连接」中的自定义地址，未配置默认服务地址时走 Vite 的 `/api/v1/` 代理。端口依次取启动环境的 `PORT`、`server/.env` 的 `PORT`、`3100`。改端口后重启代理和服务。`npm run preview` 和安装版不提供开发代理；安装版联调填服务根地址 `http://127.0.0.1:3100`，不带 `/api/v1`。

远程 MySQL 保留 TLS。仅临时开发联调可按服务端指南对该进程设置 `NODE_ENV=development`、`MYSQL_TLS=true` 和 `MYSQL_DEV_SKIP_CERT_VERIFY=true`；不要关闭全局证书验证。日常启动不执行迁移、初始化或重置账号。

## 常用命令

首次跑浏览器用例先执行 `npx playwright install --only-shell chromium`。模块快测、全量回归和手工联调使用不同的服务和产物。

| 目的 | 命令 | 范围 |
| --- | --- | --- |
| 开发单个功能 | `npm run test:module -- calendar todos` | 可传一个或多个[模块 ID](modules/README.md)，加 `--list` 只列用例。开发模式不运行 `@production`。 |
| 验证纯规则 | `npm run test:dates`、`npm run test:notes` | 分别验证日期规则、笔记目录合并，不需启动 Vite 或安装浏览器。 |
| 检查源码 | `npm run check:source` | 应用与测试类型、导入边界、词表、选测映射与模块用例登记。 |
| 验证组件包 | `npm run test:package` | 生成 `dist-lib/`，验证消费端类型和组件行为。`npm run check` 合并源码与组件包检查。 |
| 全量 Web 回归 | `npm run test:workbench` | 构建 `dist-e2e/` 后跑全部 Playwright 用例，包含 `@production`。 |
| 普通构建 | `npm run build:frontend`、`npm run build:lib` | 分别生成 `dist/` 和 `dist-lib/`；`npm run build` 同时构建两者。用 `npm run preview` 预览 `dist/`。 |
| 服务端验证 | `npm --prefix server run check` | 格式、编译和测试；管理 API 快测用 `npm --prefix server run test:admin`。 |

## 质量门禁

提交前先核对选测范围，再执行。选测按路径推断，公共契约或实际调用方超出计划时需补测。

```sh
git diff --check
git diff --cached --check
npm run test:changed -- --dry-run
npm run test:changed
```

- 默认比较 `HEAD` 与工作区，包含暂存、未暂存和未跟踪文件。检查分支上已提交的改动时，用 `npm run test:changed -- --base origin/main` 从共同祖先比较，仍包含本地改动。Git 比较失败或路径未登记时扩大为全量。
- 只改 `AGENTS.md`、`docs/`、根目录或服务端 README 时，选测不运行自动测试。另核对本地链接、标题锚点、示例命令和模块 ID；不要把「没有需要运行的自动化测试」当成链接检查通过。
- 功能内改动通常运行源码检查和相关模块开发用例。`npm run test:changed -- --production` 按同一范围改跑生产用例。`web:full` 自动执行 `npm run check` 和完整生产 Web 回归，不代表同时选中了服务端或 Windows。

| 修改范围 | 自动化之外要确认的内容 |
| --- | --- |
| 页面、交互与主题 | 检查 700 × 600、宽窗、键盘顺序、焦点恢复、减少动态效果和[同页切换](#同页切换避免闪动)。改外壳、导航、公共 UI 或分块时检查懒加载和失败后能否返回首页。 |
| 独立组件包 | 同步[设计系统](design-system.md)、交互示例及[消费端类型](../tests/package-consumer.ts)。构建后用 `npm pack --dry-run` 检查两份字体授权和 400 字重，不带应用构建、原生代码或游戏素材。 |
| API 与存储 | 本地选测显式关闭真实 MySQL 集成。持久化、鉴权和迁移另按[服务端验证](../server/README.md#开发与验证)使用隔离空库，切勿指向日常联调或生产数据库。 |
| Windows 原生与打包 | 自动选测做 Rust 格式、前端构建和 Rust 测试，不生成安装器。另做[正式构建与原生冒烟](#windows-构建与冒烟)。 |

### 功能改动与测试同步

1. 新增功能、行为变更或修复缺陷时，同批新增或更新模块用例。纯规则优先单元测试，接口补契约和权限测试，交互用浏览器回归。纯文档、格式调整或行为不变的重构复用已有检查。
2. 在[选测规则](../scripts/test-scopes.mjs)中登记整份测试文件，混合文件按场景添加 `@模块名`，跨功能场景可有多个标签。依赖生产构建的用例加 `@production`。新增模块或改变依赖时，同步更新路径规则、[规则用例](../tests/test-scopes.test.mjs)和[模块索引](modules/README.md)。
3. 用 `npm run test:module -- notes --list` 等命令确认新用例可被选中，再运行相关模块。`npm run test:scopes` 只保证每个模块至少有开发模式业务用例，不保证某个具体行为已覆盖。交付时按[审查指南](review.md)记录结果与缺口。

### 测试隔离与 CI

[Playwright](../playwright.config.ts) 使用 [Vite](../vite.config.ts) 的 `e2e` 模式。开发测试用 `4180`，生产预览用 `4178`。两者均禁用联调代理和预设服务地址；未模拟的同源 `/api/v1/` 请求返回 `503 e2e_unmocked_request`。登录场景须模拟触发的后台同步，不要靠启动真实 API 消除该错误。

[Verify](../.github/workflows/verify.yml) 对常规 PR 以合并提交的第一父提交为比较点，按[选测执行器](../scripts/test.mjs)安排前端生产用例、Windows 和服务端任务。推送 `main`、标签或手动触发时跑完整检查，服务端使用隔离的 MySQL 容器。CI 不发布产物，也不能替代原生手测。

## 同页切换避免闪动

- 不把条目 ID 用作整页、标题栏、工具栏或滚动容器的 `key`。只重建确需清空状态的内容，例如独立维护撤销历史的笔记编辑器。
- 为可选操作和异步状态预留空间，长标题与路径在各自区域截断。快速操作不展示占位；较慢时在原面板内提示（笔记正文为 150 ms）。旧正文不可继续编辑，过期响应不能覆盖当前选择。
- 必要的过渡只作用于新内容，不动画化布局尺寸或滚动位置。用慢响应、快速来回切换、长短标题和窄窗口复查焦点与滚动位置。

## 界面本地化

- 「设置 → 通用 → 界面语言」默认简体中文，可选 English 或跟随系统。跟随系统按首个受支持的 `zh-*` 或 `en-*` 匹配，无匹配回退中文。偏好只存本机，中文随首屏加载，英文首次选用时加载。
- [功能词表](../src/localization/messages/)中并排维护 `zh-CN.json` 和 `en-US.json`，新模块在两份语言入口同时注册。业务用类型化 `t()`，通用组件通过 props 接收文案。`npm run test:localization` 核对注册、键、插值及跨模块重复键。
- 只格式化显示内容，不翻译用户数据、日期键、存储键、命令或 Vue 列表键。个人清单日期按[日期规则](modules/task-dates.md)处理，梦幻助手排期使用北京时间，保留现有翻译范围与语音行为。原生日期和文件对话框的系统文案由环境决定。
- API 和 IPC 按稳定 `code` 翻译，不猜测中文文本。旧服务仅返回 `error` 时，中文保留原文，英文按操作和 HTTP 状态回退。新增错误码同步维护[客户端映射](../src/features/account/service-errors.ts)和服务端测试。验证方式见[本地化验收](modules/workbench.md#本地化)。

## Windows 构建与冒烟

在 Windows x64 上执行。正式打包前先按 [OCR 资源说明](../tools/chat-ocr/README.md)准备工作进程、模型和许可；这些本机资源不随普通检出提供。

```powershell
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
npm run build:frontend
cargo test --manifest-path src-tauri/Cargo.toml --release --locked
node tools/chat-ocr/check-resources.mjs
npm run desktop:build -- -- --locked
```

- [Tauri 配置](../src-tauri/tauri.conf.json)在打包前再次校验 OCR 文件。默认生成 `src-tauri/target/release/aye.exe` 和同目录 `bundle/nsis/` 安装器。文件被占用时请使用者关闭对应实例，或设置独立 `CARGO_TARGET_DIR`，不强制结束现有应用。
- 验证标题栏拖动、双击、缩放、最小化、最大化、关闭与透明边缘；维护公告应在系统浏览器打开。账号联调用隔离配置，账本、备份、识别与跨页监听见[助手验收](fantasy-assistant.md#验收重点)。

## 发布约定

1. 更新[变更记录](CHANGELOG.md)，核对前端与 Cargo 的清单、锁文件和 Tauri 版本。服务端[独立部署](../server/README.md#宝塔部署与升级)，不随桌面升级。
2. 分发前核对[游戏素材来源](fantasy-assistant.md#代码地图)、OCR 模型与第三方许可、字体授权。不要提交构建产物、真实 `.env` 或用户库。
3. 验证安装、启动、升级与卸载。保留应用标识 `com.zhijian.workbench`；早期 Reagle 标识不自动迁移。重制图标时由 `src/app/brand.svg` 生成 `src-tauri/icons/icon.ico`。
4. 记录版本、提交和安装器 SHA-256；分发组件包时记录包名与版本。提交、打标签、部署和发布分别执行。
