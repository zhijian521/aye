# 模块与验证目录

由[注册表](../../.dev/scripts/module-catalog.mjs)生成。更新后运行 `npm run module:catalog:write`。返回[模块索引](README.md)。

快测按整份文件或完整标签匹配。下列条目列出可用选择器，父模块也包含点号子项。系统模块使用 `verify`。实际文件还会应用[跨模块规则](../../.dev/scripts/test-scopes.mjs)。

## reminders.card · 闹钟卡片

- [docs/modules/reminders.md](reminders.md)
- 入口 · [app/src/features/reminders/ReminderCard.vue](../../app/src/features/reminders/ReminderCard.vue)
- 快测 · `@reminders.card`
- 指定模块验证 · `web:reminders.card`
- 检查分类、开关焦点、长标题、明暗主题和关联操作。

## reminders · 工作台闹钟提醒

- [docs/modules/reminders.md](reminders.md)
- 入口 · [app/src/features/reminders/](../../app/src/features/reminders) · [app/src/shared/reminders.ts](../../app/src/shared/reminders.ts) · [app/src/shared/ReminderField.vue](../../app/src/shared/ReminderField.vue) · [app/src/shared/ReminderTime.vue](../../app/src/shared/ReminderTime.vue) · [app/src/contracts/reminders.ts](../../app/src/contracts/reminders.ts) · [app/src/app/reminder-sources.ts](../../app/src/app/reminder-sources.ts) · [app/src/app/reminder-notices.ts](../../app/src/app/reminder-notices.ts) · [app/src/desktop/reminders.ts](../../app/src/desktop/reminders.ts) · [app/src-tauri/src/notification.rs](../../app/src-tauri/src/notification.rs) · [server/src/modules/reminders/](../../server/src/modules/reminders)
- 快测 · [.dev/tests/reminders.spec.ts](../../.dev/tests/reminders.spec.ts) · [.dev/tests/reminder-schedule.spec.ts](../../.dev/tests/reminder-schedule.spec.ts) · `@reminders`
- 逻辑快测 · `npm run test:logic -- reminders`（只运行 `@logic` 用例，不启动浏览器）
- 指定模块验证 · `web:reminders`、`web:fantasy.alarm`、`web:home-tasks`、`web:calendar`、`web:habits`、`web:todos.editor`、`web:settings.pet`、`web:account.sync`、`logic:reminders`
- 关联模块 · home-tasks、calendar、todos.editor、habits、fantasy.alarm、settings.pet、account.sync
- 联测本机时间、改期与完成、习惯达标、活动提醒归属、跨页通知和按账号同步。

## home · 首页

