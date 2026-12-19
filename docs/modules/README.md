# 模块索引

模块 ID、功能归属、用例选择器与升级条件集中维护在[模块注册表](../../scripts/module-catalog.mjs)。用 `npm run module:info -- agent.composer` 查询单个模块，或查看自动生成的[模块与验证目录](catalog.md)。在根目录执行 `npm run test:module -- calendar todos` 可联跑多个浏览器模块，加 `--list` 只列用例。按实际改动选测及生产回归见[质量门禁](../development.md#质量门禁)。

## 常用入口

| 当前改动 | 模块快测示例 | 按需阅读 |
| --- | --- | --- |
| 首页输入或今日待办 | `home.composer`、`home-tasks` | [首页](workbench.md#首页) |
| 归档、项目看板、编辑器 | `todos.archive`、`todos.board`、`todos.editor` | [待办](todos.md) · [日期](task-dates.md) |
| 编辑笔记、目录与同步 | `notes.editor`、`notes.tree`、`notes.sync` | [笔记](../notes.md) |
| Agent 模式、输入和开发 | `agent.sidebar`、`agent.composer`、`agent.project` | [Agent 分项入口](agent.md) |
| 角色、账本与闹钟 | `fantasy.characters`、`fantasy.earnings`、`fantasy.alarm` | [梦幻助手分项入口](fantasy.md) |
| 外观、账号与同步 | `settings.appearance`、`account.auth`、`account.sync` | [设置](workbench.md#通用设置) · [账号](workbench.md#账号) |

用 `npm run module:info -- --list` 查全部 ID。开发时用 `test:module` 快测，交付时用 `npm run verify -- --dry-run` 预览实际影响。纯 UI 任务同时检查宽窄窗截图与主题。应用外壳与公共能力见下方索引。

## 个人工作台

维护跨模块存储见[本机数据与云端同步规范](../local-first.md)，新增模块或业务能力见[接入与验收要求](../local-first.md#新增模块与功能)。[空间切换](../../src/shared/workspace.ts)、[桌面桥接](../../src/desktop/workspace.ts)和 [SQLite 存储](../../src-tauri/src/workspace.rs)按空间验证旧数据迁移、断网使用和多设备同步。

| 模块 ID | 维护入口 | 何时扩大验证范围 |
| --- | --- | --- |
| `home` | [首页交互](workbench.md#首页) · [工作台首页](../../src/features/workbench/WorkbenchDashboard.vue) · [统一输入框](../../src/features/workbench/HomeComposer.vue) · [快捷入口](../../src/features/workbench/home.ts) · [首页用例](../../tests/workbench-home.spec.ts) | 本机搜索联测待办、笔记和书签，网页引擎联测设置。桌面对话与工程只带入草稿，联测 [Agent](../../tests/agent.spec.ts) 的会话、目录和账号切换。快捷入口按设备保存，联测导航。 |
| `home-tasks` | [今日待办](../../src/features/project-todos/use-today-tasks.ts) · [首页快录](todos.md#首页快录) | 核对逾期、今日已完成和快速操作；共用规则联测 `todo-agenda`。 |
| `home-notes` | [最近笔记](../../src/features/notes/notes-workspace.ts) | 核对最近笔记和跳转；改目录或同步时联测 `notes`。 |
| `bookmarks` | [书签](bookmarks.md) | 改云端增量、账号隔离或图标协议时，加服务端检查。 |
| `calendar` | [个人日历与日期规则](task-dates.md) · [页面用例](../../tests/calendar.spec.ts) | 日期计算和节假日可先跑 `npm run test:dates`，改共用规则时联测待办与首页。 |
| `todos` | [待办与项目](todos.md) · [已完成归档](todos.md#已完成归档) · [四套设计](../design-references/todo-archive/README.md) | 改完成规则联测日历与首页，改命令或持久化联测服务端。 |
| `todo-agenda` | [待办日程](todos.md#日程回归) | 覆盖今天、未来 7 天、待办和搜索；改共用卡片时联测习惯。 |
| `habits` | [习惯与打卡](habits.md) | 改增量或校验时使用两端共享样例，核对离线合并与迁入。 |
| `notes` | [笔记编辑与同步](../notes.md) · [共享 Markdown](../../src/shared/markdown/) | 合并规则先跑 `npm run test:notes`，目录联测首页，协议联测服务端。 |

## 外壳与其他功能

| 模块 ID | 维护入口 | 何时扩大验证范围 |
| --- | --- | --- |
| `shell` | [导航、焦点与窗口](workbench.md#应用外壳) | 组合层改动跑生产回归，原生桥接另做 Windows 验证。 |
| `settings` | [通用设置](workbench.md#通用设置) · [管理外观](../../src/features/settings/AppearanceDialog.vue) · [设计参考](../design-references/theme/README.md) | 搜索引擎联测首页，语言联测本地化，服务连接联测账号，全局主题跑生产回归。 |
| `account` | [账号与会话](workbench.md#账号) | 改会话、服务域或 API 操作映射时，补测同步消费者、Agent 所有者隔离和服务端。 |
| `admin` | [管理中心](workbench.md#管理中心) | 路由联测账号和服务端，公共鉴权影响所有在线功能。 |
| `components` | [组件库示例](workbench.md#组件库) | 改公开 API 加跑组件包与生产 Web 回归。 |
| `agent` | [Agent 模块维护说明](agent.md) · [产品与技术方案](../agent.md) · [开发计划](../agent-plan.md) | 会话、供应商、工程、权限和 Windows 验收入口见 Agent 文档。子功能可用 `agent.chat`、`agent.composer`、`agent.project`、`agent.provider`、`agent.sidebar` 与 `agent.layout` 单独查询。 |
| `localization` | [本地化](workbench.md#本地化) | 功能词条按模块验收，公共词表、语言加载和共享格式化走生产回归。 |
| `fantasy` | [页面与测试](fantasy.md) · [梦幻助手](../fantasy-assistant.md) · [重构计划](../fantasy-assistant-plan.md) · [跨页提醒](../fantasy-assistant.md#窗口识别与跨页提醒) | 浏览器只验证页面和模拟桥接；SQLite、截图、封妖地图规则或 OCR 另在 Windows 验证。 |

## 其他验证入口

- [角色档案卡片](../../src/features/fantasy-assistant/characters/CharacterProfileCard.vue)和[档案读数](../../src/features/fantasy-assistant/characters/CharacterMetricReading.vue)走 `fantasy.characters`。改紧凑 `Tabs` 时联测组件库示例与组件包。
- 新增或优化页面、增改预设遵循[主题规范](../theme.md)。[全局主题与滚动条](../../src/app/theme.css)走完整前端回归，覆盖对话、角色档案、图表和下拉选单。
- 共享对话输入框用 `shared.chat`，覆盖发送、停止、键盘输入、附件插槽和窄窗布局。[对话输入框](../../src/shared/chat/ChatComposer.vue)
- Agent 侧栏联测 `agent.sidebar` 与 `shell`。见[侧栏与输入](agent.md#侧栏与输入)。
- [服务端模块](../../server/src/modules/)按[服务端验证](../../server/README.md#开发与验证)检查权限和持久化；[桌面桥接](../../src/desktop/)与 [Tauri](../../src-tauri/)按[Windows 门禁](../development.md#windows-构建与冒烟)验证。协议改动补测两端。
- [独立组件包](../design-system.md#vue-组件库)运行 `npm run test:package`。`components` 验证应用内示例，不替代组件包消费端测试。
- 新增入口或调整依赖时，同步更新本索引、选测路径和[规则测试](../../tests/test-scopes.test.mjs)。详见[功能改动与测试同步](../development.md#功能改动与测试同步)。
