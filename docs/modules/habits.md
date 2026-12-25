# 习惯

新增和编辑习惯共用一个弹窗，布局与[待办弹窗](todos.md)一致：标题是「新增习惯」和「修改习惯」，名称固定两行、不可拖动，回车换行、Ctrl+回车保存；其下周期与记录单位（仅新增）一行，周期目标和每日提醒各占半行，修改时下方是「暂停」勾选框（保留记录）；取消和保存在弹窗底部。可在新增和编辑习惯时设置每日提醒。暂停或周期目标达成后停止提醒，下个周期恢复。打卡沿用习惯命令。见[工作台闹钟提醒](reminders.md)。

| 维护入口 | 位置 |
| --- | --- |
| 视图和打卡规则 | [习惯方案](../../src/features/project-todos/habits/HabitPlanner.vue)、[周期及目标计算](../../src/features/project-todos/habits/habits.ts) |
| 本机数据 | 桌面端[本机习惯](../../src/features/project-todos/habits/local-habits.ts)按空间存入 [SQLite](../standards/local-first.md#存储与权限)。网页预览使用 `aye.project-todos` 中的 `habits-v1`，按访客和账号分别保存。 |
| 同步 | [习惯同步](../../src/features/project-todos/habits/habit-sync.ts)、[客户端增量](../../src/features/project-todos/habits/habit-delta.ts)、[服务端校验和存储](../../server/src/modules/habits) |
| 接口和样例 | [习惯接口](../../server/README.md#习惯)、[两端共用的增量样例](../../server/tests/fixtures/habit-delta.json) |

## 工作台统计

[Agent 工作台](agent.md#工作台工具)按当前空间、指定起止日期和可选标题查询本机习惯，最多 366 天、20 项。按习惯分别返回打卡天数、次数或分钟合计、暂停状态和当前周期目标进度。只读本机快照，访客使用本机空间，不主动同步或创建数据。过滤已删除记录和未来日期，切换空间或撤权后丢弃结果。核对周一、跨月、分钟、同日多次和空记录。

## 验收

- 桌面在当前空间保存目标、打卡、删除标记和同步基线。[退出登录](../standards/local-first.md#退出登录与空间切换)或会话过期后继续使用当前副本，离线打卡保存在原空间。账号空间默认开启习惯同步，可在[数据与同步](../../src/features/project-todos/WorkspaceSettings.vue)中关闭。
- 运行 `npm run test:module -- habits`，覆盖[打卡和同步页面](../../tests/habits.spec.ts)以及[客户端增量契约](../../tests/habit-contract.spec.ts)。改服务端习惯模块或共用样例时，`npm run test:changed` 同时跑服务端。涉及 MySQL 持久化时，参考[服务端验证](../../server/README.md#开发与验证)。
- 检查日、周、月边界，分别验证次数和分钟、暂停和恢复，以及未来七天展示但不可提前打卡。
- 按[共用同步验收](todos.md#待办与习惯的同步验收)验证离线、回执丢失、版本冲突与切换账号。用两个客户端验证打卡的新增和删除；在网页预览中确认主动导入的访客习惯只导入一次，其他账号仍隔离。
- 改[网页本机存储](../../src/features/project-todos/local-todo-storage.ts)时，选测同时覆盖习惯、待办、日历和首页今日待办。
- 修改增量校验时，同时更新共享样例、[客户端用例](../../tests/habit-contract.spec.ts)和[服务端用例](../../server/tests/habit-contract.test.mjs)。重点核对空值删除、版本和读取游标，仅使用[增量接口](../../server/README.md#习惯)，接口不可用时保留本机修改。
