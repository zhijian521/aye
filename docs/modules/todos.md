# 待办清单

新增和编辑待办可设置提醒。提交成功后按待办 ID 关联，改名、改期、完成、恢复、归档均以当前清单为准。提醒写入失败时保留已保存的待办并告知用户。见[工作台闹钟提醒](reminders.md)。

| 维护入口 | 位置 |
| --- | --- |
| 页面和公共表单 | [待办页面](../../app/src/features/project-todos/ProjectTodosPage.vue)、[待办弹窗](../../app/src/features/project-todos/TodoEditorDialog.vue) |
| 项目板状态和本机存储 | [项目板状态](../../app/src/features/project-todos/use-project-board.ts)、[本机命令](../../app/src/features/project-todos/local-project-todos.ts)、[SQLite 工作区](../../app/src-tauri/src/workspace.rs)、[网页本机存储](../../app/src/features/project-todos/local-todo-storage.ts)（`aye.project-todos`） |
| 云端读写 | [同步状态](../../app/src/features/project-todos/project-todos-sync.ts)、[待办接口](../../server/README.md#待办清单)、[共用命令样例](../../server/tests/fixtures/project-todo-commands.json) |
| 已完成归档 | [归档弹窗](../../app/src/features/project-todos/TodoArchiveDialog.vue)、[独立历史表](../../server/migrations/013_project_todo_archive.sql) |
| 关联页面 | [日历与待办日期规则](task-dates.md)记录日历和首页今日待办使用的待办日期与完成规则。 |

## 验收

运行 `npm run test:module -- todos`，覆盖[待办页面](../../.dev/tests/project-todos.spec.ts)与[命令契约](../../.dev/tests/project-todo-contract.spec.ts)。日程交互有独立的[快速回归入口](#日程回归)。改公共表单、日期或命令时，再按 `npm run test:changed -- --dry-run` 确认日历、首页与服务端的影响范围。

- 标题行从左到右是「归档」、清单视图切换（今天、未来 7 天、待办、项目）和新增按钮，最窄的窗口也保持一行；切换或隐藏操作不改变它们的位置。待办清单不提供搜索。关闭快录还原焦点；同一会话可保留各视图草稿，切换账号时清除。重试同内容沿用请求 ID。项目卡片与任务可长按内容约 300 ms 拖动，也能用键盘；任务只在同一项目且相同完成状态内排序。放下立即显示且只提交一次，成功不回跳，失败提示并回退到已确认顺序，版本冲突则采用最新确认的清单。删除反馈和撤销入口使用悬浮消息，并检查撤销后的焦点。
- 用两个客户端验证排序、完成日期和删除。删除撤销以服务端确认后的版本为准；待确认项不能显示为全部已同步。

## 日程回归

运行 `npm run test:module -- todo-agenda`，覆盖「今天」「未来 7 天」「待办」的排版、改期、完成／回退、删除与焦点恢复。[待办页面用例](../../.dev/tests/project-todos.spec.ts)中的 `@todo-agenda` 也随完整待办模块运行。

界面上的「待办」对应内部 `inbox`。保留项目的 ID 与存储标题「收件箱」参与服务端校验；修改显示名称只改词条，不改[存储契约](../../app/src/features/project-todos/task-planning.ts)。

只改 [TaskAgenda.vue](../../app/src/features/project-todos/TaskAgenda.vue) 时，自动选测日程和首页今日待办。只改首页今日待办时，可运行 `npm run test:module -- home-tasks`。改[共用卡片网格](../../app/src/features/project-todos/TodoCardGrid.vue)时，验证日程布局。

## 工作台只读查询

`list_tasks` 按标题、项目、完成状态和日期分页。无日期限制时包含未排期任务。`calendar` 按本机日期查询最多 31 天的日历，合并待办、关联提醒时间与其他提醒的每日首场。日历新建和改期共用待办命令，设置提醒单独返回结果。

[待办查询](../../app/src/features/project-todos/todo-queries.ts)由待办模块提供。首页与查询共用今日分组和排序，今日包括逾期、今日待办及今天完成的任务，日期范围按待办日期含首尾两天，不含无日期任务。项目和任务均排除归档项目。查询读取绑定空间的本机清单，不触发归档、备份或云端同步，不依赖页面是否打开。工作台通过组合层调用，写入使用桌面清单已有命令和版本检查，审批期间发生变化需重新核对。批量逐条检查结果，本机成功后由原空间后台同步。

调用者提供本轮是否仍获授权的判断。查询前后检查该判断和空间，失效或读取失败不返回任何数据。单次最多返回 50 个项目或任务，超出时标记截断。只返回标识、标题、日期、完成状态及必要分组，排除说明、链接、子清单和同步信息。运行 `npm run test:logic -- todos` 核对隔离与日期边界。

## 首页快录

「今天待办」卡片标题区的「新增待办」在空列表和有任务时都可见。打开快录后仍停留在首页。保存或取消后焦点回到入口，保存成功后首页按今日待办规则更新列表。检查 1000 × 640 最小窗、键盘顺序和清单冲突时入口不可用。运行 `npm run test:module -- home-tasks todo-agenda` 复查首页与日程联动。

首页、日历和待办清单的新增与修改共用[待办弹窗](../../app/src/features/project-todos/TodoEditorDialog.vue)，标题只有「新增待办」和「修改待办」。表单依次是两行且不可拖动的标题、「所属项目」与「待办日期」，提醒、说明、清单、链接和排序收在靠右的「更多设置」里，提醒一行显示日期和时间，日期默认与待办日期一致，也可单独设置：新增时收起，修改已有这些内容的待办时自动展开，校验出错时展开到出错的字段。表单左右使用 `--zj-dialog-form-inset` 多留一段边距。回车在标题内换行，Ctrl+回车保存。各入口的草稿、未来 7 天的日期范围、冲突对比和归档只读规则保持不变。改动后运行 `npm run test:module -- todos.editor`。

## 待办与习惯的同步验收

- Windows 的首页、日历和待办经 [desktop-board](../../app/src/features/project-todos/desktop-board.ts) 读写同一 SQLite 空间。网页清单可从[网页预览](../../app/src/features/project-todos/WebDataExport.vue)导出，在桌面端恢复到独立空间。
- [后台传输](../../app/src/features/project-todos/transfer.ts)按原始操作 ID 补传。保存唤醒、联网、前台和每 30 秒检查。测试暂停、限流、断网重启、响应丢失与重复回执。冲突处理前保留两份内容。
- 设置 → 账号 → 数据与同步中核对账号、数量与历史范围。复制活动清单会创建新 ID，原本机空间和已归档历史保留。
- [原生用例](../../app/src-tauri/src/workspace/tests.rs)覆盖重启、冲突、分页、会话与备份。服务端变更流见[协议与切换](../../server/README.md#待办增量升级)。

## 已完成归档

弹窗和图表用 `npm run test:module -- todos.archive` 验证。[归档用例](../../.dev/tests/todo-archive.spec.ts)覆盖清单、日历、离线恢复、跨页详情与过期响应。修改数据协议、空间存储或权限时，再用 `npm run verify -- --dry-run` 核对两端检查。

- 桌面无需登录。点击待办清单标题行的「归档」按钮，打开「已完成归档」弹窗；日历不提供入口。桌面启动和跨日检查按每批 100 条处理完成满三个日历月的待办。网页接口在读板时也检查归档。范围按 UTC 日期判断，月底按目标月的最后一天计算。没有完成日期的旧记录只能通过「所有已完成待办」归档。
- 手动可归档完成满七天、满一个日历月或所有已完成的待办。归档后常规清单、日历和首页仅消费更新后的活动数据。历史保存标题、原项目、待办日期、说明、检查清单、链接和原完成日。
- [轻量总览与历史设计](../design-references/todo-archive/README.md)记录布局取舍。总量、完成月份点阵和项目条形图使用同一张统计卡。最近 12 个有记录的完成月份、排名前 8 的项目和关键词可以组合筛选，统计保留全局数据，其余项目合计为「其他」。宽窗可在顶部选择归档范围，窄窗在「归档待办」里选择。确认归档前核对范围，操作覆盖全部项目，与当前筛选无关。
- 空白设备首次同步先打开活动清单，再按同一云端版本下载归档。中断后继续下载，尚未收齐的历史会显示范围提示。本机记录按 SQLite 分页读取，近期模式可切换在线历史，每页最多 25 条。默认显示全宽列表，选中记录才请求详情。宽窗在右侧阅读，窄窗用独立弹窗。聚焦记录时上下键可跨页移动，右侧详情打开时随行切换。收起详情后焦点回到原行，关闭时废弃迟到的请求。
- 单条恢复优先回到原项目，原项目不可用时放入收件箱。恢复后保留完成状态和完成日期，三个月内不再自动归档。桌面恢复先落本机，在线浏览的记录需下载到本机后再恢复。网页接口仍要求在线清单。
