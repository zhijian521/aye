// A leading slash selects the repository root. Other paths are relative to the area.
// The longest matching path wins. Guards for shared and native code live in test-scopes.
function area(root, doc) {
  return (id, name, paths, expand, options = {}) => {
    const { files = [], tags = [], consumers = [], checks = ['web:' + id], docs = [], level = 1 } = options
    return {
      id, name, consumers, expand, checks, level, testFiles: files, tags,
      parent: options.parent ?? (id.includes('.') && !/^(core|ui|shared|desktop|server)\./.test(id) ? id.split('.')[0] : undefined),
      docs: [doc, ...docs],
      paths: paths.map(path => path.startsWith('/') ? path.slice(1) : root + path),
      browser: options.browser !== false,
    }
  }
}

const workbench = 'docs/modules/workbench.md'
const reminders = area('app/src/features/reminders/', 'docs/modules/reminders.md')
const home = area('app/src/features/workbench/', workbench)
const todos = area('app/src/features/project-todos/', 'docs/modules/todos.md')
const calendar = area('app/src/features/project-todos/calendar/', 'docs/modules/task-dates.md')
const notes = area('app/src/features/notes/', 'docs/modules/notes.md')
const account = area('app/src/features/account/', workbench)
const settings = area('app/src/features/settings/', workbench)
const agent = area('app/src/features/agent/', 'docs/modules/agent.md')
const fantasy = area('app/src/features/fantasy-assistant/', 'docs/modules/fantasy.md')
const core = area('app/src/', 'docs/standards/architecture.md')
const bookmarks = area('app/src/features/workbench/', 'docs/modules/bookmarks.md')
const homeTiles = ['HomeTileList.vue', 'SortableHomeTile.vue', '/app/src/shared/sortable-grid.ts']
const habits = area('app/src/features/project-todos/habits/', 'docs/modules/habits.md')

