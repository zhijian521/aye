# 模块索引

在仓库根目录运行 `npm run test:module -- <模块>`。首次安装浏览器使用 `npx playwright install --only-shell chromium`。可一次传多个模块，例如 `npm run test:module -- calendar todos`。加 `--list` 只列出用例。日期规则可直接运行 `npm run test:dates`，见[日历与待办日期规则](task-dates.md)。按 Git 改动选测和生产回归见[质量门禁](../development.md#质量门禁)。

| 功能与测试模块 | 代码入口 | 数据与扩大测试范围的条件 |
| --- | --- | --- |
| 个人日历 `calendar` | [日历视图](../../src/features/project-todos/calendar/)；[用例](../../tests/calendar.spec.ts) | 共用待办的本机与云端项目板。改动计划日、截止日或完成语义时，按[日期规则](task-dates.md)补测待办契约和首页今日待办。节假日数据见[开发指南](../development.md#个人日历数据)。 |
| 待办与项目 `todos` | [待办功能](../../src/features/project-todos/)；[页面用例](../../tests/project-todos.spec.ts)、[命令契约](../../tests/project-todo-contract.spec.ts) | 改[共用日期和完成规则](task-dates.md)时，加日历和首页。改账号归属、命令或持久化时，检查[待办服务接口](../../server/README.md#待办清单)。 |
| 习惯 `habits` | [习惯功能](../../src/features/project-todos/habits/)；[用例](../../tests/habits.spec.ts) | 本机缓存按服务和账号隔离。改打卡增量、离线合并或首次迁入时，加[习惯接口](../../server/README.md#习惯)与同步回归。 |
| 笔记文档 `notes` | [笔记功能](../../src/features/notes/)；[用例](../../tests/notes.spec.ts) | 利用 IndexedDB 存放目录、正文与草稿。改最近笔记所读的数据时，加首页用例；改云端协议时，加笔记服务端用例。行为与限制见[笔记文档](../notes.md)。 |
| 首页 `home` | [工作台首页](../../src/features/workbench/WorkbenchDashboard.vue)；[用例](../../tests/workbench-home.spec.ts) | 工作台组合层提供今日待办、最近笔记和书签。改动相应组件或数据时，加该功能回归。 |
| 书签 `bookmarks` | [书签列表](../../src/features/workbench/BookmarkList.vue)、[同步与缓存](../../src/features/workbench/use-bookmarks.ts)；首页用例的 `@bookmarks` | 导入、编辑、排序和图标展示在本功能内。改云端增量、账号隔离或图标获取协议时，加[书签服务端检查](../../server/README.md#首页书签)。 |
| 账号与通用设置 `account`、`settings` | [账号](../../src/features/account/)、[设置](../../src/features/settings/)；[账号用例](../../tests/account.spec.ts)、[主题用例](../../tests/theme.spec.ts) | 登录会话和服务连接供各同步功能使用。改身份边界、切换服务或公共主题时，扩展到账户同步、多个页面与原生接线。 |
| 组件库与应用外壳 `components`、`shell` | [组件源码](../../src/ui/)、[演示](../../src/features/components/)、[应用外壳](../../src/app/)；[工作台用例](../../tests/workbench.spec.ts) | 共用导航、焦点与公共控件用例。改组件公共接口时执行组件包验证；改导航或全局主题时执行生产 Web 回归。设计与组件 API 见[设计系统](../design-system.md)。 |
| 本地化 `localization` | [字典](../../src/localization/messages/)；[浏览器用例](../../tests/localization.spec.ts)、[词条约束](../../tests/localization.test.mjs) | 功能词条按模块归属；通用格式或语言加载改动需要覆盖其它功能，分块和桌面 CSP 在生产回归验证。 |
| 梦幻助手 `fantasy` | [业务代码](../../src/features/fantasy-assistant/)；[维护指南](../fantasy-assistant.md) | 浏览器模式用于功能页面和桥接模拟；改 SQLite、截图或 OCR 时在 Windows 补跑原生测试。 |
| 账号服务、原生与打包 | [服务端模块](../../server/src/modules/)、[桌面桥接](../../src/desktop/)、[Tauri](../../src-tauri/) | 按[服务端验证与 API](../../server/README.md#开发与验证)和[原生门禁](../development.md#质量门禁)运行。数据迁移、会话权限与 IPC 协议需要两端验证。 |

整份测试文件属于一个模块时，在[选测规则](../../scripts/test-scopes.mjs)登记文件名。一个文件有多个业务场景时，给单个用例加模块标签；跨模块场景可加多个标签。改动公共契约、增加代码入口或调整依赖时，同时更新这张表和选测规则。
