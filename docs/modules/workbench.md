# 工作台共享功能

在仓库根目录用 `npm run test:module -- <模块>` 验证当前功能。提交前用 `npm run test:changed -- --dry-run` 查看自动选测范围，具体门禁见[开发指南](../development.md#质量门禁)。

## 首页

- [统一输入框](../../src/features/workbench/HomeComposer.vue)用搜索、对话、Agent 三个图标切换模式。悬停或键盘聚焦显示名称，切换时保留输入。Enter 继续，Shift + Enter 换行。输入法组词期间不处理提交。
- 搜索建议在本机匹配未归档项目的待办标题、有效笔记标题、书签名称和网址。上下键选中建议，Esc 收起。网页引擎与通用设置共用偏好，[引擎图标](../../src/features/workbench/engines/)随应用打包，提交网页项才打开浏览器。「仅本机」只影响当前首页的候选范围，重新进入首页时恢复网页引擎。打开书签仍会访问对应网站。
- Windows 桌面版可带入新对话或当前未归档的对话，已有文字草稿保留在前。工程任务先选已保存的项目或通过系统对话框选择目录，到工程页再核对文件、模型和权限。首页不自动发送消息或执行任务。网页版提示使用桌面版。
- [首页卡片](../../src/features/workbench/WorkbenchDashboard.vue)沿用今日待办规则，显示最近三篇笔记及本机摘要。书签支持长按或键盘排序。编辑快捷入口时可选一至四项，卡片右上角的编号对应首页的显示顺序。设备偏好 `aye.home.shortcuts` 只保存入口 ID。
- 运行 `npm run test:module -- home` 核对[首页交互](../../tests/workbench-home.spec.ts)与[桌面模拟桥接](../../tests/agent.spec.ts)。涉及目录授权、附件和任务审批时再按下方 Agent 约定检查。

## 通用设置

- [设置页](../../src/features/settings/SettingsPage.vue)组合语言、外观和搜索引擎。[页面接线](../../src/app/pages.ts)通过插槽接入[服务连接](../../src/features/account/ServiceSettings.vue)。
- [外观主题](../../src/features/settings/ThemeSettings.vue)从[主题目录](../../src/features/settings/theme-catalog.ts)生成带有[本地插画](../../src/features/settings/theme-art.ts)和八格色条的快选卡片，选择后立即生效。[本机偏好](../../src/features/settings/theme-preferences.ts)保存主题 ID，未知 ID 回退原岩灰。增改预设与验证步骤见[主题规范](../theme.md#新增与维护主题)。
- [管理外观](../../src/features/settings/AppearanceDialog.vue)支持明暗筛选和工作台、归档、笔记、Agent 四种示例。[调节区](../../src/features/settings/ThemeAdjustments.vue)提供主题色卡、背景与质感、字体排版。颜色按主题独立保存，背景、阴影和字体共用。所有主题默认使用首页插画。[外观规则](../../src/features/settings/theme-appearance.ts)负责校验和样式生成，[应用接线](../../src/app/appearance.ts)在启动和保存时应用。[本机记录](../theme.md#本机记录)与账号和工作区独立。
- 运行 `npm run test:module -- settings`，覆盖[主题与窄窗焦点](../../tests/theme.spec.ts)、[服务地址](../../tests/account.spec.ts)、[语言偏好](../../tests/localization.spec.ts)和[首页搜索联动](../../tests/workbench-home.spec.ts)。语言和外观保存在当前客户端，搜索偏好由首页消费。
- 改搜索设置时联测 `home`，改语言选择时联测 `localization`。修改全局主题偏好或色板时，用 `npm run test:workbench` 验证各页面、弹窗和挂到 `body` 的浮层。

## 账号

- [账号状态与操作](../../src/features/account/account.ts)负责会话、资料与在线服务切换。[登录注册](../../src/features/account/AccountDialogs.vue)和[个人资料](../../src/features/account/AccountSettings.vue)使用同一份状态。[Web 与桌面操作契约](../../src/contracts/account-service.ts)和[服务端接口](../../server/README.md#接口约定)随 API 一起维护。
- [会话凭据与活动监听](../../src/features/account/session.ts)用于启动校验和前台操作续期。连续 7 天未操作或登录满 30 天时会话失效。后台同步、自动重连和启动校验均不续期。Windows 的[凭据保护](../../src-tauri/src/account/credential.rs)和同源网页的 HttpOnly Cookie 支持重启后恢复登录，跨域网页和旧版服务使用窗口会话。
- 桌面开发版的同源登录由原生端经 Vite 代理发送。旧 Cookie 会话可继续恢复，首次访问账号的模型服务配置时按提示退出再登录。原生端依据成功的登录或会话校验结果确认身份，退出与会话过期时作废，改动时联测 Agent。[账号客户端](../../src-tauri/src/account.rs)
- 按[退出登录与空间切换](../local-first.md#退出登录与空间切换)验证桌面工作区。显式退出后保留当前空间的离线读写，重启时不得恢复已清除的凭据。检查重新登录、切换账号、更换服务和手动返回本机空间。
- [账号入口](../../src/app/WorkspaceProfileEntry.vue)在侧栏展开时位于顶部，收起后移到顶栏。未登录打开登录框，已登录进入「设置 → 账号」。[顶栏状态](../../src/app/WorkspaceSyncIndicator.vue)按上下文显示，首页对应书签，笔记页对应笔记，其余使用清单与习惯状态。
- 桌面端的[数据与同步](../../src/features/project-todos/WorkspaceSettings.vue)默认显示当前空间、数据量、同步和备份状态。暂停或恢复同步、立即备份和返回本机空间可直接操作。待传数据、同步失败、冲突及备份范围警告在收起时仍可见。
- 「同步设置」包含模块开关、归档下载范围和云端数量核对。「备份管理」包含自动备份、恢复点和导入导出。导出内容独立选择，不影响同步偏好。网页预览使用[数据同步](../../src/features/project-todos/ProjectSyncSettings.vue)。
- 运行 `npm run test:module -- account`，覆盖注册、登录、资料修改、服务切换及权限入口。修改共用会话或 API 操作时，按消费者补测管理中心、待办、习惯、笔记与书签，并运行服务端检查。涉及桌面操作映射时加 Windows 检查。

## 管理中心

- [管理子模块](../../src/features/account/admin/)维护用户、注册码、工作台元数据和操作日志页面，以及管理请求和旧版日志筛选兼容。[页面接线](../../src/app/pages.ts)负责导航、入口可见性和接入管理 API。会话和传输仍由[账号模块](../../src/features/account/account.ts)提供，[服务端路由](../../server/src/modules/admin/routes.ts)负责权限与数据操作。
- 只改管理页面或管理客户端时，运行 `npm run test:module -- admin`。涉及服务端路由时，先跑 `npm --prefix server run test:admin`，覆盖角色、日志筛选和分页边界，再按自动选测跑账号、管理中心和服务端。改共用会话或鉴权会扩大到完整前端和服务端。改持久化时，按[服务端验证](../../server/README.md#开发与验证)使用隔离的 MySQL 测试库。

## 组件库

- 一级导航不常驻组件库入口。连续激活顶部 Aye 图标五次打开，间隔超过 1.5 秒重新计数；键盘长按不应重复计数。测试使用[组件库入口助手](../../tests/fixtures/component-gallery.ts)。
- [演示目录](../../src/features/components/catalog.ts)管理分类、搜索与跳转，[组件页](../../src/features/components/ComponentGallery.vue)展示交互示例。[可分发组件](../../src/ui/)及其[导出](../../src/lib.ts)由[设计系统](../design-system.md)记录。
- 运行 `npm run test:module -- components`，覆盖目录、图标、控件、图表、组合样板、焦点和减少动画。改可分发组件时，运行 `npm run test:package` 验证发布产物与消费端，并按质量门禁覆盖工作台使用方。改示例只需选测示例及相关场景。

## 应用外壳

- [应用根组件](../../src/app/App.vue)和[页面接线](../../src/app/pages.ts)管理一级入口、二级导航、焦点和快捷键。[桌面窗口控件](../../src/desktop/WindowControls.vue)管理原生交互。
- 跨页闹钟与组件库试播共用内容面板右上角的浮层，距离可见上缘与右缘均为 14px。提示显示期间随可见面板定位，按[浮层通知规范](../design-system.md#浮层通知)自动收起。
- 运行 `npm run test:module -- shell`，覆盖导航、折叠、浮出导航、焦点和模拟窗口。涉及懒加载或恢复提示时用 `npm run test:workbench` 验证生产分块。原生窗口或权限变更按 [Windows 门禁](../development.md#质量门禁)验证。

## Agent

- [Agent 设置](../../src/features/agent/AgentRouting.vue)统一选择引擎，初始为 OpenCode，可切换至 Codex。`agent_project_preferences` 兼容旧库，按本机所有者保存。已有和新建的对话、助手、开发任务都在下一次发送时读取当前引擎。历史回执的引擎只供查阅。[状态检测](../../src/features/agent/project-engines.ts) · [引擎契约](../../src/contracts/agent-engine.ts) · [桌面桥接](../../src/desktop/agent-engine.ts) · [选择规则](../agent.md#工程引擎选择)
- Windows x64 复用本机签名版 OpenCode 1.19.6，也可下载到 Aye 私有目录。[检测](../../src-tauri/src/agent/opencode.rs) · [校验安装](../../src-tauri/src/agent/opencode/install.rs) · [ACP 进程](../../src-tauri/src/agent/opencode/acp.rs) · [工程会话](../../src-tauri/src/agent/projects/work/runner/acp.rs) · [模型转发](../../src-tauri/src/agent/projects/work/runner/acp/http.rs) · [MCP 范围与提案](../../src-tauri/src/agent/projects/work/runner/acp/mcp.rs)
- 已装固定版本时运行 `cargo test --manifest-path src-tauri/Cargo.toml --release --locked local_opencode_ -- --ignored --nocapture`，使用模拟模型验证工具与审批。另用 `cargo test --manifest-path src-tauri/Cargo.toml --release --locked download_opencode_verified_package -- --ignored` 联网下载到临时目录，验证包与握手。

- 侧栏「工作区」标题下使用带图标的 `SegmentedControl` 切换「对话 / 助手 / 开发」。列表独立滚动，设置分组固定在侧栏底部。收起侧栏时可从浮出菜单切换。分组标题控制折叠，会话行显示选中、正在回复、未读或待审批状态。主区保留标题和内容，列表操作收在行菜单。
- 分组和项目的加号常驻，更多按钮在悬停和键盘聚焦时显示。对话与项目的更多按钮和右键菜单可以置顶或取消置顶。对话支持归档与删除，已保存项目支持在资源管理器中打开、移出列表或清空联调记录。清空只处理已结束的任务，项目目录和文件会保留。供应商按卡片编辑，可设置默认供应商、多个模型 ID 和上下文窗口。填写窗口后 Codex 会在用量达到窗口的 80% 时尝试自动压缩。
- 侧栏的「新对话」支持 Ctrl + Shift + O，「搜索会话」支持 Ctrl + K，可按对话标题、分组、服务地址、模型、项目目录或工程会话标题筛选。点击项目名打开项目主页，箭头只折叠列表，目录右侧加号新建任务。首页带入的文字和快捷提示只填入草稿。[侧栏入口](../../src/features/agent/AgentShortcuts.vue) · [会话管理](../../src/features/agent/ChatLibrary.vue)
- [项目输入框](../../src/features/agent/ProjectComposer.vue)默认使用项目开发，发送后引擎可按需查询当前目录和读取项目片段。正文中的明确路径或唯一文件名只作为建议，点击建议、加号或 `@` 选择，标签只生效一轮。手选附件限 8 个 UTF-8 文件、单个 32 KiB、合计 64 KiB。续聊校验项目与真实目录，仅在服务配置匹配时带入上轮摘要。不会自动发送上轮测试输出、文件原文或差异。[文件匹配](../../src/features/agent/project-files.ts) · [原生文件校验](../../src-tauri/src/agent/projects/work/files.rs)
- 常规任务直接发送，默认「请求批准」。明确点击了解项目或审查变更等只读快捷项时，本轮只读，完成后恢复项目开发。只读任务禁止写入与测试。开发可对已读片段执行精确替换或在现有目录创建源码文件。禁止删除、覆盖同名文件、执行任意命令或操作 Git 暂存区。
- [工程运行器](../../src-tauri/src/agent/projects/work/runner.rs)按工程回执创建临时 OpenCode ACP 会话或 Codex App Server 线程。普通对话和工程引擎都不获得真实项目工作目录。Rust 校验后响应路径查找、文本搜索、Git 状态和按行读取。扫描深度最多 10 层，最多检查 12,000 个条目、索引 2,000 个候选，跳过隐藏项、链接、嵌套仓库、常见敏感名称和构建目录。单个源文件不超过 512 KiB，文本搜索最多扫描 16 MiB，返回最多 32 个命中位置。单次读取最多 120 行、16 KiB。每轮 OpenCode 最多调用 24 次工具，Codex 最多 8 次，额外发送的数据上限均为 64 KiB。文件名过滤无法识别全部私密内容，敏感项目应先核对供应商与可共享范围。
- [项目首页和会话](../../src/features/agent/ProjectWorkPanel.vue)从侧栏目录进入，选择已有会话或新建任务。点击「查看差异」或「运行记录」按需获取[审查详情](../../src/features/agent/ProjectReview.vue)。窄窗按 Esc 关闭并恢复焦点。在回复正文上右键或聚焦后按 Shift + F10 可复制、引用或再次提问。
- [会话索引](../../src-tauri/src/agent/projects/work/history.rs)按本机所有者和项目读取，首次自动从旧回执补齐。每项目一页 24 个分支，按首轮 ID 和分支末轮定位。搜索匹配项目路径和任一轮目标，不检索仓库。当前分支单独查询，活动任务由本机事件和定时检查刷新。[同目录排队](../../src-tauri/src/agent/projects/work/queue.rs)最多等待 4 个任务，每个最多等待 10 分钟。执行前重新校验账号、服务、目录和附件。等待与计划阶段可取消。应用重启不会自动发送排队任务或重放写入。
- 新工程会话默认「请求批准」，每批写入及随后验证分别询问。「Agent 决定」按本机规则处理单个小型 Markdown 或纯文本修改（替换前后合计不超过 1,024 字节，替换内容非空，排除常见指令和构建配置文件）以及内置检查，其他改动需确认。「完全访问」自动在当前项目内对本轮指定的文件执行读写与验证。三档均不开放任意命令执行。权限随本轮请求固定，历史恢复不自动重放。[权限规则](../../src-tauri/src/agent/projects/work/permissions.rs)
- 写入前核对服务版本、目录与文件身份、内容摘要，写入后验证文件身份和结果摘要，JSON 文件另检查语法。审批到期或源文件发生冲突时停止写入。历史回执仅在本机 Agent 数据库保存。写入中断或部分失败后可重新核对文件，对存在差异且保留备份的文件查看完整原文。[工程任务面板](../../src/features/agent/ProjectWorkPanel.vue) · [工程任务接口](../../src-tauri/src/agent/projects/work.rs)
- 默认只核对写入，不代表项目测试通过。旧任务仍支持 JSON 和文本匹配。可从输入框加号选择项目内的 `.wasm` 文件及文本输入，指定隔离的 WebAssembly 测试模块与一个输入文件，测试失败后可准备修复并复测的草稿，确认后再发送。自定义测试使用项目内已编译的 `.wasm` 文件。模块须无导入并导出 `memory`、`aye_alloc(i32) -> i32` 和 `aye_check(i32, i32) -> i32`。Aye 在分配地址写入选定文件的字节，并传入地址和长度。返回 0 表示通过。可导出 `aye_output() -> i64`，高 32 位为 UTF-8 输出地址，低 32 位为长度，最多显示 4096 字节。测试模块文件只在本机读取，版本变化会使审批失效。[验证运行时](../../src-tauri/src/agent/projects/work/verify.rs) · [验证样例](../../src-tauri/src/agent/projects/work/tests.rs)

- 在「开发」用加号选择本机目录。移出列表保留项目文件。Git 改动预览会拒绝链接、嵌套仓库以及指向外部 Git 数据的 linked worktree。[工程面板](../../src/features/agent/ProjectWorkPanel.vue) · [原生项目接口](../../src-tauri/src/agent/projects.rs)
- Windows 桌面版进入 Agent 默认打开「对话」，自动检查本机引擎。首次在「供应商」添加并启用模型服务。点击侧栏里的「Agent 设置」可重新检查或手动选择本机 `codex.exe`。选择在本次 Aye 进程内有效，取消保留原结果，恢复自动查找会清除手动选择。网页版显示桌面要求。[Agent 页面](../../src/features/agent/AgentPage.vue)
- 新增 Agent 设置时，沿用主设置的单列布局，以 `SurfacePanel` 的 `raised` 样式呈现卡片，并用 `SectionHeader` 排列卡片标题、说明和操作。[主设置](../../src/features/settings/SettingsPage.vue)
- 对话和助手分别新建会话并保留独立草稿。开发旁的加号打开目录选择器，每个已保存的目录下可以新建任务。输入框内左侧保留运行目录和审批权限，窄窗时自动折行。[会话列表](../../src/features/agent/SessionLinks.vue) · [工程目录](../../src/features/agent/ProjectSessionLinks.vue)
- 「个人助手」支持独立聊天和历史，Aye 数据工具待 D 阶段接入。「记忆与扩展」「用量与诊断」目前为占位入口。引擎配置位于侧栏底部的「Agent 设置」。[开发计划](../agent-plan.md)
- 新对话输入框居中，有消息后固定在底部。长对话在消息列表内独立滚动。三种模式共用[模型与推理选择](../../src/features/agent/ComposerChoices.vue)，点击发送键左侧的模型名打开推理强度滑杆，点击弹层内的模型名切换模型。切换时加载该模型的默认强度，可一键恢复。供应商和引擎不在输入区设置。引用与再次提问只写入输入框。其他应用页面可以通过插槽提供附件和配置控件。[共享对话输入框](../../src/shared/chat/ChatComposer.vue)
- [组合层](../../src/app/pages.ts)注入[桌面适配器](../../src/desktop/agent-engine.ts)。[契约](../../src/contracts/agent-engine.ts)提供检测、按需安装 OpenCode、选择 Codex 和恢复自动查找。[原生命令](../../src-tauri/src/agent.rs)不接收前端路径或命令行。错误码对应[中英文词表](../../src/localization/messages/agent/)。
- [Windows 选择和签名校验](../../src-tauri/src/agent/windows.rs)先按 PATH 查找直接安装的程序和 npm Windows x64 原生包，跳过脚本。找不到可信程序时，查询当前用户注册的 `OpenAI.Codex_2p2nqsd0c76g0` 主包，检查安装目录中的 `app/resources/codex.exe`。只运行通过系统签名校验且签名者为 `OpenAI OpCo, LLC` 的本地 `codex.exe`。离线无法验证信任链时不会启动，更新证书或程序后再试。
- 验证桌面包自动查找时，从普通终端运行下方握手测试，确认 PATH 中没有 Codex 目录且未指定 `AYE_TEST_CODEX_EXE`。Codex 自带的终端环境可能临时添加引擎目录。
- [握手](../../src-tauri/src/agent/probe.rs)在独立临时目录中检查版本、启动 App Server、验证初始化响应并关闭标准输入。自检关闭插件和应用功能，限制 Git 协议，并用 Windows Job 将版本检查和握手分别限制在单个进程内。自检时限 10 秒，退出或超时后回收测试进程。系统延迟释放空目录时会在后台重试清理。握手成功仅表示当前协议可用。运行期间不会修改官方客户端的设置。
- 供应商卡片右上角可编辑、通过开关启用以及删除。启用一个供应商时，其他供应商会停用。展开卡片后直接填写名称、API 基础地址和密码式密钥。保存后密钥仍可通过「复制密钥」写入系统剪贴板。模型可手动增删，也可从当前地址的 GET /models 搜索并多选添加。弹窗会勾选当前列表中已添加的模型，移除模型在卡片中操作。每个模型独立设置推理强度和上下文窗口。第一项用于新对话和工程任务。[配置面板](../../src/features/agent/ProviderPanel.vue) · [契约](../../src/contracts/agent-provider.ts)
- 首个服务自动设为默认。点击页面标题旁的「供应商」添加服务。展开供应商卡片后，可在编辑区管理备用密钥、查看最近测试、选择编辑密钥或将该密钥设为默认。停用或删除当前服务、凭据后需要手动重选，历史仍可查阅。更换地址需要重新录入密钥，确认保存时清除该服务原地址下的全部密钥。回复期间可新增供应商、添加备用密钥或切换默认服务。停用、替换或删除服务凭据会中止同一所有者使用该凭据的任务。更换地址会中止该服务的所有回复。已发送的请求可能计费。
- 「设置 → 账号 → 数据与同步」显示本次登录已核对的配置版本。登录后可在「供应商 → 云端配置」手动保存本机配置快照。快照包含名称、地址、模型、上下文窗口和推理强度。云端版本冲突时先查看最新快照。载入云端供应商会创建新草稿，核对地址并绑定本机密钥后可保存。对话正文、附件、工程目录及联调记录仅在本机存储。助手与普通对话在本机分别列出。运行模型时，推理输入仍会发给所选供应商。[账号接口](../../server/README.md#agent-供应商配置)
- 访客独立保存。登录后按 Aye 服务地址与稳定账号 ID 分区。本机 `agent.sqlite3` 分表保存服务和凭据。旧库原位追加字段，保留服务和密钥 ID、已有对话修订号。按服务编辑版本检查写入，重命名和添加备用密钥可保留对话修订号。Windows DPAPI 独立绑定所有者、服务、凭据与地址。已保存密钥的复制由 Windows 写入剪贴板。旧供应商的共用模型设置会作为各模型的初始值。关闭编辑会话时清理临时密文并取消正在进行的测试。[原生命令](../../src-tauri/src/agent/provider.rs) · [原生剪贴板](../../src-tauri/src/agent/provider/clipboard.rs) · [存储](../../src-tauri/src/agent/provider/store.rs)
- 点击「测试连接」才会向按钮提示中的目标发送固定的非流式 Responses 请求，可能产生费用。基础地址如 `https://api.openai.com/v1`，程序自动追加 `/responses`。远程站验证 HTTPS，仅回环允许 HTTP。测试限时 20 秒，拒绝重定向，按密钥记录最近测试时间、结果和成功时的延迟。用回环模拟站验证失败路径，真机另查密码式录入、复制、保存并重启后再次测试。[连接实现](../../src-tauri/src/agent/provider/connection.rs) · [原生用例](../../src-tauri/src/agent/provider/tests.rs)
- `npm run test:module -- agent` 覆盖[页面与模拟桥接](../../tests/agent.spec.ts)、窄窗键盘、焦点和暗色主题。改导航时联测 `shell`。在 Windows 运行 `cargo test --manifest-path src-tauri/Cargo.toml --release --locked agent::` 验证异常情况。安装了签名版 Codex 后用 `cargo test --manifest-path src-tauri/Cargo.toml --release --locked local_codex_handshake -- --ignored --nocapture` 实测。仅在该测试中可用 `AYE_TEST_CODEX_EXE` 指定原生程序的绝对路径。真实界面另查选择、取消、重试、错误文件、中文路径与焦点。

- 供应商开关统一决定下一轮使用的服务和默认密钥。已有会话和工程不再指定独立服务，输入区只在当前站点的模型范围内选模型和推理强度。发送前由 Rust 核对所有者、引擎、站点和配置修订。[会话状态](../../src/features/agent/chat.ts)
- 换站后旧记录留在本地，待发草稿和附件按会话、站点及地址隔离。下一轮从新上下文开始。站点相同时可跨引擎续聊，最多带最近 64 KiB 完整成功问答，包含正文中的文本附件，不重发旧图片。[跨引擎发送](../../src-tauri/src/agent/chat/shared.rs)
- 「搜索会话」打开居中弹窗，焦点进入搜索框。结果列表独立滚动，有分组时可按分组筛选。支持编辑标题和分组。归档移出最近列表，在「已归档」中恢复。确认删除会同时清除本机会话、历史分支和附带文件副本。删除先核对所有者、最近请求和编辑版本，文件被占用时重新读取列表会重试。标题和分组由 DPAPI 保护。[会话管理](../../src/features/agent/ChatLibrary.vue)
- 回复完成后使用[共享 Markdown](../../src/shared/markdown/MarkdownDocument.vue) 排版并高亮代码。支持复制单个代码块和完整回复，外部链接交给系统浏览器。普通生成期间可切到其他会话独立发送和停止，后台完成后在列表显示未读。同一会话同时只运行一轮。长对话按会话恢复阅读位置，也可点击「回到最新消息」。
- 对话和助手每轮结束直接显示耗时、输入和输出 Token。耗时从本窗口发送起算，历史无计时数据时显示「—」。悬停查看站点、模型或缓存与推理用量。OpenCode 读取当前 Responses 流的完成事件。Codex 按线程与轮次匹配 `thread/tokenUsage/updated` 的 `last`，用累计值增量核对。上轮累计值缺失、引擎沿用旧数据或本轮用量异常时用「—」占位。历史按引擎轮次 ID 关联回执，凭据撤销后丢弃未决回复。对话与助手模式禁用工具调用。[并发和撤销测试](../../src-tauri/src/agent/chat/tests.rs)
- 使用「添加附件」选择 UTF-8 文本或代码（每个最多 64 KiB）、PNG 或 JPEG（每张最多 1 MiB、4,194,304 像素），每次最多 4 个。逐项显示文件名、目标地址和可用性。换站时待发附件保留在原站草稿中。点击「检测图片能力」向当前服务发送一张生成的色块并核对答案，可能产生费用。检测结果绑定当前编辑会话、服务版本、密钥和模型。重开后含图片的历史可直接阅读。原生 Codex 线程重放图片前需重新检测，使用共享历史的纯文字追问无需检测。[附件界面](../../src/features/agent/ChatAttachments.vue) · [输入校验](../../src-tauri/src/agent/chat/attachments.rs) · [模型检测](../../src-tauri/src/agent/provider/connection.rs)
- 按 Enter 发送，Shift + Enter 换行。发送可能产生费用。切页期间继续接收回复，向上滚动后保留阅读位置。停止或失败时保留已返回的文字，失败时恢复输入草稿，下一次发送开启新线程。从侧栏新建或打开历史会话，草稿在当前窗口内按会话保存，未发送的新对话按服务与地址区分。退出或切换 Aye 账号、服务域后清空草稿。[聊天面板](../../src/features/agent/ChatPanel.vue) · [跨页状态](../../src/features/agent/chat.ts)
- 本机 `agent.sqlite3` 中 `agent_chat_assistants` 标记助手会话，旧记录归普通对话。OpenCode 与跨引擎共享的正文逐轮用 DPAPI 加密保存在 `agent_chat_messages`。旧 Codex 线程仍需本机 Codex 才能读取，首次切到共享历史并成功回复后，原子导入旧消息和新回执。失败保留原映射。[历史存储](../../src-tauri/src/agent/chat/history.rs)
- 对话和助手不接入项目工具。OpenCode 使用空目录、隔离配置和单次模型请求。Codex 原生线程可在同站继续，切换到本机共享历史后按轮使用隔离线程。凭据撤销、账号变更和停止请求会拦截未决结果。[契约](../../src/contracts/agent-chat.ts) · [桌面适配器](../../src/desktop/agent-chat.ts) · [进程管理](../../src-tauri/src/agent/chat.rs) · [协议处理](../../src-tauri/src/agent/chat/engine.rs)
- 安装两个受支持引擎后运行 `cargo test --manifest-path src-tauri/Cargo.toml --release --locked local_shared_chat -- --ignored`，验证同站换引擎、换站隔离、工具清单与用量。运行 `cargo test --manifest-path src-tauri/Cargo.toml --release --locked local_codex_ -- --ignored` 验证 Codex 底层兼容路径。测试只用合成凭据和回环服务。[会话用例](../../src-tauri/src/agent/chat/tests.rs) · [原生协议用例](../../src-tauri/src/agent/chat/engine/tests.rs)

## 本地化

- [运行时](../../src/localization/index.ts)负责语言切换、加载及回退，[功能词表](../../src/localization/messages/)配对维护。新增键、占位符或词表注册后运行 `npm run test:localization`。
- 运行 `npm run test:module -- localization` 验证语言切换、跟随系统、窄窗和焦点恢复。改全局加载、公共词表或格式规则时，用 `npm run test:workbench` 验证生产资源加载和失败回退。浏览器回归不替代真实 WebView 的 CSP 验收。词表归属和错误码见[本地化约定](../development.md#界面本地化)。