export const moduleCatalog = [
  reminders('reminders.card', '闹钟卡片', ['ReminderCard.vue'], '检查分类、开关焦点、长标题、明暗主题和关联操作。'),
  reminders('reminders', '工作台闹钟提醒', [
    '', '/app/src/shared/reminders.ts', '/app/src/shared/ReminderField.vue', '/app/src/shared/ReminderTime.vue',
    '/app/src/contracts/reminders.ts', '/app/src/app/reminder-sources.ts', '/app/src/app/reminder-notices.ts',
    '/app/src/desktop/reminders.ts', '/app/src-tauri/src/notification.rs', '/server/src/modules/reminders/',
  ], '联测本机时间、改期与完成、习惯达标、活动提醒归属、跨页通知和按账号同步。', {
    files: ['reminders', 'reminder-schedule'], level: 3, consumers: ['home-tasks', 'calendar', 'todos.editor', 'habits', 'fantasy.alarm', 'settings.pet', 'account.sync'],
    checks: ['web:reminders', 'web:fantasy.alarm', 'web:home-tasks', 'web:calendar', 'web:habits', 'web:todos.editor', 'web:settings.pet', 'web:account.sync'],
  }),
  home('home', '首页', ['', 'dashboard-list.css'], '检查简洁和详细模式切换、草稿保留与卡片布局，联测各分区与导航。', {
    files: ['workbench-home'], consumers: ['home-tasks', 'home-notes', 'bookmarks', 'shell'],
    checks: ['web:home', 'web:home-tasks', 'web:home-notes', 'web:bookmarks', 'web:shell'],
  }),
  home('home.composer', '首页与 F1 快速输入', ['QuickComposer.vue', 'QuickInputDialog.vue', 'useQuickComposer.ts', 'engines/'], '覆盖桌面 F1、焦点恢复、跨页本机搜索、引擎和草稿转交。修改目标页面时加测对应业务。', {
    consumers: ['shell', 'agent.chat', 'agent.assistant', 'agent.project', 'settings.search', 'home-tasks', 'home-notes', 'bookmarks'],
  }),
  home('home.shortcuts', '快捷入口', ['home.ts', 'WorkbenchDashboard.vue', '/app/src/app/pages.ts', ...homeTiles], '检查常用操作、各导航分组和桌面端可用性，核对长按与键盘排序、顺序保存和页面跳转。', {
    consumers: ['shell', 'account.sync', 'bookmarks', 'habits', 'fantasy.navigation', 'agent.sidebar', 'settings.general'], checks: ['web:home', 'web:home-tasks', 'web:home-notes', 'web:bookmarks', 'web:shell'],
  }),
  home('home.shortcuts.sync', '工作台偏好同步', ['workbench-sync.ts', 'home-shortcuts.ts', '/app/src/contracts/home-shortcuts.ts', '/server/src/modules/home-shortcuts/', '/server/migrations/021_workbench_preferences.sql'], '检查搜索引擎、快捷入口与手动导航状态的跨设备同步，覆盖离线、冲突和空间隔离。', {
    files: ['home-shortcuts-sync'], level: 4, docs: ['docs/standards/local-first.md'], consumers: ['home.shortcuts', 'account.sync', 'settings.search', 'shell', 'server.api'], checks: ['web:home.shortcuts.sync', 'web:account.sync', 'web:shell', 'server', 'windows'],
  }),
  home('home-tasks', '今日待办', ['/app/src/features/project-todos/use-today-tasks.ts'], '改期或完成规则联测待办日程和日历。', {
    parent: 'home', docs: ['docs/modules/todos.md'], consumers: ['todos', 'calendar'],
  }),
  home('home-notes.display', '最近笔记展示', ['NoteCover.vue', 'RecentNotes.vue'], '检查置顶菜单、排序、封面、加密提示、摘要、键盘与宽窄窗主题。'),
  home('home-notes', '最近笔记', ['/app/src/features/notes/notes-workspace.ts'], '目录与同步状态共用，联测笔记。', {
    parent: 'home', files: ['home-notes'], docs: ['docs/modules/notes.md'], consumers: ['notes'], checks: ['web:home-notes', 'web:notes'],
  }),
  bookmarks('bookmarks', '书签管理', [
    'BookmarkCard.vue', 'BookmarkSiteIcon.vue', 'bookmark-icons.ts', 'bookmark-import.ts', ...homeTiles,
  ], '图标抓取、云端协议和权限变化联测服务端。', { files: ['bookmarks'], consumers: ['home', 'server.api'] }),

  bookmarks('bookmarks.sync', '书签存储与同步', ['workbench-sync.ts', 'use-bookmarks.ts', 'bookmark-tools.ts'],
    '验证多设备同步、容量冲突和账号隔离。', { level: 4, tags: ['bookmarks'], checks: ['web:bookmarks'], consumers: ['account.sync'] }),

  todos('todos', '待办清单与项目', ['', 'todo-queries.ts', 'todo-actions.ts'], '共用操作联测日历和首页，契约联测服务端。工作台查询验证空间、撤权和字段范围。', {
    files: ['project-todos', 'project-todo-contract'], consumers: ['calendar', 'home-tasks', 'todo-agenda'],
    checks: ['web:todos', 'web:calendar', 'web:home-tasks'],
  }),
  todos('todos.board', '项目看板', ['ProjectBoard.vue', 'ProjectColumn.vue', 'ProjectTaskRow.vue'], '检查列排序、编辑、项目归档与恢复。'),
  todos('todo-agenda', '日程列表与搜索', ['TaskAgenda.vue', 'AgendaSectionIcon.vue', 'TodoCardGrid.vue', 'TaskDeleteButton.vue'], '日程联测今日待办。', {
    parent: 'todos', consumers: ['home-tasks'],
  }),
  todos('todos.editor', '快速录入与编辑', ['TodoEditorDialog.vue', 'task-editor.ts', 'TaskDates.vue'], '首页、日历和待办清单共用新增与修改弹窗，保留日期与草稿。', {
    consumers: ['calendar', 'home-tasks'], checks: ['web:calendar', 'web:home-tasks', 'web:todos'],
  }),
  todos('todos.archive', '已完成归档', ['TodoArchiveDialog.vue', 'TodoArchiveDetail.vue', 'TodoArchiveOverview.vue'], '从清单和日历验证分页、详情、恢复及离线归档。存储变更另测两端。', {
    files: ['todo-archive'], consumers: ['calendar'],
  }),
  todos('todos.sync', '待办存储与同步', ['desktop-board.ts', 'local-project-todos.ts', 'local-todo-storage.ts', 'project-todos-sync.ts', 'transfer.ts'], '核对离线写入、重启、导出、冲突与账号切换。', {
    level: 4, docs: ['docs/standards/local-first.md'], consumers: ['calendar', 'home-tasks', 'habits', 'account.sync', 'reminders', 'agent.assistant', 'todos.archive'],
    checks: ['web:calendar', 'web:todos', 'web:home-tasks', 'web:habits'],
  }),
  calendar('calendar', '个人日历', [''], '日期计算联测清单规划和首页。', { files: ['calendar'], consumers: ['todos', 'home-tasks'] }),
  calendar('calendar.view', '月视图与日清单', ['TodoCalendar.vue', 'CalendarTaskList.vue'], '检查拖动、键盘改期与窄窗。', { tags: ['calendar.view'], checks: ['web:calendar'] }),
  calendar('calendar.dates', '日期规划与节假日', ['calendar-model.ts', 'calendar-labels.ts', '/app/src/features/project-todos/task-planning.ts', '/app/src/shared/calendar-date.ts'], '先跑 test:dates。共享日期变更联测计划、打卡同步、提醒和助手。', {
    consumers: ['todos', 'todo-agenda', 'home-tasks', 'habits', 'habits.sync', 'reminders', 'agent.assistant'],
    checks: ['web:calendar', 'web:todos', 'web:home-tasks', 'web:habits', 'web:todo-agenda'],
  }),
  habits('habits', '习惯计划与打卡', [''], '工作台独立入口，检查自动建笔记、全文阅读、活动与感想、周统计、计划日历、提醒、离线打卡与增量迁入。', {
    files: ['habits'], consumers: ['notes', 'calendar', 'reminders', 'server.api', 'agent.assistant'],
  }),
  habits('habits.sync', '习惯存储与同步', [
    'habit-delta.ts', 'habit-merge.ts', 'habit-sync.ts', 'local-habits.ts', '/.dev/tests/fixtures/desktop-habits.ts',
  ], '检查打卡增量、离线冲突、跨设备同步和退出后编辑。', {
    level: 4, files: ['habit-contract'], checks: ['web:habits'], consumers: ['account.sync'],
  }),
  notes('notes', '笔记', [''], '目录与标题联测首页，协议联测服务端。', { files: ['notes'], consumers: ['home-notes'] }),
  notes('notes.editor', '笔记编辑与预览', ['MarkdownEditor.vue', 'NotePasswordForm.vue', '/app/src/shared/PinField.vue', 'use-note-editor.ts', 'live-markdown.ts', 'editor-phrases.ts'], '验证编辑、阅读和源码模式，检查正文排版、切页保存与恢复。'),
  notes('notes.tree', '文档树与路径', ['NotesLibrary.vue', 'NotesBreadcrumb.vue', 'NotesOutline.vue'], '检查目录移动、深层路径与选中项。', { files: ['note-catalog'] }),
  notes('notes.sync', '笔记存储与同步', ['NotesSyncDialog.vue', 'note-encryption.ts', 'note-protection.ts', 'notes-storage.ts', 'note-tools.ts', 'notes-sync.ts', 'notes-data.ts', '/.dev/tests/fixtures/desktop-notes.ts'], '确认多窗口覆盖保护、断网重试与退出登录。', {
    docs: ['docs/standards/local-first.md'], level: 4, consumers: ['home-notes', 'account.sync', 'account.service'], checks: ['web:notes', 'web:home-notes'],
  }),

  agent('agent', 'Agent 工作区', [''], '全局路由联测对话、工作台与工程。涉及进程或凭据时加 Windows 验证。', {
    files: ['agent'], consumers: ['shell', 'home.composer'],
  }),
  agent('agent.sidebar', '侧栏与会话列表', ['AgentShortcuts.vue', 'AgentSectionActions.vue', 'SessionLinks.vue', 'ChatSessionLinks.vue',
    'ProjectSessionLinks.vue', 'sidebar-actions.css', 'workspace-icons.ts'], '验证折叠、焦点、快捷键、未读与会话菜单。', {
    consumers: ['shell'], checks: ['web:agent.sidebar', 'web:shell'],
  }),
  agent('agent.layout', '对话与开发布局', ['workspace-layout.css'], '核对首屏输入框、长消息滚动与工程审查面板。', { consumers: ['agent.chat', 'agent.project'] }),
  agent('agent.chat', '对话与流式回复', ['ChatPanel.vue', 'chat.ts', 'ChatAttachments.vue', 'ReplyProgress.vue', '/app/src-tauri/src/agent/chat/shared.rs', '/app/src-tauri/src/agent/chat/tests/plain.rs'], '切换账号、站点、工作台时检查并发、停止和迟到响应。', { consumers: ['agent.assistant'] }),
  agent('agent.assistant', '内置工作台会话', ['chat.ts', 'workbench.ts', 'WorkbenchReview.vue', '/app/src/app/workbench-tools.ts', '/app/src/features/project-todos/habits/habit-tools.ts', '/app/src/shared/workbench-page.ts', '/app/src/contracts/workbench-tools.ts', '/app/src-tauri/src/agent/chat/workbench.rs', '/app/src-tauri/src/agent/chat/tests/candidate.rs'], '核对工作台工具、MCP、草稿、授权、撤销、重试和结果。', { level: 4, checks: ['web:agent.assistant', 'web:agent.chat', 'web:agent.project', 'web:agent.permission', 'web:notes.editor', 'web:notes.sync', 'web:habits', 'web:todos', 'web:reminders', 'web:calendar', 'web:bookmarks', 'windows'], consumers: ['todos', 'habits', 'notes.editor', 'notes.sync', 'reminders', 'calendar', 'bookmarks.sync', 'agent.project'] }),
  agent('agent.composer', '输入框、模型和附件', ['ComposerChoices.vue', 'ProjectComposer.vue', 'ChatAttachments.vue'], '覆盖对话、工作台与工程的草稿、模型、推理、附件与发送。修改审批规则时加测原生权限。', {
    tags: ['agent.model'], consumers: ['agent.chat', 'agent.assistant', 'agent.project'],
  }),
  agent('agent.model', '模型与推理强度', ['provider-settings.ts', 'ComposerChoices.vue'], '核对模型默认值、按轮选择与换站。', { consumers: ['agent.composer', 'agent.provider'] }),
  agent('agent.extensions', '技能与本机 MCP 工具', ['ExtensionDialog.vue', 'ClientAccess.vue', '/app/src/contracts/agent-extensions.ts', '/app/src/desktop/agent-extensions.ts', '/app/src-tauri/src/agent/projects/extensions.rs', '/app/src-tauri/src/agent/projects/extensions/'], '验证按轮授权、导入、工具隔离、审批与撤销。', { level: 4, consumers: ['agent.chat', 'agent.assistant', 'agent.project'], checks: ['web:agent.extensions', 'web:agent.chat', 'web:agent.project', 'web:agent.assistant', 'web:agent.permission', 'windows'] }),
  agent('agent.memory', '本机记忆与按轮引用', ['MemoryDialog.vue', 'memory.ts', '/app/src/contracts/agent-memory.ts', '/app/src/desktop/agent-memory.ts', '/app/src-tauri/src/agent/projects/memory.rs'], '验证个人和目录隔离、来源、编辑撤销、换站与按轮引用。', { level: 4, consumers: ['agent.chat', 'agent.assistant', 'agent.project'], checks: ['web:agent.memory', 'web:agent.chat', 'web:agent.project', 'web:agent.assistant', 'windows'] }),
  agent('agent.history', '会话搜索与归档', ['ChatLibrary.vue'], '检查搜索、归档、恢复、删除和工程记录。', { consumers: ['agent.sidebar', 'agent.project'] }),
  agent('agent.project', '工程开发', ['ProjectWorkPanel.vue', 'ProjectReview.vue', 'ProjectReading.vue', 'ProjectNative.vue', 'project-work.ts', 'project-files.ts', 'project-directory.ts', 'ReplyProgress.vue'], '检查目录、文件建议、审批、取消和回执。', { consumers: ['agent.sidebar', 'agent.composer'] }),
  agent('agent.teams', '自建团队', ['AgentTeams.vue', 'ProjectTeamChoice.vue', 'ProjectTeamProgress.vue', 'ProjectTeamCheck.vue', 'TeamActivity.vue', 'team-activity.ts', '/app/src/contracts/agent-teams.ts', '/app/src-tauri/src/workspace/objects/agent_teams.rs', '/app/src-tauri/src/agent/projects/work/team.rs', '/app/src-tauri/src/agent/projects/work/handoff.rs', '/app/src-tauri/src/agent/projects/work/handoff/member.rs', '/app/src-tauri/src/agent/projects/work/handoff/report.rs', '/app/src-tauri/src/agent/projects/work/execution.rs', '/app/src-tauri/src/agent/projects/work/background.rs', '/app/src-tauri/src/agent/projects/work/worktrees.rs', '/app/src-tauri/src/agent/projects/work/worktrees/cleanup.rs', '/app/src-tauri/src/agent/projects/work/tests/teams/worktrees.rs', '/app/src-tauri/src/agent/projects/work/tests/teams.rs', '/app/src-tauri/src/agent/projects/work/tests/teams/execution.rs', '/.dev/tests/agent-desktop/team-fixture.mjs'], '验证团队配置、工程选择、串行与并行步骤、独立工作树及清理、逐次审批、返工回执、后台任务、中断恢复、原会话汇报、空间隔离、任务快照和撤销授权。', { level: 4, checks: ['web:agent.teams', 'windows'], consumers: ['agent.project', 'agent.permission', 'agent.provider', 'agent.composer', 'agent.sidebar'] }),
  agent('agent.tools', '工程工具与隔离验证', ['/app/src-tauri/src/agent/projects/work/sandbox.rs', '/app/src-tauri/src/agent/projects/inspection.rs', '/app/src-tauri/src/agent/projects/tests.rs', '/app/src-tauri/src/agent/projects/work/overview.rs', '/app/src-tauri/src/agent/projects/work/runner.rs', '/app/src-tauri/src/agent/projects/work/runner/', '/app/src-tauri/src/agent/projects/work/tests/native.rs', '/app/src-tauri/src/agent/projects/work/tests/native/'], '在 Windows 验证 Git 预览、文件边界、取消和隔离执行。', { checks: ['web:agent', 'windows'], consumers: ['agent.project'] }),
  agent('agent.permission', '工程审批', ['/app/src-tauri/src/agent/projects/work/permissions.rs'], '核对读写范围、逐次审批、拒绝与撤销。', { checks: ['web:agent', 'windows'], consumers: ['agent.project'] }),
  agent('agent.provider', '供应商与云端快照', ['ProviderPanel.vue', 'ProviderCloudDialog.vue', '/app/src/shared/PinField.vue', 'provider-settings.ts', '/app/src-tauri/src/agent/provider/cloud.rs'], '核对默认模型、DPAPI、加密密钥恢复与账号隔离，云端接口联测服务端。', { consumers: ['agent.chat', 'agent.project', 'agent.assistant'] }),
  agent('agent.engine', '引擎安装与检测', ['project-engines.ts', '/app/src/contracts/agent-engine.ts', '/app/src/desktop/agent-engine.ts', '/app/src-tauri/src/agent/opencode.rs', '/app/src-tauri/src/agent/opencode/', '/.dev/scripts/opencode-manifest.mjs', '/app/src-tauri/src/agent/windows.rs', '/app/src-tauri/src/agent/desktop_acceptance.rs', '/.dev/tests/agent-opencode-p0/', '/.dev/tests/agent-desktop/'], '核对对话、工作台与工程的就绪状态。安装及进程变更在 Windows 验证。', { consumers: ['agent.chat', 'agent.project', 'agent.assistant'], checks: ['web:agent', 'windows'] }),
  agent('agent.storage', '本机会话与凭据存储', ['/app/src-tauri/src/agent/provider/store.rs', '/app/src-tauri/src/agent/chat/history.rs', '/app/src-tauri/src/agent/projects/work/history.rs'], '验证旧库迁移、历史恢复和所有者隔离。', {
    tags: ['agent.history', 'agent.provider'], checks: ['web:agent', 'windows'], consumers: ['agent.history', 'agent.provider'],
  }),

  fantasy('fantasy', '梦幻助手', ['', '/app/src-tauri/src/fantasy_store.rs'], '共用工具、图标和设备偏好影响多个页面。原生能力另验 Windows。', { consumers: ['shell'] }),
  fantasy('fantasy.sync', '工作区与多设备同步', ['tools/FantasyLocalCopy.vue','tools/FantasySyncDialog.vue','sync.ts','sync-review.ts','/app/src-tauri/src/assistant_backup/sync.rs','/app/src-tauri/src/assistant_backup/sync/','/app/src-tauri/src/earnings/sync.rs','/server/src/modules/fantasy/','/server/tests/fantasy.test.mjs','/server/tests/fixtures/fantasy-delta.json','/app/src/desktop/fantasy-space.ts','/app/src-tauri/src/assistant_backup/local.rs'], '核对首次复制确认、换号、访客资料、离线重启、旧租约和后台计时。', {
    level:4, files:['fantasy-space'], consumers:['fantasy.backup','fantasy.earnings','fantasy.characters','fantasy.economy','account.sync'], checks:['web:fantasy.sync','web:account.sync','windows','server'],
  }),
  fantasy('fantasy.tools', '工具箱共用控件与测试', ['tools/ToolHeading.vue', 'tools/ToolSection.vue', 'tools/ToolMultiPicker.vue', 'tools/tools.css'], '公共工具面板联测识别页，设备偏好和数据解析另看跨页规则。', {
    files: ['fantasy-tools'], consumers: ['fantasy.recognition'], checks: ['web:fantasy.tools', 'web:fantasy.recognition'],
  }),
  fantasy('fantasy.navigation', '导航与工具箱', ['tools/ToolDirectory.vue', '/app/src/app/pages.ts'], '页面接线跑完整前端，核对日常收益默认入口。', { consumers: ['shell'], checks: ['web:fantasy.navigation', 'web:fantasy.resources'] }),
  fantasy('fantasy.overview', '总览', ['overview/', 'FantasySummary.vue'], '验证周、月、全部的双币净收益、点卡与在线时长、趋势、交易预览、队伍与目标环跳转。', { files: ['overview'] }),
  fantasy('fantasy.characters', '角色档案', ['characters/', '/app/src/shared/sortable-grid.ts'], '角色数据规则联测目标、养成计算、账本关联与经营流水归属。', {
    files: ['characters'], docs: ['docs/modules/fantasy-character-data.md'], consumers: ['fantasy.goals', 'fantasy.growth', 'fantasy.earnings', 'fantasy.economy'],
  }),
  fantasy('fantasy.earnings', '日常收益与点卡', ['earnings/', 'FantasySummary.vue'], '账本速记独立于行情，核对角色分账、计时、点卡、设置内备份和台账统计。共用金额与日期规则联测目标及总览。', {
    files: ['earnings-ledger', 'earnings-workbench'], consumers: ['fantasy.economy', 'fantasy.goals', 'fantasy.overview'],
  }),
  fantasy('fantasy.economy', '综合收支、仓库与物价', ['economy/', 'FantasySummary.vue', 'FantasyFilters.vue', '/app/src/shared/sortable-grid.ts', '/app/src-tauri/src/characters/warehouse.rs'],
    '仓库联测截图入仓、档案穿戴、售出快照、撤销和备份。核对快捷记账、跨月筛选、角色归属、双币种与库存，行情选图、区服、记价、排序和速记联测账本与总览。', {
      files: ['economy', 'warehouse'], consumers: ['fantasy.characters', 'fantasy.ocr', 'fantasy.overview', 'fantasy.earnings', 'fantasy.backup'],
    }),
  fantasy('fantasy.goals', '养成目标', ['goals/', 'FantasySummary.vue', 'FantasyFilters.vue'], '角色进度联测总览和计算器，资源估算核对去重，目标编辑验证本机流水。', { files: ['goals'], consumers: ['fantasy.overview', 'fantasy.economy'] }),
  fantasy('fantasy.alarm', '梦幻活动提醒', ['tools/alarms.ts'], '定时逻辑联测日历、语音与备份。核对唤醒和自动收起。', {
    consumers: ['reminders', 'fantasy.calendar', 'fantasy.recognition', 'fantasy.backup', 'core.notification'],
  }),
  fantasy('fantasy.calendar', '活动日历', ['tools/CalendarPage.vue', 'tools/calendar.ts', 'tools/activities.json'], '用北京时间检查跨日排期和闹钟。', { consumers: ['fantasy.alarm'] }),
  fantasy('fantasy.growth', '养成计算', ['tools/GrowthPage.vue', 'tools/GrowthPlan.vue', 'tools/growth.ts', 'tools/growth-plan.ts'], '核对角色联动、试算与保存隔离。'),
  fantasy('fantasy.resources', '资源图鉴', ['FantasyFilters.vue', 'tools/ResourcesPage.vue', 'tools/ResourceImage.vue', 'tools/ResourceCard.vue', 'tools/resources.json', 'tools/resource-catalog.ts'], '核对图标加载、筛选、预览和焦点恢复。'),
  fantasy('fantasy.recognition', '窗口识别与游戏提醒', ['recognition/'], '地图、截图和窗口捕获改动补 Windows 验证。', { files: ['recognition'], consumers: ['fantasy.backup'] }),
  fantasy('fantasy.ocr', '截图与角色导入', ['characters/ocr/', 'recognition/use-screenshot-ocr.ts', 'recognition/ScreenshotInput.vue', 'recognition/ScreenshotOcr.vue', '/app/src-tauri/src/game_ocr.rs', '/app/tools/chat-ocr/'], '联测角色导入、识别和 Windows OCR 实测。', {
    consumers: ['fantasy.characters', 'fantasy.recognition'], checks: ['web:fantasy.characters', 'web:fantasy.recognition', 'windows'],
  }),
  fantasy('fantasy.backup', '助手设置与恢复', ['tools/AssistantBackup.vue', 'tools/AssistantSettings.vue', 'tools/BusinessSettings.vue', 'tools/SnapshotHistory.vue', 'tools/snapshots.ts', 'preferences.ts', 'tools/assistant-backup.ts'], '核对全部数据（含日常收益）与物价的导入导出、清空确认、每日和操作前快照、失败回滚、计时和语音偏好。', { consumers: ['fantasy.alarm', 'fantasy.recognition', 'fantasy.earnings', 'fantasy.economy'] }),

  settings('settings', '通用设置', [''], '服务联测账号，搜索联测首页，语言联测本地化。', { files: ['theme'], consumers: ['home', 'account', 'localization'] }),
  settings('settings.general', '设置卡片布局', ['SettingsPage.vue'], '核对卡片重排、焦点和桌宠开关。', { consumers: ['settings.pet'], checks: ['web:settings', 'web:settings.pet'] }),
  settings('settings.pet', '桌面宠物', ['desktop-pet.ts', 'pet-behavior.ts', 'pet-drop.ts', 'PetAssistant.vue', '/app/pet.html', '/app/src/app/pet/', '/app/src/app/pet-links.ts', '/app/src/contracts/pet.ts', '/app/src/desktop/pet.ts', '/app/src/shared/read-attachment.ts', '/app/src-tauri/src/pet.rs', '/app/src-tauri/src/pet/', '/app/src-tauri/capabilities/pet-window.json'],
    '核对键鼠位置、键名隐私、托盘、菜单裁剪与焦点。拖入先预览，检查权限、草稿、取消和超限。', {
      level: 4, files: ['desktop-pet'], consumers: ['shell', 'desktop.tauri', 'home.composer', 'home-tasks', 'notes', 'shared.chat', 'agent.composer', 'agent.chat', 'agent.assistant', 'agent.project', 'todos', 'habits', 'fantasy.alarm', 'reminders'],
      checks: ['web:settings.pet', 'web:shell', 'web:home.composer', 'web:home-tasks', 'web:notes', 'web:agent.composer', 'web:agent.chat', 'web:agent.assistant', 'web:agent.project', 'web:todos', 'web:habits', 'web:fantasy.alarm', 'web:reminders', 'windows'],
    }),
  settings('settings.appearance', '外观编辑与预览', ['AppearanceDialog.vue', 'ThemeSettings.vue', 'ThemeLibrary.vue', 'ThemeAdjustments.vue',
    'ThemeColorField.vue', 'ThemeColors.vue', 'ThemeScene.vue', 'ThemeSlider.vue'], '全局色板、持久化或主题变量跑完整前端。', { docs: ['docs/standards/theme.md'] }),
  settings('settings.language', '界面语言', ['LanguageSettings.vue'], '验证语言切换与跟随系统。', { consumers: ['localization'], checks: ['web:settings', 'web:localization'] }),
  settings('settings.zoom', '界面缩放', ['ZoomSettings.vue', 'window-zoom.ts', '/app/src/desktop/window-zoom.ts'],
    '验证主窗口快捷键、通用设置、比例恢复和缩放后的导航。', {
      level: 4, files: ['window-zoom'], consumers: ['shell', 'desktop.tauri'],
      checks: ['web:settings.zoom', 'web:shell', 'windows'],
    }),
  settings('settings.search', '搜索引擎', ['SearchEngineSettings.vue'], '验证选择、重载和首页搜索。', { consumers: ['home.composer'], checks: ['web:settings', 'web:home'] }),
  account('account', '账号与会话', [''], '会话变更覆盖在线功能与管理权限。', { consumers: ['admin', 'todos', 'habits', 'notes', 'bookmarks', 'agent'] }),
  account('account.profile', '个人资料', ['AccountSettings.vue', 'avatar.ts'], '检查保存、取消、头像恢复与失败重试。', { checks: ['web:account'] }),
  account('account.auth', '登录与鉴权', ['AccountDialogs.vue', 'account.ts', 'session.ts'], '公共身份判定联测完整前端、服务端和凭据隔离。', { level: 4, checks: ['web:full', 'server'] }),
  account('account.service', '服务连接', ['ServiceSettings.vue'], '检查笔记待传提示、旧会话撤销和切换后的迟到响应。', { files: ['home-sync'], level: 4, consumers: ['settings'], checks: ['web:account', 'web:settings'] }),
  account('account.sync', '数据与同步', ['/app/src/features/project-todos/WorkspaceSettings.vue', '/app/src/features/project-todos/ProjectSyncSettings.vue'], '覆盖本机空间、模块开关、暂停、冲突和退出后本地编辑。', {
    docs: ['docs/standards/local-first.md'], consumers: ['todos', 'notes', 'habits', 'bookmarks'],
    checks: ['web:account', 'web:todos', 'web:notes', 'web:habits', 'web:bookmarks'],
  }),
  account('admin', '管理中心', ['admin/'], '路由或权限变化联测账号和服务端。', { consumers: ['account', 'server.api'] }),
  account('admin.overview', '管理概览与服务监控', ['admin/AdminOverview.vue', 'admin/ServiceActivity.vue'], '核对统计口径、权限、下钻筛选与异常提示。', { consumers: ['admin.users', 'server.api'], checks: ['web:admin'] }),
  account('admin.users', '用户与注册码', ['admin/AdminPanel.vue', 'admin/AdminRecords.vue', 'admin/admin-api.ts'], '共用管理入口同时覆盖日志与分页。', { checks: ['web:admin'] }),

  core('shell', '应用外壳与导航', ['app/', 'main.ts'], '改接线、焦点或懒加载跑完整前端。导航覆盖标准、紧凑和自动收起三种布局。', { docs: [workbench], checks: ['web:full'] }),
  core('localization', '本地化', ['localization/'], '功能词条按模块验证，公共加载与格式规则跑完整前端。', { files: ['localization'], docs: ['docs/standards/development.md'] }),
  core('components', '组件示例', ['features/components/'], '可分发组件另测公开接口与消费端。', { files: ['components'], docs: ['docs/design-system.md'] }),
  core('core.theme', '全局主题与配色', ['app/theme.css', 'app/theme-palettes.css', 'app/appearance.ts', 'features/settings/theme-catalog.ts',
    'features/settings/theme-preferences.ts', 'features/settings/theme-colors.ts', 'features/settings/theme-art.ts', 'features/settings/theme-appearance.ts'],
    '验证生产资源、弹窗、浮层和各页面。', { tags: ['core.theme'], docs: ['docs/standards/theme.md'], consumers: ['settings.appearance', 'shell', 'settings.pet'], checks: ['web:full'] }),
  core('core.storage', '工作区 SQLite', ['/app/src-tauri/src/workspace.rs', '/app/src-tauri/src/workspace/'], '在隔离数据上验证迁移、重启与恢复点。', {
    files: ['workspace-writes'], docs: ['docs/standards/local-first.md'], consumers: ['core.sync'], tags: ['account.sync', 'todos.archive'], checks: ['web:full', 'windows'],
  }),
  core('core.sync', '空间切换与后台同步', ['shared/workspace.ts', 'desktop/workspace.ts'], '检查离线读写、退出与原账号补传。', {
    docs: ['docs/standards/local-first.md'], consumers: ['todos', 'habits', 'notes', 'bookmarks'], tags: ['account.sync', 'todos.sync', 'notes.sync', 'bookmarks', 'habits'], checks: ['web:full', 'windows'],
  }),
  core('core.notification', '消息与跨页通知', ['ui/MessageHost.vue', 'app/App.vue'], '检查窄窗定位、手动关闭、30 秒自动收起和动效。', {
    docs: ['docs/design-system.md'], consumers: ['reminders', 'fantasy.alarm', 'components'], checks: ['web:full'],
  }),
  core('shared.chat', '共享对话输入', ['shared/chat/ChatComposer.vue', 'shared/chat/'], '覆盖实际输入、发送和停止，以及各模式插槽。', {
    docs: ['docs/modules/agent.md'], consumers: ['agent.chat', 'agent.project', 'agent.assistant'], tags: ['agent.composer', 'agent.chat', 'agent.project'], level: 3,
  }),
  core('shared.markdown', '共享 Markdown', ['shared/markdown/'], '核对笔记、习惯计划与 Agent 回复的排版、复制与链接处理。', {
    docs: ['docs/modules/notes.md', 'docs/modules/habits.md', 'docs/modules/agent.md'], consumers: ['agent', 'habits', 'notes'], checks: ['web:agent', 'web:habits', 'web:notes'],
  }),
  area('app/src/ui/', 'docs/design-system.md')('ui.components', '独立组件包', ['', '/app/src/lib.ts'], '检查示例、包导出、消费端类型和生产页面。', {
    tags: ['components'], consumers: ['shell', 'components', 'admin.overview'], checks: ['web:full'],
  }),
  area('server/', 'server/README.md')('server.api', '账号服务 API', ['src/', 'migrations/'], '鉴权与迁移另用隔离空库。路由覆盖对应客户端。', {
    browser: false, checks: ['server'], consumers: ['account', 'todos', 'habits', 'notes', 'bookmarks', 'agent.provider', 'admin'],
  }),
  core('desktop.tauri', '桌面桥接与原生层', ['desktop/', '/app/src-tauri/'], '在 Windows 验证原生窗口、权限和实际设备。', {
    browser: false, checks: ['web:full', 'windows'], consumers: ['shell', 'agent', 'fantasy', 'core.sync'],
  }),
]

