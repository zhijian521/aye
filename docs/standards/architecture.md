# 架构与模块接入

## 目录与依赖

仓库按交付对象划分。`app/` 是客户端，`server/` 独立安装、测试和部署，`docs/` 存放维护说明、规范与在研计划。开发工具集中在 `.dev/`，GitHub 工作流保留在 `.github/`。根目录只放项目入口、npm 清单与锁文件、Git 和编辑器共用配置。

客户端和开发工具共用根目录的 `package.json` 和 `node_modules/`，所有应用命令从根目录运行。Vite 以 `app/` 为根，浏览器中的 `/src/` 和 `/game/` 路径保持不变。正式构建写入 `app/dist/`，组件包写入 `app/dist-lib/`。隔离测试构建与测试结果分别写入 `.dev/output/e2e/` 和 `.dev/output/tests/<任务>/`。原生生成物由 Cargo 和 Tauri 在 `app/src-tauri/` 下维护。

迁移目录时同时更新脚本、模块注册、选测规则、CI 和文档。对照文件清单、模块归属和测试发现结果，再用干净检出验证安装与构建。真实环境文件、本地模型和用户数据不入库。

从 [main.ts](../../app/src/main.ts) 进入 [App.vue](../../app/src/app/App.vue)，由 [pages.ts](../../app/src/app/pages.ts) 组装导航、功能页面和数据适配器。查具体功能与回归入口见[模块索引](../modules/README.md)。

| 路径 | 职责 |
| --- | --- |
| `app/src/main.ts`、`app/src/app/` | Web 与 WebView 入口；应用外壳、导航、焦点、快捷键和依赖接线。 |
| `app/src/features/` | 业务页面、状态和用例；`components/` 仅放组件库示例，不向业务提供数据。 |
| `app/src/shared/markdown/` | 应用内复用的 Markdown 阅读组件、排版和语法高亮。业务模块可使用它，组件包独立发布。 |
| `app/src/localization/` | 应用语言偏好、词表与格式化入口；可被组合层、业务和桌面 UI 使用，不依赖任何业务或 `app/src/ui`。 |
| `app/src/contracts/` | 客户端与桌面适配器共用的类型、错误类、常量和无副作用的校验规则，如[账号操作](../../app/src/contracts/account-service.ts)和[书签地址校验](../../app/src/contracts/bookmarks.ts)。不访问网络或存储。 |
| `app/src/desktop/`、`app/src-tauri/` | 分别封装 WebView 原生调用，以及 Rust 命令、SQLite、窗口权限和打包。 |
| `app/src/ui/`、`app/src/lib.ts` | 可独立使用的 Vue 组件、主题、图标、类型与组件包入口。 |
| `server/` | 独立安装和部署的 API；客户端经 `/api/v1/` 访问，不直连 MySQL。 |
| `.dev/tests/`、`.dev/playwright/` | 前端、组件包和工程规则的用例与 Playwright 配置。 |
| `.dev/scripts/`、`.dev/hooks/`、`.github/workflows/` | 本机构建与选测、提交钩子和 CI 调度。 |
| `app/public/`、`app/tools/chat-ocr/` | 分别存放随应用分发的静态资源、Windows OCR 工作进程的构建与资源检查工具。 |

### 体量上限

应用会持续增长，超出上限的代码先拆分再扩展，[架构用例](../../.dev/tests/architecture.test.mjs)会拦截：

- 单个功能目录 `app/src/features/<功能>` 不超过 33,000 行。新业务另起功能目录，由 `app/src/app` 组合，不在已有功能内继续堆叠。
- 前端单个 `.vue`、`.ts` 或 `.css` 文件不超过 2,000 行。页面拆成区域组件，状态与规则移到同功能的 `.ts` 文件。
- Rust 单个源文件不超过 1,500 行，测试放在同目录的 `tests.rs` 或 `.dev/tests/` 下。

拆分 Rust 文件时保持对外的路径不变。模块入口保留类型、对外函数和 `#[tauri::command]` 命令，实现按职责分到同目录的子模块，例如[工程任务](../../app/src-tauri/src/agent/projects/work.rs)分为存储、计划和写入校验。子模块里的函数用 `pub(super)` 对模块内部可见，其他模块要用的再由入口以 `pub(crate) use` 转出。原有调用方只写 `history::lookup` 这样的入口路径，不引用子模块。

行数按文件内容统计，包含空行与注释。达到上限约八成时，在下一次改动该文件时顺手拆分，不为此单独发起重构。

前端行数按 [Prettier](../../.prettierrc.json)格式化后的内容计算。四空格缩进和自动换行使行数比手工排版多约五成，字符总量只多约两成，因此前端两项上限由 20,000 和 1,000 调整为上述数值，对应的代码量与调整前相同。

### 导入边界

| 导入方 | 允许引用的其他 `src` 层 |
| --- | --- |
| `app` | `desktop`、`features`、`localization`、`shared`、`ui` |
| `features/<id>` | `contracts`、`localization`、`shared`、`ui`；不得直接导入另一个功能目录 |
| `desktop` | `contracts`、`localization`、`ui` |
| `shared` | `localization`、`ui` |
| `contracts`、`localization`、`ui` | 各自只引用本层，不互相依赖 |

[架构测试](../../.dev/tests/architecture.test.mjs)也检查类型导入、动态导入和再导出。Tauri JS API 仅在 `desktop` 引入，Vue I18n 仅在 `localization` 引入。用 `npm run test:architecture` 单独验证。

