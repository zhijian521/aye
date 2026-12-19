# 模块索引

表中 ID 对应[选测规则](../../scripts/test-scopes.mjs)的 `moduleTests`。在根目录执行 `npm run test:module -- calendar todos` 可联跑多个模块，加 `--list` 只列开发用例。按改动选测及生产回归见[质量门禁](../development.md#质量门禁)。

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
| `agent` | [全局引擎与供应商、对话、助手和开发](workbench.md#agent) · [产品与技术方案](../agent.md) · [开发计划](../agent-plan.md) | 页面联测外壳焦点和账号切换。Windows 验证发现、签名、握手、旧库迁移、多站凭据隔离、会话并发、凭据撤销、逐轮用量、流式中断与重启续聊。[页面](../../tests/agent.spec.ts) · [侧栏快捷键](../../src/features/agent/AgentShortcuts.vue) · [快捷切换模型和推理](../../src/features/agent/ComposerChoices.vue) · [项目输入框](../../src/features/agent/ProjectComposer.vue) · [变更与运行记录](../../src/features/agent/ProjectReview.vue) · [本地会话索引](../../src-tauri/src/agent/projects/work/history.rs) · [对话与工程设置](../../src/features/agent/AgentRouting.vue) · [工程引擎状态](../../src/features/agent/project-engines.ts) · [OpenCode 检测](../../src-tauri/src/agent/opencode.rs) · [工程工具](../../src-tauri/src/agent/projects/work/runner.rs) · [目录队列](../../src-tauri/src/agent/projects/work/queue.rs) · [项目文件匹配](../../src/features/agent/project-files.ts) · [权限判断](../../src-tauri/src/agent/projects/work/permissions.rs) · [对话与助手状态](../../src/features/agent/chat.ts) · [跨引擎历史和换站隔离](../../src-tauri/src/agent/chat/shared.rs) · [会话管理](../../src/features/agent/ChatLibrary.vue) · [共享 Markdown](../../src/shared/markdown/) · [附件](../../src/features/agent/ChatAttachments.vue) · [附件校验](../../src-tauri/src/agent/chat/attachments.rs) · [逐模型配置、迁移和密钥](../../src-tauri/src/agent/provider/tests.rs) · [供应商云端配置](../../src/features/agent/ProviderCloudDialog.vue) · [账号快照接口](../../server/src/modules/agent-providers/routes.ts) · [账号隔离用例](../../server/tests/agent-providers.test.mjs) · [并发与撤销](../../src-tauri/src/agent/chat/tests.rs) · [历史存储](../../src-tauri/src/agent/chat/history.rs) · [引擎与模拟站](../../src-tauri/src/agent/chat/engine/tests.rs) · [工程目录、读取边界与项目服务](../../src-tauri/src/agent/projects/tests.rs) · [任务审批与隔离验证](../../src-tauri/src/agent/projects/work/tests.rs) |
| `localization` | [本地化](workbench.md#本地化) | 功能词条按模块验收，公共词表、语言加载和共享格式化走生产回归。 |
| `fantasy` | [梦幻助手](../fantasy-assistant.md) · [重构计划](../fantasy-assistant-plan.md) · [跨页提醒](../fantasy-assistant.md#窗口识别与跨页提醒) | 浏览器只验证页面和模拟桥接；SQLite、截图、封妖地图规则或 OCR 另在 Windows 验证。 |

## 其他验证入口

- [角色档案卡片](../../src/features/fantasy-assistant/characters/CharacterProfileCard.vue)和[档案读数](../../src/features/fantasy-assistant/characters/CharacterMetricReading.vue)走 `fantasy`。改紧凑 `Tabs` 时联测组件库示例与组件包。
- 新增或优化页面、增改预设遵循[主题规范](../theme.md)。[全局主题与滚动条](../../src/app/theme.css)走完整前端回归，覆盖对话、角色档案、图表和下拉选单。
- 共享对话输入框联测 `agent`，覆盖发送、停止、键盘输入、附件插槽和窄窗布局。[对话输入框](../../src/shared/chat/ChatComposer.vue)
- Agent 侧栏联测 `agent` 与 `shell`，覆盖工作区分段切换、项目树独立折叠、会话选中标记、草稿返回、搜索定位、列表右键菜单、置顶和窄窗键盘操作。[分组图标](../../src/features/agent/workspace-icons.ts) · [分组操作](../../src/features/agent/AgentSectionActions.vue) · [侧栏会话](../../src/features/agent/SessionLinks.vue) · [对话列表](../../src/features/agent/ChatSessionLinks.vue) · [项目列表](../../src/features/agent/ProjectSessionLinks.vue) · [目录状态](../../src/features/agent/project-directory.ts) · [工程会话状态](../../src/features/agent/project-work.ts)
- [服务端模块](../../server/src/modules/)按[服务端验证](../../server/README.md#开发与验证)检查权限和持久化；[桌面桥接](../../src/desktop/)与 [Tauri](../../src-tauri/)按[Windows 门禁](../development.md#windows-构建与冒烟)验证。协议改动补测两端。
- [独立组件包](../design-system.md#vue-组件库)运行 `npm run test:package`。`components` 验证应用内示例，不替代组件包消费端测试。
- 新增入口或调整依赖时，同步更新本索引、选测路径和[规则测试](../../tests/test-scopes.test.mjs)。详见[功能改动与测试同步](../development.md#功能改动与测试同步)。
