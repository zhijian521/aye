# 模块索引

[文档导航](../README.md) · [完整模块与测试目录](catalog.md) · [验证等级](../standards/development.md#任务类型与验证等级)

按页面打开维护说明。在仓库根目录用 `npm run module:info -- <模块 ID>` 查源码、用例和关联模块。用 `npm run module:info -- --list` 列出全部 ID。

## 工作台与个人数据

| 页面或操作 | 常用模块 ID | 关联检查 |
| --- | --- | --- |
| [首页、F1 快速输入与快捷入口](workbench.md#首页) | `home`、`home.composer`、`home.shortcuts.sync`、`home-tasks`、`home-notes`、`home-notes.display` | 工作台偏好联测账号切换、跨设备排序、搜索和导航，本机搜索覆盖待办、笔记、书签，草稿转交联测 Agent |
| [书签与网站图标](bookmarks.md) | `bookmarks` | 离线缓存、账号隔离和图标接口 |
| [待办清单](todos.md) · [归档](todos.md#已完成归档) · [日程](todos.md#日程回归) | `todos`、`todos.editor`、`todos.board`、`todos.archive`、`todo-agenda` | 日期和完成状态联测日历、首页 |
| [个人日历与日期规则](task-dates.md) | `calendar` | 待办日期、改期与跨日。日期计算可先跑 `npm run test:dates` |
| [工作台闹钟提醒](reminders.md) | `reminders`、`reminders.card`、`fantasy.alarm` | 首页、日历、待办、习惯、活动提醒与跨页通知 |
| [习惯计划与打卡](habits.md) | `habits` | 助手创建、全文阅读、打卡与感想、周统计、离线合并与访客迁入 |
| [笔记与目录](notes.md) | `notes.editor`、`notes.tree`、`notes.sync` | 目录联测首页。合并规则可先跑 `npm run test:notes` |
| [本机存储与同步](../standards/local-first.md) | `core.storage`、`core.sync`、`todos.sync` | 迁移、退出后离线读写、重连补传和备份恢复 |

## Agent 与梦幻助手

| 页面或操作 | 常用模块 ID | 关联检查 |
| --- | --- | --- |
| [Agent 侧栏与输入](agent.md#侧栏与输入) · [历史](agent.md#对话与历史) · [工作台](agent.md#工作台工具) | `agent.sidebar`、`agent.composer`、`agent.chat`、`agent.assistant` | 导航、草稿、附件和会话隔离 |
| [记忆](agent.md#本机记忆) · [技能与本机工具](agent.md#技能与本机工具) | `agent.memory`、`agent.extensions` | 按轮引用、技能目录、本机 MCP、[临时配对](agent.md#让本机客户端读取一次统计)与撤销 |
| [工程开发](agent.md#工程开发) · [引擎](agent.md#引擎与桥接) · [供应商](agent.md#供应商与凭据) | `agent.project`、`agent.permission`、`agent.engine`、`agent.provider` | 目录边界、审批失效、[安装与分发](agent-distribution.md)与站点切换，另查 [Windows 验收](agent.md#windows-专项验证) |
| [自建团队](agent.md#自建团队) | `agent.teams` | 成员模型、派工、审批、返工、并行工作树、[后台与恢复](agent.md#团队后台任务)和本机空间隔离 |
| [梦幻助手分项入口](fantasy.md#页面与验证) · [角色数据](fantasy-character-data.md) | `fantasy.characters`、`fantasy.goals`、`fantasy.earnings` | 档案、分账、计时、备份与恢复 |
| [梦幻助手同步](fantasy.md#工作区与同步) · [备份与恢复](fantasy.md#本机数据与备份) | `fantasy.sync`、`fantasy.backup` | 资料带入、账号切换、冲突处理、计时接管与恢复点 |
| [窗口识别与跨页提醒](fantasy.md#窗口识别与跨页提醒) | `fantasy.alarm`、`fantasy.recognition`、`fantasy.ocr` | 截图、OCR 和语音需另做 Windows 实测 |

## 设置与公共能力

| 维护入口 | 常用模块 ID |
| --- | --- |
| [通用设置](workbench.md#通用设置) · [账号](workbench.md#账号) · [管理中心](workbench.md#管理中心) | `settings.general`、`settings.language`、`settings.zoom`、`settings.pet`、`settings.appearance`、`settings.search`、`account.auth`、`account.sync`、`admin` |
| [外壳与导航](workbench.md#应用外壳) · [本地化](workbench.md#本地化) · [主题](../standards/theme.md) | `shell`、`localization`、`core.theme`、`core.notification` |
| [组件示例](workbench.md#组件库) · [组件包](../design-system.md#组件库验收) · [输入框](../../app/src/shared/chat/ChatComposer.vue) · [Markdown](../../app/src/shared/markdown/) | `components`、`ui.components`、`shared.chat`、`shared.markdown` |
| [服务端](../../server/README.md#开发与验证) · [桌面桥接与原生能力](../standards/development.md#windows-构建与冒烟) | `server.api`、`desktop.tauri` |

## 快速验证

以 Agent 输入框为例，先查归属，再按需运行浏览器用例。系统模块直接用 `verify` 查看范围。查询结果里的「规范」给出该模块优先阅读的章节，「逻辑快测」只运行不使用页面的规则用例。

```sh
npm run module:info -- agent.composer
npm run module:info -- fantasy.goals
npm run test:logic -- fantasy.goals
npm run test:module -- agent.composer --list
npm run test:module -- agent.composer
npm run verify -- --task ui --module agent.composer --dry-run
```

交付时按[质量门禁](../standards/development.md#质量门禁)执行。新入口、依赖或用例按[登记规则](../standards/development.md#功能改动与测试同步)维护[注册表](../../.dev/scripts/module-catalog.mjs)和[选测规则](../../.dev/scripts/test-scopes.mjs)，勿手改自动目录。
