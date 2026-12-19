# 梦幻助手重构执行计划

**已完成 7/24，下一项为 [B01 物价列表](#第二批-物价行情与收益账本)。** 按编号逐项交付，完成后勾选对应任务，在文末记录验收结果。当前实现和数据范围见[维护指南](../modules/fantasy.md)。

## 执行顺序

| 批次 | 任务 | 交付目标 | 依赖 |
| --- | --- | --- | --- |
| [第一批](#第一批-角色档案与养成目标) | A01–A07 | 建立角色名册，管理角色资料，跟踪个人与队伍目标 | 现有角色、点卡、目标数据 |
| [第二批](#第二批-物价行情与收益账本) | B01–B07 | 记录物价、速记与分账，处理上线计时和点卡成本 | A02 的角色关联、A03 的角色选择 |
| [第三批](#第三批-经营收支与仓库) | C01–C05 | 对齐经营流水、库存变动和收益统计 | B03–B07 的收益、成交价和计时记录 |
| [第四批](#第四批-总览与助手设置) | D01–D05 | 建立总览，整理设置、备份和恢复，完成跨页验收 | 前三批的数据口径与写入路径 |

### 范围与基线

- 2026-12-14 对照 Aye `12f8216` 与 `mh-toolbox-rs` `96a6ac3`。参考仓库本机位置为 `E:\zhijian\mh-toolbox-rs`，下文原项目路径相对其仓库根目录。若参考版本更新，先检查本项涉及的差异并记录采纳范围。
- 原项目经典版与玻璃版提供业务规则和交互参考。Aye 保留现有[菜单分组和页面 ID](../../src/app/pages.ts)，页面布局可以重做。原项目的「收益」「账号」分别对应「收益账本」「经营收支」。仓库继续独立展示。
- 资料工具、游戏日常已完成页面重构。保留助手设置中的提醒偏好、助手测试和响应式卡片。只在角色、计时、备份等依赖改变时联测相关功能。
- 本轮聚焦桌面本机业务。原项目的外壳、主题、路由、同步服务器、旧库读取和旧版备份导入均不在范围内。现有 Aye 本机数据需要保护。

## 第一批 角色档案与养成目标

- [x] **A01 角色与数据关系。** 保留三库，记录[身份映射与合成验收样例](../modules/fantasy-character-data.md#合成验收样例)。
- [x] **A02 角色关联。** 收益库 v6 支持[关联与解除](../modules/fantasy.md#角色与账本关联)，保留旧角色、时段和分账顺序。
- [x] **A03 名册与资料。** [统一名册](../modules/fantasy.md#角色名册)支持游戏 ID、同名异服和删除前引用检查。
- [x] **A04 属性、修炼与技能。** [指标读数](../modules/fantasy.md#属性修炼与技能)区分空值与零，截图候选先确认，试算不回写。
- [x] **A05 装备、召唤兽与成长记录。** [档案与分享](../modules/fantasy.md#装备召唤兽与成长记录)保留独立快照，排除内部 ID 和备注。
- [x] **A06 单角色与手工目标。** [目标进度](../modules/fantasy.md#养成目标)按档案读数或独立流水计算。
- [x] **A07 多角色目标。** [按档案更新与版本核对](../modules/fantasy-character-data.md#目标更新与版本)，覆盖缺失成员、超额和保存失败。

## 第二批 物价行情与收益账本

原项目参考 `src/views/prices/` 和 `src/views/income/`。Aye 从[物价与经营页面](../../src/features/fantasy-assistant/economy/EconomyPage.vue)、[收益模块](../../src/features/fantasy-assistant/earnings)及[速记物品](../../src/features/fantasy-assistant/quick-catalog.ts)进入。

- [ ] **B01 物价列表。** 参考 `LiquidPricesView.vue`、`LiquidPriceCard.vue`、`prices-catalog.ts`。按区服、币种、分类和物品筛选，网格展示图标、现价、涨跌和更新时间。无历史时不展示虚构涨幅，同名异服物品互不影响。
- [ ] **B02 记价与历史。** 参考 `prices-store.ts`、`price-chart-path.ts`、`LiquidPriceHistory.vue`。新增、更正、删除报价并回算最新价格与走势。验证只有一个价格点、同日多条、补录旧日期、删除最新价和空历史。
- [ ] **B03 速记与价格联动。** 参考 `QuickPanel.vue`、`income.ts`、`price-import.ts`。完成固定价、浮动价、数量、收支和本次草稿。区分「仅本次带入」与「更新固定价」，明确固定价同步行情的匹配规则和冲突提示。改价后旧交易仍显示成交时单价，写入失败保留草稿。
- [ ] **B04 角色分账与流水。** 参考 `IncomeRoleFilter.vue`、`IncomeHistoryDialog.vue`、`EntryEditDialog.vue`。支持组合入账、按日和角色查询、编辑与删除。验证 100 币分给 3 个角色后合计仍为 100，重试不重复记账，旧版本编辑不覆盖新版本。
- [ ] **B05 手动上线与点卡。** 参考 `online.ts`、`online-store.ts`、`OnlineRecords.vue`。复用角色名册，支持多角色独立计时、补记、点卡单价与是否计入经营支出。覆盖跨日、跨月、重启、重复下线及调整单价。已结束记录保留当时成本。
- [ ] **B06 自动上线计时。** 参考 `src/views/income/game-online-watch.ts`、`src/services/game-online.ts` 和 `src-tauri/src/game_windows.rs`。按绑定信息匹配窗口，区分手动和自动会话。验证未绑定、重复窗口、短暂失联、主动停止、切页、退出与恢复。Windows 实测多开时同角色不会重复计时，游戏提醒与捉鬼识别不受影响。
- [ ] **B07 收益统计。** 参考 `history-summary.ts`、`trend-chart.ts`。展示日、周、月收益与角色对比，分列流水净额、点卡成本和扣费后净额。日期或角色筛选后图表与明细一致，补记跨日时段只影响对应日期。

**批次验收**　以每件 46,000 币速记 3 件，核对合计 138,000 币。更新固定价后旧流水不变。补记点卡并按角色、日期对账，检查重启和备份恢复。联测[经营与物价](../../tests/economy.spec.ts)、[收益流水](../../tests/earnings-ledger.spec.ts)、[速记与点卡](../../tests/earnings-workbench.spec.ts)及[窗口识别](../../tests/recognition.spec.ts)。

## 第三批 经营收支与仓库

原项目参考 `src/views/accounts/` 和 `src/views/warehouse/`。Aye 对应[经营模块](../../src/features/fantasy-assistant/economy)、[经营契约](../../src/contracts/economy.ts)和[原生存储](../../src-tauri/src/economy.rs)。

- [ ] **C01 经营流水。** 参考 `AccountsView.vue`、`AccountEditor.vue`、`account-fees.ts`。支持收入、支出、角色、渠道、分类、筛选和手续费试算。梦幻币按币、人民币按分存储，分别合计。检查手续费只扣一次，试算注明费率来源和适用范围。
- [ ] **C02 自动记账。** 参考 `daily-sync.ts`、`accounts-store.ts`。按日期、角色、来源标识自动记录，收益净额和计入支出的点卡分别计算。更正、删除、跨日调整后重算受影响日期。手工同名分类保持原样，重启和重试不会生成重复记录。
- [ ] **C03 经营分析。** 参考 `account-summary.ts`、`account-analysis.ts`。分别汇总两币种收支、手续费、净额和分类趋势，提供明细入口。验证空月份、负净额、跨月更正和角色筛选后汇总一致。
- [ ] **C04 库存管理。** 参考 `WarehouseItems.vue`、`WarehouseEditor.vue`、`character-assets.ts`。支持角色归属、分类、物品选择、出入库和库存变动历史。区分盘点与交易，保留成本，估值显示价格来源。无报价时标明缺价，超卖时库存不变。
- [ ] **C05 仓库交易。** 参考 `warehouse-store.ts` 和 `accounts-store.ts`。买入、卖出关联库存与经营流水，保存数量、成交价和手续费快照。验证中途失败、重复提交、更正和撤销，库存与账目同时生效或同时恢复。

**批次验收**　同一天游戏净收益 500 万币、计入点卡 80 万币、手工支出 20 万币，经营净额应为 400 万币。将游戏净收益更正为 450 万币后净额为 350 万币，重复同步结果相同。另测卖出 2 件后撤销，库存、经营余额和成交记录可核对。联测[经营](../../tests/economy.spec.ts)、[收益](../../tests/earnings-workbench.spec.ts)及[总览](../../tests/overview.spec.ts)。

## 第四批 总览与助手设置

原项目参考 `src/views/overview/`、`src/views/settings/`。Aye 对应[总览](../../src/features/fantasy-assistant/overview)、[助手设置](../../src/features/fantasy-assistant/tools/AssistantSettings.vue)与[备份实现](../../src-tauri/src/assistant_backup.rs)。

- [ ] **D01 总览统计。** 参考 `overview.ts`、`LiquidOverviewView.vue`。展示今日、近七日和本月关键数字、趋势、近期经营和库存概况。经营汇总只计一次自动账目。沿用第三批样例逐项核对，某个数据源读取失败时其余卡片仍可使用。
- [ ] **D02 队伍与快捷入口。** 参考 `team-activity.ts`、`LiquidTeamCard.vue`、`shortcuts.ts`。展示在线角色、养成进度，提供跳转、快捷入口配置和排序。验证跳到对应角色或目标、返回后保留筛选、删除角色后无失效入口。
- [ ] **D03 设置整合。** 保留现有双列偏好与测试卡、通栏数据卡。集中管理自动计时、点卡和经营联动，提供默认首页选择。当前默认进入收益账本，未设置时保持现有行为。检查同一配置跨页读取一致，保存失败回退。
- [ ] **D04 统一备份入口。** 参考 `DataSection.vue`、`BackupHistory.vue`、`use-backups.ts`。提供范围预览、导出、恢复确认、替换前备份、自动备份和清理说明。根据 A01 的存储方案处理两种 Aye 备份及关联数据。验证损坏文件、字段缺失、取消、磁盘写入失败与回滚，恢复后刷新名册、计时和提醒。
- [ ] **D05 整体验收。** 用隔离数据串联建角、设目标、记价、分账、计时、经营记账、库存交易、总览、导出和恢复。核对菜单、词表、主题、权限、过期请求和测试覆盖。移除已无调用的旧页面与样式，更新维护指南并记录遗留项。

**批次验收**　记录导出前的角色数、目标进度、计时状态、两币种余额与库存数量。在隔离环境恢复并重启，逐项比对。复测[总览](../../tests/overview.spec.ts)、[助手设置与备份](../../tests/fantasy-tools.spec.ts)、[收益恢复](../../tests/earnings-workbench.spec.ts)和[跨页提醒](../../tests/recognition.spec.ts)。

## 验收与记录

1. 逐项对照参考仓库、相邻测试和 Aye 调用方，记录采用范围、差异、版本和授权。优先复用计算、校验和配套测试，排除演示数据、全局样式与生成的 IPC 绑定。
2. 按[模块维护说明](../modules/fantasy.md#页面与验证)、[接入步骤](../standards/architecture.md#接入新功能)和[界面审查](../standards/review.md#界面专项审查)实现。角色、物品和装备选择留在业务模块。失败保留草稿或恢复原值。
3. 按[质量门禁](../standards/development.md#质量门禁)验证，批次结束运行 `npm run test:module -- fantasy`。用合成数据和隔离库检查升级、中断、重复提交与恢复。[Windows 实测](../standards/development.md#windows-构建与冒烟)分别记录 SQLite、真实窗口、OCR、系统语音与剪贴板。
4. 更新勾选、首行进度和验收记录，当前行为写回模块页。尚缺必要原生验收时保留未勾选状态。

| 日期与范围 | 已验证 | 后续核对 |
| --- | --- | --- |
| 2026-12-14 · A01–A03 | [隔离样例](../modules/fantasy-character-data.md#设计验证记录)、Windows 临时库升级与回滚、同名选角、关联重试、备份预览、重启与删除拦截。名册简化后旧角色统一展示。 | B06 真实多开窗口。C01、C04 增加角色归属时扩展删除检查 |
| 2026-12-14 · A04–A05 | 隔离实例用 Vulkan OCR 识别六行合成文字。浏览器覆盖差异、取消、分享隐私和复制失败。已验证 PNG 生成和解码。 | 真实游戏截图识别率、系统剪贴板写入、C04 实物关联 |
| 2026-12-14 · A06–A07 | 同名异服、组合目标、重复记账、冲突回滚、备份恢复和两次启动。集中复审通过生产浏览器 220 项、助手专项 57 项、Rust 56 项及 x64 安装包构建。名册简化后另过浏览器 224 项、Rust 57 项。 | 未使用真实用户库或执行安装升级。下一项 B01 |