- [docs/modules/workbench.md#首页](workbench.md#首页)
- 入口 · [app/src/features/workbench/](../../app/src/features/workbench) · [app/src/features/workbench/dashboard-list.css](../../app/src/features/workbench/dashboard-list.css)
- 快测 · [.dev/tests/workbench-home.spec.ts](../../.dev/tests/workbench-home.spec.ts) · `@home`
- 指定模块验证 · `web:home`、`web:home-tasks`、`web:home-notes`、`web:bookmarks`、`web:shell`
- 关联模块 · home-tasks、home-notes、bookmarks、shell
- 检查简洁和详细模式切换、草稿保留与卡片布局，联测各分区与导航。

## home.composer · 首页与 F1 快速输入

- [docs/modules/workbench.md#首页](workbench.md#首页)
- 入口 · [app/src/features/workbench/QuickComposer.vue](../../app/src/features/workbench/QuickComposer.vue) · [app/src/features/workbench/QuickInputDialog.vue](../../app/src/features/workbench/QuickInputDialog.vue) · [app/src/features/workbench/useQuickComposer.ts](../../app/src/features/workbench/useQuickComposer.ts) · [app/src/features/workbench/engines/](../../app/src/features/workbench/engines)
- 快测 · `@home.composer`
- 指定模块验证 · `web:home.composer`
- 关联模块 · shell、agent.chat、agent.assistant、agent.project、settings.search、home-tasks、home-notes、bookmarks
- 覆盖桌面 F1、焦点恢复、跨页本机搜索、引擎和草稿转交。修改目标页面时加测对应业务。

## home.shortcuts · 快捷入口

- [docs/modules/workbench.md#首页](workbench.md#首页)
- 入口 · [app/src/features/workbench/home.ts](../../app/src/features/workbench/home.ts) · [app/src/features/workbench/WorkbenchDashboard.vue](../../app/src/features/workbench/WorkbenchDashboard.vue) · [app/src/app/pages.ts](../../app/src/app/pages.ts) · [app/src/features/workbench/HomeTileList.vue](../../app/src/features/workbench/HomeTileList.vue) · [app/src/features/workbench/SortableHomeTile.vue](../../app/src/features/workbench/SortableHomeTile.vue) · [app/src/shared/sortable-grid.ts](../../app/src/shared/sortable-grid.ts)
- 快测 · `@home.shortcuts`
- 指定模块验证 · `web:home`、`web:home-tasks`、`web:home-notes`、`web:bookmarks`、`web:shell`
- 关联模块 · shell、account.sync、bookmarks、habits、fantasy.navigation、agent.sidebar、settings.general
- 检查常用操作、各导航分组和桌面端可用性，核对长按与键盘排序、顺序保存和页面跳转。

## home.shortcuts.sync · 工作台偏好同步

- [docs/modules/workbench.md#首页](workbench.md#首页) · [docs/standards/local-first.md#退出登录与空间切换](../standards/local-first.md#退出登录与空间切换)
- 入口 · [app/src/features/workbench/workbench-sync.ts](../../app/src/features/workbench/workbench-sync.ts) · [app/src/features/workbench/home-shortcuts.ts](../../app/src/features/workbench/home-shortcuts.ts) · [app/src/contracts/home-shortcuts.ts](../../app/src/contracts/home-shortcuts.ts) · [server/src/modules/home-shortcuts/](../../server/src/modules/home-shortcuts) · [server/migrations/021_workbench_preferences.sql](../../server/migrations/021_workbench_preferences.sql)
- 快测 · [.dev/tests/home-shortcuts-sync.spec.ts](../../.dev/tests/home-shortcuts-sync.spec.ts) · `@home.shortcuts.sync`
- 逻辑快测 · `npm run test:logic -- home.shortcuts.sync`（只运行 `@logic` 用例，不启动浏览器）
- 指定模块验证 · `web:home.shortcuts.sync`、`web:account.sync`、`web:shell`、`server`、`windows`、`logic:home.shortcuts.sync`
- 关联模块 · home.shortcuts、account.sync、settings.search、shell、server.api
- 检查搜索引擎、快捷入口与手动导航状态的跨设备同步，覆盖离线、冲突和空间隔离。

## home-tasks · 今日待办

- [docs/modules/workbench.md#首页](workbench.md#首页) · [docs/modules/todos.md#日程回归](todos.md#日程回归)
- 入口 · [app/src/features/project-todos/use-today-tasks.ts](../../app/src/features/project-todos/use-today-tasks.ts)
- 快测 · `@home-tasks`
- 指定模块验证 · `web:home-tasks`
- 关联模块 · todos、calendar
- 改期或完成规则联测待办日程和日历。

## home-notes.display · 最近笔记展示

- [docs/modules/workbench.md#首页](workbench.md#首页) · [docs/modules/notes.md#目录与大纲](notes.md#目录与大纲)
- 入口 · [app/src/features/workbench/NoteCover.vue](../../app/src/features/workbench/NoteCover.vue) · [app/src/features/workbench/RecentNotes.vue](../../app/src/features/workbench/RecentNotes.vue)
- 快测 · `@home-notes.display`
- 指定模块验证 · `web:home-notes.display`
- 检查置顶菜单、排序、封面、加密提示、摘要、键盘与宽窄窗主题。

## home-notes · 最近笔记

- [docs/modules/workbench.md#首页](workbench.md#首页) · [docs/modules/notes.md#同步](notes.md#同步)
- 入口 · [app/src/features/notes/notes-workspace.ts](../../app/src/features/notes/notes-workspace.ts)
- 快测 · [.dev/tests/home-notes.spec.ts](../../.dev/tests/home-notes.spec.ts) · `@home-notes`
- 指定模块验证 · `web:home-notes`、`web:notes`
- 关联模块 · notes
- 目录与同步状态共用，联测笔记。

## bookmarks · 书签管理

- [docs/modules/bookmarks.md](bookmarks.md)
- 入口 · [app/src/features/workbench/BookmarkCard.vue](../../app/src/features/workbench/BookmarkCard.vue) · [app/src/features/workbench/BookmarkSiteIcon.vue](../../app/src/features/workbench/BookmarkSiteIcon.vue) · [app/src/features/workbench/bookmark-icons.ts](../../app/src/features/workbench/bookmark-icons.ts) · [app/src/features/workbench/bookmark-import.ts](../../app/src/features/workbench/bookmark-import.ts) · [app/src/features/workbench/HomeTileList.vue](../../app/src/features/workbench/HomeTileList.vue) · [app/src/features/workbench/SortableHomeTile.vue](../../app/src/features/workbench/SortableHomeTile.vue) · [app/src/shared/sortable-grid.ts](../../app/src/shared/sortable-grid.ts)
- 快测 · [.dev/tests/bookmarks.spec.ts](../../.dev/tests/bookmarks.spec.ts) · `@bookmarks`
- 指定模块验证 · `web:bookmarks`
- 关联模块 · home、server.api
- 图标抓取、云端协议和权限变化联测服务端。

## bookmarks.sync · 书签存储与同步

- [docs/modules/bookmarks.md](bookmarks.md)
- 入口 · [app/src/features/workbench/workbench-sync.ts](../../app/src/features/workbench/workbench-sync.ts) · [app/src/features/workbench/use-bookmarks.ts](../../app/src/features/workbench/use-bookmarks.ts) · [app/src/features/workbench/bookmark-tools.ts](../../app/src/features/workbench/bookmark-tools.ts)
- 快测 · `@bookmarks.sync` · `@bookmarks`
- 逻辑快测 · `npm run test:logic -- bookmarks.sync`（只运行 `@logic` 用例，不启动浏览器）
- 指定模块验证 · `web:bookmarks`、`logic:bookmarks.sync`
- 关联模块 · account.sync
- 验证多设备同步、容量冲突和账号隔离。

## todos · 待办清单与项目

- [docs/modules/todos.md#验收](todos.md#验收) · [docs/standards/local-first.md#本机保存与归档](../standards/local-first.md#本机保存与归档)
- 入口 · [app/src/features/project-todos/](../../app/src/features/project-todos) · [app/src/features/project-todos/todo-queries.ts](../../app/src/features/project-todos/todo-queries.ts) · [app/src/features/project-todos/todo-actions.ts](../../app/src/features/project-todos/todo-actions.ts)
- 快测 · [.dev/tests/project-todos.spec.ts](../../.dev/tests/project-todos.spec.ts) · [.dev/tests/project-todo-contract.spec.ts](../../.dev/tests/project-todo-contract.spec.ts) · `@todos`
- 逻辑快测 · `npm run test:logic -- todos`（只运行 `@logic` 用例，不启动浏览器）
- 指定模块验证 · `web:todos`、`web:calendar`、`web:home-tasks`、`logic:todos`
- 关联模块 · calendar、home-tasks、todo-agenda
- 共用操作联测日历和首页，契约联测服务端。工作台查询验证空间、撤权和字段范围。

## todos.board · 项目看板

- [docs/modules/todos.md](todos.md)
- 入口 · [app/src/features/project-todos/ProjectBoard.vue](../../app/src/features/project-todos/ProjectBoard.vue) · [app/src/features/project-todos/ProjectColumn.vue](../../app/src/features/project-todos/ProjectColumn.vue) · [app/src/features/project-todos/ProjectTaskRow.vue](../../app/src/features/project-todos/ProjectTaskRow.vue)
- 快测 · `@todos.board`
- 指定模块验证 · `web:todos.board`
- 检查列排序、编辑、项目归档与恢复。

## todo-agenda · 日程列表与搜索

- [docs/modules/todos.md#日程回归](todos.md#日程回归)
- 入口 · [app/src/features/project-todos/TaskAgenda.vue](../../app/src/features/project-todos/TaskAgenda.vue) · [app/src/features/project-todos/AgendaSectionIcon.vue](../../app/src/features/project-todos/AgendaSectionIcon.vue) · [app/src/features/project-todos/TodoCardGrid.vue](../../app/src/features/project-todos/TodoCardGrid.vue) · [app/src/features/project-todos/TaskDeleteButton.vue](../../app/src/features/project-todos/TaskDeleteButton.vue)
- 快测 · `@todo-agenda`
- 指定模块验证 · `web:todo-agenda`
- 关联模块 · home-tasks
- 日程联测今日待办。

## todos.editor · 快速录入与编辑

- [docs/modules/todos.md#首页快录](todos.md#首页快录)
- 入口 · [app/src/features/project-todos/TodoEditorDialog.vue](../../app/src/features/project-todos/TodoEditorDialog.vue) · [app/src/features/project-todos/task-editor.ts](../../app/src/features/project-todos/task-editor.ts) · [app/src/features/project-todos/TaskDates.vue](../../app/src/features/project-todos/TaskDates.vue)
- 快测 · `@todos.editor`
- 指定模块验证 · `web:calendar`、`web:home-tasks`、`web:todos`
- 关联模块 · calendar、home-tasks
- 首页、日历和待办清单共用新增与修改弹窗，保留日期与草稿。

## todos.archive · 已完成归档

- [docs/modules/todos.md#已完成归档](todos.md#已完成归档)
- 入口 · [app/src/features/project-todos/TodoArchiveDialog.vue](../../app/src/features/project-todos/TodoArchiveDialog.vue) · [app/src/features/project-todos/TodoArchiveDetail.vue](../../app/src/features/project-todos/TodoArchiveDetail.vue) · [app/src/features/project-todos/TodoArchiveOverview.vue](../../app/src/features/project-todos/TodoArchiveOverview.vue)
- 快测 · [.dev/tests/todo-archive.spec.ts](../../.dev/tests/todo-archive.spec.ts) · `@todos.archive`
- 指定模块验证 · `web:todos.archive`
- 关联模块 · calendar
- 从清单和日历验证分页、详情、恢复及离线归档。存储变更另测两端。

## todos.sync · 待办存储与同步

- [docs/modules/todos.md#待办与习惯的同步验收](todos.md#待办与习惯的同步验收) · [docs/standards/local-first.md#待办跨设备同步](../standards/local-first.md#待办跨设备同步)
- 入口 · [app/src/features/project-todos/desktop-board.ts](../../app/src/features/project-todos/desktop-board.ts) · [app/src/features/project-todos/local-project-todos.ts](../../app/src/features/project-todos/local-project-todos.ts) · [app/src/features/project-todos/local-todo-storage.ts](../../app/src/features/project-todos/local-todo-storage.ts) · [app/src/features/project-todos/project-todos-sync.ts](../../app/src/features/project-todos/project-todos-sync.ts) · [app/src/features/project-todos/transfer.ts](../../app/src/features/project-todos/transfer.ts)
- 快测 · `@todos.sync`
- 指定模块验证 · `web:calendar`、`web:todos`、`web:home-tasks`、`web:habits`
- 关联模块 · calendar、home-tasks、habits、account.sync、reminders、agent.assistant、todos.archive
- 核对离线写入、重启、导出、冲突与账号切换。

## calendar · 个人日历

- [docs/modules/task-dates.md#个人日历数据](task-dates.md#个人日历数据)
- 入口 · [app/src/features/project-todos/calendar/](../../app/src/features/project-todos/calendar)
- 快测 · [.dev/tests/calendar.spec.ts](../../.dev/tests/calendar.spec.ts) · `@calendar`
- 指定模块验证 · `web:calendar`
- 关联模块 · todos、home-tasks
- 日期计算联测清单规划和首页。

## calendar.view · 月视图与日清单

- [docs/modules/task-dates.md#日历交互验收](task-dates.md#日历交互验收)
- 入口 · [app/src/features/project-todos/calendar/TodoCalendar.vue](../../app/src/features/project-todos/calendar/TodoCalendar.vue) · [app/src/features/project-todos/calendar/CalendarTaskList.vue](../../app/src/features/project-todos/calendar/CalendarTaskList.vue)
- 快测 · `@calendar.view` · `@calendar.view`
- 指定模块验证 · `web:calendar`
- 检查拖动、键盘改期与窄窗。

## calendar.dates · 日期规划与节假日

- [docs/modules/task-dates.md#个人日历数据](task-dates.md#个人日历数据)
- 入口 · [app/src/features/project-todos/calendar/calendar-model.ts](../../app/src/features/project-todos/calendar/calendar-model.ts) · [app/src/features/project-todos/calendar/calendar-labels.ts](../../app/src/features/project-todos/calendar/calendar-labels.ts) · [app/src/features/project-todos/task-planning.ts](../../app/src/features/project-todos/task-planning.ts) · [app/src/shared/calendar-date.ts](../../app/src/shared/calendar-date.ts)
- 快测 · `@calendar.dates`
- 逻辑快测 · `npm run test:logic -- calendar.dates`（只运行 `@logic` 用例，不启动浏览器）
- 指定模块验证 · `web:calendar`、`web:todos`、`web:home-tasks`、`web:habits`、`web:todo-agenda`、`logic:calendar.dates`
- 关联模块 · todos、todo-agenda、home-tasks、habits、habits.sync、reminders、agent.assistant
- 先跑 test:dates。共享日期变更联测计划、打卡同步、提醒和助手。

## habits · 习惯计划与打卡

- [docs/modules/habits.md](habits.md)
- 入口 · [app/src/features/project-todos/habits/](../../app/src/features/project-todos/habits)
- 快测 · [.dev/tests/habits.spec.ts](../../.dev/tests/habits.spec.ts) · `@habits`
- 指定模块验证 · `web:habits`
- 关联模块 · notes、calendar、reminders、server.api、agent.assistant
- 工作台独立入口，检查自动建笔记、全文阅读、活动与感想、周统计、计划日历、提醒、离线打卡与增量迁入。

## habits.sync · 习惯存储与同步

- [docs/modules/habits.md](habits.md)
- 入口 · [app/src/features/project-todos/habits/habit-delta.ts](../../app/src/features/project-todos/habits/habit-delta.ts) · [app/src/features/project-todos/habits/habit-merge.ts](../../app/src/features/project-todos/habits/habit-merge.ts) · [app/src/features/project-todos/habits/habit-sync.ts](../../app/src/features/project-todos/habits/habit-sync.ts) · [app/src/features/project-todos/habits/local-habits.ts](../../app/src/features/project-todos/habits/local-habits.ts) · [.dev/tests/fixtures/desktop-habits.ts](../../.dev/tests/fixtures/desktop-habits.ts)
- 快测 · [.dev/tests/habit-contract.spec.ts](../../.dev/tests/habit-contract.spec.ts) · `@habits.sync`
- 逻辑快测 · `npm run test:logic -- habits.sync`（只运行 `@logic` 用例，不启动浏览器）
- 指定模块验证 · `web:habits`、`logic:habits.sync`
- 关联模块 · account.sync
- 检查打卡增量、离线冲突、跨设备同步和退出后编辑。

## notes · 笔记

- [docs/modules/notes.md](notes.md)
- 入口 · [app/src/features/notes/](../../app/src/features/notes)
- 快测 · [.dev/tests/notes.spec.ts](../../.dev/tests/notes.spec.ts) · `@notes`
- 指定模块验证 · `web:notes`
- 关联模块 · home-notes
- 目录与标题联测首页，协议联测服务端。

## notes.editor · 笔记编辑与预览

- [docs/modules/notes.md#编辑和恢复](notes.md#编辑和恢复)
- 入口 · [app/src/features/notes/MarkdownEditor.vue](../../app/src/features/notes/MarkdownEditor.vue) · [app/src/features/notes/NotePasswordForm.vue](../../app/src/features/notes/NotePasswordForm.vue) · [app/src/shared/PinField.vue](../../app/src/shared/PinField.vue) · [app/src/features/notes/use-note-editor.ts](../../app/src/features/notes/use-note-editor.ts) · [app/src/features/notes/live-markdown.ts](../../app/src/features/notes/live-markdown.ts) · [app/src/features/notes/editor-phrases.ts](../../app/src/features/notes/editor-phrases.ts)
- 快测 · `@notes.editor`
- 指定模块验证 · `web:notes.editor`
- 验证编辑、阅读和源码模式，检查正文排版、切页保存与恢复。

## notes.tree · 文档树与路径

- [docs/modules/notes.md#目录与大纲](notes.md#目录与大纲)
- 入口 · [app/src/features/notes/NotesLibrary.vue](../../app/src/features/notes/NotesLibrary.vue) · [app/src/features/notes/NotesBreadcrumb.vue](../../app/src/features/notes/NotesBreadcrumb.vue) · [app/src/features/notes/NotesOutline.vue](../../app/src/features/notes/NotesOutline.vue)
- 快测 · [.dev/tests/note-catalog.spec.ts](../../.dev/tests/note-catalog.spec.ts) · `@notes.tree`
- 逻辑快测 · `npm run test:logic -- notes.tree`（只运行 `@logic` 用例，不启动浏览器）
- 指定模块验证 · `web:notes.tree`、`logic:notes.tree`
- 检查目录移动、深层路径与选中项。

## notes.sync · 笔记存储与同步

- [docs/modules/notes.md#同步](notes.md#同步) · [docs/standards/local-first.md#本机保存与归档](../standards/local-first.md#本机保存与归档)
- 入口 · [app/src/features/notes/NotesSyncDialog.vue](../../app/src/features/notes/NotesSyncDialog.vue) · [app/src/features/notes/note-encryption.ts](../../app/src/features/notes/note-encryption.ts) · [app/src/features/notes/note-protection.ts](../../app/src/features/notes/note-protection.ts) · [app/src/features/notes/notes-storage.ts](../../app/src/features/notes/notes-storage.ts) · [app/src/features/notes/note-tools.ts](../../app/src/features/notes/note-tools.ts) · [app/src/features/notes/notes-sync.ts](../../app/src/features/notes/notes-sync.ts) · [app/src/features/notes/notes-data.ts](../../app/src/features/notes/notes-data.ts) · [.dev/tests/fixtures/desktop-notes.ts](../../.dev/tests/fixtures/desktop-notes.ts)
- 快测 · `@notes.sync`
- 逻辑快测 · `npm run test:logic -- notes.sync`（只运行 `@logic` 用例，不启动浏览器）
- 指定模块验证 · `web:notes`、`web:home-notes`、`logic:notes.sync`
- 关联模块 · home-notes、account.sync、account.service
- 确认多窗口覆盖保护、断网重试与退出登录。

## agent · Agent 工作区

- [docs/modules/agent.md#定位改动](agent.md#定位改动)
- 入口 · [app/src/features/agent/](../../app/src/features/agent)
- 快测 · [.dev/tests/agent.spec.ts](../../.dev/tests/agent.spec.ts) · `@agent`
- 指定模块验证 · `web:agent`
- 关联模块 · shell、home.composer
- 全局路由联测对话、工作台与工程。涉及进程或凭据时加 Windows 验证。

## agent.sidebar · 侧栏与会话列表

- [docs/modules/agent.md#侧栏与输入](agent.md#侧栏与输入)
- 入口 · [app/src/features/agent/AgentShortcuts.vue](../../app/src/features/agent/AgentShortcuts.vue) · [app/src/features/agent/AgentSectionActions.vue](../../app/src/features/agent/AgentSectionActions.vue) · [app/src/features/agent/SessionLinks.vue](../../app/src/features/agent/SessionLinks.vue) · [app/src/features/agent/ChatSessionLinks.vue](../../app/src/features/agent/ChatSessionLinks.vue) · [app/src/features/agent/ProjectSessionLinks.vue](../../app/src/features/agent/ProjectSessionLinks.vue) · [app/src/features/agent/sidebar-actions.css](../../app/src/features/agent/sidebar-actions.css) · [app/src/features/agent/workspace-icons.ts](../../app/src/features/agent/workspace-icons.ts)
- 快测 · `@agent.sidebar`
- 指定模块验证 · `web:agent.sidebar`、`web:shell`
- 关联模块 · shell
- 验证折叠、焦点、快捷键、未读与会话菜单。

## agent.layout · 对话与开发布局

- [docs/modules/agent.md#对话与历史](agent.md#对话与历史)
- 入口 · [app/src/features/agent/workspace-layout.css](../../app/src/features/agent/workspace-layout.css)
- 快测 · `@agent.layout`
- 指定模块验证 · `web:agent.layout`
- 关联模块 · agent.chat、agent.project
- 核对首屏输入框、长消息滚动与工程审查面板。

## agent.chat · 对话与流式回复

- [docs/modules/agent.md#对话与历史](agent.md#对话与历史)
- 入口 · [app/src/features/agent/ChatPanel.vue](../../app/src/features/agent/ChatPanel.vue) · [app/src/features/agent/chat.ts](../../app/src/features/agent/chat.ts) · [app/src/features/agent/ChatAttachments.vue](../../app/src/features/agent/ChatAttachments.vue) · [app/src/features/agent/ReplyProgress.vue](../../app/src/features/agent/ReplyProgress.vue) · [app/src-tauri/src/agent/chat/shared.rs](../../app/src-tauri/src/agent/chat/shared.rs) · [app/src-tauri/src/agent/chat/tests/plain.rs](../../app/src-tauri/src/agent/chat/tests/plain.rs)
- 快测 · `@agent.chat`
- 指定模块验证 · `web:agent.chat`
- 关联模块 · agent.assistant
- 切换账号、站点、工作台时检查并发、停止和迟到响应。

## agent.assistant · 内置工作台会话

- [docs/modules/agent.md#工作台工具](agent.md#工作台工具)
- 入口 · [app/src/features/agent/chat.ts](../../app/src/features/agent/chat.ts) · [app/src/features/agent/workbench.ts](../../app/src/features/agent/workbench.ts) · [app/src/features/agent/WorkbenchReview.vue](../../app/src/features/agent/WorkbenchReview.vue) · [app/src/app/workbench-tools.ts](../../app/src/app/workbench-tools.ts) · [app/src/features/project-todos/habits/habit-tools.ts](../../app/src/features/project-todos/habits/habit-tools.ts) · [app/src/shared/workbench-page.ts](../../app/src/shared/workbench-page.ts) · [app/src/contracts/workbench-tools.ts](../../app/src/contracts/workbench-tools.ts) · [app/src-tauri/src/agent/chat/workbench.rs](../../app/src-tauri/src/agent/chat/workbench.rs) · [app/src-tauri/src/agent/chat/tests/candidate.rs](../../app/src-tauri/src/agent/chat/tests/candidate.rs)
- 快测 · `@agent.assistant`
- 指定模块验证 · `web:agent.assistant`、`web:agent.chat`、`web:agent.project`、`web:agent.permission`、`web:notes.editor`、`web:notes.sync`、`web:habits`、`web:todos`、`web:reminders`、`web:calendar`、`web:bookmarks`、`windows`
- 关联模块 · todos、habits、notes.editor、notes.sync、reminders、calendar、bookmarks.sync、agent.project
- 核对工作台工具、MCP、草稿、授权、撤销、重试和结果。

## agent.composer · 输入框、模型和附件

- [docs/modules/agent.md#侧栏与输入](agent.md#侧栏与输入)
- 入口 · [app/src/features/agent/ComposerChoices.vue](../../app/src/features/agent/ComposerChoices.vue) · [app/src/features/agent/ProjectComposer.vue](../../app/src/features/agent/ProjectComposer.vue) · [app/src/features/agent/ChatAttachments.vue](../../app/src/features/agent/ChatAttachments.vue)
- 快测 · `@agent.composer` · `@agent.model`
- 指定模块验证 · `web:agent.composer`
- 关联模块 · agent.chat、agent.assistant、agent.project
- 覆盖对话、工作台与工程的草稿、模型、推理、附件与发送。修改审批规则时加测原生权限。

## agent.model · 模型与推理强度

- [docs/modules/agent.md#供应商与凭据](agent.md#供应商与凭据)
- 入口 · [app/src/features/agent/provider-settings.ts](../../app/src/features/agent/provider-settings.ts) · [app/src/features/agent/ComposerChoices.vue](../../app/src/features/agent/ComposerChoices.vue)
- 快测 · `@agent.model`
- 指定模块验证 · `web:agent.model`
- 关联模块 · agent.composer、agent.provider
- 核对模型默认值、按轮选择与换站。

## agent.extensions · 技能与本机 MCP 工具

- [docs/modules/agent.md#技能与本机工具](agent.md#技能与本机工具)
- 入口 · [app/src/features/agent/ExtensionDialog.vue](../../app/src/features/agent/ExtensionDialog.vue) · [app/src/features/agent/ClientAccess.vue](../../app/src/features/agent/ClientAccess.vue) · [app/src/contracts/agent-extensions.ts](../../app/src/contracts/agent-extensions.ts) · [app/src/desktop/agent-extensions.ts](../../app/src/desktop/agent-extensions.ts) · [app/src-tauri/src/agent/projects/extensions.rs](../../app/src-tauri/src/agent/projects/extensions.rs) · [app/src-tauri/src/agent/projects/extensions/](../../app/src-tauri/src/agent/projects/extensions)
- 快测 · `@agent.extensions`
- 指定模块验证 · `web:agent.extensions`、`web:agent.chat`、`web:agent.project`、`web:agent.assistant`、`web:agent.permission`、`windows`
- 关联模块 · agent.chat、agent.assistant、agent.project
- 验证按轮授权、导入、工具隔离、审批与撤销。

## agent.memory · 本机记忆与按轮引用

- [docs/modules/agent.md#本机记忆](agent.md#本机记忆)
- 入口 · [app/src/features/agent/MemoryDialog.vue](../../app/src/features/agent/MemoryDialog.vue) · [app/src/features/agent/memory.ts](../../app/src/features/agent/memory.ts) · [app/src/contracts/agent-memory.ts](../../app/src/contracts/agent-memory.ts) · [app/src/desktop/agent-memory.ts](../../app/src/desktop/agent-memory.ts) · [app/src-tauri/src/agent/projects/memory.rs](../../app/src-tauri/src/agent/projects/memory.rs)
- 快测 · `@agent.memory`
- 指定模块验证 · `web:agent.memory`、`web:agent.chat`、`web:agent.project`、`web:agent.assistant`、`windows`
- 关联模块 · agent.chat、agent.assistant、agent.project
- 验证个人和目录隔离、来源、编辑撤销、换站与按轮引用。

## agent.history · 会话搜索与归档

- [docs/modules/agent.md#对话与历史](agent.md#对话与历史)
- 入口 · [app/src/features/agent/ChatLibrary.vue](../../app/src/features/agent/ChatLibrary.vue)
- 快测 · `@agent.history`
- 指定模块验证 · `web:agent.history`
- 关联模块 · agent.sidebar、agent.project
- 检查搜索、归档、恢复、删除和工程记录。

## agent.project · 工程开发

- [docs/modules/agent.md#工程开发](agent.md#工程开发)
- 入口 · [app/src/features/agent/ProjectWorkPanel.vue](../../app/src/features/agent/ProjectWorkPanel.vue) · [app/src/features/agent/ProjectReview.vue](../../app/src/features/agent/ProjectReview.vue) · [app/src/features/agent/ProjectReading.vue](../../app/src/features/agent/ProjectReading.vue) · [app/src/features/agent/ProjectNative.vue](../../app/src/features/agent/ProjectNative.vue) · [app/src/features/agent/project-work.ts](../../app/src/features/agent/project-work.ts) · [app/src/features/agent/project-files.ts](../../app/src/features/agent/project-files.ts) · [app/src/features/agent/project-directory.ts](../../app/src/features/agent/project-directory.ts) · [app/src/features/agent/ReplyProgress.vue](../../app/src/features/agent/ReplyProgress.vue)
- 快测 · `@agent.project`
- 指定模块验证 · `web:agent.project`
- 关联模块 · agent.sidebar、agent.composer
- 检查目录、文件建议、审批、取消和回执。

## agent.teams · 自建团队

- [docs/modules/agent.md#自建团队](agent.md#自建团队)
- 入口 · [app/src/features/agent/AgentTeams.vue](../../app/src/features/agent/AgentTeams.vue) · [app/src/features/agent/ProjectTeamChoice.vue](../../app/src/features/agent/ProjectTeamChoice.vue) · [app/src/features/agent/ProjectTeamProgress.vue](../../app/src/features/agent/ProjectTeamProgress.vue) · [app/src/features/agent/ProjectTeamCheck.vue](../../app/src/features/agent/ProjectTeamCheck.vue) · [app/src/features/agent/TeamActivity.vue](../../app/src/features/agent/TeamActivity.vue) · [app/src/features/agent/team-activity.ts](../../app/src/features/agent/team-activity.ts) · [app/src/contracts/agent-teams.ts](../../app/src/contracts/agent-teams.ts) · [app/src-tauri/src/workspace/objects/agent_teams.rs](../../app/src-tauri/src/workspace/objects/agent_teams.rs) · [app/src-tauri/src/agent/projects/work/team.rs](../../app/src-tauri/src/agent/projects/work/team.rs) · [app/src-tauri/src/agent/projects/work/handoff.rs](../../app/src-tauri/src/agent/projects/work/handoff.rs) · [app/src-tauri/src/agent/projects/work/handoff/member.rs](../../app/src-tauri/src/agent/projects/work/handoff/member.rs) · [app/src-tauri/src/agent/projects/work/handoff/report.rs](../../app/src-tauri/src/agent/projects/work/handoff/report.rs) · [app/src-tauri/src/agent/projects/work/execution.rs](../../app/src-tauri/src/agent/projects/work/execution.rs) · [app/src-tauri/src/agent/projects/work/background.rs](../../app/src-tauri/src/agent/projects/work/background.rs) · [app/src-tauri/src/agent/projects/work/worktrees.rs](../../app/src-tauri/src/agent/projects/work/worktrees.rs) · [app/src-tauri/src/agent/projects/work/worktrees/cleanup.rs](../../app/src-tauri/src/agent/projects/work/worktrees/cleanup.rs) · [app/src-tauri/src/agent/projects/work/tests/teams/worktrees.rs](../../app/src-tauri/src/agent/projects/work/tests/teams/worktrees.rs) · [app/src-tauri/src/agent/projects/work/tests/teams.rs](../../app/src-tauri/src/agent/projects/work/tests/teams.rs) · [app/src-tauri/src/agent/projects/work/tests/teams/execution.rs](../../app/src-tauri/src/agent/projects/work/tests/teams/execution.rs) · [.dev/tests/agent-desktop/team-fixture.mjs](../../.dev/tests/agent-desktop/team-fixture.mjs)
- 快测 · `@agent.teams`
- 指定模块验证 · `web:agent.teams`、`windows`
- 关联模块 · agent.project、agent.permission、agent.provider、agent.composer、agent.sidebar
- 验证团队配置、工程选择、串行与并行步骤、独立工作树及清理、逐次审批、返工回执、后台任务、中断恢复、原会话汇报、空间隔离、任务快照和撤销授权。

## agent.tools · 工程工具与隔离验证

- [docs/modules/agent.md#审批与验证](agent.md#审批与验证)
- 入口 · [app/src-tauri/src/agent/projects/work/sandbox.rs](../../app/src-tauri/src/agent/projects/work/sandbox.rs) · [app/src-tauri/src/agent/projects/inspection.rs](../../app/src-tauri/src/agent/projects/inspection.rs) · [app/src-tauri/src/agent/projects/tests.rs](../../app/src-tauri/src/agent/projects/tests.rs) · [app/src-tauri/src/agent/projects/work/overview.rs](../../app/src-tauri/src/agent/projects/work/overview.rs) · [app/src-tauri/src/agent/projects/work/runner.rs](../../app/src-tauri/src/agent/projects/work/runner.rs) · [app/src-tauri/src/agent/projects/work/runner/](../../app/src-tauri/src/agent/projects/work/runner) · [app/src-tauri/src/agent/projects/work/tests/native.rs](../../app/src-tauri/src/agent/projects/work/tests/native.rs) · [app/src-tauri/src/agent/projects/work/tests/native/](../../app/src-tauri/src/agent/projects/work/tests/native)
- 快测 · `@agent.tools`
- 指定模块验证 · `web:agent`、`windows`
- 关联模块 · agent.project
- 在 Windows 验证 Git 预览、文件边界、取消和隔离执行。

## agent.permission · 工程审批

- [docs/modules/agent.md#审批与验证](agent.md#审批与验证)
- 入口 · [app/src-tauri/src/agent/projects/work/permissions.rs](../../app/src-tauri/src/agent/projects/work/permissions.rs)
- 快测 · `@agent.permission`
- 指定模块验证 · `web:agent`、`windows`
- 关联模块 · agent.project
- 核对读写范围、逐次审批、拒绝与撤销。

## agent.provider · 供应商与云端快照

- [docs/modules/agent.md#供应商与凭据](agent.md#供应商与凭据)
- 入口 · [app/src/features/agent/ProviderPanel.vue](../../app/src/features/agent/ProviderPanel.vue) · [app/src/features/agent/ProviderCloudDialog.vue](../../app/src/features/agent/ProviderCloudDialog.vue) · [app/src/shared/PinField.vue](../../app/src/shared/PinField.vue) · [app/src/features/agent/provider-settings.ts](../../app/src/features/agent/provider-settings.ts) · [app/src-tauri/src/agent/provider/cloud.rs](../../app/src-tauri/src/agent/provider/cloud.rs)
- 快测 · `@agent.provider`
- 指定模块验证 · `web:agent.provider`
- 关联模块 · agent.chat、agent.project、agent.assistant
- 核对默认模型、DPAPI、加密密钥恢复与账号隔离，云端接口联测服务端。

## agent.engine · 引擎安装与检测

- [docs/modules/agent.md#引擎与桥接](agent.md#引擎与桥接)
- 入口 · [app/src/features/agent/project-engines.ts](../../app/src/features/agent/project-engines.ts) · [app/src/contracts/agent-engine.ts](../../app/src/contracts/agent-engine.ts) · [app/src/desktop/agent-engine.ts](../../app/src/desktop/agent-engine.ts) · [app/src-tauri/src/agent/opencode.rs](../../app/src-tauri/src/agent/opencode.rs) · [app/src-tauri/src/agent/opencode/](../../app/src-tauri/src/agent/opencode) · [.dev/scripts/opencode-manifest.mjs](../../.dev/scripts/opencode-manifest.mjs) · [app/src-tauri/src/agent/windows.rs](../../app/src-tauri/src/agent/windows.rs) · [app/src-tauri/src/agent/desktop_acceptance.rs](../../app/src-tauri/src/agent/desktop_acceptance.rs) · [.dev/tests/agent-opencode-p0/](../../.dev/tests/agent-opencode-p0) · [.dev/tests/agent-desktop/](../../.dev/tests/agent-desktop)
- 快测 · `@agent.engine`
- 指定模块验证 · `web:agent`、`windows`
- 关联模块 · agent.chat、agent.project、agent.assistant
- 核对对话、工作台与工程的就绪状态。安装及进程变更在 Windows 验证。

## agent.storage · 本机会话与凭据存储

- [docs/modules/agent.md#本机与云端配置](agent.md#本机与云端配置)
- 入口 · [app/src-tauri/src/agent/provider/store.rs](../../app/src-tauri/src/agent/provider/store.rs) · [app/src-tauri/src/agent/chat/history.rs](../../app/src-tauri/src/agent/chat/history.rs) · [app/src-tauri/src/agent/projects/work/history.rs](../../app/src-tauri/src/agent/projects/work/history.rs)
- 快测 · `@agent.storage` · `@agent.history` · `@agent.provider`
- 指定模块验证 · `web:agent`、`windows`
- 关联模块 · agent.history、agent.provider
- 验证旧库迁移、历史恢复和所有者隔离。

## fantasy · 梦幻助手

- [docs/modules/fantasy.md](fantasy.md)
- 入口 · [app/src/features/fantasy-assistant/](../../app/src/features/fantasy-assistant) · [app/src-tauri/src/fantasy_store.rs](../../app/src-tauri/src/fantasy_store.rs)
- 快测 · `@fantasy`
- 指定模块验证 · `web:fantasy`
- 关联模块 · shell
- 共用工具、图标和设备偏好影响多个页面。原生能力另验 Windows。

## fantasy.sync · 工作区与多设备同步

- [docs/modules/fantasy.md#工作区与同步](fantasy.md#工作区与同步) · [docs/standards/synchronization.md](../standards/synchronization.md)
- 入口 · [app/src/features/fantasy-assistant/tools/FantasyLocalCopy.vue](../../app/src/features/fantasy-assistant/tools/FantasyLocalCopy.vue) · [app/src/features/fantasy-assistant/tools/FantasySyncDialog.vue](../../app/src/features/fantasy-assistant/tools/FantasySyncDialog.vue) · [app/src/features/fantasy-assistant/sync.ts](../../app/src/features/fantasy-assistant/sync.ts) · [app/src/features/fantasy-assistant/sync-review.ts](../../app/src/features/fantasy-assistant/sync-review.ts) · [app/src-tauri/src/assistant_backup/sync.rs](../../app/src-tauri/src/assistant_backup/sync.rs) · [app/src-tauri/src/assistant_backup/sync/](../../app/src-tauri/src/assistant_backup/sync) · [app/src-tauri/src/earnings/sync.rs](../../app/src-tauri/src/earnings/sync.rs) · [server/src/modules/fantasy/](../../server/src/modules/fantasy) · [server/tests/fantasy.test.mjs](../../server/tests/fantasy.test.mjs) · [server/tests/fixtures/fantasy-delta.json](../../server/tests/fixtures/fantasy-delta.json) · [app/src/desktop/fantasy-space.ts](../../app/src/desktop/fantasy-space.ts) · [app/src-tauri/src/assistant_backup/local.rs](../../app/src-tauri/src/assistant_backup/local.rs)
- 快测 · [.dev/tests/fantasy-space.spec.ts](../../.dev/tests/fantasy-space.spec.ts) · `@fantasy.sync`
- 指定模块验证 · `web:fantasy.sync`、`web:account.sync`、`windows`、`server`
- 关联模块 · fantasy.backup、fantasy.earnings、fantasy.characters、fantasy.economy、account.sync
- 核对首次复制确认、换号、访客资料、离线重启、旧租约和后台计时。

## fantasy.tools · 工具箱共用控件与测试

- [docs/modules/fantasy.md](fantasy.md)
- 入口 · [app/src/features/fantasy-assistant/tools/ToolHeading.vue](../../app/src/features/fantasy-assistant/tools/ToolHeading.vue) · [app/src/features/fantasy-assistant/tools/ToolSection.vue](../../app/src/features/fantasy-assistant/tools/ToolSection.vue) · [app/src/features/fantasy-assistant/tools/ToolMultiPicker.vue](../../app/src/features/fantasy-assistant/tools/ToolMultiPicker.vue) · [app/src/features/fantasy-assistant/tools/tools.css](../../app/src/features/fantasy-assistant/tools/tools.css)
- 快测 · [.dev/tests/fantasy-tools.spec.ts](../../.dev/tests/fantasy-tools.spec.ts) · `@fantasy.tools`
- 指定模块验证 · `web:fantasy.tools`、`web:fantasy.recognition`
- 关联模块 · fantasy.recognition
- 公共工具面板联测识别页，设备偏好和数据解析另看跨页规则。

## fantasy.navigation · 导航与工具箱

- [docs/modules/fantasy.md#页面与验证](fantasy.md#页面与验证)
- 入口 · [app/src/features/fantasy-assistant/tools/ToolDirectory.vue](../../app/src/features/fantasy-assistant/tools/ToolDirectory.vue) · [app/src/app/pages.ts](../../app/src/app/pages.ts)
- 快测 · `@fantasy.navigation`
- 指定模块验证 · `web:fantasy.navigation`、`web:fantasy.resources`
- 关联模块 · shell
- 页面接线跑完整前端，核对日常收益默认入口。

## fantasy.overview · 总览

- [docs/modules/fantasy.md#总览与助手设置](fantasy.md#总览与助手设置)
- 入口 · [app/src/features/fantasy-assistant/overview/](../../app/src/features/fantasy-assistant/overview) · [app/src/features/fantasy-assistant/FantasySummary.vue](../../app/src/features/fantasy-assistant/FantasySummary.vue)
- 快测 · [.dev/tests/overview.spec.ts](../../.dev/tests/overview.spec.ts) · `@fantasy.overview`
- 逻辑快测 · `npm run test:logic -- fantasy.overview`（只运行 `@logic` 用例，不启动浏览器）
- 指定模块验证 · `web:fantasy.overview`、`logic:fantasy.overview`
- 验证周、月、全部的双币净收益、点卡与在线时长、趋势、交易预览、队伍与目标环跳转。

## fantasy.characters · 角色档案

- [docs/modules/fantasy.md#角色名册](fantasy.md#角色名册) · [docs/modules/fantasy-character-data.md](fantasy-character-data.md)
- 入口 · [app/src/features/fantasy-assistant/characters/](../../app/src/features/fantasy-assistant/characters) · [app/src/shared/sortable-grid.ts](../../app/src/shared/sortable-grid.ts)
- 快测 · [.dev/tests/characters.spec.ts](../../.dev/tests/characters.spec.ts) · `@fantasy.characters`
- 指定模块验证 · `web:fantasy.characters`
- 关联模块 · fantasy.goals、fantasy.growth、fantasy.earnings、fantasy.economy
- 角色数据规则联测目标、养成计算、账本关联与经营流水归属。

## fantasy.earnings · 日常收益与点卡

- [docs/modules/fantasy.md#角色与账本关联](fantasy.md#角色与账本关联)
- 入口 · [app/src/features/fantasy-assistant/earnings/](../../app/src/features/fantasy-assistant/earnings) · [app/src/features/fantasy-assistant/FantasySummary.vue](../../app/src/features/fantasy-assistant/FantasySummary.vue)
- 快测 · [.dev/tests/earnings-ledger.spec.ts](../../.dev/tests/earnings-ledger.spec.ts) · [.dev/tests/earnings-workbench.spec.ts](../../.dev/tests/earnings-workbench.spec.ts) · `@fantasy.earnings`
- 逻辑快测 · `npm run test:logic -- fantasy.earnings`（只运行 `@logic` 用例，不启动浏览器）
- 指定模块验证 · `web:fantasy.earnings`、`logic:fantasy.earnings`
- 关联模块 · fantasy.economy、fantasy.goals、fantasy.overview
- 账本速记独立于行情，核对角色分账、计时、点卡、设置内备份和台账统计。共用金额与日期规则联测目标及总览。

## fantasy.economy · 综合收支、仓库与物价

- [docs/modules/fantasy.md#仓库](fantasy.md#仓库)
- 入口 · [app/src/features/fantasy-assistant/economy/](../../app/src/features/fantasy-assistant/economy) · [app/src/features/fantasy-assistant/FantasySummary.vue](../../app/src/features/fantasy-assistant/FantasySummary.vue) · [app/src/features/fantasy-assistant/FantasyFilters.vue](../../app/src/features/fantasy-assistant/FantasyFilters.vue) · [app/src/shared/sortable-grid.ts](../../app/src/shared/sortable-grid.ts) · [app/src-tauri/src/characters/warehouse.rs](../../app/src-tauri/src/characters/warehouse.rs)
- 快测 · [.dev/tests/economy.spec.ts](../../.dev/tests/economy.spec.ts) · [.dev/tests/warehouse.spec.ts](../../.dev/tests/warehouse.spec.ts) · `@fantasy.economy`
- 逻辑快测 · `npm run test:logic -- fantasy.economy`（只运行 `@logic` 用例，不启动浏览器）
- 指定模块验证 · `web:fantasy.economy`、`logic:fantasy.economy`
- 关联模块 · fantasy.characters、fantasy.ocr、fantasy.overview、fantasy.earnings、fantasy.backup
- 仓库联测截图入仓、档案穿戴、售出快照、撤销和备份。核对快捷记账、跨月筛选、角色归属、双币种与库存，行情选图、区服、记价、排序和速记联测账本与总览。

## fantasy.goals · 养成目标

- [docs/modules/fantasy.md#养成目标](fantasy.md#养成目标)
- 入口 · [app/src/features/fantasy-assistant/goals/](../../app/src/features/fantasy-assistant/goals) · [app/src/features/fantasy-assistant/FantasySummary.vue](../../app/src/features/fantasy-assistant/FantasySummary.vue) · [app/src/features/fantasy-assistant/FantasyFilters.vue](../../app/src/features/fantasy-assistant/FantasyFilters.vue)
- 快测 · [.dev/tests/goals.spec.ts](../../.dev/tests/goals.spec.ts) · `@fantasy.goals`
- 逻辑快测 · `npm run test:logic -- fantasy.goals`（只运行 `@logic` 用例，不启动浏览器）
- 指定模块验证 · `web:fantasy.goals`、`logic:fantasy.goals`
- 关联模块 · fantasy.overview、fantasy.economy
- 角色进度联测总览和计算器，资源估算核对去重，目标编辑验证本机流水。

## fantasy.alarm · 梦幻活动提醒

- [docs/modules/fantasy.md#窗口识别与跨页提醒](fantasy.md#窗口识别与跨页提醒)
- 入口 · [app/src/features/fantasy-assistant/tools/alarms.ts](../../app/src/features/fantasy-assistant/tools/alarms.ts)
- 快测 · `@fantasy.alarm`
- 逻辑快测 · `npm run test:logic -- fantasy.alarm`（只运行 `@logic` 用例，不启动浏览器）
- 指定模块验证 · `web:fantasy.alarm`、`logic:fantasy.alarm`
- 关联模块 · reminders、fantasy.calendar、fantasy.recognition、fantasy.backup、core.notification
- 定时逻辑联测日历、语音与备份。核对唤醒和自动收起。

## fantasy.calendar · 活动日历

- [docs/modules/fantasy.md#窗口识别与跨页提醒](fantasy.md#窗口识别与跨页提醒)
- 入口 · [app/src/features/fantasy-assistant/tools/CalendarPage.vue](../../app/src/features/fantasy-assistant/tools/CalendarPage.vue) · [app/src/features/fantasy-assistant/tools/calendar.ts](../../app/src/features/fantasy-assistant/tools/calendar.ts) · [app/src/features/fantasy-assistant/tools/activities.json](../../app/src/features/fantasy-assistant/tools/activities.json)
- 快测 · `@fantasy.calendar`
- 指定模块验证 · `web:fantasy.calendar`
- 关联模块 · fantasy.alarm
- 用北京时间检查跨日排期和闹钟。

## fantasy.growth · 养成计算

- [docs/modules/fantasy.md#养成目标](fantasy.md#养成目标)
- 入口 · [app/src/features/fantasy-assistant/tools/GrowthPage.vue](../../app/src/features/fantasy-assistant/tools/GrowthPage.vue) · [app/src/features/fantasy-assistant/tools/GrowthPlan.vue](../../app/src/features/fantasy-assistant/tools/GrowthPlan.vue) · [app/src/features/fantasy-assistant/tools/growth.ts](../../app/src/features/fantasy-assistant/tools/growth.ts) · [app/src/features/fantasy-assistant/tools/growth-plan.ts](../../app/src/features/fantasy-assistant/tools/growth-plan.ts)
- 快测 · `@fantasy.growth`
- 指定模块验证 · `web:fantasy.growth`
- 核对角色联动、试算与保存隔离。

## fantasy.resources · 资源图鉴

- [docs/modules/fantasy.md](fantasy.md)
- 入口 · [app/src/features/fantasy-assistant/FantasyFilters.vue](../../app/src/features/fantasy-assistant/FantasyFilters.vue) · [app/src/features/fantasy-assistant/tools/ResourcesPage.vue](../../app/src/features/fantasy-assistant/tools/ResourcesPage.vue) · [app/src/features/fantasy-assistant/tools/ResourceImage.vue](../../app/src/features/fantasy-assistant/tools/ResourceImage.vue) · [app/src/features/fantasy-assistant/tools/ResourceCard.vue](../../app/src/features/fantasy-assistant/tools/ResourceCard.vue) · [app/src/features/fantasy-assistant/tools/resources.json](../../app/src/features/fantasy-assistant/tools/resources.json) · [app/src/features/fantasy-assistant/tools/resource-catalog.ts](../../app/src/features/fantasy-assistant/tools/resource-catalog.ts)
- 快测 · `@fantasy.resources`
- 指定模块验证 · `web:fantasy.resources`
- 核对图标加载、筛选、预览和焦点恢复。

## fantasy.recognition · 窗口识别与游戏提醒

- [docs/modules/fantasy.md#窗口识别与跨页提醒](fantasy.md#窗口识别与跨页提醒)
- 入口 · [app/src/features/fantasy-assistant/recognition/](../../app/src/features/fantasy-assistant/recognition)
- 快测 · [.dev/tests/recognition.spec.ts](../../.dev/tests/recognition.spec.ts) · `@fantasy.recognition`
- 逻辑快测 · `npm run test:logic -- fantasy.recognition`（只运行 `@logic` 用例，不启动浏览器）
- 指定模块验证 · `web:fantasy.recognition`、`logic:fantasy.recognition`
- 关联模块 · fantasy.backup
- 地图、截图和窗口捕获改动补 Windows 验证。

## fantasy.ocr · 截图与角色导入

- [docs/modules/fantasy.md#装备截图识别](fantasy.md#装备截图识别)
- 入口 · [app/src/features/fantasy-assistant/characters/ocr/](../../app/src/features/fantasy-assistant/characters/ocr) · [app/src/features/fantasy-assistant/recognition/use-screenshot-ocr.ts](../../app/src/features/fantasy-assistant/recognition/use-screenshot-ocr.ts) · [app/src/features/fantasy-assistant/recognition/ScreenshotInput.vue](../../app/src/features/fantasy-assistant/recognition/ScreenshotInput.vue) · [app/src/features/fantasy-assistant/recognition/ScreenshotOcr.vue](../../app/src/features/fantasy-assistant/recognition/ScreenshotOcr.vue) · [app/src-tauri/src/game_ocr.rs](../../app/src-tauri/src/game_ocr.rs) · [app/tools/chat-ocr/](../../app/tools/chat-ocr)
- 快测 · `@fantasy.ocr`
- 指定模块验证 · `web:fantasy.characters`、`web:fantasy.recognition`、`windows`
- 关联模块 · fantasy.characters、fantasy.recognition
- 联测角色导入、识别和 Windows OCR 实测。

## fantasy.backup · 助手设置与恢复

- [docs/modules/fantasy.md#本机数据与备份](fantasy.md#本机数据与备份)
- 入口 · [app/src/features/fantasy-assistant/tools/AssistantBackup.vue](../../app/src/features/fantasy-assistant/tools/AssistantBackup.vue) · [app/src/features/fantasy-assistant/tools/AssistantSettings.vue](../../app/src/features/fantasy-assistant/tools/AssistantSettings.vue) · [app/src/features/fantasy-assistant/tools/BusinessSettings.vue](../../app/src/features/fantasy-assistant/tools/BusinessSettings.vue) · [app/src/features/fantasy-assistant/tools/SnapshotHistory.vue](../../app/src/features/fantasy-assistant/tools/SnapshotHistory.vue) · [app/src/features/fantasy-assistant/tools/snapshots.ts](../../app/src/features/fantasy-assistant/tools/snapshots.ts) · [app/src/features/fantasy-assistant/preferences.ts](../../app/src/features/fantasy-assistant/preferences.ts) · [app/src/features/fantasy-assistant/tools/assistant-backup.ts](../../app/src/features/fantasy-assistant/tools/assistant-backup.ts)
- 快测 · `@fantasy.backup`
- 逻辑快测 · `npm run test:logic -- fantasy.backup`（只运行 `@logic` 用例，不启动浏览器）
- 指定模块验证 · `web:fantasy.backup`、`logic:fantasy.backup`
- 关联模块 · fantasy.alarm、fantasy.recognition、fantasy.earnings、fantasy.economy
- 核对全部数据（含日常收益）与物价的导入导出、清空确认、每日和操作前快照、失败回滚、计时和语音偏好。

## settings · 通用设置

- [docs/modules/workbench.md#通用设置](workbench.md#通用设置)
- 入口 · [app/src/features/settings/](../../app/src/features/settings)
- 快测 · [.dev/tests/theme.spec.ts](../../.dev/tests/theme.spec.ts) · `@settings`
- 指定模块验证 · `web:settings`
- 关联模块 · home、account、localization
- 服务联测账号，搜索联测首页，语言联测本地化。

## settings.general · 设置卡片布局

- [docs/modules/workbench.md#通用设置](workbench.md#通用设置)
- 入口 · [app/src/features/settings/SettingsPage.vue](../../app/src/features/settings/SettingsPage.vue)
- 快测 · `@settings.general`
- 指定模块验证 · `web:settings`、`web:settings.pet`
- 关联模块 · settings.pet
- 核对卡片重排、焦点和桌宠开关。

## settings.pet · 桌面宠物

- [docs/modules/workbench.md#桌面宠物](workbench.md#桌面宠物)
- 入口 · [app/src/features/settings/desktop-pet.ts](../../app/src/features/settings/desktop-pet.ts) · [app/src/features/settings/pet-behavior.ts](../../app/src/features/settings/pet-behavior.ts) · [app/src/features/settings/pet-drop.ts](../../app/src/features/settings/pet-drop.ts) · [app/src/features/settings/PetAssistant.vue](../../app/src/features/settings/PetAssistant.vue) · [app/pet.html](../../app/pet.html) · [app/src/app/pet/](../../app/src/app/pet) · [app/src/app/pet-links.ts](../../app/src/app/pet-links.ts) · [app/src/contracts/pet.ts](../../app/src/contracts/pet.ts) · [app/src/desktop/pet.ts](../../app/src/desktop/pet.ts) · [app/src/shared/read-attachment.ts](../../app/src/shared/read-attachment.ts) · [app/src-tauri/src/pet.rs](../../app/src-tauri/src/pet.rs) · [app/src-tauri/src/pet/](../../app/src-tauri/src/pet) · [app/src-tauri/capabilities/pet-window.json](../../app/src-tauri/capabilities/pet-window.json)
- 快测 · [.dev/tests/desktop-pet.spec.ts](../../.dev/tests/desktop-pet.spec.ts) · `@settings.pet`
- 指定模块验证 · `web:settings.pet`、`web:shell`、`web:home.composer`、`web:home-tasks`、`web:notes`、`web:agent.composer`、`web:agent.chat`、`web:agent.assistant`、`web:agent.project`、`web:todos`、`web:habits`、`web:fantasy.alarm`、`web:reminders`、`windows`
- 关联模块 · shell、desktop.tauri、home.composer、home-tasks、notes、shared.chat、agent.composer、agent.chat、agent.assistant、agent.project、todos、habits、fantasy.alarm、reminders
- 核对键鼠位置、键名隐私、托盘、菜单裁剪与焦点。拖入先预览，检查权限、草稿、取消和超限。

## settings.appearance · 外观编辑与预览

- [docs/modules/workbench.md#通用设置](workbench.md#通用设置) · [docs/standards/theme.md#新增与维护主题](../standards/theme.md#新增与维护主题)
- 入口 · [app/src/features/settings/AppearanceDialog.vue](../../app/src/features/settings/AppearanceDialog.vue) · [app/src/features/settings/ThemeSettings.vue](../../app/src/features/settings/ThemeSettings.vue) · [app/src/features/settings/ThemeLibrary.vue](../../app/src/features/settings/ThemeLibrary.vue) · [app/src/features/settings/ThemeAdjustments.vue](../../app/src/features/settings/ThemeAdjustments.vue) · [app/src/features/settings/ThemeColorField.vue](../../app/src/features/settings/ThemeColorField.vue) · [app/src/features/settings/ThemeColors.vue](../../app/src/features/settings/ThemeColors.vue) · [app/src/features/settings/ThemeScene.vue](../../app/src/features/settings/ThemeScene.vue) · [app/src/features/settings/ThemeSlider.vue](../../app/src/features/settings/ThemeSlider.vue)
- 快测 · `@settings.appearance`
- 逻辑快测 · `npm run test:logic -- settings.appearance`（只运行 `@logic` 用例，不启动浏览器）
- 指定模块验证 · `web:settings.appearance`、`logic:settings.appearance`
- 全局色板、持久化或主题变量跑完整前端。

## settings.language · 界面语言

- [docs/modules/workbench.md#通用设置](workbench.md#通用设置)
- 入口 · [app/src/features/settings/LanguageSettings.vue](../../app/src/features/settings/LanguageSettings.vue)
- 快测 · `@settings.language`
- 指定模块验证 · `web:settings`、`web:localization`
- 关联模块 · localization
- 验证语言切换与跟随系统。

## settings.zoom · 界面缩放

- [docs/modules/workbench.md#通用设置](workbench.md#通用设置)
- 入口 · [app/src/features/settings/ZoomSettings.vue](../../app/src/features/settings/ZoomSettings.vue) · [app/src/features/settings/window-zoom.ts](../../app/src/features/settings/window-zoom.ts) · [app/src/desktop/window-zoom.ts](../../app/src/desktop/window-zoom.ts)
- 快测 · [.dev/tests/window-zoom.spec.ts](../../.dev/tests/window-zoom.spec.ts) · `@settings.zoom`
- 指定模块验证 · `web:settings.zoom`、`web:shell`、`windows`
- 关联模块 · shell、desktop.tauri
- 验证主窗口快捷键、通用设置、比例恢复和缩放后的导航。

## settings.search · 搜索引擎

- [docs/modules/workbench.md#通用设置](workbench.md#通用设置)
- 入口 · [app/src/features/settings/SearchEngineSettings.vue](../../app/src/features/settings/SearchEngineSettings.vue)
- 快测 · `@settings.search`
- 指定模块验证 · `web:settings`、`web:home`
- 关联模块 · home.composer
- 验证选择、重载和首页搜索。

## account · 账号与会话

- [docs/modules/workbench.md#账号](workbench.md#账号)
- 入口 · [app/src/features/account/](../../app/src/features/account)
- 快测 · `@account`
- 指定模块验证 · `web:account`
- 关联模块 · admin、todos、habits、notes、bookmarks、agent
- 会话变更覆盖在线功能与管理权限。

## account.profile · 个人资料

- [docs/modules/workbench.md#账号](workbench.md#账号)
- 入口 · [app/src/features/account/AccountSettings.vue](../../app/src/features/account/AccountSettings.vue) · [app/src/features/account/avatar.ts](../../app/src/features/account/avatar.ts)
- 快测 · `@account.profile`
- 指定模块验证 · `web:account`
- 检查保存、取消、头像恢复与失败重试。

## account.auth · 登录与鉴权

- [docs/modules/workbench.md#账号](workbench.md#账号)
- 入口 · [app/src/features/account/AccountDialogs.vue](../../app/src/features/account/AccountDialogs.vue) · [app/src/features/account/account.ts](../../app/src/features/account/account.ts) · [app/src/features/account/session.ts](../../app/src/features/account/session.ts)
- 快测 · `@account.auth`
- 指定模块验证 · `web:full`、`server`
- 公共身份判定联测完整前端、服务端和凭据隔离。

## account.service · 服务连接

- [docs/modules/workbench.md#账号](workbench.md#账号)
- 入口 · [app/src/features/account/ServiceSettings.vue](../../app/src/features/account/ServiceSettings.vue)
- 快测 · [.dev/tests/home-sync.spec.ts](../../.dev/tests/home-sync.spec.ts) · `@account.service`
- 指定模块验证 · `web:account`、`web:settings`
- 关联模块 · settings
- 检查笔记待传提示、旧会话撤销和切换后的迟到响应。

## account.sync · 数据与同步

- [docs/modules/workbench.md](workbench.md) · [docs/standards/local-first.md](../standards/local-first.md)
- 入口 · [app/src/features/project-todos/WorkspaceSettings.vue](../../app/src/features/project-todos/WorkspaceSettings.vue) · [app/src/features/project-todos/ProjectSyncSettings.vue](../../app/src/features/project-todos/ProjectSyncSettings.vue)
- 快测 · `@account.sync`
- 指定模块验证 · `web:account`、`web:todos`、`web:notes`、`web:habits`、`web:bookmarks`
- 关联模块 · todos、notes、habits、bookmarks
- 覆盖本机空间、模块开关、暂停、冲突和退出后本地编辑。

## admin · 管理中心

- [docs/modules/workbench.md#管理中心](workbench.md#管理中心)
- 入口 · [app/src/features/account/admin/](../../app/src/features/account/admin)
- 快测 · `@admin`
- 指定模块验证 · `web:admin`
- 关联模块 · account、server.api
- 路由或权限变化联测账号和服务端。

## admin.overview · 管理概览与服务监控

- [docs/modules/workbench.md#管理中心](workbench.md#管理中心)
- 入口 · [app/src/features/account/admin/AdminOverview.vue](../../app/src/features/account/admin/AdminOverview.vue) · [app/src/features/account/admin/ServiceActivity.vue](../../app/src/features/account/admin/ServiceActivity.vue)
- 快测 · `@admin.overview`
- 指定模块验证 · `web:admin`
- 关联模块 · admin.users、server.api
- 核对统计口径、权限、下钻筛选与异常提示。

## admin.users · 用户与注册码

- [docs/modules/workbench.md#管理中心](workbench.md#管理中心)
- 入口 · [app/src/features/account/admin/AdminPanel.vue](../../app/src/features/account/admin/AdminPanel.vue) · [app/src/features/account/admin/AdminRecords.vue](../../app/src/features/account/admin/AdminRecords.vue) · [app/src/features/account/admin/admin-api.ts](../../app/src/features/account/admin/admin-api.ts)
- 快测 · `@admin.users`
- 指定模块验证 · `web:admin`
- 共用管理入口同时覆盖日志与分页。

## shell · 应用外壳与导航

- [docs/standards/architecture.md#目录与依赖](../standards/architecture.md#目录与依赖) · [docs/modules/workbench.md#应用外壳](workbench.md#应用外壳)
- 入口 · [app/src/app/](../../app/src/app) · [app/src/main.ts](../../app/src/main.ts)
- 快测 · `@shell`
- 指定模块验证 · `web:full`
- 改接线、焦点或懒加载跑完整前端。导航覆盖标准、紧凑和自动收起三种布局。

## localization · 本地化

- [docs/standards/architecture.md](../standards/architecture.md) · [docs/standards/development.md#界面本地化](../standards/development.md#界面本地化) · [docs/modules/workbench.md#本地化](workbench.md#本地化)
- 入口 · [app/src/localization/](../../app/src/localization)
- 快测 · [.dev/tests/localization.spec.ts](../../.dev/tests/localization.spec.ts) · `@localization`
- 指定模块验证 · `web:localization`
- 功能词条按模块验证，公共加载与格式规则跑完整前端。

## components · 组件示例

- [docs/standards/architecture.md](../standards/architecture.md) · [docs/design-system.md#组件库验收](../design-system.md#组件库验收) · [docs/modules/workbench.md#组件库](workbench.md#组件库)
- 入口 · [app/src/features/components/](../../app/src/features/components)
- 快测 · [.dev/tests/components.spec.ts](../../.dev/tests/components.spec.ts) · `@components`
- 指定模块验证 · `web:components`
- 可分发组件另测公开接口与消费端。

## core.theme · 全局主题与配色

- [docs/standards/architecture.md](../standards/architecture.md) · [docs/standards/theme.md#新增与维护主题](../standards/theme.md#新增与维护主题)
- 入口 · [app/src/app/theme.css](../../app/src/app/theme.css) · [app/src/app/theme-palettes.css](../../app/src/app/theme-palettes.css) · [app/src/app/appearance.ts](../../app/src/app/appearance.ts) · [app/src/features/settings/theme-catalog.ts](../../app/src/features/settings/theme-catalog.ts) · [app/src/features/settings/theme-preferences.ts](../../app/src/features/settings/theme-preferences.ts) · [app/src/features/settings/theme-colors.ts](../../app/src/features/settings/theme-colors.ts) · [app/src/features/settings/theme-art.ts](../../app/src/features/settings/theme-art.ts) · [app/src/features/settings/theme-appearance.ts](../../app/src/features/settings/theme-appearance.ts)
- 快测 · `@core.theme` · `@core.theme`
- 指定模块验证 · `web:full`
- 关联模块 · settings.appearance、shell、settings.pet
- 验证生产资源、弹窗、浮层和各页面。

## core.storage · 工作区 SQLite

- [docs/standards/architecture.md](../standards/architecture.md) · [docs/standards/local-first.md#迁移、备份与恢复](../standards/local-first.md#迁移备份与恢复)
- 入口 · [app/src-tauri/src/workspace.rs](../../app/src-tauri/src/workspace.rs) · [app/src-tauri/src/workspace/](../../app/src-tauri/src/workspace)
- 快测 · [.dev/tests/workspace-writes.spec.ts](../../.dev/tests/workspace-writes.spec.ts) · `@core.storage` · `@account.sync` · `@todos.archive`
- 逻辑快测 · `npm run test:logic -- core.storage`（只运行 `@logic` 用例，不启动浏览器）
- 指定模块验证 · `web:full`、`windows`、`logic:core.storage`
- 关联模块 · core.sync
- 在隔离数据上验证迁移、重启与恢复点。

## core.sync · 空间切换与后台同步

- [docs/standards/architecture.md](../standards/architecture.md) · [docs/standards/local-first.md#退出登录与空间切换](../standards/local-first.md#退出登录与空间切换)
- 入口 · [app/src/shared/workspace.ts](../../app/src/shared/workspace.ts) · [app/src/desktop/workspace.ts](../../app/src/desktop/workspace.ts)
- 快测 · `@core.sync` · `@account.sync` · `@todos.sync` · `@notes.sync` · `@bookmarks` · `@habits`
- 指定模块验证 · `web:full`、`windows`
- 关联模块 · todos、habits、notes、bookmarks
- 检查离线读写、退出与原账号补传。

## core.notification · 消息与跨页通知

- [docs/standards/architecture.md](../standards/architecture.md) · [docs/design-system.md#浮层通知](../design-system.md#浮层通知)
- 入口 · [app/src/ui/MessageHost.vue](../../app/src/ui/MessageHost.vue) · [app/src/app/App.vue](../../app/src/app/App.vue)
- 快测 · `@core.notification`
- 指定模块验证 · `web:full`
- 关联模块 · reminders、fantasy.alarm、components
- 检查窄窗定位、手动关闭、30 秒自动收起和动效。

## shared.chat · 共享对话输入

- [docs/standards/architecture.md](../standards/architecture.md) · [docs/modules/agent.md#侧栏与输入](agent.md#侧栏与输入)
- 入口 · [app/src/shared/chat/ChatComposer.vue](../../app/src/shared/chat/ChatComposer.vue) · [app/src/shared/chat/](../../app/src/shared/chat)
- 快测 · `@shared.chat` · `@agent.composer` · `@agent.chat` · `@agent.project`
- 指定模块验证 · `web:shared.chat`
- 关联模块 · agent.chat、agent.project、agent.assistant
- 覆盖实际输入、发送和停止，以及各模式插槽。

## shared.markdown · 共享 Markdown

- [docs/standards/architecture.md](../standards/architecture.md) · [docs/modules/notes.md#编辑和恢复](notes.md#编辑和恢复) · [docs/modules/habits.md](habits.md) · [docs/modules/agent.md#对话与历史](agent.md#对话与历史)
- 入口 · [app/src/shared/markdown/](../../app/src/shared/markdown)
- 快测 · `@shared.markdown`
- 指定模块验证 · `web:agent`、`web:habits`、`web:notes`
- 关联模块 · agent、habits、notes
- 核对笔记、习惯计划与 Agent 回复的排版、复制与链接处理。

## ui.components · 独立组件包

- [docs/design-system.md#vue-组件库](../design-system.md#vue-组件库)
- 入口 · [app/src/ui/](../../app/src/ui) · [app/src/lib.ts](../../app/src/lib.ts)
- 快测 · `@ui.components` · `@components`
- 指定模块验证 · `web:full`
- 关联模块 · shell、components、admin.overview
- 检查示例、包导出、消费端类型和生产页面。

## server.api · 账号服务 API

- [server/README.md](../../server/README.md)
- 入口 · [server/src/](../../server/src) · [server/migrations/](../../server/migrations)
- 指定模块验证 · `server`
- 关联模块 · account、todos、habits、notes、bookmarks、agent.provider、admin
- 鉴权与迁移另用隔离空库。路由覆盖对应客户端。

## desktop.tauri · 桌面桥接与原生层

- [docs/standards/architecture.md](../standards/architecture.md) · [docs/standards/development.md#windows-构建与冒烟](../standards/development.md#windows-构建与冒烟)
- 入口 · [app/src/desktop/](../../app/src/desktop) · [app/src-tauri/](../../app/src-tauri)
- 指定模块验证 · `web:full`、`windows`
- 关联模块 · shell、agent、fantasy、core.sync
- 在 Windows 验证原生窗口、权限和实际设备。
