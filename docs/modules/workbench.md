# 工作台共享功能

在仓库根目录用 `npm run test:module -- <模块>` 验证当前功能。提交前用 `npm run test:changed -- --dry-run` 查看自动选测范围，具体门禁见[开发指南](../standards/development.md#质量门禁)。

## 首页

- [统一输入框](../../src/features/workbench/HomeComposer.vue)用搜索、对话、Agent 三个图标切换模式。悬停或键盘聚焦显示名称，切换时保留输入。Enter 继续，Shift + Enter 换行。输入法组词期间不处理提交。
- 搜索建议在本机匹配未归档项目的待办标题、有效笔记标题、书签名称和网址。上下键选中建议，Esc 收起。网页引擎与通用设置共用偏好，[引擎图标](../../src/features/workbench/engines)随应用打包，提交网页项才打开浏览器。「仅本机」只影响当前首页的候选范围，重新进入首页时恢复网页引擎。打开书签仍会访问对应网站。
- Windows 桌面版可带入新对话或当前未归档的对话，已有文字草稿保留在前。工程任务先选已保存的项目或通过系统对话框选择目录，到工程页再核对文件、模型和权限。首页不自动发送消息或执行任务。网页版提示使用桌面版。
- [首页卡片](../../src/features/workbench/WorkbenchDashboard.vue)按逾期、今天到期、今天已完成的顺序列出全部今日待办，笔记取最近更新的六篇及本机摘要。[书封](../../src/features/workbench/NoteCover.vue)按正文的加密状态显示纸质标签或金色锁扣，加密笔记只显示加密提示，即使已临时解锁也不显示正文。
- 今天待办和最近笔记各显示三行。首页内容宽度达到 56rem 时每行两项，首屏最多六项。更窄时每行一项，首屏最多三项。两张卡片可分别用滚轮或键盘浏览后续内容，隐藏滚动条。
- [书签](bookmarks.md)和快捷入口共用[图标列表](../../src/features/workbench/HomeTileList.vue)，各自在组内排序。单击或 Enter 打开，长按约 300 ms 拖动。键盘按空格拾取，方向键移动，再按空格放下，Esc 取消。拖动不触发打开，减少动态效果时保留落点提示。
- 快捷入口默认展示四项，可从常用、梦幻助手和桌面端 Agent 分组选择一至八项。拖动后立即按新顺序将入口 ID 写入本机偏好 `aye.home.shortcuts`，编辑弹窗编号跟随新顺序。书签继续按所在空间单独保存和同步。
- 首页四张卡片整体靠底，标题和输入框在上方剩余空间内居中。内容宽度至少 33rem 时保持左右两列，书签默认显示两行图标，窗口高度达到 860px 时显示三行。五至六个快捷入口排成三列，七至八个排成四列，低于 860px 时这两种布局只显示图标，悬停或聚焦可查看名称。三至四个入口在高窗排成两列，矮窗排成一行。缩放窗口不改变入口顺序和搜索草稿。
- 运行 `npm run test:module -- home` 核对[首页交互](../../tests/workbench-home.spec.ts)与[桌面模拟桥接](../../tests/agent.spec.ts)。涉及目录授权、附件和任务审批时再按 [Agent 工程开发](agent.md#工程开发)约定检查。

## 通用设置

- 桌面版在语言卡片下提供[桌面黑猫](#桌面黑猫)开关。后续功能见[桌宠计划](../plans/desktop-pet.md)。
- [设置页](../../src/features/settings/SettingsPage.vue)组合语言、外观和搜索引擎。[页面接线](../../src/app/pages.ts)通过插槽接入[服务连接](../../src/features/account/ServiceSettings.vue)。
- [外观主题](../../src/features/settings/ThemeSettings.vue)从[主题目录](../../src/features/settings/theme-catalog.ts)生成带有[本地插画](../../src/features/settings/theme-art.ts)和八格色条的快选卡片，选择后立即生效。[本机偏好](../../src/features/settings/theme-preferences.ts)保存主题 ID，未知 ID 回退原岩灰。增改预设与验证步骤见[主题规范](../standards/theme.md#新增与维护主题)。
- [管理外观](../../src/features/settings/AppearanceDialog.vue)支持明暗筛选和工作台、归档、笔记、Agent 四种示例。[调节区](../../src/features/settings/ThemeAdjustments.vue)提供主题色卡、背景与质感、字体排版。颜色按主题独立保存，背景、阴影和字体共用。所有主题默认使用首页插画。[外观规则](../../src/features/settings/theme-appearance.ts)负责校验和样式生成，[应用接线](../../src/app/appearance.ts)在启动和保存时应用。[本机记录](../standards/theme.md#本机记录)与账号和工作区独立。
- 运行 `npm run test:module -- settings`，覆盖[主题与窄窗焦点](../../tests/theme.spec.ts)、[服务地址](../../tests/account.spec.ts)、[语言偏好](../../tests/localization.spec.ts)和[首页搜索联动](../../tests/workbench-home.spec.ts)。语言和外观保存在当前客户端，搜索偏好由首页消费。
- 改搜索设置时联测 `home`，改语言选择时联测 `localization`。修改全局主题偏好或色板时，用 `npm run test:workbench` 验证各页面、弹窗和挂到 `body` 的浮层。

### 桌面黑猫

- Windows 桌面版的「桌面黑猫」默认关闭。开启后单击唤起原主窗口，拖动后记住位置，关闭主窗口收进托盘。左击托盘还原，右击可重置位置或退出。关闭开关销毁桌宠和托盘，恢复原关闭行为。
- [动作控制](../../src/features/settings/pet-behavior.ts)由独立[桌宠入口](../../src/app/pet/main.ts)驱动，沿用[品牌图](../../src/app/brand.svg)的眼睛、瞳孔与左右耳图层，动作样式只在桌宠窗口加载。开启系统减少动态效果后静止，仍可点击和拖动。
- 鼠标靠近会抬头并放大瞳孔。在额头上不按键、约一秒内左右来回划过会眯眼。拖动时睁大眼，松手回弹。清醒时随机轻抖一只耳朵，鼠标停下后偶尔看向旁边。系统空闲 60 秒后合眼，恢复操作时先睁一只眼，睡眠中单击仍能唤起应用。
- 在工作区左右边缘 12 个逻辑像素内松手吸附。离开后收起约四成，靠近探出，拖离取消。仅在窗内平移图案，避免覆盖相邻屏幕。托盘重置回主屏右下角并取消吸附。
- [本机偏好](../../src/features/settings/desktop-pet.ts)使用 `aye.settings.desktopPet`。[原生层](../../src-tauri/src/pet.rs)将位置写入本机应用目录的 `pet-position.json`，重开后根据工作区重新判断贴边。桌宠只能查询相对视线、空闲与贴边状态，移动自身、唤起主窗口、弹出固定菜单或提交拖入预览。不记录按键或鼠标轨迹，不能按路径读取文件。
- 右键黑猫或聚焦后按 Shift+F10 打开系统菜单，方向键选择，Enter 执行，Esc 关闭。[主窗口接线](../../src/app/pages.ts)复用当天待办快录、首页本机搜索、Agent 新对话和黑猫设置开关。快速笔记确认保存后进入当前空间笔记根目录的新文档。临时提醒打开单次闹钟，默认事件时间为约 15 分钟后，沿用北京时间和提前 5 分钟提醒的规则，需保存并保持 Aye 运行。
- [拖入入口](../../src/features/settings/pet-drop.ts)一次接收一项。纯文字及 UTF-8 文本文件最多 64 KiB。文本文件和图片沿用 [Agent 附件格式](../../src/shared/read-attachment.ts)，PNG、JPEG 最多 1 MiB 且不超过 4,194,304 像素。Rust 校验后仅把内容发送给主窗口，拒绝文件路径、远程图片和无效数据。
- [拖入预览](../../src/features/settings/PetAssistant.vue)按纯文本展示，不执行 HTML。文字可转为笔记，单行 80 字以内可带入独立待办草稿，图片可复制。最多 16,000 字的选中文字可追加到 Agent 草稿，文件按附件添加。用户仍需手动保存或发送。已有弹窗时先处理原弹窗，再重试快捷操作。关闭预览、关闭桌宠、切换账号、服务或空间时清除未确认内容。
- 运行 `npm run test:module -- settings.pet`。Windows 加测混合缩放双屏、透明边缘、真实空闲睡醒、贴边重启与重置、最小化、关闭与托盘恢复、关停桌宠。检查鼠标单向经过不触发摸头，快速拖放不打开主窗口，切换减少动态效果后不残留半闭眼或收起状态。

## 账号

- [账号状态与操作](../../src/features/account/account.ts)负责会话、资料与在线服务切换。[登录注册](../../src/features/account/AccountDialogs.vue)和[个人资料](../../src/features/account/AccountSettings.vue)使用同一份状态。[Web 与桌面操作契约](../../src/contracts/account-service.ts)和[服务端接口](../../server/README.md#接口约定)随 API 一起维护。
- [会话凭据与活动监听](../../src/features/account/session.ts)用于启动校验和前台操作续期。连续 7 天未操作或登录满 30 天时会话失效。后台同步、自动重连和启动校验均不续期。Windows 的[凭据保护](../../src-tauri/src/account/credential.rs)和同源网页的 HttpOnly Cookie 支持重启后恢复登录，跨域网页和旧版服务使用窗口会话。
- 桌面开发版的同源登录由原生端经 Vite 代理发送。桌面端只恢复原生凭据，不读取网页 Cookie 会话。原生端依据成功的登录或会话校验结果确认身份，退出与会话过期时作废，改动时联测 Agent。[账号客户端](../../src-tauri/src/account.rs)
- 按[退出登录与空间切换](../standards/local-first.md#退出登录与空间切换)验证桌面工作区。显式退出后保留当前空间的离线读写，重启时不得恢复已清除的凭据。检查重新登录、切换账号、更换服务和手动返回本机空间。
- [账号入口](../../src/app/WorkspaceProfileEntry.vue)在侧栏展开时位于顶部，收起后移到顶栏。未登录打开登录框，已登录进入「设置 → 账号」。[顶栏状态](../../src/app/WorkspaceSyncIndicator.vue)按上下文显示，首页对应书签，笔记页对应笔记，其余使用清单与习惯状态。
- 桌面端的[数据与同步](../../src/features/project-todos/WorkspaceSettings.vue)默认显示当前空间、数据量、同步和备份状态。暂停或恢复同步、立即备份和返回本机空间可直接操作。待传数据、同步失败、冲突及备份范围警告在收起时仍可见。
- 登录后自动进入账号空间，待办、习惯、笔记、书签默认同步。保留已关闭的模块和暂停状态。「同步设置」包含模块开关、归档下载范围和云端数量核对。「备份管理」包含自动备份、恢复点和导入导出。导出内容独立选择，不影响同步偏好。网页预览使用[数据同步](../../src/features/project-todos/ProjectSyncSettings.vue)。
- 运行 `npm run test:module -- account`，覆盖注册、登录、资料修改、服务切换及权限入口。修改共用会话或 API 操作时，按消费者补测管理中心、待办、习惯、笔记与书签，并运行服务端检查。涉及桌面操作映射时加 Windows 检查。

## 管理中心

- [管理概览](../../src/features/account/admin/AdminOverview.vue)是管理员默认入口，展示用户、登录、注册码、会话与最近操作。[双指标趋势图](../design-system.md#图表)用折线表示登录人数、柱形表示新增用户，共用日期和人数刻度。可切换 7 天和 30 天，选择图例单独查看一项，方向键逐日读数。指标和到期提醒跳转后由服务端筛选。[服务与同步](../../src/features/account/admin/ServiceActivity.vue)显示本次服务启动后的请求、异常、版本分布、公告和当前管理员权限。
- [管理列表](../../src/features/account/admin/AdminPanel.vue)负责用户、注册码与批次、工作台、会话和日志的筛选分页、生成结果及二次确认。[记录与详情](../../src/features/account/admin/AdminRecords.vue)负责行操作和详情抽屉。管理列表每页 20 条。注册码页可原位切换明细和批次汇总，各自保留筛选条件与页码。完整注册码仅在生成后展示。按批次查看注册码和从用户进入会话时使用精确匹配。旧版服务未确认筛选生效时提示升级。
- [页面接线](../../src/app/pages.ts)负责导航、入口可见性和接入管理 API。会话和传输仍由[账号模块](../../src/features/account/account.ts)提供，[服务端路由](../../server/src/modules/admin/routes.ts)负责权限与数据操作。统计范围、权限和公告的配置见[服务端管理中心](../../server/README.md#管理中心)。
- 只改管理页面或管理客户端时，运行 `npm run test:module -- admin`。涉及服务端路由时，先跑 `npm --prefix server run test:admin`，覆盖角色、日志筛选和分页边界，再按自动选测跑账号、管理中心和服务端。改共用会话或鉴权会扩大到完整前端和服务端。改持久化时，按[服务端验证](../../server/README.md#开发与验证)使用隔离的 MySQL 测试库。

## 组件库

- 一级导航不常驻组件库入口。连续激活顶部 Aye 图标五次打开，间隔超过 1.5 秒重新计数；键盘长按不应重复计数。测试使用[组件库入口助手](../../tests/fixtures/component-gallery.ts)。
- [演示目录](../../src/features/components/catalog.ts)管理分类、搜索与跳转，[组件页](../../src/features/components/ComponentGallery.vue)展示交互示例。[可分发组件](../../src/ui)及其[导出](../../src/lib.ts)由[设计系统](../design-system.md)记录。
- 运行 `npm run test:module -- components`，覆盖目录、图标、控件、图表、组合样板、焦点和减少动画。改可分发组件时，运行 `npm run test:package` 验证发布产物与消费端，并按质量门禁覆盖工作台使用方。改示例只需选测示例及相关场景。

## 应用外壳

- [主窗口配置](../../src-tauri/tauri.conf.json)最小为 **1000 × 640** 逻辑像素。[启动布局](../../src-tauri/src/window_layout.rs)按所在显示器的可用工作区和缩放比例计算，宽高分别取 90% 向下取整，下限为最小尺寸，上限为 1280 × 900。定位居中后再显示。读取工作区失败时沿用配置，用户手动拉伸和跨屏移动时不重新居中。

| 桌面窗口宽度 | 二级导航 | 操作 |
| --- | --- | --- |
| ≥ 1280 px | 224 px | 可手动收起或展开 |
| 1180～1279 px | 188 px | 紧凑间距，保留手动开关 |
| < 1180 px | 自动收起 | 隐藏开关，通过一级图标打开 252 px 浮层 |

- 自动收起只改变布局，拉宽后恢复本次运行中手动选择的状态。临界宽度切换不重建正文，不清空草稿。焦点所在菜单消失时返回当前一级入口。独立网页版保留原有点击直达和手动收合行为。
- [共用导航](../../src/app/WorkspaceNavigation.vue)负责常驻和浮层的分组、折叠、选中项和业务操作。桌面收起时，悬停 130 ms 预览，离开 220 ms 后关闭。点击一级图标保持打开，再次点击、点外部、点关闭或选中子页后收起。用右方向键、下方向键或 Enter 打开，支持上下移动和 Esc 返回。长列表在浮层内滚动。组件库打开期间从 Aye 标志调出分类和搜索。
- [测试视口](../../tests/fixtures/desktop-viewport.ts)从窗口配置读取标准窗和最小窗。常规自动化从 1280 × 900 开始，窄窗截图和交互使用 1000 × 640。导航还需覆盖 1200 × 760 紧凑窗、1179/1180 和 1279/1280 两组边界、宽窗与手动偏好恢复。

- [应用根组件](../../src/app/App.vue)和[页面接线](../../src/app/pages.ts)管理一级入口、二级导航、焦点和快捷键。[桌面窗口控件](../../src/desktop/WindowControls.vue)管理原生交互。
- 桌面窗口的外沿、圆角外侧和一级导航间隙保持透明，弹窗打开时仅在主面板与上下两块导航内压暗背景。缩放热区延伸到面板边缘，避免透明像素透传鼠标导致无法拖动。网页版沿用整页遮罩。
- 跨页闹钟与组件库试播共用内容面板右上角的浮层，距离可见上缘与右缘均为 14px。提示显示期间随可见面板定位，按[浮层通知规范](../design-system.md#浮层通知)自动收起。
- 运行 `npm run test:module -- shell`，覆盖导航、折叠、浮出导航、焦点和模拟窗口。涉及懒加载或恢复提示时用 `npm run test:workbench` 验证生产分块。原生窗口或权限变更按 [Windows 门禁](../standards/development.md#质量门禁)验证。

## 本地化

- [运行时](../../src/localization/index.ts)负责语言切换、加载及回退，[功能词表](../../src/localization/messages)配对维护。新增键、占位符或词表注册后运行 `npm run test:localization`。
- 运行 `npm run test:module -- localization` 验证语言切换、跟随系统、窄窗和焦点恢复。改全局加载、公共词表或格式规则时，用 `npm run test:workbench` 验证生产资源加载和失败回退。浏览器回归不替代真实 WebView 的 CSP 验收。词表归属和错误码见[本地化约定](../standards/development.md#界面本地化)。
