# 开发与发布

前端、组件库和桌面命令从仓库根目录执行，先运行 `npm ci`。账号服务独立安装和部署，见[服务端指南](../server/README.md)。具体 Node 和 Windows 工具链要求见[快速开始](../README.md#快速开始)。

## 常用命令

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | Web 开发预览；账号 API 转发到本机服务，桌面能力不会模拟写入。 |
| `npm run desktop:dev` | Windows 原生开发，前端固定使用 `127.0.0.1:1420`。首次可先运行 `cargo fetch --locked --manifest-path src-tauri/Cargo.toml`。 |
| `npm run test:notes` | 只运行[笔记目录合并](notes.md#维护与验收)，无需启动 Vite 或安装浏览器。 |
| `npm run test:dates` | 只运行[日历与待办日期规则](modules/task-dates.md)，无需启动 Vite 或安装浏览器。 |
| `npm run test:module -- calendar` | 用独立的 Vite 开发模式跑指定[模块](modules/README.md)。可传多个模块，`--list` 只列用例。 |
| `npm run test:changed` | 按 Git 改动选择前端、组件包、服务端或 Windows 检查；`--dry-run` 先看选测原因。 |
| `npm run check:source` | 应用和测试类型、模块导入边界、选测规则、模块业务用例登记、中英文键与占位符检查。 |
| `npm run check` | 源码检查、组件包构建与消费端验证。 |
| `npm run test:workbench` | 用生产构建运行完整 Playwright 回归；首次执行 `npx playwright install --only-shell chromium`。 |
| `npm run build:frontend` / `npm run preview` | 构建工作台到 `dist/`，或预览已有的工作台产物。 |
| `npm run build:lib` / `npm pack --dry-run` | 构建 `dist-lib/`，或检查组件包分发清单；`npm run build` 同时构建工作台和组件包。 |
| `npm --prefix server run check` | 服务端格式、类型与测试；先独立运行 `npm --prefix server ci`。数据库集成用例默认跳过。 |
| `npm --prefix server run test:admin` | 只跑管理 API 的权限、筛选和分页用例，使用注入请求和模拟数据库。 |
| `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` | Rust 格式检查。 |
| `cargo test --manifest-path src-tauri/Cargo.toml --release --locked` | Windows 原生单元与存储回归，包括账本升级、备份和账号连接参数。 |
| `npm run desktop:build -- -- --locked` | 使用锁文件构建 Windows 桌面正式版与 NSIS 安装器。 |

EXE 默认在 `src-tauri/target/release/aye.exe`，安装器在同目录的 `bundle/nsis/`。旧 EXE 占用文件时，请用户关闭该实例，或给本次构建指定独立的 `CARGO_TARGET_DIR`，不强制结束现有应用。

## 质量门禁

本地提交前运行 `git diff --check` 和 `git diff --cached --check`，再运行 `npm run test:changed`。它按当前 `HEAD` 与工作区选测，包括暂存及未跟踪文件。验证已提交的分支改动可加 `--base origin/main`，从共同祖先比较。先用 `--dry-run` 查看原因；遇到未登记路径或 Git 比较失败时走全量。仅文档改动检查格式与链接。

功能交付和整体审查使用[代码与交互审查指南](review.md)，并按下表选取验证范围。

| 范围 | 额外检查 |
| --- | --- |
| 功能内页面或交互 | `npm run test:module -- <模块>` 用于开发迭代，提交前通过 `test:changed` 加跑源码检查及相关消费者用例。检查键盘焦点、700 × 600 窄窗和「减少动态效果」。 |
| 公共 UI、导航、主题或生产分块 | 运行源码检查、组件包及生产 Web 回归。重页面保持懒加载；检查失败恢复、窄窗收合和键盘阅读顺序。 |
| 组件包 | 检查 400 字重、离线字体和罕见字回退。用 `npm pack --dry-run` 确认两份字体授权齐全，且不包含工作台构建、原生代码或游戏素材。公共 API 的变更同步更新示例、类型用例和[设计系统](design-system.md)。 |
| Windows 原生或打包 | 检查 Rust 格式、测试与正式构建。原生冒烟覆盖标题栏拖动与双击、缩放、最小化／最大化／关闭、透明边缘；维护公告检查一次点击是否用系统默认浏览器打开官网。账号联调用隔离配置；账本和 OCR 见[验收指南](fantasy-assistant.md#验收重点)。 |
| 服务端与 API | `npm --prefix server run check`；涉及持久化变更时按[服务端验证](../server/README.md#开发与验证)使用隔离的空测试库。 |

浏览器回归使用独立的 Vite `e2e` 模式，生产回归的产物写到 `dist-e2e/`。未模拟的同源 API 请求返回带路径的 `503`，已配置的默认服务地址和联调代理均与测试隔离。测试登录后，按需模拟后台读取的笔记、书签和习惯。依赖生产构建的用例加 `@production` 和所属模块标签。本地模块快测使用开发模式，`npm run test:changed -- --production` 可按改动范围运行生产回归。

[CI](../.github/workflows/verify.yml) 在 PR 摘要中列出相对目标分支的选测计划。功能内改动运行源码检查，并用一次生产构建运行受影响的浏览器用例，包括匹配的 `@production` 用例。待办和笔记的服务端模块改动联跑相关浏览器用例和服务端检查。仅文档改动只记录选测结果。影响公共契约、服务端鉴权、数据库迁移或原生代码的路径按规则扩大范围。选测工具、工作流或未登记的路径改动会触发全量。推送 `main`、推送标签或手动运行 Verify 时，执行完整的前端生产回归、Windows 原生检查和服务端 MySQL 检查。发布另外完成原生手测。

### 功能改动与测试同步

1. 从[模块索引](modules/README.md)定位业务代码和测试入口。新增功能、修改现有行为或修复缺陷时，在同一提交或 PR 中更新既有用例，或为所属模块新增回归用例。用最低能验证变化的测试层级，规则用单元测试，接口用契约或服务端测试，页面交互用浏览器测试。纯文档、格式调整或行为不变的重构复用原有检查，在提交或 PR 说明中记录验证结果。
2. 整份测试文件归属一个模块时，在[选测规则](../scripts/test-scopes.mjs)登记文件名。混合文件按场景添加模块标签，跨模块场景标注涉及的模块。新增模块入口或调整共享依赖、公共契约时，同步更新模块索引和改动路径映射，并在[选测规则用例](../tests/test-scopes.test.mjs)中验证受影响的模块。接口、存储或权限契约变化时，补测实际使用方和服务端或原生实现。
3. 浏览器用例用 `npm run test:module -- <模块> --list` 确认能找到本次改动的开发模式业务用例，再运行模块测试。依赖生产构建的 `@production` 用例用 `npm run test:changed -- --production` 按改动选测，或用 `npm run test:workbench` 跑全量。提交前用 `npm run test:changed -- --dry-run` 核对代码路径会触发预期检查，再按质量门禁执行。

`npm run test:scopes` 会通过 Playwright 在开发模式列出用例，验证每个已登记的浏览器模块都匹配到至少一条可运行的业务用例。公共测试环境用例不计入。CI 通过 `check:source` 执行此检查，具体改动的行为覆盖仍需在审查时逐项核对。

### 模块选测与耗时基线

用 `npm run test:changed -- --dry-run` 核对具体差异的选测范围，再用模块入口做日常迭代。以下是 Windows 本机依赖已安装、各命令顺序运行的一次基线，单位为墙钟秒数。`check:source` 三类改动均执行一次，实测约 22 秒。

| 改动路径 | 交付选测范围 | 本地基线 |
| --- | --- | --- |
| `src/features/settings/SettingsPage.vue` | 设置浏览器用例 | 16.4 秒，13 项 |
| `server/src/modules/admin/routes.ts` | 账号、管理中心和服务端 | 浏览器 20.3 秒，13 项。服务端 7.6 秒，19 项通过，MySQL 集成跳过。 |
| `src/features/project-todos/task-planning.ts` | 日历、习惯、待办、待办日程和首页今日待办 | 日期快测 2.2 秒，6 项。补齐待办日程前的浏览器基线为 82.1 秒，76 项。 |

改日期纯规则时先跑 `npm run test:dates`，改管理路由时先跑 `npm --prefix server run test:admin`。两条快测都能在本机迭代时直接使用。交付前按选测计划补齐页面消费者和服务端验证，真实 MySQL 验证仍由现有 CI 执行。

### 关键交互的回归点

功能验收规则随模块维护，见[模块索引](modules/README.md)。

- **主题**（[用例](../tests/theme.spec.ts)）：切换不重挂载，刷新保持选择，未知主题正确回退；检查窄窗、键盘以及浮层继承。颜色和布局复用[语义变量](design-system.md#主题与布局变量)，不在业务页为主题单独写分支。

## 同页切换避免闪动

- **先排查重挂载和重排。** 同页选项卡、目录或筛选变更时，不要用选中项 ID 作为整页、标题栏、工具栏或滚动容器的组件标识。只给确实需要重置状态的内容绑定标识，例如每篇笔记独立的编辑器撤销历史。
- **固定公共区域。** 为可选操作和异步状态保留位置；长标题、路径在自己的区域截断或滚动。快操作不展示占位；较慢时在原面板内提示（笔记正文使用 150 ms 阈值），不替换外壳、不挤动旁边的区域。不要让旧正文继续可编辑，也不要让过期回执覆盖最新选择。
- **动画不是补丁。** 同页连续操作优先原位更新；若确需过渡，只作用于新内容，不动画化标题、布局尺寸或滚动位置，且遵循「减少动态效果」。回归检查慢响应、快速来回切换、长短标题、窄窗口和键盘焦点。

## 界面本地化

- 「设置 → 通用 → 界面语言」支持简体中文、English 和跟随系统。默认简体中文；跟随系统按 WebView 的首个受支持语言回退匹配（`zh-*`、`en-*`），无匹配仍为简体中文。偏好只在本机保存，语言资源随应用发布，不依赖账号或 API。
- 在 `src/localization/messages/<功能>/` 内并排维护 `zh-CN.json` 和 `en-US.json`：通用文案归 `common`，外壳归 `shell`，其他词条放到各自模块；组件词条再按目录、预览、组合样板拆分。新模块要在两份语言入口同时注册；`npm run test:localization` 会核对加载清单、模块内的中英文键和插值参数，以及模块间重复键。业务使用类型化 `t()`，中文随首屏提供，英文在首次选用时统一加载；页面 ID、命令、存储键及 Vue 的列表键不使用翻译文字。组件库通过 props 接收文案，不依赖 Vue I18n。
- 日期和数字在显示层按当前语言格式化；API、日期键、用户内容和本机数据保持原样。个人清单日期键以 UTC 格式化，避免跨日；梦幻助手排期和闹钟固定使用北京时间。
- 当前覆盖外壳、首页、通用及账号设置、管理后台、待办／项目／习惯、个人日历、笔记（含查找／替换）和 Agent 入口。组件目录、交互示例、图表及组合样板也支持切换。梦幻助手暂停继续本地化，保留已有翻译；游戏活动名、官网内容和实际语音播报不随界面语言切换。原生日期输入与文件对话框的系统控件文案由 WebView／操作系统决定。
- API 或桌面 IPC 的错误按稳定 `code` 本地化，不根据中文文本猜译。旧 API 只有 `error` 时，中文保留原文，英文按 HTTP 状态和操作回退。新增错误码同步更新服务端测试和客户端语言映射。
- 用 `npm run test:module -- localization` 快速验证语言切换，生产回归使用 `npm run test:workbench`。[本地化用例](../tests/localization.spec.ts)覆盖键盘焦点、窄窗、资源加载失败和重载偏好。

## 个人日历数据

- 日历是待办清单的日期视图，与待办共用本机和账号同步实例。投影、改期及今日待办的规则见[日历与待办日期规则](modules/task-dates.md)。
- [日历标签数据](../src/features/project-todos/calendar/calendar-labels.ts) 随前端发布，可离线使用：覆盖年份与来源见数据文件。补充年份时以国务院办公厅年度放假通知和香港天文台公历农历对照表（UTC+8）为准，并更新回归用例；没有数据时不推算「休」「班」或节气。

## 发布约定

1. 更新[变更记录](CHANGELOG.md)；变更版本时核对前端及 Cargo 锁文件、各自的版本清单和 Tauri 配置。服务端独立部署，不跟随桌面版本自动升级。
2. 对外分发 Web 构建或 Windows 安装包前，按[梦幻助手素材说明](fantasy-assistant.md#代码地图)核对实际打包的地图、角色与速记图片及其再分发授权。组件包以 `npm pack --dry-run` 的清单核对组件、文档及字体授权。
3. Windows x64 完整构建后验证安装、启动、升级与卸载。保持应用标识 `com.zhijian.workbench` 不变，避免割裂既有安装和数据；早期 Reagle 使用不同的标识，不自动迁移。若重制 Windows 图标，从 `src/app/brand.svg` 生成，只同步 `icon.ico` 到 `src-tauri/icons/`。
4. 发布时记录版本、对应 Git 提交和安装器 SHA-256 值；若分发组件包，记录包名与版本。不要提交构建产物、真实 `.env` 或用户库。提交、打 tag、部署和发布是不同动作。