### 状态的生命周期

- 页面内的临时状态随页面释放，例如捉鬼识别。跨页服务由组合层创建并注入，例如游戏提醒、定时提醒、项目板和笔记工作区。切换页面不应重复创建监听器或重新打开同一份存储。
- 首页用组合层提供的今日待办与最近笔记，日历和待办共用项目板。跨模块复用数据时传入所需状态和操作，不在展示页复制业务规则或发起第二套同步。
- 新增长时任务时明确谁启动、在哪里停止、切页是否保留、如何丢弃过期结果。切换账号或服务必须重新核对会话，不能把当前本机副本当作在线身份。

## 后端模块化单体

服务以单个 Fastify 进程和 MySQL 库部署。账号、管理、项目待办、书签、习惯、笔记和 Agent 供应商配置分模块维护，共用连接池与鉴权。新增后端业务在 `server/src/modules/<feature>/` 实现，由 `server/src/app.ts` 注册；不导入前端运行时代码，不跨模块调用内部 SQL 或路由。详见[服务端模块边界](../../server/README.md#模块边界)与[部署升级流程](../../server/README.md#宝塔部署与升级)。

## 接入新功能

1. 在 `app/src/features/<id>/` 按实际职责组织页面、状态和规则。只有能独立使用的展示组件才进入 `app/src/ui`。
2. 在 `app/src/app/pages.ts` 的 `createWorkspacePages` 登记稳定 ID、名称、图标和内容。导航、首页快捷入口和桌面快捷键据此生成。首页同步加载，重页面用 `loadPage`；子页明确重进时保留还是重置状态。页面选择仅保存在当前会话，不提供深链接或历史栈。
3. 定义输入、输出和错误契约，再由组合层注入适配器。区分空、加载、失败和原生能力不可用，不用演示数据代替正式存储。Agent 的 Windows 引擎、模型服务和本机对话按此方式接入。[模块入口](../modules/agent.md)
4. 新增原生命令时在 Rust 端验证输入，按命令和窗口最小授权。账号 API 变更同时核对[操作契约](../../app/src/contracts/account-service.ts)、[Web 调用](../../app/src/features/account/account.ts)、[桌面桥接](../../app/src/desktop/account-service.ts)、[Rust 映射](../../app/src-tauri/src/account.rs)和[服务端接口](../../server/README.md#接口约定)，不增加通用网络或文件代理。
5. 登记功能词表、[模块索引](../modules/README.md)和选测映射，按[质量门禁](development.md#质量门禁)验证页面、契约与权限。

新增页面和弹窗时按[主题规范](theme.md#新增功能页面)选择语义变量，复用[设计系统](../design-system.md)中的组件。涉及持久化、同步、备份或 Agent 数据操作时，按[新增模块与功能规范](local-first.md#新增模块与功能)确定数据归属、实施顺序和验收范围。

## 数据归属与权限

**长期原则是「本地完整可用，账号空间默认同步」。** Windows 桌面使用 SQLite。空间权限、离线归档、同步协议、备份恢复和验收见[本机数据与云端同步规范](local-first.md)。下表描述桌面端。Web 预览保留旧数据导出和兼容测试入口。

| 数据 | 本机与云端边界 |
| --- | --- |
| [个人工作区](local-first.md#存储与权限) | 待办与日历、归档、习惯、笔记、书签、闹钟和工作台偏好按空间保存在 SQLite。仅已启用的模块参与同步。 |
| [梦幻助手](../modules/fantasy.md#本机数据与备份) | 角色、经营与账本按工作区分库，快照独立，访客数据需确认后复制。账号空间手动开启增量同步。见[工作区与同步](../modules/fantasy.md#工作区与同步)。 |
| [Agent 供应商](../modules/agent.md#本机与云端配置) | 访客与不同服务、账号分区。配置与加密密钥可手动同步到账号云端，密钥本机用 Windows DPAPI 保护，跨设备用独立同步口令加密。 |
| [Agent 对话与助手](../modules/agent.md#对话与历史) · [工程开发](../modules/agent.md#工程开发) | 会话、附件、项目和回执仅在本机保存。推理输入发往当前供应商。退出登录后不再使用原账号的 Agent 授权。 |
| [账号与配置](../modules/workbench.md#账号) | 资料、注册码、会话、工作台元数据和审计在服务端。Windows 凭据由 DPAPI 绑定服务地址，同源网页使用 HttpOnly Cookie 和配对标识，跨域网页用内存令牌。服务地址与设备偏好留在本机。 |

**退出登录后保留当前工作区的本机读写，停止在线同步。** 恢复补传前核验原服务与账号。切换规则见[退出登录与空间切换](local-first.md#退出登录与空间切换)，恢复点与导出范围见[迁移、备份与恢复](local-first.md#迁移备份与恢复)。

主 WebView 只加载本地应用；维护公告在系统浏览器中打开固定的官网地址。账号请求走专用命令，管理员权限由服务端验证。不要把密钥、令牌或用户数据写进源码、前端构建变量或日志。

### 本机保存与后台同步

本机事务成功后更新界面，常规成功保持静默。失败时保留输入，区分本机写入失败和云端同步失败或冲突。待传与重试规则见[本机保存与归档](local-first.md#本机保存与归档)和[上传与冲突](local-first.md#上传与冲突)。新增业务按[新增模块与功能](local-first.md#新增模块与功能)确定同步范围、授权和删除语义。
