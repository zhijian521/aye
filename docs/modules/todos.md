# 待办清单

| 维护入口 | 位置 |
| --- | --- |
| 页面和公共表单 | [待办页面](../../src/features/project-todos/ProjectTodosPage.vue)、[任务快录](../../src/features/project-todos/TaskCaptureDialog.vue)、[任务编辑](../../src/features/project-todos/TodoEditorDialog.vue) |
| 项目板状态和本机存储 | [项目板状态](../../src/features/project-todos/use-project-board.ts)、[本机命令](../../src/features/project-todos/local-project-todos.ts)、[IndexedDB 存储](../../src/features/project-todos/local-todo-storage.ts)（`aye.project-todos`） |
| 云端读写 | [同步状态](../../src/features/project-todos/project-todos-sync.ts)、[待办接口](../../server/README.md#待办清单)、[共用命令样例](../../server/tests/fixtures/project-todo-commands.json) |
| 关联页面 | [日历与待办日期规则](task-dates.md)记录日历和首页今日待办使用的计划日、截止日与完成语义。 |

## 验收

运行 `npm run test:module -- todos`，覆盖[待办页面](../../tests/project-todos.spec.ts)与[命令契约](../../tests/project-todo-contract.spec.ts)。日程交互有独立的[快速回归入口](#日程回归)。改公共表单、日期或命令时，再按 `npm run test:changed -- --dry-run` 确认日历、首页与服务端的影响范围。

- 分段共享标题、搜索和新增入口；切换或隐藏操作不改变工具栏宽度、位置或换行。关闭快录还原焦点；同一会话可保留各视图草稿，切换账号时清除。重试同内容沿用请求 ID。项目卡片与任务可长按内容约 300 ms 拖动，也能用键盘；任务只在同一项目且相同完成状态内排序。放下立即显示且只提交一次，成功不回跳，失败提示并回退到已确认顺序，版本冲突则采用最新确认的清单。删除反馈和撤销入口使用悬浮消息，并检查撤销后的焦点。
- 用两个客户端验证排序、完成日期和删除。删除撤销以服务端确认后的版本为准；待确认项不能显示为全部已同步。

## 日程回归

运行 `npm run test:module -- todo-agenda`，覆盖「今天」「未来 7 天」「待办」和搜索的排版、改期、完成／回退、删除与焦点恢复。[待办页面用例](../../tests/project-todos.spec.ts)中的 `@todo-agenda` 也随完整待办模块运行。

界面上的「待办」对应内部 `inbox`。保留项目的 ID 与存储标题「收件箱」参与服务端校验；修改显示名称只改词条，不改[存储契约](../../src/features/project-todos/task-planning.ts)。

只改 [TaskAgenda.vue](../../src/features/project-todos/TaskAgenda.vue) 时，自动选测日程和首页今日待办。只改首页今日待办时，可运行 `npm run test:module -- home-tasks`。改[共用卡片网格](../../src/features/project-todos/TodoCardGrid.vue)时，验证日程和习惯两处布局。

## 首页快录

「今天待办」卡片标题区的「新增待办」在空列表和有任务时都可见。打开快录后仍停留在首页。保存或取消后焦点回到入口，保存成功后首页按今日待办规则更新列表。检查 700 × 600 窄窗、键盘顺序和清单冲突时入口不可用。运行 `npm run test:module -- home-tasks todo-agenda` 复查首页与日程联动。

## 待办与习惯的同步验收

- 新增待办写入 IndexedDB 后立即关闭表单并更新列表。现有同步修订号记录待传清单，后台按云端版本上传，失败保留本机数据并提醒。验证限流、关闭后补传、响应丢失和两端冲突。上传期间继续写入时，确认前一版本不得覆盖后一版本。
- 待办的其他操作在已有待传清单时继续写入本机。已同步清单的在线编辑沿用逐次确认，乐观更新不因切页回跳，服务拒绝或限流时回退且不补传。
- 登录、回到前台和联网时核对，前台每 30 秒核对一次。只对实际变更提示成功。
- 在「设置 → 账号 → 数据同步」验证重试、快照导出与冲突选择。用不同账号检查数据归属。本机快照超出容量或旧服务拒绝本机字段时，仍可选云端版本。