// 各模块优先阅读的章节。同一文档带章节的链接替换默认的整份入口；未列出的模块仍指向整份文档。
const sections = {
  home: ['docs/modules/workbench.md#首页'], 'home.composer': ['docs/modules/workbench.md#首页'],
  'home.shortcuts': ['docs/modules/workbench.md#首页'],
  'home.shortcuts.sync': ['docs/modules/workbench.md#首页', 'docs/standards/local-first.md#退出登录与空间切换'],
  'home-tasks': ['docs/modules/workbench.md#首页', 'docs/modules/todos.md#日程回归'],
  'home-notes.display': ['docs/modules/workbench.md#首页', 'docs/modules/notes.md#目录与大纲'],
  'home-notes': ['docs/modules/workbench.md#首页', 'docs/modules/notes.md#同步'],
  todos: ['docs/modules/todos.md#验收', 'docs/standards/local-first.md#本机保存与归档'],
  'todo-agenda': ['docs/modules/todos.md#日程回归'], 'todos.editor': ['docs/modules/todos.md#首页快录'],
  'todos.archive': ['docs/modules/todos.md#已完成归档'],
  'todos.sync': ['docs/standards/local-first.md#待办跨设备同步', 'docs/modules/todos.md#待办与习惯的同步验收'],
  calendar: ['docs/modules/task-dates.md#个人日历数据'], 'calendar.view': ['docs/modules/task-dates.md#日历交互验收'],
  'calendar.dates': ['docs/modules/task-dates.md#个人日历数据'],
  'notes.editor': ['docs/modules/notes.md#编辑和恢复'], 'notes.tree': ['docs/modules/notes.md#目录与大纲'],
  'notes.sync': ['docs/modules/notes.md#同步', 'docs/standards/local-first.md#本机保存与归档'],
  agent: ['docs/modules/agent.md#定位改动'], 'agent.sidebar': ['docs/modules/agent.md#侧栏与输入'],
  'agent.layout': ['docs/modules/agent.md#对话与历史'], 'agent.chat': ['docs/modules/agent.md#对话与历史'],
  'agent.assistant': ['docs/modules/agent.md#工作台工具'], 'agent.composer': ['docs/modules/agent.md#侧栏与输入'],
  'agent.model': ['docs/modules/agent.md#供应商与凭据'], 'agent.history': ['docs/modules/agent.md#对话与历史'],
  'agent.extensions': ['docs/modules/agent.md#技能与本机工具'],
  'agent.memory': ['docs/modules/agent.md#本机记忆'],
  'agent.teams': ['docs/modules/agent.md#自建团队'],
  'agent.project': ['docs/modules/agent.md#工程开发'], 'agent.tools': ['docs/modules/agent.md#审批与验证'],
  'agent.permission': ['docs/modules/agent.md#审批与验证'], 'agent.provider': ['docs/modules/agent.md#供应商与凭据'],
  'agent.engine': ['docs/modules/agent.md#引擎与桥接'], 'agent.storage': ['docs/modules/agent.md#本机与云端配置'],
  'fantasy.navigation': ['docs/modules/fantasy.md#页面与验证'], 'fantasy.overview': ['docs/modules/fantasy.md#总览与助手设置'],
  'fantasy.characters': ['docs/modules/fantasy.md#角色名册'],
  'fantasy.earnings': ['docs/modules/fantasy.md#日常收益', 'docs/modules/fantasy.md#角色与账本关联'],
  'fantasy.economy': ['docs/modules/fantasy.md#综合收支', 'docs/modules/fantasy.md#仓库'],
  'fantasy.goals': ['docs/modules/fantasy.md#养成目标'], 'fantasy.growth': ['docs/modules/fantasy.md#养成目标'],
  'fantasy.alarm': ['docs/modules/fantasy.md#窗口识别与跨页提醒'],
  'fantasy.calendar': ['docs/modules/fantasy.md#窗口识别与跨页提醒'],
  'fantasy.ocr': ['docs/modules/fantasy.md#装备截图识别'],
  'fantasy.sync': ['docs/modules/fantasy.md#工作区与同步','docs/standards/synchronization.md'],
  'fantasy.backup': ['docs/modules/fantasy.md#本机数据与备份'],
  'fantasy.recognition': ['docs/modules/fantasy.md#窗口识别与跨页提醒'],
  settings: ['docs/modules/workbench.md#通用设置'], 'settings.general': ['docs/modules/workbench.md#通用设置'],
  'settings.pet': ['docs/modules/workbench.md#桌面宠物'], 'settings.language': ['docs/modules/workbench.md#通用设置'],
  'settings.search': ['docs/modules/workbench.md#通用设置'],
  'settings.zoom': ['docs/modules/workbench.md#通用设置'],
  'settings.appearance': ['docs/standards/theme.md#新增与维护主题', 'docs/modules/workbench.md#通用设置'],
  account: ['docs/modules/workbench.md#账号'], 'account.profile': ['docs/modules/workbench.md#账号'],
  'account.auth': ['docs/modules/workbench.md#账号'], 'account.service': ['docs/modules/workbench.md#账号'],
  admin: ['docs/modules/workbench.md#管理中心'], 'admin.overview': ['docs/modules/workbench.md#管理中心'],
  'admin.users': ['docs/modules/workbench.md#管理中心'],
  shell: ['docs/standards/architecture.md#目录与依赖', 'docs/modules/workbench.md#应用外壳'],
  localization: ['docs/standards/development.md#界面本地化', 'docs/modules/workbench.md#本地化'],
  components: ['docs/design-system.md#组件库验收', 'docs/modules/workbench.md#组件库'],
  'core.theme': ['docs/standards/theme.md#新增与维护主题'],
  'core.storage': ['docs/standards/local-first.md#迁移、备份与恢复'],
  'core.sync': ['docs/standards/local-first.md#退出登录与空间切换'],
  'core.notification': ['docs/design-system.md#浮层通知'],
  'shared.chat': ['docs/modules/agent.md#侧栏与输入'],
  'shared.markdown': ['docs/modules/notes.md#编辑和恢复', 'docs/modules/habits.md', 'docs/modules/agent.md#对话与历史'],
  'ui.components': ['docs/design-system.md#vue-组件库'],
  'desktop.tauri': ['docs/standards/development.md#windows-构建与冒烟'],
}
for (const entry of moduleCatalog) {
  const linked = [...entry.docs, ...(sections[entry.id] ?? [])]
  entry.docs = [...new Map(linked.map(item => [item.split('#')[0], item])).values()]
}

