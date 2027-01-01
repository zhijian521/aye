# 开发与发布

[启动](#本地启动) · [常用命令](#常用命令) · [新增功能](#新增功能的流程) · [质量门禁](#质量门禁) · [选测等级](#任务类型与验证等级) · [Windows 验收](#windows-构建与冒烟) · [发布](#发布约定)

先从[模块索引](../modules/README.md)找功能入口。下列命令在仓库根目录执行。应用使用 Node.js 22.12+，账号服务使用 Node.js 24+。同时开发两端可统一用 Node.js 24。

## 本地启动

客户端环境示例在 [app/.env.example](../../app/.env.example)，本机覆盖写入 `app/.env.local`。从旧目录切换时，先停止开发服务，把原来根目录的客户端 `.env*` 个人配置移入 `app/`，保留 `server/.env` 的位置。在根目录执行 `npm ci` 重新启用工具和钩子，已有依赖时可单独运行 `npm run hooks:install`。Windows 打包机另按 [OCR 说明](../../app/tools/chat-ocr/README.md)暂存本机资源。

| 目标 | 操作 | 如何确认 |
| --- | --- | --- |
| Web 工作台 | 首次运行 `npm ci`，再运行 `npm run dev` | 打开 Vite 输出的地址。基础页面不需要 API，浏览器不提供原生写入、窗口捕获等能力。 |
| Windows 桌面 | 安装[桌面工具链](../../README.md#快速开始)后运行 `npm run desktop:dev` | Tauri 自动启动 `127.0.0.1:1420` 的 Vite 服务，不要另开一个进程占用该端口。实时识别另需 [OCR 资源](../../app/tools/chat-ocr/README.md)。 |
| 登录与同步 | 另开终端，首次 `npm --prefix server ci`，按[本地联调](../../server/README.md#本地联调)配置 `server/.env`；运行 `npm --prefix server run build`，再运行 `npm --prefix server start` | 默认访问 `http://127.0.0.1:3100/api/v1/health`，返回 `status: ready` 表示服务和数据库结构检查通过。修改服务源码后重新构建、重启。 |

开发时清空「设置 → 通用 → 服务连接」中的自定义地址，未配置默认服务地址时走 Vite 的 `/api/v1/` 代理。端口依次取启动环境的 `PORT`、`server/.env` 的 `PORT`、`3100`。改端口后重启代理和服务。`npm run preview` 和安装版不提供开发代理；安装版联调填服务根地址 `http://127.0.0.1:3100`，不带 `/api/v1`。

远程 MySQL 保留 TLS。仅临时开发联调可按服务端指南对该进程设置 `NODE_ENV=development`、`MYSQL_TLS=true` 和 `MYSQL_DEV_SKIP_CERT_VERIFY=true`；不要关闭全局证书验证。日常启动不执行迁移、初始化或重置账号。

## 常用命令

首次跑浏览器用例先执行 `npx playwright install --only-shell chromium`。模块快测、全量回归和手工联调使用不同的服务和产物。直接运行 Playwright 时指定 `npx playwright test --config .dev/playwright/playwright.config.ts --list`。测试结果在 `.dev/output/tests/` 下按任务分开保存。

安装依赖后会自动启用[提交钩子](../../.dev/hooks/pre-commit)，提交前检查已暂存文件的格式并运行规则测试，通常几秒内完成。同时登记[整仓库重排的提交](../../.git-blame-ignore-revs)，`git blame` 会跳过它们；已有自己的设置时保留原设置并提示。克隆后如未生效，运行 `npm run hooks:install`。钩子不替代交付前的完整验证。

源码格式以工具输出为准，不手工对齐。以下文件不交给 Prettier，只按 [.editorconfig](../../.editorconfig) 检查：Markdown 文档、图标与设计参考页、生成目录、锁文件，以及一行一条记录的[模块注册表](../../.dev/scripts/module-catalog.mjs)。`server/` 使用自己固定版本的 Prettier 和[同风格配置](../../server/.prettierrc.json)，由 `npm --prefix server run format:check` 检查。SQL 迁移和锁文件保持 2 空格缩进。

项目不加分号，因此模板里的事件只写一个表达式或一个函数调用，多条语句写成 `<script setup>` 中的具名函数，例如 `@click="openProject(task)"`。把 `a(); b()` 直接写进事件后，格式化会去掉分号，Vue 就无法把它当作语句执行，架构用例会拦截这种写法。

| 目的 | 命令 | 范围 |
| --- | --- | --- |
| 查询代码与验证入口 | `npm run module:info -- agent.composer`、`npm run module:info -- --list` | 查询模块路径、维护文档、直接消费者与扩大验证条件。目录由[模块注册表](../../.dev/scripts/module-catalog.mjs)生成。 |
| 复测工作区写入 | `npm run test:baseline`、`npm run test:baseline -- --timings` | [固定数据复测](local-first.md#固定数据复测)核对待办和笔记的调用次数、传输规模、SQLite 写入与回读。加 `--timings` 单独跑三项原生计时，两种模式都可加 `--list` 预览。 |
| 开发单个功能 | `npm run test:module -- calendar todos` | 可传一个或多个[模块 ID](../modules/README.md)，加 `--list` 只列用例。失败后可在同一模块加 `--last-failed` 复跑上次失败项，下一轮测试会更新失败记录。开发模式不运行 `@production`。 |
| 核对并验证当前改动 | `npm run verify -- --task ui --module agent.composer --dry-run`、`npm run verify -- --task ui --module agent.composer` | 合并 Git 实际改动和显式模块的选测范围。显示路径、首条命中规则、模块、检查项和建议等级。任务类型与模块可重复传入。 |
| 验证纯规则 | `npm run test:logic -- fantasy.goals calendar.dates`、`npm run test:dates`、`npm run test:notes`、`npm run test:reminders` | `test:logic` 按模块运行带 `@logic` 标签、不使用页面的用例，两秒左右完成，无需启动 Vite 或安装浏览器。其余三条是日期规则、笔记目录合并和闹钟调度的整组入口。 |
| 检查源码 | `npm run check:source` | 应用与测试类型、导入边界、词表、选测映射、模块用例登记与文件格式。 |
| 格式化源码 | `npm run format` | 用 [Prettier](../../.prettierrc.json)重排前端、用例、脚本和根目录配置：4 空格缩进、单引号、不加分号、行宽 120。改完代码运行一次，只写入格式有变化的文件。 |
| 检查文件格式 | `npm run check:style` | 先按 [.editorconfig](../../.editorconfig) 检查全部文本文件的换行、末尾换行、行尾空白和空格缩进，再用 Prettier 核对上述源码。两项都纳入源码检查，提交时自动检查已暂存的文件。 |
| 验证组件包 | `npm run test:package` | 生成 `app/dist-lib/`，验证消费端类型和组件行为。`npm run check` 合并源码与组件包检查。 |
| 全量 Web 回归 | `npm run test:workbench` | 构建 `.dev/output/e2e/` 后跑全部 Playwright 用例，包含 `@production`。 |
| 普通构建 | `npm run build:frontend`、`npm run build:lib` | 分别生成 `app/dist/` 和 `app/dist-lib/`；`npm run build` 同时构建两者。用 `npm run preview` 预览 `app/dist/`。 |
| 服务端验证 | `npm --prefix server run check` | 格式、编译和测试；管理 API 快测用 `npm --prefix server run test:admin`。 |

## 重构验收

动手前选一条真实使用路径，写清要保留的行为、当前成本和验证方法。交付时用相同数据和环境对照，记录变化、代价和回退办法。

- **减少复杂度**。核对入口、动态注册、存储和外部消费者，再删无用逻辑。相同规则放回已有归属，只有变化原因相同的实现才共用。移动文件、压行和减少测试不计收益。
- **证明收益**。性能记录构建模式、样本数、数据规模、中位数和慢请求耗时，分开测用户等待与内部步骤。结构调整可用同一变更要改的文件、重复规则、依赖方向、订阅数量或故障复现用例证明。保留功能、校验、离线和恢复能力。
- **降低使用与维护成本**。用相同任务对比点击、等待、焦点、失败恢复和修改范围。收益无法复现或引入更高风险时，缩小改动或回退，保留能复现问题的用例。

## 新增功能的流程

新增页面、业务模块、原生命令、服务端接口或同步数据，以及在已有功能里增加新的记录类型，都按下面的顺序进行。各步的细则在对应的专项规范里，这里只规定顺序和每一步的完成标志。

### 第一步 定归属，先更新维护说明

1. 用 `npm run module:info -- <相邻模块 ID>` 查看相邻功能的入口、文档和用例。新内容属于已有业务时放进该功能目录，不另起功能；只有独立的业务才新建 `app/src/features/<id>/`。目录与依赖见[目录与依赖](architecture.md#目录与依赖)。
2. 动手前写清四件事，写进该功能的维护说明，新功能则新建 `docs/modules/<功能>.md`：用户能做什么；数据存在哪里、谁可以读写；失败、离线和未登录时的表现；哪些入口会用到它。
3. 列出受影响的调用方，例如首页、日历、导航、设置、Agent、桌宠和服务端。调用方列不全，说明影响面还不清楚，先查清再写代码。

口径与现有文档不一致时先改文档，确认后再实现。

### 第二步 按层实现

| 新增的内容 | 放在哪里 | 同时要做的事 |
| --- | --- | --- |
| 页面或弹窗 | `app/src/features/<id>/`，在 `app/src/app/pages.ts` 登记 | 重页面用 `loadPage` 按需加载。界面按[主题规范](theme.md#新增功能页面)，文案登记到两份[功能词表](#界面本地化)。 |
| 业务规则 | 同功能的 `.ts` 文件 | 纯规则不依赖页面和原生能力，可以脱离浏览器验证。 |
| 公共组件 | 仅当脱离业务也能使用时才进入 `app/src/ui` | 同步[设计系统](../design-system.md)、组件示例和[消费端类型](../../.dev/tests/package-consumer.ts)。 |
| 原生命令 | Rust 实现放在 `app/src-tauri`，前端经 `app/src/desktop` 调用，类型放在 `app/src/contracts` | Rust 端校验输入，按命令和窗口最小授权。 |
| 服务端接口 | `server/src/modules/<feature>/`，在 `server/src/app.ts` 注册 | 追加迁移，不改写已有迁移；同步客户端操作映射、权限测试和[接口文档](../../server/README.md#接口约定)。 |
| 本机数据、备份或同步 | 按数据归属选择存储 | 按[新增模块与功能](local-first.md#新增模块与功能)确定归属、实施顺序和验收范围，先打通本机闭环，再考虑同步。 |

跨功能共用数据时由组合层注入，不从另一个功能目录导入，也不建立第二份数据源。单个文件或功能目录接近[体量上限](architecture.md#体量上限)时先拆分再扩展。

### 第三步 登记并补齐用例

1. 在[模块注册表](../../.dev/scripts/module-catalog.mjs)登记模块 ID、入口路径、维护说明和优先阅读的章节，然后运行 `npm run module:catalog:write` 更新目录。
2. 同批补上用例：一条成功路径，一条失败或恢复路径；涉及数据时加账号或空间隔离；新界面覆盖宽窗、1000 × 640、键盘焦点和减少动态效果。纯规则用例加 `@logic` 标签并登记到 `logicSpecs`。
3. 新增入口或依赖时同步[跨模块规则](../../.dev/scripts/test-scopes.mjs)和[规则测试](../../.dev/tests/test-scopes.test.mjs)。登记方式见[功能改动与测试同步](#功能改动与测试同步)。

### 第四步 验证并提交

1. 开发中用 `npm run test:module -- <模块 ID>` 快测。交付前运行 `npm run verify -- --dry-run` 确认范围，再运行 `npm run verify`。单个功能内的变更至少按 L2 验证，涉及数据、接口或原生能力时按 L4，改动导航或外壳时另测[应用外壳](../modules/workbench.md#应用外壳)。
2. 运行 `npm run format` 后再提交。提交信息用「类型:中文描述」，例如 `feat(reminders): 新增重复提醒`；同类改动合并为一次提交，格式重排与行为变更分开提交。
3. 提交、推送、部署和发布分别按请求执行。用户可见的变化记入[变更记录](../CHANGELOG.md)的「未发布」。

## 质量门禁

开发中用 `npm run test:module -- <模块 ID>` 快测。交付时按 [Aye 长期开发原则](../../AGENTS.md#aye-长期开发原则)核对改动和实际调用方，运行一次下列检查。

```sh
git diff --check
git diff --cached --check
npm run verify -- --dry-run
npm run verify
```

例如修改 Agent 输入框，用 `npm run verify -- --task ui --module agent.composer --dry-run` 预览，去掉 `--dry-run` 执行。可以重复传入 `--task` 和 `--module`，也可以用逗号分隔。类型忽略大小写。原 `npm run test:changed` 复用同一计划与执行器，无需重复运行。

- 默认比较 `HEAD` 与工作区，包含暂存、未暂存和未跟踪文件。检查分支上已提交的改动时，用 `npm run test:changed -- --base origin/main` 从共同祖先比较，仍包含本地改动。Git 比较失败或路径未登记时扩大为全量。
- 只改 `AGENTS.md`、`docs/`、根目录或服务端 README 时，选测不运行自动测试。另核对本地链接、标题锚点、示例命令和模块 ID；不要把「没有需要运行的自动化测试」当成链接检查通过。
- 功能内改动通常运行源码检查和相关模块开发用例。`npm run test:changed -- --production` 按同一范围改跑生产用例。`web:full` 依次执行与 `npm run check` 相同的源码检查、组件包检查和完整生产 Web 回归，不代表同时选中了服务端或 Windows。
- 指定的模块、任务追加检查与 Git 改动取并集。输出中的方括号标示代码归属，箭头右侧是实际检查。选择 `ui` 仍会保留所有路径要求的检查。没有改动也没有指定模块时，普通快测需显式指定模块。
- 安装依赖后，`npm run verify -- --dry-run` 通过 Playwright 清单统计去重后的用例数，`npm run verify -- --list` 逐项列出，两者都不启动服务或浏览器。CI 在安装依赖前使用 `--dry-run --github-output`，只计算范围和四项任务开关。实际执行会打印各阶段的起止时间、耗时和退出码。
- 本机同时选中源码与服务端时，[执行器](../../.dev/scripts/test.mjs)并行运行这两项，逐行标明来源。两项都通过才进入后续阶段。单项失败等另一项报告完再退出，Ctrl+C 则停止本次启动的两棵进程树。服务端仍设置 `AYE_TEST_MYSQL=0`。资源紧张或需要复测原顺序时可用 `npm run verify -- --serial` 或 `npm run test:changed -- --serial`。仅前端、仅服务端、范围预览和 CI 调度保持原样。改动调度时先跑[隔离用例](../../.dev/tests/verify.test.mjs)，再用两端真实检查复测。
- 本机源码检查为应用和用例[分别保存 TypeScript 增量信息](../../.dev/scripts/typecheck.mjs)，目录为 `node_modules/.cache/aye/`。编译器版本、Node 版本、配置或根锁文件变化时重新建立对应缓存。CI、`npm run typecheck` 及正式前端构建保留完整应用类型检查。组件包、浏览器测试与正式应用仍各自构建。
- 本机[源码格式检查](../../.dev/scripts/format.mjs)和重排共用已通过的文件摘要。每次重新枚举文件，按路径、内容、配置和工具版本核对，写入后重新检查到稳定才记录。CI 和提交钩子不读写这份缓存。需要独立复核时运行 `node .dev/scripts/format.mjs --check --no-cache`。
- 部分暂存时，提交钩子的两项格式检查只核对 Git 索引中的文件和格式配置。使用独立临时目录，检查结束即清理，不改动暂存区或工作区。修正后仍需重新暂存要提交的内容。
- `test:scopes` 在单次进程内分别读取开发和生产用例清单，供各项归属断言复用。每次启动重新读取，实际用例照常运行。
- 浏览器用例默认[减少动效并按用例分配进程](../../.dev/playwright/playwright.config.ts)。验证真实动效的用例在开头声明 `reducedMotion: 'no-preference'`，长按拖动等真实计时写明原因。新用例依赖请求顺序时，先等请求发出再进行下一步，不要依赖点击前的等待。
- 自动范围依赖已登记的路径和调用关系。调整导入、业务契约或权限后，检查实际使用方是否已纳入。预览只做计划，不启动浏览器、不推送、不部署。

| 修改范围 | 自动化之外要确认的内容 |
| --- | --- |
| 页面、交互与主题 | 检查 1000 × 640、宽窗、键盘顺序、焦点恢复、减少动态效果和[同页切换](#同页切换避免闪动)。导航按[应用外壳](../modules/workbench.md#应用外壳)补测紧凑侧栏、浮层和拉宽恢复。改外壳、导航、公共 UI 或分块时检查懒加载和失败后能否返回首页。 |
| 独立组件包 | 同步[设计系统](../design-system.md)、交互示例及[消费端类型](../../.dev/tests/package-consumer.ts)。构建后用 `npm pack --dry-run` 检查两份字体授权和 400 字重，不带应用构建、原生代码或游戏素材。 |
| API 与存储 | 本地选测显式关闭真实 MySQL 集成。持久化、鉴权和迁移另按[服务端验证](../../server/README.md#开发与验证)使用隔离空库，切勿指向日常联调或生产数据库。 |
| Windows 原生与打包 | 自动选测做 Rust 格式、前端构建和 Rust 测试，不生成安装器。另做[正式构建与原生冒烟](#windows-构建与冒烟)。 |

### 功能改动与测试同步

1. 新增功能、行为变更或修复缺陷时，同批新增或更新模块用例。纯规则优先单元测试，接口补契约和权限测试，交互用浏览器回归。纯文档、格式调整或行为不变的重构复用已有检查。
   直接调用源码、不使用页面的用例加 `@logic` 标签，所在文件登记到注册表的 `logicSpecs`，开发时用 `npm run test:logic -- <模块 ID>` 运行。模块列入 `logicModules` 后，相关改动会先运行逻辑用例，再运行浏览器用例。浏览器阶段只排除本次逻辑阶段已选中的用例，预览与执行使用相同的筛选条件。规则测试会拦截未登记的文件。
2. 在[模块注册表](../../.dev/scripts/module-catalog.mjs)登记稳定 ID、入口、文档、相关模块和验收重点。`area` 下路径相对于本组目录，以 `/` 开头时从仓库根定位，目录以 `/` 结尾。登记整份测试用 `files`（省略 `.spec.ts`），混合测试用 `@模块ID` 标签。每份用例文件只由一个模块登记为整份，其他模块只用标签选择自己的用例，避免快测随文件变长而变慢。可多标，生产专用场景另加 `@production`。
3. `test:module` 匹配完整文件名、完整标签及点号子项。旧的 `home-tasks`、`home-notes`、`todo-agenda` 保留独立选择。模块 `checks` 决定指定验证时的检查，默认运行本模块。`consumers` 用于人工复核，不自动递归执行。
4. Git 路径先应用[跨模块规则](../../.dev/scripts/test-scopes.mjs)，其余按注册表最长匹配，多个同名入口合并。共享实现需在 `checks` 或路径规则中明确列出实际消费者。涉及存储的入口加 L4 标记和必要检查。维护[规则测试](../../.dev/tests/test-scopes.test.mjs)，运行 `npm run module:catalog:write` 更新目录。
5. 用 `npm run test:module -- <模块 ID> --list` 检查选中项，再运行用例。`npm run test:scopes` 检查目录是否同步、路径与模块引用、每个模块的开发用例、业务场景归属和混合文件是否漏选。具体行为仍按[审查指南](review.md)验证。
6. 维护说明按章节定位。注册表末尾的 `sections` 为模块登记优先阅读的章节，同一文档只保留一个链接。改动功能前先读 `module:info` 给出的章节，影响面不明确时再读整份文档。新增或调整章节标题时同步更新 `sections`，目录检查会拦截不存在的章节。

### 任务类型与验证等级

等级用于解释计划，最终执行项以预览为准。不同类型可以组合，例如 `--task ui,fix` 仍需验证修复行为。

| 等级 | 典型任务 | 最低验证 |
| --- | --- | --- |
| L0 | 纯文档 | 链接、锚点、命令和模块 ID |
| L1 | 单一页面的样式或局部交互调整 | 源码与局部场景，宽窗和 1000 × 640 最小窗截图，深浅主题、键盘、焦点与减少动态效果 |
| L2 | 一个功能内的修复或功能变更 | 该功能业务用例、源码检查及相关成功/失败路径 |
| L3 | 跨页面、共享业务逻辑或多个调用方 | 每个受影响模块及实际消费者 |
| L4 | 数据、API、存储、组件包或原生能力 | 按实际影响检查契约、权限、隔离数据、组件包或 Windows 原生 |
| L5 | 核心架构、全局变更或发布 | 完整前端，并按实际影响补服务端、Windows 和发布专项门禁 |

| 任务类型 | 如何选择 |
| --- | --- |
| `doc` | 只维护文档，核对引用和命令 |
| `ui`、`ux` | 样式或交互。局部页面可以是 L1，Vue 内改变行为时加 `fix` 或 `feature` 并补测 |
| `fix`、`feature`、`refactor` | 分别验证修复前的复现路径、新功能的成功与失败路径、重构前后的行为一致性 |
| `data`、`api`、`native` | 分别追加源码检查、服务端检查、Windows 检查。数据任务明确所属模块，跨端时组合类型 |
| `core`、`release` | 强制完整 Web、服务端和 Windows 检查。发布另按[发布约定](#发布约定)验收 |

示例场景中，只改 `TodoArchiveDialog.vue` 会选中 `todos.archive`，覆盖清单和日历入口。一起改 `app/src/contracts/project-todos.ts` 会增加待办、日历、今日待办和服务端。改动全局样式会选中完整 Web，改动选测设施或出现未登记路径则增加所有端的检查。

### 测试隔离与 CI

[Playwright](../../.dev/playwright/playwright.config.ts) 使用 [Vite](../../app/vite.config.ts) 的 `e2e` 模式。开发测试用 `4180`，生产预览用 `4178`。两者均禁用联调代理和预设服务地址；未模拟的同源 `/api/v1/` 请求返回 `503 e2e_unmocked_request`。登录场景须模拟触发的后台同步，不要靠启动真实 API 消除该错误。

默认浏览器时区跟随运行测试的 Node 进程。按本机年月日创建时间样本，保证同一时间戳在测试和页面中属于同一个本地日。专门验证跨时区的用例可用 `test.use({ timezoneId })` 单独指定。复现 Linux 的 UTC 环境时仅对本次测试进程设置 `TZ=UTC`，保留原有跨日和月末断言。

[Verify](../../.github/workflows/verify.yml) 对常规 PR 以合并提交的第一父提交为比较点，先检查目录与注册表一致性，在摘要中输出验证等级、匹配文件与检查项，再按[选测执行器](../../.dev/scripts/test.mjs)安排前端生产用例、Windows 和服务端任务。Push 推送 `main`、标签或手动触发时跑完整检查，服务端使用隔离的 MySQL 容器。CI 不发布产物，也不能替代原生手测。

自动化键盘操作先确认控件可用。页面出现时清单可能仍在读取，窗口缩放后也要等一级入口提供右方向键快捷方式。用[键盘展开菜单](../../.dev/tests/fixtures/workbench.ts)核对展开状态，再检查浮层内容和焦点。保留原有超时和断言。

核对远端结果时，按工作流、事件、分支和完整提交号定位同一次运行。对照本机 `npm run verify -- --dry-run --base <推送前提交> --production` 的范围。主分支即使只改文档也会跑完整回归。逐项确认范围检查、Linux 前端、Windows 原生和 MySQL 5.7、8.4 两组服务端结果。生产模式跳过的桌面开发代理另用 `npm run test:module -- account.auth` 验证。

## 启动与常驻性能

在隔离空间中分别测进程启动到首次内容绘制、主窗口从托盘恢复到下一帧、首页数据可用时间。记录构建模式、窗口尺寸、动效偏好和样本数。后台测量须保持桌宠状态和鼠标位置一致，单独记录 WebView 进程累计 CPU 时间。避免在编译或并发回归期间比较耗时。

首页按需挂载快捷入口选项和登录表单，延迟加载设置面板。同机 Chromium 生产预览（1280 × 900，减少动态效果）中，空白首页的 DOM 节点从 556 个降至 300 个，前后各测 6 次，首次内容绘制中位数均为 196 ms。保留现有启动顺序。模拟上限 240 篇笔记时，首页只读最近 6 篇的正文。会话校验延迟 3 秒并返回 503 时，仍可打开本机笔记和快捷入口编辑器。调整启动或恢复逻辑后，仍需覆盖这些场景。

Windows 隔离 Release 程序内嵌测试前端，开启桌宠和动效。连续启动 5 次，进程启动到首次内容绘制的中位数为 647 ms。收进托盘后点击桌宠，4 次恢复到主窗口聚焦后下一帧的中位数为 47 ms。桌宠合眼时交替测试两组动画各 2 次，每 5.2 秒 WebView 累计 CPU 时间均值由 2.09 秒降至 0.65 秒。这些观测仅供同机复测参考，系统缓存、显示器和桌宠状态都会影响结果。

正式桌面程序要区分首绘、数据就绪和可编辑。Windows Release 开启桌宠和动效，保留系统缓存，240 篇各约 95 KB 的合成笔记下，交替启动两版各 10 次。六条摘要就绪中位数从 1,957.5 降至 970 ms。首绘为 709 → 748.5 ms，延后接入测量工具再测各 6 次为 756 → 739 ms。两组首绘方向不同，单独跟踪。

验收[托盘恢复](../modules/workbench.md#应用外壳)时，分别覆盖没有聚焦事件、同时聚焦和恢复、跨日及恢复网络。核对未变的摘要不重读正文，持续计时和闹钟仍正常。测[桌宠](../modules/workbench.md#桌面宠物)时区分前台、托盘、清醒和休息状态，分别记录样式重算、主线程时间和各进程资源占用。短时重算次数无法说明长期内存或耗电量的变化。

## 高频操作复测

使用合成数据。先验证操作结果、失败恢复和权限，再在同一环境预热，交换新旧版本的执行顺序，记录中位数和 P95。下表选取 2026-12-31 至 2027-01-01 的 Windows 对照样本，单位为毫秒。各行对比该操作优化前后的耗时，用于定位回退，单次耗时不作为 CI 门槛。

| 操作与固定样本 | 中位数 | P95 | 复测时核对 |
| --- | ---: | ---: | --- |
| [待办](../modules/todos.md) 1,000 条，同项目改名 | 36.90 → 4.80 | 40.70 → 5.50 | 单条提交，冲突重读，离线修改保留待传记录 |
| [笔记](../modules/notes.md#同步) 240 篇，每篇 8 KiB，自动保存一篇 | 516.10 → 62.85 | 531.90 → 65.90 | 只传目标正文，保留其他窗口草稿和同步基线 |
| [习惯](../modules/habits.md#本机打卡) 1,000 条历史，每条 100 字，追加一次 | 35.80 → 14.15 | 38.40 → 15.80 | 相同记录重试不重复写入，同编号不同内容报告冲突 |
| [书签](../modules/bookmarks.md) 1,000 个，首条移到末尾 | 29.70 → 21.60 | 31.50 → 26.30 | 核对可见顺序与待传队列，重复移到末尾不写入 |
| [Agent](../modules/agent.md#对话与历史) 长回复追加 48 次 | 4,293 → 313 | 4,484 → 346 | 统计追加期间主线程任务合计，核对选区、滚动、停止与最终回执 |
| [综合收支](../modules/fantasy.md#综合收支) 切到全部 4,800 笔 | 1,502.6 → 34.7 | 1,597.1 → 37.3 | 每页只展示 30 行，统计和搜索覆盖全部匹配记录 |

前四项用独立 Release WebView2 和访客 SQLite，各预热 2 次、测 20 次。计入跨进程传输和本机保存，打卡与书签还包括前端状态更新。输入防抖、云端同步和回读另计。[固定数据复测](local-first.md#固定数据复测)独立核对请求和实际写入，分开记录传输量、数据库变更行数与用户等待。

后两项用生产模式 Chromium、1280 × 900、减少动效和模拟桌面通道，各预热一次、测 10 次，P95 为最大值。Agent 预置 100 轮历史，间隔 16 ms 追加至约 2.3 万字符，不计模型生成时间。账本从触发筛选计到下一帧可读结果，不计翻页浏览全部明细的时间。

## 后续优化候选

以下事项已经评估，暂不需要处理或尚未进行，不阻塞日常开发。重新开始时先测量再改动，结论写回本文后删除对应条目。

- 复测浏览器与原生用例的耗时波动。若未改 Rust 却反复编译，保留 Cargo 详细日志定位失效输入。
- 用相同设备和测量接入时机复查冷启动首绘。跟踪桌宠长时间待机和多轮切页后的内存回落。

## 同页切换避免闪动

- 不把条目 ID 用作整页、标题栏、工具栏或滚动容器的 `key`。只重建确需清空状态的内容，例如独立维护撤销历史的笔记编辑器。
- 为可选操作和异步状态预留空间，长标题与路径在各自区域截断。快速操作不展示占位；较慢时在原面板内提示（笔记正文为 150 ms）。旧正文不可继续编辑，过期响应不能覆盖当前选择。
- 必要的过渡只作用于新内容，不动画化布局尺寸或滚动位置。用慢响应、快速来回切换、长短标题和窄窗口复查焦点与滚动位置。

## 界面本地化

- 「设置 → 通用 → 界面语言」默认简体中文，可选 English 或跟随系统。跟随系统按首个受支持的 `zh-*` 或 `en-*` 匹配，无匹配回退中文。偏好只存本机，中文随首屏加载，英文首次选用时加载。
- [功能词表](../../app/src/localization/messages)中并排维护 `zh-CN.json` 和 `en-US.json`，新模块在两份语言入口同时注册。业务用类型化 `t()`，通用组件通过 props 接收文案。`npm run test:localization` 核对注册、键、插值及跨模块重复键。
- 只格式化显示内容，不翻译用户数据、日期键、存储键、命令或 Vue 列表键。个人清单日期按[日期规则](../modules/task-dates.md)处理，梦幻助手排期使用北京时间，保留现有翻译范围与语音行为。原生日期和文件对话框的系统文案由环境决定。
- API 和 IPC 按稳定 `code` 翻译，不猜测中文文本。旧服务仅返回 `error` 时，中文保留原文，英文按操作和 HTTP 状态回退。新增错误码同步维护[客户端映射](../../app/src/features/account/service-errors.ts)和服务端测试。验证方式见[本地化验收](../modules/workbench.md#本地化)。

## Windows 构建与冒烟

在 Windows x64 上执行。正式打包前先按 [OCR 资源说明](../../app/tools/chat-ocr/README.md)准备工作进程、模型和许可；这些本机资源不随普通检出提供。

```powershell
cargo fmt --manifest-path app/src-tauri/Cargo.toml -- --check
npm run build:frontend
cargo test --manifest-path app/src-tauri/Cargo.toml --release --locked
npm run check:ocr
npm run desktop:build -- -- --locked
```

- 排查原生回归耗时时，先看 `Blocking waiting for file lock` 和 `Compiling`，再分开记录 Cargo 的 `Finished` 与测试结果的 `finished in`。前者可能包含等锁时间。避免多个构建争用同一目标目录，预热复测保留同一套构建产物。
- [Tauri 配置](../../app/src-tauri/tauri.conf.json)在打包前再次校验 OCR 文件。默认生成 `app/src-tauri/target/release/aye.exe` 和同目录 `bundle/nsis/` 安装器。文件被占用时请使用者关闭对应实例，或设置独立 `CARGO_TARGET_DIR`，不强制结束现有应用。
- `npm run verify` 通过后紧接着打包时，设置 `AYE_REUSE_FRONTEND=1` 再运行 `npm run desktop:build`。只有源码、资源、配置、环境变量、锁文件、工具链和现有 `app/dist/` 全部一致时才复用。逐文件核对产物路径和内容，缺失、损坏、多出文件或读取失败时重新构建，见[前端构建脚本](../../.dev/scripts/frontend-build.mjs)。平时打包始终重新检查类型并构建，该记录不写入 `app/dist/`。
- 验证启动窗口按工作区缩放和居中、1000 × 640 下限、标题栏拖动、双击、缩放、最小化、最大化、关闭与透明边缘；维护公告应在系统浏览器打开。账号联调用隔离配置，账本、备份、识别与跨页监听见[助手验收](../modules/fantasy.md#验收重点)。

## 发布约定

1. 更新[变更记录](../CHANGELOG.md)，核对前端与 Cargo 的清单、锁文件和 Tauri 版本。服务端[独立部署](../../server/README.md#宝塔部署与升级)，不随桌面升级。
2. 分发前核对[游戏素材来源](../modules/fantasy.md#代码地图)、[OCR 词典来源](../../app/src-tauri/models/NOTICE.md)、模型与第三方许可、字体授权。不要提交构建产物、真实 `.env` 或用户库。
3. 验证安装、启动、升级与卸载。保留应用标识 `com.zhijian.workbench`；早期 Reagle 标识不自动迁移。重制图标时由 `app/src/app/brand.svg` 生成 `app/src-tauri/icons/icon.ico`。
4. 记录版本、提交和安装器 SHA-256；分发组件包时记录包名与版本。提交、打标签、部署和发布分别执行。
