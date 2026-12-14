# 梦幻助手重构执行计划

**已完成 7/24，下一项为 [B01 物价列表](#第二批-物价行情与收益账本)。** 按编号逐项交付，完成后勾选对应任务，在文末记录验收结果。当前实现和数据范围见[维护指南](fantasy-assistant.md)。

## 执行顺序

| 批次 | 任务 | 交付目标 | 依赖 |
| --- | --- | --- | --- |
| [第一批](#第一批-角色档案与养成目标) | A01–A07 | 建立角色名册，管理角色资料，跟踪个人与队伍目标 | 现有角色、点卡、目标数据 |
| [第二批](#第二批-物价行情与收益账本) | B01–B07 | 记录物价、速记与分账，处理上线计时和点卡成本 | A02 的角色关联、A03 的角色选择 |
| [第三批](#第三批-经营收支与仓库) | C01–C05 | 对齐经营流水、库存变动和收益统计 | B03–B07 的收益、成交价和计时记录 |
| [第四批](#第四批-总览与助手设置) | D01–D05 | 建立总览，整理设置、备份和恢复，完成跨页验收 | 前三批的数据口径与写入路径 |

### 范围与基线

- 2026-12-14 对照 Aye `12f8216` 与 `mh-toolbox-rs` `96a6ac3`。参考仓库本机位置为 `E:\zhijian\mh-toolbox-rs`，下文原项目路径相对其仓库根目录。若参考版本更新，先检查本项涉及的差异并记录采纳范围。
- 原项目经典版与玻璃版提供业务规则和交互参考。Aye 保留现有[菜单分组和页面 ID](../src/app/pages.ts)，页面布局可以重做。原项目的「收益」「账号」分别对应「收益账本」「经营收支」。仓库继续独立展示。
- 资料工具、游戏日常已完成页面重构。保留助手设置中的提醒偏好、助手测试和响应式卡片。只在角色、计时、备份等依赖改变时联测相关功能。
- 本轮聚焦桌面本机业务。原项目的外壳、主题、路由、同步服务器、旧库读取和旧版备份导入均不在范围内。现有 Aye 本机数据需要保护。

### 如何逐项推进

1. 选择第一项未完成任务，核对原项目源码、相邻测试和 Aye 的实际调用方。遇到功能差异，在该项下记录保留、替换或暂缓的理由。
2. 实现一条可以实际操作的流程，同时补齐错误状态、测试和涉及的文档。页面任务提供宽窗与窄窗预览，数据任务提供可重现的输入和预期结果。
3. 按[验收与记录](#验收与记录)检查。通过后勾选该项，更新本文首行和验收记录。尚缺原生验收时保留未勾选状态，写明已验证部分和下一步。
4. 每批结束后审查跨页联动、冗余实现和数据恢复。提交、推送及部署按当次要求执行。

## 第一批 角色档案与养成目标

原项目从 `src/views/CharactersView.vue`、`src/views/characters/`、`src/views/goals/` 和 `docs/GOALS.md` 进入。Aye 对应[角色档案](../src/features/fantasy-assistant/characters/)、[养成目标](../src/features/fantasy-assistant/goals/)与[养成试算](../src/features/fantasy-assistant/tools/GrowthPlan.vue)。

### A01 角色与数据关系

- [x] **A01** 完成[字段映射、数据归属与存储决策](modules/fantasy-character-data.md)，提供 [8 个合成验收样例](modules/fantasy-character-data.md#合成验收样例)。仅设计与隔离验证，未修改用户库。

第一批保留三个本机库，在收益库关联档案 ID 与点卡角色 ID。旧角色由用户确认归属，按原 ID 和分账顺序保留历史。跨库中断与对账规则见[存储选择](modules/fantasy-character-data.md#存储选择和中断恢复)。

### A02–A05 角色档案

- [x] **A02 统一角色关联。** 现有账本升级至 v6，支持[从档案新增、关联、更换与解除](fantasy-assistant.md#角色与账本关联)。档案新增可选游戏 ID，录入入口在 A03。收益备份和助手备份分别支持新旧版本。
- [x] **A03 名册与基础资料。** 参考 `LiquidCharactersView.vue`、`CharacterCard.vue`、`CharacterEditor.vue`，实现[顶部切换与单角色详情](fantasy-assistant.md#角色名册)。支持新增、编辑、帮派、游戏 ID 绑定和确认删除无引用档案。已验证空名册、同名同服与异服、取消编辑、重启恢复和快速切换。
- [x] **A04 属性、修炼与技能。** 参考 `CharacterPaneTabs.vue`、`editor-metrics.ts`、`SkillRow.vue`，实现[分组读数、直接编辑及截图自动填入](fantasy-assistant.md#属性修炼与技能)。空值和零分开，取消识别不写入，保存后综合试算读取新值，试算不反写。
- [x] **A05 [装备、召唤兽与成长记录](fantasy-assistant.md#装备召唤兽与成长记录)。** 参考 `gear.ts`、`pets.ts`、`growth-history.ts`、`render-character-share.ts`。联用[图鉴资源](../src/features/fantasy-assistant/game-asset-catalog.ts)，支持装备和灵饰槽位、召唤兽技能、成长对比、长图预览和复制。验证缺图回退、历史快照独立、分享排除内部 ID 和备注、剪贴板失败可重试。

### A06–A07 养成目标

- [x] **A06 [单角色与手工目标](fantasy-assistant.md#养成目标)。** 参考 `goals.ts`、`GoalEditor.vue`、`GoalLogs.vue`。支持等级、修炼、技能、存钱、装备目标，提供筛选、调整记录和完成状态。改角色等级只影响对应档案指标，手工目标撤销一条记录后余额正确。
- [x] **A07 [多角色目标与进度](modules/fantasy-character-data.md#目标更新与版本)。** 参考 `GoalComboEditor.vue`、`GoalComboProgress.vue`、`GoalGrowth.vue`。按角色展示当前值、目标值和差额，支持从目标更新养成。验证指标单位不同、部分完成、超过目标、缺失成员及保存失败，确保每个成员的变化可追溯。

**批次验收**　新建两名同名异服角色，分别设置修炼目标并建立组合目标。更新一名角色后检查目标、成长记录和试算，再重启核对。联测[角色](../tests/characters.spec.ts)、[目标](../tests/goals.spec.ts)、[工具](../tests/fantasy-tools.spec.ts)及[点卡](../tests/earnings-workbench.spec.ts)。

## 第二批 物价行情与收益账本

原项目参考 `src/views/prices/` 和 `src/views/income/`。Aye 从[物价与经营页面](../src/features/fantasy-assistant/economy/EconomyPage.vue)、[收益模块](../src/features/fantasy-assistant/earnings/)及[速记物品](../src/features/fantasy-assistant/quick-catalog.ts)进入。

- [ ] **B01 物价列表。** 参考 `LiquidPricesView.vue`、`LiquidPriceCard.vue`、`prices-catalog.ts`。按区服、币种、分类和物品筛选，网格展示图标、现价、涨跌和更新时间。无历史时不展示虚构涨幅，同名异服物品互不影响。
- [ ] **B02 记价与历史。** 参考 `prices-store.ts`、`price-chart-path.ts`、`LiquidPriceHistory.vue`。新增、更正、删除报价并回算最新价格与走势。验证只有一个价格点、同日多条、补录旧日期、删除最新价和空历史。
- [ ] **B03 速记与价格联动。** 参考 `QuickPanel.vue`、`income.ts`、`price-import.ts`。完成固定价、浮动价、数量、收支和本次草稿。区分「仅本次带入」与「更新固定价」，明确固定价同步行情的匹配规则和冲突提示。改价后旧交易仍显示成交时单价，写入失败保留草稿。
- [ ] **B04 角色分账与流水。** 参考 `IncomeRoleFilter.vue`、`IncomeHistoryDialog.vue`、`EntryEditDialog.vue`。支持组合入账、按日和角色查询、编辑与删除。验证 100 币分给 3 个角色后合计仍为 100，重试不重复记账，旧版本编辑不覆盖新版本。
- [ ] **B05 手动上线与点卡。** 参考 `online.ts`、`online-store.ts`、`OnlineRecords.vue`。复用角色名册，支持多角色独立计时、补记、点卡单价与是否计入经营支出。覆盖跨日、跨月、重启、重复下线及调整单价。已结束记录保留当时成本。
- [ ] **B06 自动上线计时。** 参考 `src/views/income/game-online-watch.ts`、`src/services/game-online.ts` 和 `src-tauri/src/game_windows.rs`。按绑定信息匹配窗口，区分手动和自动会话。验证未绑定、重复窗口、短暂失联、主动停止、切页、退出与恢复。Windows 实测多开时同角色不会重复计时，游戏提醒与捉鬼识别不受影响。
- [ ] **B07 收益统计。** 参考 `history-summary.ts`、`trend-chart.ts`。展示日、周、月收益与角色对比，分列流水净额、点卡成本和扣费后净额。日期或角色筛选后图表与明细一致，补记跨日时段只影响对应日期。

**批次验收**　以每件 46,000 币速记 3 件，核对合计 138,000 币。更新固定价后旧流水不变。补记点卡并按角色、日期对账，检查重启和备份恢复。联测[经营与物价](../tests/economy.spec.ts)、[收益流水](../tests/earnings-ledger.spec.ts)、[速记与点卡](../tests/earnings-workbench.spec.ts)及[窗口识别](../tests/recognition.spec.ts)。

## 第三批 经营收支与仓库

原项目参考 `src/views/accounts/` 和 `src/views/warehouse/`。Aye 对应[经营模块](../src/features/fantasy-assistant/economy/)、[经营契约](../src/contracts/economy.ts)和[原生存储](../src-tauri/src/economy.rs)。

- [ ] **C01 经营流水。** 参考 `AccountsView.vue`、`AccountEditor.vue`、`account-fees.ts`。支持收入、支出、角色、渠道、分类、筛选和手续费试算。梦幻币按币、人民币按分存储，分别合计。检查手续费只扣一次，试算注明费率来源和适用范围。
- [ ] **C02 自动记账。** 参考 `daily-sync.ts`、`accounts-store.ts`。按日期、角色、来源标识自动记录，收益净额和计入支出的点卡分别计算。更正、删除、跨日调整后重算受影响日期。手工同名分类保持原样，重启和重试不会生成重复记录。
- [ ] **C03 经营分析。** 参考 `account-summary.ts`、`account-analysis.ts`。分别汇总两币种收支、手续费、净额和分类趋势，提供明细入口。验证空月份、负净额、跨月更正和角色筛选后汇总一致。
- [ ] **C04 库存管理。** 参考 `WarehouseItems.vue`、`WarehouseEditor.vue`、`character-assets.ts`。支持角色归属、分类、物品选择、出入库和库存变动历史。区分盘点与交易，保留成本，估值显示价格来源。无报价时标明缺价，超卖时库存不变。
- [ ] **C05 仓库交易。** 参考 `warehouse-store.ts` 和 `accounts-store.ts`。买入、卖出关联库存与经营流水，保存数量、成交价和手续费快照。验证中途失败、重复提交、更正和撤销，库存与账目同时生效或同时恢复。

**批次验收**　同一天游戏净收益 500 万币、计入点卡 80 万币、手工支出 20 万币，经营净额应为 400 万币。将游戏净收益更正为 450 万币后净额为 350 万币，重复同步结果相同。另测卖出 2 件后撤销，库存、经营余额和成交记录可核对。联测[经营](../tests/economy.spec.ts)、[收益](../tests/earnings-workbench.spec.ts)及[总览](../tests/overview.spec.ts)。

## 第四批 总览与助手设置

原项目参考 `src/views/overview/`、`src/views/settings/`。Aye 对应[总览](../src/features/fantasy-assistant/overview/)、[助手设置](../src/features/fantasy-assistant/tools/AssistantSettings.vue)与[备份实现](../src-tauri/src/assistant_backup.rs)。

- [ ] **D01 总览统计。** 参考 `overview.ts`、`LiquidOverviewView.vue`。展示今日、近七日和本月关键数字、趋势、近期经营和库存概况。经营汇总只计一次自动账目。沿用第三批样例逐项核对，某个数据源读取失败时其余卡片仍可使用。
- [ ] **D02 队伍与快捷入口。** 参考 `team-activity.ts`、`LiquidTeamCard.vue`、`shortcuts.ts`。展示在线角色、养成进度，提供跳转、快捷入口配置和排序。验证跳到对应角色或目标、返回后保留筛选、删除角色后无失效入口。
- [ ] **D03 设置整合。** 保留现有双列偏好与测试卡、通栏数据卡。集中管理自动计时、点卡和经营联动，提供默认首页选择。当前默认进入收益账本，未设置时保持现有行为。检查同一配置跨页读取一致，保存失败回退。
- [ ] **D04 统一备份入口。** 参考 `DataSection.vue`、`BackupHistory.vue`、`use-backups.ts`。提供范围预览、导出、恢复确认、替换前备份、自动备份和清理说明。根据 A01 的存储方案处理两种 Aye 备份及关联数据。验证损坏文件、字段缺失、取消、磁盘写入失败与回滚，恢复后刷新名册、计时和提醒。
- [ ] **D05 整体验收。** 用隔离数据串联建角、设目标、记价、分账、计时、经营记账、库存交易、总览、导出和恢复。核对菜单、词表、主题、权限、过期请求和测试覆盖。移除已无调用的旧页面与样式，更新维护指南并记录遗留项。

**批次验收**　记录导出前的角色数、目标进度、计时状态、两币种余额与库存数量。在隔离环境恢复并重启，逐项比对。复测[总览](../tests/overview.spec.ts)、[助手设置与备份](../tests/fantasy-tools.spec.ts)、[收益恢复](../tests/earnings-workbench.spec.ts)和[跨页提醒](../tests/recognition.spec.ts)。

## 共用实现约定

| 方面 | 实施方式 |
| --- | --- |
| 原项目复用 | 优先迁移计算、解析、校验和配套测试，保留源码出处、版本与所需许可声明。核对游戏素材、字体和依赖来源。排除演示数据、原项目全局样式和生成的 IPC 绑定。 |
| 分层 | 业务页面与状态放在 [fantasy-assistant](../src/features/fantasy-assistant/)。由 `src/app` 注入依赖，数据契约放 `src/contracts`，原生调用走 `src/desktop`，Rust 校验参数和写入。新权限按命令及窗口授予。 |
| 组件 | 参考[设计系统](design-system.md)和已重构的工具页。优先使用 `PageHeading`、`SurfacePanel`、`SegmentedControl`、`Dialog`、`Disclosure`、`ActionMenu` 与 `ZhijianIcons`。角色选择、物品选择和装备槽位先放在业务模块。通用组件有实际复用需求再提升至 `src/ui`。 |
| 布局 | 主题使用 `--zj-*` 变量，字重 400。根据内容区宽度排卡片，检查侧栏展开与收起。固定页头、操作区和滚动容器，切换角色或标签时只刷新相关内容。按[同页切换规范](development.md#同页切换避免闪动)避免闪动。 |
| 交互 | 沿用统一提示与确认弹窗。支持键盘和焦点恢复。拖动排序沿用约 300 毫秒长按，同时保留点击与键盘操作。耗时请求防重复，写入失败保留草稿或恢复原值。 |
| 数据安全 | 用隔离库及合成样例验证。数据库变更追加迁移，测试升级、中断恢复、重复执行与备份还原。浏览器缺少原生能力时说明限制。禁止把真实账本、账号、窗口内容或备份提交到仓库。 |

## 验收与记录

在 Aye 根目录执行。具体范围按[开发门禁](development.md#质量门禁)和[审查指南](review.md)判断。

| 场景 | 检查 |
| --- | --- |
| 每项 | `git diff --check`、`git diff --cached --check`、`npm run test:changed -- --dry-run`、`npm run test:changed`。新用例用 `npm run test:module -- fantasy --list` 核对选测范围。 |
| 页面 | 检查 700 × 600 和宽窗、明暗主题、中英文、键盘、减少动画、空数据、错误与重试。新增词条跟随梦幻助手词表。 |
| 批次 | `npm run test:module -- fantasy` 跑模块回归。外壳、公共组件与生产构建按实际影响补测。公开组件 API 同步示例、类型用例和设计文档。 |
| 原生 | 按 [Windows 构建与冒烟](development.md#windows-构建与冒烟)验证。SQLite、真实窗口、OCR、系统语音与剪贴板分别记录实测结果，浏览器模拟只覆盖交互与桥接契约。 |

每项结束在下表追加一行。尚未验证的路径写在最后一列，关联具体任务编号。已交付的行为同步到[维护指南](fantasy-assistant.md)。

| 日期 | 任务 | 交付与决策 | 验收证据 | 剩余事项 |
| --- | --- | --- | --- | --- |
| 2026-12-14 | 计划基线 | 确定四批执行顺序 | 对照两仓库菜单、契约和关键联动源码 | 从 A01 开始，存储方式待评估 |
| 2026-12-14 | A01 | 第一批保留分库，采用档案与点卡角色一对一关联 | [隔离验证记录](modules/fantasy-character-data.md#设计验证记录) | A02 实施迁移、关联界面及两类备份回归。B06 验证真实窗口 |
| 2026-12-14 | A02 | 保留旧角色、时段和分账顺序，主动选择档案后建立关联 | Windows 临时库升级、重复提交、归档下线、备份回滚通过。浏览器模拟桥接验证同名选角、重试、解除关联和备份预览 | A03 接入名册与游戏 ID 编辑。未使用真实用户数据或手动操作桌面窗口 |
| 2026-12-14 | A03 | 顶部名册、门派图标与首字头像、基础资料、归档恢复。永久删除前核对目标和点卡引用 | [浏览器回归](../tests/characters.spec.ts)与宽窄窗预览通过。Windows 独立应用标识下两次启动，WebView 调用真实 Tauri 命令验证保存、归档、读回、恢复及删除。临时库覆盖引用拦截、回滚和备份 | A04 处理养成录入与识别预览。未验证 Vulkan OCR 或安装包。C01、C04 加入角色归属时扩展引用检查 |
| 2026-12-14 | A04 | 属性、师门、辅助与修炼共用读数面板，截图候选逐项确认。保留旧门派技能，综合试算跳过已知不适用项 | Windows 隔离实例通过 Tauri 调用 Vulkan OCR 读出六行合成文字。[浏览器测试](../tests/characters.spec.ts)使用对应识别结果验证差异、取消、保存与试算。模块 49 项通过 | 未用真实游戏截图评估识别率。无明确标签的数值和资源区间保留手工核对。A05 处理装备、召唤兽及成长记录 |
| 2026-12-14 | A05 | 12 个装备槽位、图鉴选取、召唤兽技能、版本差异与分享长图。按完整条目比较，沿用独立快照 | Windows 隔离实例保存并读回两版技能，生成 PNG 并用 ClipboardItem 读回解码。浏览器验证缺图、隐私、复制失败重试、键盘和窄窗。模块 51 项通过 | 为保护现有剪贴板，未实际写入系统剪贴板。C04 处理实物关联，A06 进入单角色目标 |
| 2026-12-14 | A06 | 按档案目录设目标，存钱、装备和手工目标独立记账。总览与目标列表共用达标判断 | [浏览器回归](../tests/goals.spec.ts)覆盖同名异服、未录与零值、筛选、撤销和余额。Windows 隔离实例两次启动，验证按档案更新、重复记账、导出恢复与删除中间流水。模块 53 项通过 | A07 从目标更新档案并核对组合进度。未使用真实用户数据或制作安装包 |
| 2026-12-14 | A07 · 第一批验收 | 组合进度按适用项计算，按档案合并更新。沿用角色版本对比与综合计算，复用目标进度行和原生档案写入 | [同名异服复验](modules/fantasy-character-data.md#目标更新与版本)通过。Windows 隔离实例验证冲突回滚、重复提交、备份恢复和两次启动。浏览器 218 项、梦幻助手专项 55 项、Rust 52 项通过 | 未使用真实用户库或制作安装包。下一项 B01 物价列表 |
| 2026-12-14 | 第一批集中复审 | 拆分角色表单与编辑器，校验识别身份与字段边界，区分账本重名和跨组同名指标，统一前后端上限，保留旧读数与备份 | 生产浏览器 220 项、梦幻助手专项 57 项、Rust 56 项通过。Windows 隔离实例验证超限回滚、恢复和重启，x64 安装包构建通过 | 未使用真实游戏截图或用户库，未执行安装升级。下一项 B01 物价列表 |
| 2026-12-14 | A03 名册简化 | 移除归档分组和仓库快捷入口，旧角色统一展示，删除前确认并检查引用 | 浏览器 224 项、Rust 57 项通过，覆盖删除至空列表、键盘焦点、旧档案读取、引用拦截和回滚 | 本次使用模拟桥接和隔离库，未手测桌面窗口 |
