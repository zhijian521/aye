# 日历与待办日期规则

日历打开标题行的「显示闹钟」后按本机日显示各规则下一次响铃，新增闹钟在闹钟提醒页。关联待办在原日程上标时间，改期时沿用原时刻。见[工作台闹钟提醒](reminders.md)。

日历、待办和首页共享项目任务。日期字段使用 `YYYY-MM-DD`。「今天」按设备本地日期计算。字段定义在[待办契约](../../app/src/contracts/project-todos.ts)。

每条待办只使用 `dueDate` 表示待办日期，未安排或清空时为 `null`。检查清单与链接存于 `plan`，改期不改动这两项。项目截止日期独立维护。

已完成待办按 `completedOn` 进入[已完成归档](todos.md#已完成归档)。归档任务退出日历和首页，恢复时保留原完成日期。

## 日期与时区

- 首页、待办、日历和习惯共用当前窗口的本地时间。跨日、从托盘还原、页面重新可见或从浏览器缓存恢复时，先更新日期和习惯进度，再判断补响。日历更新今天标记，保留已选日期和键盘焦点。
- 验收时分别跨过本机午夜和 UTC 午夜。前者更新日期分组，后者才触发新一天的自动归档和备份。并发读取同一空间时合并检查，收到新的清单后重新检查。切换服务或空间后，旧检查不得改变当前同步状态或错误提示。
- [日期工具](../../app/src/shared/calendar-date.ts)先按设备时区取出今天。已有的日期键只代表公历日，按整日偏移、比较和计算星期。固定用 UTC 做中间运算和格式化，避免夏令时和时区跳日让网格少一天。按月移动时保留日号，超过目标月末时取最后一天。
- 待办和习惯计划起始日接受 `0001` 至 `9999` 年的有效日期。习惯统计从周一开始，计划周数从计划首日开始。打卡和闹钟沿用各自的接口范围，设备当地时间与北京时间按[提醒规则](reminders.md)转换为实际响铃时刻。
- 自动归档在[本机](../../app/src-tauri/src/workspace/archive.rs)和[服务端](../../server/src/modules/project-todos/routes.ts)均按 UTC 日期算截止日，月末包含当月到期的全部任务。[每日检查](../../app/src/features/project-todos/desktop-board.ts)按空间和 UTC 日期去重。保留两端各自的日期和权限校验。

| 改动内容 | 代码入口 | 当前规则 |
| --- | --- | --- |
| 日历落点与跨月计算 | [calendar-model.ts](../../app/src/features/project-todos/calendar/calendar-model.ts) | 每项待办仅在待办日期出现一次。无日期待办和已归档项目不进入日历，`completedOn` 不改变日历落点。 |
| 日历新增与改期 | [TodoCalendar.vue](../../app/src/features/project-todos/calendar/TodoCalendar.vue)、[task-planning.ts](../../app/src/features/project-todos/task-planning.ts) | 日历新增默认使用选中日期，其余入口默认今天。拖拽、键盘、安排今天和移到明天共用改期命令。只有清单或链接变化时命令才携带 `plan`，内容全部清空时显式传 `null`。 |
| 今日待办 | [task-planning.ts](../../app/src/features/project-todos/task-planning.ts)、[TaskAgenda.vue](../../app/src/features/project-todos/TaskAgenda.vue)、[use-today-tasks.ts](../../app/src/features/project-todos/use-today-tasks.ts) | [统一待办](todos.md#日程回归)按本机日期分组，未来日期不设上限。首页显示逾期和今天的未完成任务，以及今天完成的任务。 |

在仓库根目录运行 `npm run test:dates`，可快速验证跨时区日期网格、任务落点、改期命令、今日归类、习惯周期、提醒和节假日数据。用例在 [task-dates.spec.ts](../../.dev/tests/task-dates.spec.ts)，无需启动 Vite、本地服务或安装 Chromium。

切换时区的用例结束后要恢复进程原本使用的时区和 `TZ` 环境变量。Windows 下只删除变量可能让同一进程的后续用例仍按上个时区创建日期。用同一个测试进程依次执行跨时区和首页今日待办用例，核对两边的日期一致。

- 改日历布局、拖拽或键盘交互时，运行 `npm run test:module -- calendar`，覆盖日期规则和[页面回归](../../.dev/tests/calendar.spec.ts)。
- 改共用日期规则时，先跑 `npm run test:dates`，再运行 `npm run test:changed`。对 `task-planning.ts` 的改动会补跑日历、[待办契约](../../.dev/tests/project-todo-contract.spec.ts)、[待办日程](todos.md#日程回归)、[首页今日待办](../../.dev/tests/workbench-home.spec.ts)和[习惯周期](../../.dev/tests/habits.spec.ts)的用例。
- 改字段、同步命令或服务端校验时，同步检查[待办服务接口](../../server/README.md#待办清单)和两端共用的[命令样例](../../server/tests/fixtures/project-todo-commands.json)。

## 个人日历数据

[日历标签](../../app/src/features/project-todos/calendar/calendar-labels.ts)随前端离线发布，年份和来源见文件注释。新增年份时按国务院办公厅放假通知和香港天文台公历农历对照表（UTC+8）核对，并更新[日期用例](../../.dev/tests/task-dates.spec.ts)。普通周末不等于法定放假；无数据时不推算「休」「班」或节气。设备的本地「今天」与格式化固定日期键是两个步骤，不要用 UTC 时间截断代替本地日期。

## 日历交互验收

默认选中今天，月／周切换保留选择，检查跨月／年与日格滚动或数量入口。日格新增默认使用所选日期。长按任务约 300 ms 可拖动改期，检查清单同步与失败回退。键盘用 Tab 进入日格、方向键换日；聚焦任务后按 Shift+空格拾取，左右按天、上下按周，空格放下、Esc 取消并保留焦点。未拾取时 Enter 或空格仍可打开详情。

键盘改期保存成功后，若焦点仍在该待办上，日历选中新日期。按 Shift+Tab 移到该待办的完成复选框，再按 Tab 回到标题。取消、保存失败或鼠标拖拽时保留原选中日期。保存期间用户已移开焦点时，不抢回焦点。
