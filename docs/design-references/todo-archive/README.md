# 已完成归档 · 设计记录

[返回设计索引](../README.md) · [交互原型 A / B / C](archive.html) · [交互原型 D](archive-D.html) · [正式功能说明](../../modules/todos.md#已完成归档)

设计从两个使用场景出发。一是回顾这几个月在哪些项目上完成了多少事，二是找到一条做过的待办，查看说明、清单和链接，必要时恢复。四套方案共用 270 条示例记录。下载目录后用浏览器打开 HTML 即可离线操作，右上角可重置。

## 当前版本 · 轻量总览

本轮选定的 A 方案沿用月度点阵，合并统计卡片。下方 A 至 D 是早期探索稿，保留原型和截图供对照。

- [统计卡](../../../app/src/features/project-todos/TodoArchiveOverview.vue)使用标准 `SurfacePanel` 和 `MetricCard`。项目数量用横条比较，最长的一条对应当前最大值。点月份和项目即可筛选，悬停或聚焦月份查看准确条数。
- [归档弹窗](../../../app/src/features/project-todos/TodoArchiveDialog.vue)默认给记录整行宽度，保留待办、原项目、完成日期三列。选中记录时再加载[详情](../../../app/src/features/project-todos/TodoArchiveDetail.vue)，把归档时间和恢复操作放进详情。
- 手动归档在确认框中说明范围。搜索和筛选只改变记录列表，归档仍按全部项目的完成时间执行。

## D · 融合版（历史版本）

![D 版的月度点阵、项目环图、记录表和侧栏详情](images/D.png)

[浅色](images/D.png) · [深色](images/D-dark.png) · [中等窗口](images/D-mid.png) · [700 × 600](images/D-small.png) · [窄窗详情](images/D-small-detail.png)

- 头部集中放归档范围和开始归档。范围控制哪些已完成的待办移入历史，下面的搜索与图表只筛选已有的历史记录。
- A 的双卡保留全局总量和项目占比，左卡换成 C 的点阵，允许切回柱状图。点月份和项目组合筛选，列表总数随条件变化，图表保留全局参照。
- 下方把 B 的详情放到记录旁边。宽窗默认打开第一条，可用上下键连续浏览。收起详情可看到完整时间和操作列。需要更多阅读空间时再折叠统计。
- 在 700 × 600 下项目列表保留数量和比例，详情改用独立弹窗。关闭后焦点回到选中的记录。
- 真实服务每次最多返回 25 条摘要。详情跟随选择读取。只展示最近 12 个有记录的完成月份，跨年时标出年份。单月超过 40 条时扩大每点单位，保留精确数值。统计仅列前 8 个项目，其余归入「其他」，占比以归档总数为分母。

## A · 总览工作台

![A 版的立体柱图、项目环图和全宽表格](images/A.png)

[打开 A](archive.html#A) · 适合待办、消费、训练等需要快速比较总量与构成的页面。让一个大数字和趋势图共用面板，辅助卡用颜色对应项目与图例。记录多时可收起概览。全宽表格适合扫读多列，连续查详情时需要反复开关弹窗。

## B · 项目档案

![B 版项目目录、记录和详情三栏](images/B.png)

[打开 B](archive.html#B) · 适合笔记、会话、项目资料。左栏长期保留分类和数量，中栏负责选记录，右栏阅读内容。切换条目时只更新选中态和详情。三栏会占用项目名称和表格的宽度，融合版把项目选择合并到环图图例里。

## C · 月度回顾

![C 版深色点阵、项目色带和时间线](images/C.png)

[打开 C](archive.html#C) · 适合年度回顾、运动记录、习惯追踪。以点阵表示数量，用颜色强调高峰，时间线按完成日期串起具体记录。大批历史记录需要横向比较日期时，表格更容易对齐，所以融合版只保留了点阵。

## 参考来源

- [工作台](../../../app/src/features/workbench/WorkbenchDashboard.vue)的分区与图标、[总览样板](../../../app/src/features/components/OverviewPattern.vue)的大数字和图形切换、[正式弹窗](../../../app/src/features/project-todos/TodoArchiveDialog.vue)。
- [Finora](https://x.com/IamMuhammadMuiz/status/2132899534892351870/photo/1) 的趋势与分类双卡，[深色趋势](https://x.com/nizamdesign/status/2132904431691976801/photo/1)和[点阵卡片](https://x.com/nizamdesign/status/2132904431691976801/photo/2)的密度与高亮。
- [浅色仪表盘](https://x.com/euyuriadriel/status/2132526083350184108/photo/1)的分区留白和[财务总览](https://x.com/QingQ77/status/2050101663667523623/photo/1)的目录、图例与明细组织。
