# 工作台共享功能

在仓库根目录用 `npm run test:module -- <模块>` 验证当前功能。提交前用 `npm run test:changed -- --dry-run` 查看自动选测范围，具体门禁见[开发指南](../standards/development.md#质量门禁)。

## 首页

- 首页作为独立入口放在工作台菜单顶部，背景跟随首页主题。下方「日程」依次是日历、待办清单、[闹钟提醒](reminders.md)，「记录」依次是[习惯计划](habits.md)、笔记文档。常驻侧栏与窄窗浮层共用[今日安排](../../app/src/features/reminders/ReminderSummary.vue)，展示待响数量、今日待办和下一条提醒。没有待办和下一条提醒时隐藏。
- 右上角的图标按钮切换简洁和详细模式，默认详细。本机记住选择，简洁模式隐藏四张卡片，保留标题、问候语、日期、下一条提醒和统一输入框。切换时保留草稿。通过 Agent 打开书签或从同步设置前往工作台处理冲突时临时展开卡片，离开首页后恢复所选模式。
- [统一输入框](../../app/src/features/workbench/QuickComposer.vue)用搜索、对话、Agent 三个图标切换模式。悬停或键盘聚焦显示名称，切换时保留输入。Enter 继续，Shift + Enter 换行。输入法组词期间不处理提交。
- 搜索建议在本机匹配未归档项目的待办标题、有效笔记标题、书签名称和网址。上下键选中建议，Esc 收起。网页引擎与通用设置共用偏好，[引擎图标](../../app/src/features/workbench/engines)随应用打包，提交网页项才打开浏览器。「仅本机」仅影响当前输入框的候选范围，不改网页引擎偏好。打开书签仍会访问对应网站。
- Windows 桌面版可带入新对话或当前未归档的对话，已有文字草稿保留在前。首页和 F1 的 Agent 目标默认是内置工作台，无需目录，文字追加到独立的新工作台会话草稿。工程任务先选已保存的项目或通过系统对话框选择目录，到工程页再核对文件、模型和权限。首页不自动发送消息或执行任务。网页版提示使用桌面版。
- [首页卡片](../../app/src/features/workbench/WorkbenchDashboard.vue)按逾期、今天到期、今天已完成的顺序列出全部今日待办，笔记优先显示置顶项，再按更新时间补足六篇。[书封](../../app/src/features/workbench/NoteCover.vue)按正文的加密状态显示纸质标签或金色锁扣，加密笔记只显示加密提示，即使已临时解锁也不显示正文。
- 今天待办和最近笔记各显示三行。首页内容宽度达到 56rem 时每行两项，首屏最多六项。更窄时每行一项，首屏最多三项。两张卡片可分别用滚轮或键盘浏览后续内容，隐藏滚动条。
- [书签](bookmarks.md)和快捷入口共用[图标列表](../../app/src/features/workbench/HomeTileList.vue)，各自在组内排序。悬停和键盘聚焦时只改变底色与阴影，图标保持原位。单击或 Enter 打开，长按约 300 ms 拖动。键盘按空格拾取，方向键移动，再按空格放下，Esc 取消。拖动不触发打开，减少动态效果时保留落点提示。
- 快捷入口默认展示「新增待办」「新增文档」「新增闹钟」。新增待办复用首页快录，新增文档在根目录创建并打开空白文档，重名时自动编号。常用操作还可选新增书签、新建计划和本机搜索。
- [快捷入口接线](../../app/src/app/pages.ts)复用工作台、梦幻助手、桌面端 Agent 和设置的导航项。工具箱子项可直接打开，维护公告沿用系统浏览器或网页新标签页。梦幻助手设置与应用设置使用不同的快捷入口 ID。隐藏页面、管理中心和具体会话不参与选择。
- 可选一至八项。选择和排序保存在当前空间，与网页搜索引擎、二级导航的手动展开状态一起按修订号同步。网页版为已选的桌面专属入口保留名额和相对顺序，弹窗显示本端可选数量。编辑时若其他窗口或设备已更新入口，保存前重新核对并提示用户按最新布局选择。修改分组后运行 `npm run test:module -- home.shortcuts`，核对默认项、直接操作、页面跳转和最小窗下的保存按钮。
- 快捷入口和搜索引擎只读取当前空间的偏好，未设置时使用默认值。退出后继续编辑当前空间，重登原账号时补传。两台设备修改同一份工作台偏好发生冲突时，首页可选择保留本机或使用云端偏好。
- 首页四张卡片整体靠底，标题和输入框在上方剩余空间内居中。内容宽度至少 33rem 时保持左右两列，书签默认显示两行图标，窗口高度达到 860px 时显示三行。五至六个快捷入口排成三列，七至八个排成四列，低于 860px 时这两种布局只显示图标，悬停或聚焦可查看名称。三至四个入口在高窗排成两列，矮窗排成一行。缩放窗口不改变入口顺序和搜索草稿。
- [最近笔记列表](../../app/src/features/workbench/RecentNotes.vue)支持右键、菜单键或 Shift + F10 置顶和取消置顶。最后置顶的笔记排在最前。仅按本机空间保存笔记 ID，移除的笔记不占位，不改变目录、搜索排序或笔记修改时间。[首页逻辑](../../app/src/features/workbench/home.ts)按正文版本复用最近六篇的摘要，切页时保留，切换会话、服务或空间时清空。只在首页详细模式读取缺失的摘要，加密笔记只缓存加密标记。共享的[列表样式](../../app/src/features/workbench/dashboard-list.css)同时影响待办和快捷入口。只调笔记展示可先跑 `npm run test:module -- home-notes.display`。窗口恢复见[最近笔记用例](../../.dev/tests/home-notes.spec.ts)，切换服务与退出登录见[账号同步用例](../../.dev/tests/home-sync.spec.ts)。
- 运行 `npm run test:module -- home` 核对[首页交互](../../.dev/tests/workbench-home.spec.ts)与[桌面模拟桥接](../../.dev/tests/agent.spec.ts)。涉及目录授权、附件和任务审批时再按 [Agent 工程开发](agent.md#工程开发)约定检查。

### F1 快速输入

- [应用外壳](../../app/src/app/App.vue)只在桌面主窗口处理单独按下的 F1。首页聚焦已有输入框，保留当前模式和文字。日历、待办、笔记、闹钟、Agent、梦幻助手和设置等页面打开[快速输入浮层](../../app/src/features/workbench/QuickInputDialog.vue)。其他模态框、组合键、输入法组词和长按重复事件不触发。网页版保留浏览器快捷键。
- 浮层水平居中，顶部锚定在窗口高度的 23%，结果向下展开并独立滚动。再次按 F1、Esc 或点遮罩可关闭。取消时恢复原焦点和文本选区，保留本次运行的浮层草稿。成功转交、切换账号、服务或本机空间时清空。首页和浮层各自保存输入状态。
- 两个入口共用[输入与匹配逻辑](../../app/src/features/workbench/useQuickComposer.ts)。[页面接线](../../app/src/app/pages.ts)提供当前空间的待办、笔记目录和书签，按需读取本机目录，不挂载后台首页。打开待办时支持在同页再次定位。工程项目确认后才切换，文字追加到目标项目的新任务草稿，合计超过 2000 字时保留原输入并提示。两个入口都只转交草稿。
- 运行 `npm run test:module -- home.composer`。修改 F1 接线联测 `shell`，在桌面验证输入法、原生目录选择、焦点恢复以及宽窄窗的遮罩边缘。

## 通用设置

- 桌面版按语言、缩放、[桌面宠物](#桌面宠物)的顺序排列三张卡片。按内容区可用宽度排成一行或自动换行，缩放和收放侧栏时保留焦点。网页版只显示语言卡片。后续功能见[桌宠计划](../plans/desktop-pet.md)。
- [设置页](../../app/src/features/settings/SettingsPage.vue)组合语言、外观和搜索引擎。页面标题行不放说明文字，把宽度留给右侧的操作按钮；日历、笔记文档和设置的标题行都已按此处理。[页面接线](../../app/src/app/pages.ts)通过插槽接入[服务连接](../../app/src/features/account/ServiceSettings.vue)。
- 桌面版在通用设置提供[界面缩放](../../app/src/features/settings/ZoomSettings.vue)，范围 80%～150%，每档 10%，默认 100%。设置和 Ctrl + `+` / `=`、Ctrl + `-`、Ctrl + `0` 共用[本机偏好](../../app/src/features/settings/window-zoom.ts)，立即作用于整个主窗口。偏好通过 `aye.settings.windowZoom` 存在本机，离线和未登录可用。应用失败时恢复上一次成功的比例，保存失败时当前会话仍可使用。网页版沿用浏览器缩放。
- [外观主题](../../app/src/features/settings/ThemeSettings.vue)从[主题目录](../../app/src/features/settings/theme-catalog.ts)生成带有[本地插画](../../app/src/features/settings/theme-art.ts)和八格色条的快选卡片，选择后立即生效。[本机偏好](../../app/src/features/settings/theme-preferences.ts)保存主题 ID，未知 ID 回退原岩灰。增改预设与验证步骤见[主题规范](../standards/theme.md#新增与维护主题)。
- [管理外观](../../app/src/features/settings/AppearanceDialog.vue)支持明暗筛选和工作台、归档、笔记、Agent 四种示例。[调节区](../../app/src/features/settings/ThemeAdjustments.vue)提供主题色卡、背景与质感、字体排版。颜色按主题独立保存，背景、阴影和字体共用。所有主题默认使用首页插画。[外观规则](../../app/src/features/settings/theme-appearance.ts)负责校验和样式生成，[应用接线](../../app/src/app/appearance.ts)在启动和保存时应用。[本机记录](../standards/theme.md#本机记录)与账号和工作区独立。
- 运行 `npm run test:module -- settings`，覆盖[主题与窄窗焦点](../../.dev/tests/theme.spec.ts)、[服务地址](../../.dev/tests/account.spec.ts)、[语言偏好](../../.dev/tests/localization.spec.ts)和[首页搜索联动](../../.dev/tests/workbench-home.spec.ts)。语言和外观保存在当前客户端，搜索偏好由首页消费。
- 改搜索设置时联测 `home`，改语言选择时联测 `localization`。修改全局主题偏好或色板时，用 `npm run test:workbench` 验证各页面、弹窗和挂到 `body` 的浮层。

### 桌面宠物

Windows 专用，默认关闭。[开关](../../app/src/features/settings/desktop-pet.ts)保存在本机 `aye.settings.desktopPet`，位置写入 `pet-position.json`。开启后关闭主窗口会收进托盘，左击托盘还原，右击可重置位置或退出。关闭开关同时销毁桌宠和托盘。

| 入口 | 维护规则 |
| --- | --- |
| [动作](../../app/src/features/settings/pet-behavior.ts) | 单击唤起主窗口，拖动只改位置。距左右边缘 12 个逻辑像素内松手吸附，靠近探出。来回摸额头才眯眼，空闲 60 秒合眼。减少动态效果时停用动作，保留点击和拖动。 |
| [猫爪菜单](../../app/src/app/pet/PawMenu.vue) | 右击、Shift+F10 或菜单键展开。方向键或 Tab 选择，Enter 或空格执行。Esc、再次右击、点猫或空白处、失焦均收起。短标签配完整无障碍名称，沿用本机语言和主题。 |
| [窗口与动画](../../app/src/app/pet/paw-menu.ts) | 开关菜单时固定窗口位置和尺寸。猫头区域为 88 × 88，菜单为 288 × 288 逻辑像素。靠边时整圈向内移，猫爪逆序收回、黑猫归位后再裁剪。拖动、摸头和保存位置均以黑猫为准。 |
| [气泡](../../app/src/app/pet/PetBubble.vue) | 开启桌宠后优先在猫头上方显示，顶部空间不足时改在下方。由[原生裁剪](../../app/src-tauri/src/pet/reminder.rs)合并猫头和气泡区域。猫爪菜单展开时暂停气泡倒计时，收起后继续展示剩余时间。气泡展示不唤起主窗口。 |
| [快捷操作](../../app/src/app/pages.ts) | 复用笔记、今日待办、本机搜索、Agent 对话、单次闹钟和设置。已有弹窗或草稿时不得覆盖。失败只重试收起，不重复执行操作。 |
| [拖入预览](../../app/src/features/settings/PetAssistant.vue) | 一次一项，按纯文本或图片预览。[附件限制](../../app/src/shared/read-attachment.ts)为文字及 UTF-8 文件 64 KiB，PNG/JPEG 1 MiB、419 万像素。单行 80 字内可填待办，选中文字 16,000 字内可放入 Agent 草稿。保存、发送和复制均需确认。关闭预览、停用或切换账号、服务、空间时清掉未确认内容。 |

[桌宠窗口](../../app/src/app/pet/main.ts)只负责交互和显示，配色限定在窗口内，不改品牌图。[原生层](../../app/src-tauri/src/pet.rs)校验窗口、菜单状态和拖入内容，接收六种固定快捷操作。提醒只传当前文案与一次性标识，主窗口复核后执行延后、完成或打卡。桌宠不能直接操作工作区。不得按路径读取文件、加载远程图片或记录鼠标键盘轨迹。

快测用 `npm run test:module -- settings.pet`。改动窗口时在 Windows 复核连续开关、边缘点击、贴边重启和托盘恢复。其余待验项见[桌宠计划](../plans/desktop-pet.md)。

## 账号

- [账号状态与操作](../../app/src/features/account/account.ts)负责会话、资料与在线服务切换。[登录注册](../../app/src/features/account/AccountDialogs.vue)和[个人资料](../../app/src/features/account/AccountSettings.vue)使用同一份状态。[Web 与桌面操作契约](../../app/src/contracts/account-service.ts)和[服务端接口](../../server/README.md#接口约定)随 API 一起维护。
- [会话凭据与活动监听](../../app/src/features/account/session.ts)用于启动校验和前台操作续期。连续 7 天未操作或登录满 30 天时会话失效。后台同步、自动重连和启动校验均不续期。Windows 的[凭据保护](../../app/src-tauri/src/account/credential.rs)和同源网页的 HttpOnly Cookie 支持重启后恢复登录，跨域网页和旧版服务使用窗口会话。
- 桌面开发版的同源登录由原生端经 Vite 代理发送。桌面端只恢复原生凭据，不读取网页 Cookie 会话。原生端依据成功的登录或会话校验结果确认身份，退出与会话过期时作废，改动时联测 Agent。[账号客户端](../../app/src-tauri/src/account.rs)
- 按[退出登录与空间切换](../standards/local-first.md#退出登录与空间切换)验证桌面工作区。显式退出后保留当前空间的离线读写，重启时不得恢复已清除的凭据。检查重新登录、切换账号、更换服务和手动返回本机空间。
- [账号入口](../../app/src/app/WorkspaceProfileEntry.vue)在侧栏展开时位于顶部，登录后首行显示昵称，第二行显示「@用户名」。收起侧栏后顶栏只显示昵称，悬停可查看完整用户名。未登录打开登录框，已登录进入「设置 → 账号」。[顶栏状态](../../app/src/app/WorkspaceSyncIndicator.vue)按上下文显示，首页对应工作台，笔记页对应笔记，其余使用清单与习惯状态。
- 桌面端的[数据与同步](../../app/src/features/project-todos/WorkspaceSettings.vue)默认显示当前空间、数据量、同步和备份状态。暂停或恢复同步、立即备份和返回本机空间可直接操作。待传数据、同步失败、冲突及备份范围警告在收起时仍可见。
- 登录后自动进入账号空间，待办、习惯、闹钟提醒、笔记、工作台和[梦幻助手](fantasy.md#工作区与同步)默认同步，用户可单独关闭。旧空间只补齐缺失的默认值，已关闭项目和暂停状态保持不变。本机自动备份默认开启。「同步设置」中的「工作台」统一控制书签、搜索引擎、快捷入口与导航收起状态。书签沿用逐项增量，其他偏好保存在同一份账号快照。该页也包含归档下载范围和云端数量核对。「备份管理」包含自动备份、恢复点和导入导出。导出内容独立选择，不影响同步偏好。网页预览使用[数据同步](../../app/src/features/project-todos/ProjectSyncSettings.vue)。
- 运行 `npm run test:module -- account`，覆盖注册、登录、资料修改、服务切换及权限入口。修改共用会话或 API 操作时，按消费者补测管理中心、待办、习惯、笔记与书签，并运行服务端检查。涉及桌面操作映射时加 Windows 检查。

## 管理中心

- [管理概览](../../app/src/features/account/admin/AdminOverview.vue)是管理员默认入口，展示用户、登录、注册码、会话与最近操作。[双指标趋势图](../design-system.md#图表)用折线表示登录人数、柱形表示新增用户，共用日期和人数刻度。可切换 7 天和 30 天，选择图例单独查看一项，方向键逐日读数。指标和到期提醒跳转后由服务端筛选。[服务与同步](../../app/src/features/account/admin/ServiceActivity.vue)显示本次服务启动后的请求、异常、版本分布、公告和当前管理员权限。
- [管理列表](../../app/src/features/account/admin/AdminPanel.vue)负责用户、注册码与批次、工作台、会话和日志的筛选分页、生成结果及二次确认。[记录与详情](../../app/src/features/account/admin/AdminRecords.vue)负责行操作和详情抽屉。管理列表每页 20 条。注册码页可原位切换明细和批次汇总，各自保留筛选条件与页码。完整注册码仅在生成后展示。按批次查看注册码和从用户进入会话时使用精确匹配。旧版服务未确认筛选生效时提示升级。
- [页面接线](../../app/src/app/pages.ts)负责导航、入口可见性和接入管理 API。会话和传输仍由[账号模块](../../app/src/features/account/account.ts)提供，[服务端路由](../../server/src/modules/admin/routes.ts)负责权限与数据操作。统计范围、权限和公告的配置见[服务端管理中心](../../server/README.md#管理中心)。
- 只改管理页面或管理客户端时，运行 `npm run test:module -- admin`。涉及服务端路由时，先跑 `npm --prefix server run test:admin`，覆盖角色、日志筛选和分页边界，再按自动选测跑账号、管理中心和服务端。改共用会话或鉴权会扩大到完整前端和服务端。改持久化时，按[服务端验证](../../server/README.md#开发与验证)使用隔离的 MySQL 测试库。

## 组件库

- 一级导航不常驻组件库入口。连续激活顶部 Aye 图标五次打开，间隔超过 1.5 秒重新计数；键盘长按不应重复计数。测试使用[组件库入口助手](../../.dev/tests/fixtures/component-gallery.ts)。
- [演示目录](../../app/src/features/components/catalog.ts)管理分类、搜索与跳转，[组件页](../../app/src/features/components/ComponentGallery.vue)展示交互示例。[可分发组件](../../app/src/ui)及其[导出](../../app/src/lib.ts)由[设计系统](../design-system.md)记录。
- 运行 `npm run test:module -- components`，覆盖目录、图标、控件、图表、组合样板、焦点和减少动画。改可分发组件时，运行 `npm run test:package` 验证发布产物与消费端，并按质量门禁覆盖工作台使用方。改示例只需选测示例及相关场景。

## 应用外壳

- [主窗口配置](../../app/src-tauri/tauri.conf.json)最小为 **1000 × 640** 逻辑像素。[启动布局](../../app/src-tauri/src/window_layout.rs)按所在显示器的可用工作区和缩放比例计算，宽高分别取 90% 向下取整，下限为最小尺寸，上限为 1280 × 900。定位居中后再显示。读取工作区失败时沿用配置，用户手动拉伸和跨屏移动时不重新居中。

| 桌面窗口宽度 | 二级导航 | 操作 |
| --- | --- | --- |
| ≥ 1280 px | 224 px | 可手动收起或展开 |
| 1180～1279 px | 188 px | 紧凑间距，保留手动开关 |
| < 1180 px | 自动收起 | 隐藏开关，通过一级图标打开 252 px 浮层 |

- 二级菜单按侧栏外沿到正文面板的可见宽度居中。工作台的分组与「今日安排」左右对齐，标准窗两侧各留 20 px，紧凑窗各留 16 px。首页入口在此基础上两侧各内缩 10 px。
- 自动收起只改变布局，拉宽后恢复当前空间保存的手动选择。打开账号设置或组件库时可临时展开侧栏，离开页面恢复已保存状态。临界宽度切换不重建正文，不清空草稿。焦点所在菜单消失时返回当前一级入口。独立网页版保留原有点击直达和手动收合行为。
- [共用导航](../../app/src/app/WorkspaceNavigation.vue)负责常驻和浮层的分组、折叠、选中项和业务操作。桌面收起时，悬停 130 ms 预览，离开 220 ms 后关闭。点击一级图标保持打开，再次点击、点外部、点关闭或选中子页后收起。用右方向键、下方向键或 Enter 打开，支持上下移动和 Esc 返回。长列表在浮层内滚动。组件库打开期间从 Aye 标志调出分类和搜索。
- [测试视口](../../.dev/tests/fixtures/desktop-viewport.ts)从窗口配置读取标准窗和最小窗。常规自动化从 1280 × 900 开始，窄窗截图和交互使用 1000 × 640。导航还需覆盖 1200 × 760 紧凑窗、1179/1180 和 1279/1280 两组边界、宽窗与手动偏好恢复。

- [应用根组件](../../app/src/app/App.vue)和[页面接线](../../app/src/app/pages.ts)管理一级入口、二级导航、焦点和快捷键。[桌面窗口控件](../../app/src/desktop/WindowControls.vue)管理原生交互。
- 主窗口使用 [WebView 缩放](../../app/src/desktop/window-zoom.ts)。它会改变 CSS 视口，已有导航规则随有效宽度收起或恢复。验收时在标准窗、紧凑窗与最小窗检查缩放快捷键、设置同步、重启恢复和弹窗交互。
- 导航项悬停或聚焦时可提前加载目标页面代码，不挂载页面或触发业务请求。点击复用同一加载任务，超过 150 ms 才在内容区显示加载提示。切页保留外壳和滚动容器，旧页面的异步结果不得改变当前选择。验证首访、快速切回、慢加载和失败后返回。
- 新页面内容就绪时，跨一级菜单用 180 ms 淡入并上移 6 px，二级菜单用 140 ms 原位淡入。导航、背景、滚动容器和加载提示保持原位，不等待旧页退出。启动、重复选择、同页更新或系统要求减少动态效果时不播放。
- 桌面窗口的外沿、圆角外侧和一级导航间隙保持透明，弹窗打开时仅在主面板与上下两块导航内压暗背景。缩放热区延伸到面板边缘，避免透明像素透传鼠标导致无法拖动。网页版沿用整页遮罩。
- 跨页闹钟与组件库试播共用内容面板右上角的浮层，距离可见上缘与右缘均为 14px。提示显示期间随可见面板定位，按[浮层通知规范](../design-system.md#浮层通知)自动收起。
- 运行 `npm run test:module -- shell`，覆盖导航、折叠、浮出导航、焦点和模拟窗口。涉及懒加载或恢复提示时用 `npm run test:workbench` 验证生产分块。原生窗口或权限变更按 [Windows 门禁](../standards/development.md#质量门禁)验证。

## 本地化

- [运行时](../../app/src/localization/index.ts)负责语言切换、加载及回退，[功能词表](../../app/src/localization/messages)配对维护。新增键、占位符或词表注册后运行 `npm run test:localization`。
- 运行 `npm run test:module -- localization` 验证语言切换、跟随系统、窄窗和焦点恢复。改全局加载、公共词表或格式规则时，用 `npm run test:workbench` 验证生产资源加载和失败回退。浏览器回归不替代真实 WebView 的 CSP 验收。词表归属和错误码见[本地化约定](../standards/development.md#界面本地化)。
