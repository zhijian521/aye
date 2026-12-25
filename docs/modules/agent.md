# Agent 模块维护说明

[模块索引](README.md) · [Windows 专项验证](#windows-专项验证) · [在研计划](../plans/agent.md)

Windows 桌面版默认进入「对话」。默认使用本机 Codex，可在「Agent 设置」切换或按需安装 OpenCode。在「供应商」配置并启用兼容 Responses API 的服务。访客也可使用，模型请求会发往所选服务，可能产生费用。Web 预览显示桌面要求。

| 模式 | 默认可见内容 | 可执行的操作 | 边界 |
| --- | --- | --- | --- |
| 对话 | 本段对话和明确附上的文件、图片 | 问答、写作、分析 | 不加载工程目录、终端、业务工具、个人记忆或外部 MCP |
| 助手 | 独立会话和主动附上的材料 | 独立问答，后续按模块授权业务操作 | 当前不读取 Aye 业务数据、工程文件或终端 |
| 开发 | 选中的本机项目和本轮附件 | 读代码、查看改动、提议修改或创建文件、执行写后检查和选定的隔离验证 | Codex 完全访问可执行本机命令并访问项目外文件，其余权限受项目边界约束 |

## 定位改动

| 要改什么 | 模块 ID | 重点 |
| --- | --- | --- |
| [侧栏与输入](#侧栏与输入) | `agent.sidebar`、`agent.layout`、`agent.composer`、`agent.model` | 模式切换、焦点、草稿、附件、模型与推理强度 |
| [对话与历史](#对话与历史) | `agent.chat`、`agent.assistant`、`agent.history`、`agent.storage` | 两种会话隔离、流式回复、切页、归档与恢复 |
| [工程开发](#工程开发) | `agent.project`、`agent.tools`、`agent.permission` | 项目目录、文件范围、审批和队列 |
| [引擎与桥接](#引擎与桥接) | `agent.engine` | 当前引擎、安装和签名、握手、切换后下一轮 |
| [供应商与凭据](#供应商与凭据) | `agent.provider` | 账号隔离、凭据撤销、云端配置和新旧会话 |

[切换引擎、站点或账号](#切换时发生什么)时核对历史与授权。变更原生存储、引擎、工具或审批时，使用 `npm run verify -- --module agent.permission --dry-run` 等命令核对 Windows 范围。真实文件写入和签名检查需在 Windows 隔离项目中验收。浏览器快测只覆盖页面与模拟桥接。

## 侧栏与输入

- [桌面侧栏收起](workbench.md#应用外壳)后，一级 Agent 图标提供相同的工作模式、历史会话、项目树和底部设置。顶部保留搜索和新建，开发模式可直接添加目录。变更窗口宽度时保留草稿与当前会话，快捷键只由当前工作区响应。
- 从其他页面悬停时，[预览命令](../../src-tauri/src/agent/chat.rs) `preview_agent_chats` 只读取当前空间的本机会话摘要，前后验证账号与会话，不打开供应商编辑器、不读取对话正文、不启动引擎。关闭浮层或切换身份后丢弃旧响应。选择会话后再进入 Agent 并绑定编辑器。

- 侧栏「工作区」标题下使用带图标的 `SegmentedControl` 切换「对话 / 助手 / 开发」。列表独立滚动，设置分组固定在侧栏底部。收起侧栏时可从浮出菜单切换。分组标题控制折叠，会话行显示选中、正在回复、未读或待审批状态。主区保留标题和内容，列表操作收在行菜单。
- 分组和项目的加号常驻，更多按钮在悬停和键盘聚焦时显示。行菜单或右键可置顶。项目支持在资源管理器中打开、移出列表或清空已结束的联调记录，保留源文件。[会话列表](../../src/features/agent/SessionLinks.vue) · [工程目录](../../src/features/agent/ProjectSessionLinks.vue)
- 侧栏的「新对话」支持 Ctrl + Shift + O，「搜索会话」支持 Ctrl + K，可按对话标题、分组、服务地址、模型、项目目录或工程会话标题筛选。点击项目名打开项目主页，箭头只折叠列表，目录右侧加号新建任务。首页带入的文字和快捷提示只填入草稿。[侧栏入口](../../src/features/agent/AgentShortcuts.vue) · [会话管理](../../src/features/agent/ChatLibrary.vue)
- 新对话和新开发任务的输入框居中，有消息后固定在底部。项目首页显示项目名、Git 摘要和快捷提示。历史统一从侧栏或搜索进入，已有草稿时收起快捷操作，避免覆盖输入。对话和开发记录独立滚动，滚动条靠面板右边缘，正文与输入框等宽居中。三种模式共用[模型与推理选择](../../src/features/agent/ComposerChoices.vue)，点击发送键左侧的模型名打开推理强度滑杆，点击弹层内的模型名切换模型。切换时加载该模型的默认强度，可一键恢复。供应商和引擎不在输入区设置。引用与再次提问只写入输入框。其他应用页面可以通过插槽提供附件和配置控件。[共享对话输入框](../../src/shared/chat/ChatComposer.vue)
- 开发输入框左侧保留运行目录和审批权限，窄窗自动折行。对话和助手保留独立草稿。助手业务工具见 [D 阶段](../plans/agent.md#d-个人助手)，设置区只显示已开放的供应商与 Agent 设置。
- 新增 Agent 设置时，沿用主设置的单列布局，以 `SurfacePanel` 的 `raised` 样式呈现卡片，并用 `SectionHeader` 排列卡片标题、说明和操作。全局引擎选择置顶，Codex、OpenCode 依次显示状态、版本和路径，异常时展示详细原因。[主设置](../../src/features/settings/SettingsPage.vue)

## 切换时发生什么

全局引擎和供应商对**已有和新建会话的下一次发送**生效，无需重启。Rust 发送前核对所有者、引擎、站点和配置修订。[会话状态](../../src/features/agent/chat.ts) · [跨引擎发送](../../src-tauri/src/agent/chat/shared.rs)

| 操作 | 结果 |
| --- | --- |
| 同站换引擎 | 对话或助手最多带入最近连续的 64 KiB 成功问答，保留完整轮次和正文中的文本附件。共享历史不重发旧图片。开发仅在项目和配置匹配时带入上一轮摘要。 |
| 换供应商或地址 | 本机历史可查。新站从空上下文开始，切回原站也不跨越换站边界。待发附件、草稿按会话、站点和地址隔离。引用或重发前核对目标。 |
| 换模型、强度或默认密钥 | 输入区只选当前站的模型和推理强度。已提交的任务不转发，失败不自动跨站重试。 |
| 停用或撤销凭据 | 阻止后续使用，取消关联任务并丢弃迟到结果。旧审批失效，已发送的请求可能计费。已写入的文件需单独核对。 |
| 退出账号或切换 Aye 服务 | 撤销旧授权，释放旧会话和草稿。访客与各服务、账号独立分区。工作区的[离线副本](../standards/local-first.md#退出登录与空间切换)不授予 Agent 账号权限。 |

## 对话与历史

- 按 Enter 发送，Shift + Enter 换行。发送可能产生费用。切页期间继续接收回复，向上滚动后保留阅读位置。停止或失败时保留已返回的文字，失败时恢复输入草稿，下一次发送开启新线程。未发送的新对话按服务与地址区分。[聊天面板](../../src/features/agent/ChatPanel.vue) · [跨页状态](../../src/features/agent/chat.ts)
- 普通对话在首段可见正文到达前显示「思考中」，输入框下方不重复显示回复状态。生成时用[共享 Markdown](../../src/shared/markdown/MarkdownDocument.vue)分批排版，输出光标跟在末段。结束或停止后立即按最终正文排版并高亮代码。提示和光标只在本机显示，不写入历史、复制内容或下一轮请求。助手沿用原有显示方式。
- 支持复制单个代码块和完整回复，外部链接交给系统浏览器。普通生成期间可切到其他会话独立发送和停止，后台完成后在列表显示未读。同一会话同时只运行一轮。长对话按会话恢复阅读位置，也可点击「回到最新消息」。
- 对话和助手每轮结束以一行小字显示可用的耗时、输入和输出 Token。耗时从本窗口发送起算，缺失的指标直接省略。悬停查看站点、模型或缓存与推理用量。OpenCode 读取当前 Responses 流的完成事件。Codex 按线程与轮次匹配 `thread/tokenUsage/updated` 的 `last`，用累计值增量核对。上轮累计值缺失、引擎沿用旧数据或本轮用量异常时省略该轮用量。历史按引擎轮次 ID 关联回执，凭据撤销后丢弃未决回复。对话与助手模式禁用工具调用。[并发和撤销测试](../../src-tauri/src/agent/chat/tests.rs)

### 附件与历史恢复

- 使用「添加附件」选择 UTF-8 文本或代码（每个最多 64 KiB）、PNG 或 JPEG（每张最多 1 MiB、4,194,304 像素），每次最多 4 个。逐项显示文件名、目标地址和可用性。换站时待发附件保留在原站草稿中。点击「检测图片能力」向当前服务发送一张生成的色块并核对答案，可能产生费用。检测结果绑定当前编辑会话、服务版本、密钥和模型。重开后含图片的历史可直接阅读。原生 Codex 线程重放图片前需重新检测，使用共享历史的纯文字追问无需检测。[附件界面](../../src/features/agent/ChatAttachments.vue) · [输入校验](../../src-tauri/src/agent/chat/attachments.rs) · [模型检测](../../src-tauri/src/agent/provider/connection.rs)
- 「搜索会话」打开居中弹窗，焦点进入搜索框。结果列表独立滚动，有分组时可按分组筛选。支持编辑标题和分组。归档移出最近列表，在「已归档」中恢复。确认删除会同时清除本机会话、历史分支和附带文件副本。删除先核对所有者、最近请求和编辑版本，文件被占用时重新读取列表会重试。标题和分组由 DPAPI 保护。[会话管理](../../src/features/agent/ChatLibrary.vue)
- 本机 `agent.sqlite3` 中 `agent_chat_assistants` 标记助手会话，旧记录归普通对话。OpenCode 与跨引擎共享的正文逐轮用 DPAPI 加密保存在 `agent_chat_messages`。旧 Codex 线程仍需本机 Codex 才能读取，首次切到共享历史并成功回复后，原子导入旧消息和新回执。失败保留原映射。[历史存储](../../src-tauri/src/agent/chat/history.rs)
- 旧线程的配置、分支和回执由 `agent_chat_routes`、`agent_chat_branches`、`agent_chat_receipts` 关联。分组与归档在 `agent_chat_labels`，附件标记在 `agent_chat_files`，待清理目录由 `agent_chat_cleanup` 跟踪。原生 Codex 线程正文留在本机 `CODEX_HOME`，按本地文件管理。
- 对话和助手不接入项目工具。OpenCode 使用空目录、隔离配置和单次模型请求。Codex 原生线程可在同站继续，切换到本机共享历史后按轮使用隔离线程。凭据撤销、账号变更和停止请求会拦截未决结果。[契约](../../src/contracts/agent-chat.ts) · [桌面适配器](../../src/desktop/agent-chat.ts) · [进程管理](../../src-tauri/src/agent/chat.rs) · [协议处理](../../src-tauri/src/agent/chat/engine.rs)

## 工程开发

### Codex 原生开发

- [执行过程](../../src/features/agent/ProjectNative.vue)按时间排列。正文中连续成功的命令收为一行，展开可查看每条命令和输出，运行记录保留逐项显示。失败、执行中和文件修改始终独立显示。原生输入区不常驻显示站点与权限长文，悬停权限按钮或打开权限菜单可查看权限说明。运行记录中提供服务、模型与目录信息。任务停止后重新核对目录变化，即使本轮未完成。

- Codex 新建开发任务默认「完全访问」，原生执行由发送触发。仅在可信工程使用，Codex 直接在实际目录运行，可以执行命令、联网、读写项目外文件，不经过 Aye 文件过滤与写前审批。旧的受限档改名为「项目内自动」，存储值仍为 `full`。同一服务的开发续聊沿用上轮权限，旧任务不会自动获得原生权限，跨服务续聊回到请求批准。普通聊天、只读重试和 OpenCode 不启用此入口。
- [原生线程](../../src-tauri/src/agent/chat/engine/native.rs)由本机 Codex App Server 提供工具、上下文、编辑和测试。Aye 选择模型与推理档，沿用本机目录队列、账号与路由复核。仅向子进程提供本轮回环模型地址与临时令牌。模型收到的上下文可能含源码与终端输出。当前账号的工程回执保存进度与限长输出，原生线程保存在独立的本机目录，清除工程历史时一并清理。
- 原生模式展示实际命令、退出码、文件变更和流式正文，不再由 Aye 重放修改。取消、权限不符或任务结束时释放进程树，不自动恢复任务或回滚已经落盘的改动。离线或未配置站点时无法生成新回复。同一账号、服务和项目下可从已完成且没有后续分支的原生任务恢复 Codex 线程。切换权限或从更早的任务分支时开启新线程。每轮最多 30 分钟、128 次模型请求。页面保留最近 96 条事件，单条正文最多 64,000 字符，单条命令输出或补丁最多 8,192 字符。终端写入可能不产生补丁事件，交付前还要核对项目状态。
- [原生执行测试](../../src-tauri/src/agent/projects/work/tests/native.rs)通过本机签名版 Codex、Node.js 和模拟 Responses 服务，在临时工程执行失败脚本、修改、复测、续聊并检查供应商拒绝请求时的提示。第三方插件、外部登录与已有 Codex 桌面授权不自动导入。

### 受限开发模式

- 提交、排队、等待正文、输出、审批与执行按真实任务阶段显示。OpenCode 在计划阶段分批返回正文，边接收边显示 Markdown 和光标。Codex 的工具请求和待校验的修改方案不作为正文展示，校验后按步骤排版。减少动态效果时等待提示和光标保持静止。项目读取的改进见[首轮项目上下文方案](../plans/agent.md#首轮项目上下文方案)。

- 在「开发」用加号选择本机目录。移出列表保留项目文件。Git 改动预览会拒绝链接、嵌套仓库以及指向外部 Git 数据的 linked worktree。[工程面板](../../src/features/agent/ProjectWorkPanel.vue) · [原生项目接口](../../src-tauri/src/agent/projects.rs)
- [项目输入框](../../src/features/agent/ProjectComposer.vue)默认使用项目开发，发送后引擎可按需查询当前目录和读取项目片段。正文中的明确路径或唯一文件名只作为建议，点击建议、加号或 `@` 选择，标签只生效一轮。手选附件限 8 个 UTF-8 文件、单个 32 KiB、合计 64 KiB。续聊校验项目与真实目录，仅在服务配置匹配时带入上轮摘要。不会自动发送上轮测试输出、文件原文或差异。[文件匹配](../../src/features/agent/project-files.ts) · [原生文件校验](../../src-tauri/src/agent/projects/work/files.rs)
- OpenCode 新任务默认「请求批准」。「了解项目」「审查变更」只填入可编辑的提示词并聚焦输入框。点击不发送、不切换权限或模式、不勾选文件。提示里的只读要求由模型遵循，实际权限以输入框所选为准。读取失败后的「只读重试」保留单轮只读限制，禁止写入与测试。受限开发可对已读片段执行精确替换或在现有目录创建源码文件。禁止删除、覆盖同名文件、执行任意命令或操作 Git 暂存区。
- [项目首页和会话](../../src/features/agent/ProjectWorkPanel.vue)从侧栏目录进入，选择已有会话或新建任务。点击「查看差异」或「运行记录」按需获取[审查详情](../../src/features/agent/ProjectReview.vue)。窄窗按 Esc 关闭并恢复焦点。在回复正文上右键或聚焦后按 Shift + F10 可复制、引用或再次提问。

### 文件访问与队列

- 选择「项目内自动」即启用受限自动读取。任务启动时按最新索引准备相关说明、入口与源码，后续引擎可继续按需搜索和读取。无需单独授权或手选附件。当前会话续聊沿用所选权限，用户可以随时为下一轮切换。受限会话切换服务后回到请求批准。只读重试不执行写入和验证，手选范围不扩大。
- 开发任务的长标题单行省略，保留同一行的工程入口。编号步骤的 Markdown 正文紧跟序号，宽窗不在每个列表项内二次居中。
- 写入后续聊按已应用文件的输出版本核验，保留目标和写入路径，丢弃写入前的行号和结构信息。外部改动仍使旧依据失效。Codex 请求的行号范围无效或读不到片段时，允许在原次数和时间上限内纠正，运行记录保留失败。目录边界、冲突和预算错误仍立即停止。

- [文件选择](../../src/features/agent/project-files.ts)仅按用户操作添加附件。输入框不展示发送站点、概览候选和只读说明。已保存的历史概览和运行记录仍可查看。
- [概览准备](../../src-tauri/src/agent/projects/work/overview.rs)在轮到任务时重新核验目录和候选，手选优先，最多补充 6 段、每段 120 行、合计 12 KiB，计入工具额外 64 KiB。只看手选文件时禁用。概览和历史引用不进入可编辑片段。
- [运行记录](../../src/features/agent/ProjectReview.vue)按来源区分手选、概览、列举、搜索、读取、提议和失败。续聊仅在同一账号、项目、真实目录和服务绑定内复用已完成回合的结构摘要与引用，核验文件版本，变化后丢弃旧依据。清除记录同时清除摘要。最多保留 16 份文件引用和内容版本。有效的完整 package.json 可提取常见框架和脚本名，不保存命令正文。重试只准备草稿，发送仍由用户触发。

- [工程运行器](../../src-tauri/src/agent/projects/work/runner.rs)按工程回执创建临时 OpenCode ACP 会话或 Codex App Server 线程。普通对话和受限工程引擎都不获得真实项目工作目录。Codex 工程线程使用独立的开发指令，允许按协议回复宿主读取请求，禁止调用原生命令。对话和助手的临时线程仍使用对话指令。Rust 校验后响应路径查找、文本搜索、Git 状态和按行读取。扫描深度最多 10 层，最多检查 12,000 个条目、索引 2,000 个候选，跳过隐藏项、链接、嵌套仓库、常见敏感名称和构建目录。单个源文件不超过 512 KiB，文本搜索最多扫描 16 MiB，返回最多 32 个命中位置。单次读取最多 120 行、16 KiB。每轮 OpenCode 最多调用 24 次工具，Codex 最多 8 次，额外发送的数据上限均为 64 KiB。文件名过滤无法识别全部私密内容，敏感项目应先核对供应商与可共享范围。
- [会话索引](../../src-tauri/src/agent/projects/work/history.rs)按本机所有者和项目读取，首次自动从旧回执补齐。每项目一页 24 个分支，按首轮 ID 和分支末轮定位。搜索匹配项目路径和任一轮目标，不检索仓库。当前分支单独查询，活动任务由本机事件和定时检查刷新。[同目录排队](../../src-tauri/src/agent/projects/work/queue.rs)最多等待 4 个任务，每个最多等待 10 分钟。执行前重新校验账号、服务、目录和附件。等待与计划阶段可取消。应用重启不会自动发送排队任务或重放写入。

### 审批与验证


[权限规则](../../src-tauri/src/agent/projects/work/permissions.rs)随本轮请求固定。下列三档受限权限都不开放任意命令执行，恢复历史不重放写入。

| 权限 | 写入与验证 |
| --- | --- |
| 请求批准 | 每批写入及随后验证分别询问。 |
| Agent 决定 | 本机规则允许单个小型 Markdown 或纯文本修改及内置检查。替换前后合计不超过 1,024 字节、替换内容非空，排除常见指令和构建配置文件。其他改动需确认。 |
| 项目内自动 | 自动读取当前项目，自动应用符合规则的修改并执行本轮指定的验证。 |

- 写入前核对服务版本、目录与文件身份、内容摘要，写入后验证文件身份和结果摘要，JSON 文件另检查语法。审批到期或源文件发生冲突时停止写入。历史回执仅在本机 Agent 数据库保存。写入中断或部分失败后可重新核对文件，对存在差异且保留备份的文件查看完整原文。[工程任务面板](../../src/features/agent/ProjectWorkPanel.vue) · [工程任务接口](../../src-tauri/src/agent/projects/work.rs)
- 默认只核对写入，不代表项目测试通过。旧任务仍支持 JSON 和文本匹配。可从输入框加号选择项目内的 `.wasm` 文件及文本输入，指定隔离的 WebAssembly 测试模块与一个输入文件，测试失败后可准备修复并复测的草稿，确认后再发送。模块须无导入并导出 `memory`、`aye_alloc(i32) -> i32` 和 `aye_check(i32, i32) -> i32`。Aye 在分配地址写入选定文件的字节，并传入地址和长度。返回 0 表示通过。可导出 `aye_output() -> i64`，高 32 位为 UTF-8 输出地址，低 32 位为长度，最多显示 4096 字节。测试模块文件只在本机读取，版本变化会使审批失效。[验证运行时](../../src-tauri/src/agent/projects/work/verify.rs) · [验证样例](../../src-tauri/src/agent/projects/work/tests.rs)

## 引擎与桥接

~~~mermaid
flowchart LR
    UI[页面与会话状态] <--> Bridge[桌面桥接]
    Bridge <--> Host[Rust 宿主]
    Host <-->|ACP| OC[OpenCode CLI]
    Host <-->|stdio| Codex[Codex App Server]
    OC -->|本轮模型与工具请求| Host
    Host -->|模型转发| Provider[当前供应商]
    Codex -->|对话及受限开发| Provider
    Codex -->|原生开发模型请求| Host
    Codex -->|仅原生完全访问| OS[实际工作目录与系统终端]
    Host -->|授权与校验| Project[选定项目]
~~~

[Agent 页面](../../src/features/agent/AgentPage.vue)与[设置](../../src/features/agent/AgentRouting.vue)使用[状态检测](../../src/features/agent/project-engines.ts)。未配置时默认 Codex，保留显式选择的 OpenCode，`agent_project_preferences` 兼容旧库，按本机所有者保存。历史回执只记录实际使用的引擎。

- [组合层](../../src/app/pages.ts)注入[桌面适配器](../../src/desktop/agent-engine.ts)。[契约](../../src/contracts/agent-engine.ts)提供检测、按需安装 OpenCode、选择 Codex 和恢复自动查找。[原生命令](../../src-tauri/src/agent.rs)不接收前端路径或命令行。错误码对应[中英文词表](../../src/localization/messages/agent/)。
- OpenCode 通过 [ACP](https://opencode.ai/docs/cli/acp/) 接入。Windows x64 优先查 PATH、npm 原生包和 `.opencode/bin`，再查 Aye 私有目录。当前固定 1.19.6，按需下载 [npm 平台包](https://registry.npmjs.org/opencode-windows-x64/1.19.6)，核对长度和 SHA-512，只提取 `package/bin/opencode.exe`。验证签名、SHA-256 和握手后安装，无需 Node.js。[检测](../../src-tauri/src/agent/opencode.rs) · [安装](../../src-tauri/src/agent/opencode/install.rs)
- 每轮在临时主目录和空工作目录启动 [OpenCode 进程](../../src-tauri/src/agent/opencode/acp.rs)，停用项目配置、插件、技能、内置文件和命令工具。[工程会话](../../src-tauri/src/agent/projects/work/runner/acp.rs)允许最多 18 次模型请求。Rust 为[模型转发](../../src-tauri/src/agent/projects/work/runner/acp/http.rs)和 [MCP 工具](../../src-tauri/src/agent/projects/work/runner/acp/mcp.rs)分别绑定本轮回环凭据，核验站点、项目和范围，结束时回收监听与进程。
- [Windows 选择和签名校验](../../src-tauri/src/agent/windows.rs)先按 PATH 查找直接安装的程序和 npm Windows x64 原生包，跳过脚本。找不到可信程序时，查询当前用户注册的 `OpenAI.Codex_2p2nqsd0c76g0` 主包，检查安装目录中的 `app/resources/codex.exe`。只运行通过系统签名校验且签名者为 `OpenAI OpCo, LLC` 的本地 `codex.exe`。离线无法验证信任链时不会启动，更新证书或程序后再试。
- 手动选择的 `codex.exe` 在本次 Aye 进程内有效。取消保留原结果，恢复自动查找会清除手选路径。使用独立的 `CODEX_HOME`，不导入外部应用的密钥、插件或授权。
- [握手](../../src-tauri/src/agent/probe.rs)在独立临时目录中检查版本、启动 App Server、验证初始化响应并关闭标准输入。自检关闭插件和应用功能，限制 Git 协议，并用 Windows Job 将版本检查和握手分别限制在单个进程内。自检时限 10 秒，退出或超时后回收测试进程。系统延迟释放空目录时会在后台重试清理。握手成功仅表示当前协议可用。运行期间不会修改官方客户端的设置。
- Windows Job 限制进程数，程序仍以当前用户运行。空目录和权限开关不能替代系统隔离。WebView 不能拼接命令或自行批准调用，项目文件和模型输出都不能改变授权。[OpenCode 安全说明](https://github.com/anomalyco/opencode/security)

## 供应商与凭据

- 供应商卡片右上角可编辑、通过开关启用以及删除。启用一个供应商时，其他供应商会停用。展开卡片后直接填写名称、API 基础地址和密码式密钥。保存后密钥仍可通过「复制密钥」写入系统剪贴板。模型可手动增删，也可从当前地址的 `GET /models` 搜索并多选添加。弹窗会勾选当前列表中已添加的模型，移除模型在卡片中操作。每个模型独立设置推理强度和上下文窗口。点击星标选择该供应商的默认模型，保存后用于新对话和工程任务。默认项由 `model` 保存，其他项及其独立设置随之重排。填写上下文窗口后，Codex 会在用量达到窗口的 80% 时尝试自动压缩。[配置面板](../../src/features/agent/ProviderPanel.vue) · [契约](../../src/contracts/agent-provider.ts)
- 首个服务自动设为默认。点击页面标题旁的「供应商」添加服务。展开供应商卡片后，可在编辑区管理备用密钥、查看最近测试、选择编辑密钥或将该密钥设为默认。停用或删除当前服务、凭据后需要手动重选，历史仍可查阅。更换地址需要重新录入密钥，确认保存时清除该服务原地址下的全部密钥。回复期间可新增供应商、添加备用密钥或切换默认服务。停用、替换或删除服务凭据会中止同一所有者使用该凭据的任务。更换地址会中止该服务的所有回复。已发送的请求可能计费。
- 点击「测试连接」才会向按钮提示中的目标发送固定的非流式 Responses 请求，可能产生费用。基础地址如 `https://api.openai.com/v1`，程序自动追加 `/responses`。远程站验证 HTTPS，仅回环允许 HTTP。测试限时 20 秒，拒绝重定向，按密钥记录最近测试时间、结果和成功时的延迟。用回环模拟站验证失败路径，真机另查密码式录入、复制、保存并重启后再次测试。[连接实现](../../src-tauri/src/agent/provider/connection.rs) · [原生用例](../../src-tauri/src/agent/provider/tests.rs)

### 本机与云端配置

- 访客独立保存。登录后按 Aye 服务地址与稳定账号 ID 分区。本机 `agent.sqlite3` 分表保存服务和凭据。首次建表直接创建完整的供应商与凭据结构。按服务编辑版本检查写入，重命名和添加备用密钥可保留对话修订号。Windows DPAPI 独立绑定所有者、服务、凭据与地址。已保存密钥的复制由 Windows 写入剪贴板。附加模型未设置推理强度或上下文窗口时使用自动值，不继承默认模型参数。关闭编辑会话时清理临时密文并取消正在进行的测试。[原生命令](../../src-tauri/src/agent/provider.rs) · [原生剪贴板](../../src-tauri/src/agent/provider/clipboard.rs) · [存储](../../src-tauri/src/agent/provider/store.rs)
- 「设置 → 账号 → 数据与同步」显示本次登录已核对的配置版本。登录后可在「供应商 → 云端配置」手动保存本机配置快照。快照包含名称、地址、默认模型、其他模型、上下文窗口和推理强度。主密钥和备用密钥（含别名和启停状态）由[桌面端](../../src-tauri/src/agent/provider/cloud.rs)用独立的 6 位数字口令加密，绑定当前服务、账号和供应商配置。每个供应商必须包含由 Argon2id 和 AES-256-GCM 保护的密钥包。与笔记共用[六格密码输入](../../src/shared/PinField.vue)，保留开头的 0，设置时输入两次，恢复时输入一次。口令不上传、不保存，遗失后只能从保有密钥的设备重新同步。云端版本冲突时先查看最新快照。恢复时核对地址，使用相同口令在原生端解密、重新绑定本机 DPAPI。同名同地址的本机配置需要确认替换，其他服务保留。对话正文、附件、工程目录及联调记录仅在本机存储。助手与普通对话在本机分别列出。运行模型时，推理输入仍会发给所选供应商。[账号接口](../../server/README.md#agent-供应商配置)

## Windows 专项验证

- 验证桌面包自动查找时，从普通终端运行下方握手测试，确认 PATH 中没有 Codex 目录且未指定 `AYE_TEST_CODEX_EXE`。Codex 自带的终端环境可能临时添加引擎目录。
- `npm run test:module -- agent` 覆盖[页面与模拟桥接](../../tests/agent.spec.ts)、窄窗键盘、焦点和暗色主题。改导航时联测 `shell`。在 Windows 运行 `cargo test --manifest-path src-tauri/Cargo.toml --release --locked agent::` 验证异常情况。安装了签名版 Codex 后用 `cargo test --manifest-path src-tauri/Cargo.toml --release --locked local_codex_handshake -- --ignored --nocapture` 实测。仅在该测试中可用 `AYE_TEST_CODEX_EXE` 指定原生程序的绝对路径。真实界面另查选择、取消、重试、错误文件、中文路径与焦点。
- 已装固定版本时运行 `cargo test --manifest-path src-tauri/Cargo.toml --release --locked local_opencode_ -- --ignored --nocapture`，使用模拟模型验证工具与审批。另用 `cargo test --manifest-path src-tauri/Cargo.toml --release --locked download_opencode_verified_package -- --ignored` 联网下载到临时目录，验证包与握手。
- 安装两个受支持引擎后运行 `cargo test --manifest-path src-tauri/Cargo.toml --release --locked local_shared_chat -- --ignored`，验证同站换引擎、换站隔离、工具清单与用量。运行 `cargo test --manifest-path src-tauri/Cargo.toml --release --locked local_codex_ -- --ignored` 验证 Codex 底层兼容路径。测试只用合成凭据和回环服务。[会话用例](../../src-tauri/src/agent/chat/tests.rs) · [原生协议用例](../../src-tauri/src/agent/chat/engine/tests.rs)
