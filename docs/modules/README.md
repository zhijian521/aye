# 模块索引

在仓库根目录运行 `npm run test:module -- <模块>`。首次安装浏览器使用 `npx playwright install --only-shell chromium`。可一次传多个模块，例如 `npm run test:module -- calendar todos`。加 `--list` 只列出用例。日期和笔记目录逻辑可以直接运行 `npm run test:dates`、`npm run test:notes`。按 Git 改动选测和生产回归见[质量门禁](../development.md#质量门禁)。

| 功能与测试模块 | 代码入口 | 数据与扩大测试范围的条件 |
| --- | --- | --- |
| 个人日历 `calendar` | [日历视图](../../src/features/project-todos/calendar/)；[用例](../../tests/calendar.spec.ts) | 共用待办的本机与云端项目板。改动计划日、截止日或完成语义时，按[日期规则](task-dates.md)补测待办契约和首页今日待办。节假日数据见[开发指南](../development.md#个人日历数据)。 |
| 待办与项目 `todos` | [维护与验收](todos.md) | 改共用日期和完成规则时，加日历和首页今日待办。改命令或云端持久化时，加两端契约验收。 |
| 待办日程 `todo-agenda` | [日程回归](todos.md#日程回归) | 验证今天、未来 7 天、收件箱和搜索。改日程组件时联跑首页今日待办。 |
| 习惯 `habits` | [维护与验收](habits.md) | 改打卡增量或云端校验时，两端用例共用请求样例。改离线合并或迁入时检查同步与账号隔离。 |
| 笔记文档 `notes` | [编辑、同步与验收](../notes.md)；[共享 Markdown](../../src/shared/markdown/) | 改 Markdown 样式或高亮时跑笔记用例。改首页最近笔记所读的数据时，加首页用例。改云端协议时，加笔记服务端用例。 |
| 首页 `home` | [工作台首页](../../src/features/workbench/WorkbenchDashboard.vue)；[用例](../../tests/workbench-home.spec.ts) | 验证首页布局和两项预览。可单跑今日待办 `home-tasks` 或最近笔记 `home-notes`。书签见下一行。 |
| 书签 `bookmarks` | [维护与验收](bookmarks.md) | 改云端增量、账号隔离或图标协议时，加书签服务端检查。 |
| 通用设置 `settings` | [设置与验收](workbench.md#通用设置) | 搜索引擎联测首页，语言选择联测本地化，服务连接联测账号。全局主题偏好走生产回归。 |
| 账号 `account` | [账号与会话](workbench.md#账号)、[凭据与活动监听](../../src/features/account/session.ts) | 登录会话供各同步功能使用。改会话、服务域或 API 操作映射时扩大到同步消费者和服务端。 |
| 管理中心 `admin` | [管理页面、客户端和服务端](workbench.md#管理中心) | 页面和专用词条跑管理中心用例。服务端快测用 `npm --prefix server run test:admin`。管理路由联跑账号和服务端，公共鉴权影响所有在线功能。 |
| 组件库 `components` | [目录、示例与组件包](workbench.md#组件库) | 示例改动按组件库选测。可分发组件的 API 改动加跑组件包与工作台生产回归。 |
| 应用外壳 `shell` | [导航、焦点与窗口](workbench.md#应用外壳) | 本地选测覆盖通用交互。改组合层时加跑生产回归，改原生桥接时加跑 Windows 验证。 |
| Agent `agent` | [Agent 入口](workbench.md#agent) | 预留页独立选测。改一级入口、导航或焦点恢复时联测外壳。 |
| 本地化 `localization` | [词表、语言加载与生产验证](workbench.md#本地化) | 功能词条按模块归属。公共词表、语言加载和共享格式化走生产回归，分页文案联测管理中心和组件库。 |
| 梦幻助手 `fantasy` | [业务代码](../../src/features/fantasy-assistant/)、[助手数据备份命令](../../src-tauri/src/assistant_backup.rs)、[原生窗口捕获](../../src-tauri/src/window_capture.rs)、[OCR 工作进程](../../tools/chat-ocr/README.md)、[维护指南](../fantasy-assistant.md) | 浏览器模式用于功能页面和桥接模拟。改 SQLite、截图、封妖地图规则或 OCR 时在 Windows 补跑原生测试。 |
| 账号服务、原生与打包 | [服务端模块](../../server/src/modules/)、[桌面桥接](../../src/desktop/)、[Tauri](../../src-tauri/) | 按[服务端验证与 API](../../server/README.md#开发与验证)和[原生门禁](../development.md#质量门禁)运行。数据迁移、会话权限与 IPC 协议需要两端验证。 |

新增或修改功能时，按[功能改动与测试同步](../development.md#功能改动与测试同步)更新所属模块用例。新增模块入口或调整依赖时，同步维护本索引和选测规则。