// 含 @logic 用例的文件。这类用例直接调用源码，不使用页面，由 npm run test:logic -- <模块 ID> 运行。
export const logicSpecs = [
  'earnings-ledger', 'economy', 'fantasy-tools', 'goals', 'habit-contract', 'home-sync', 'note-catalog', 'overview',
  'project-todo-contract', 'recognition', 'reminder-schedule', 'task-dates', 'theme', 'workspace-writes',
]
// 拥有逻辑用例的模块。指定或自动选中这些模块时，先运行不经浏览器的逻辑用例。
const logicModules = ['bookmarks.sync', 'calendar.dates', 'core.storage', 'fantasy.alarm', 'fantasy.backup', 'fantasy.earnings', 'fantasy.economy', 'fantasy.goals', 'fantasy.overview',
  'fantasy.recognition', 'habits.sync', 'home.shortcuts.sync', 'notes.sync', 'notes.tree', 'reminders', 'settings.appearance', 'todos']
export const moduleById = new Map(moduleCatalog.map(entry => [entry.id, entry]))
for (const id of logicModules) moduleById.get(id).checks.push('logic:' + id)

export function getModule(id) {
  const entry = moduleById.get(id)
  if (!entry) throw new Error('未知模块 ' + id + '，可选 ' + [...moduleById.keys()].join(', '))
  return entry
}

// Dotted children are included in the parent. Legacy hyphenated IDs keep independent selectors.
export function selectors(id) {
  const entry = getModule(id)
  if (!entry.browser) throw new Error(id + ' 使用系统验证，请运行 npm run verify -- --module ' + id)
  const entries = moduleCatalog.filter(item => item === entry || item.parent === id && item.id.startsWith(id + '.'))
  return {
    files: [...new Set(entries.flatMap(item => item.testFiles))],
    tags: [...new Set(entries.flatMap(item => [item.id, ...item.tags]))],
  }
}

export const moduleTests = Object.fromEntries(moduleCatalog.filter(entry => entry.browser)
  .map(({ id }) => [id, selectors(id).files]))
