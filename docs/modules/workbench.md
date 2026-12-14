# 工作台共享功能

在仓库根目录用 `npm run test:module -- <模块>` 验证当前功能。提交前用 `npm run test:changed -- --dry-run` 查看自动选测范围，具体门禁见[开发指南](../development.md#质量门禁)。

## 通用设置

- [设置页](../../src/features/settings/SettingsPage.vue)组合语言、外观和搜索引擎。[页面接线](../../src/app/pages.ts)通过插槽接入[服务连接](../../src/features/account/ServiceSettings.vue)。
- 运行 `npm run test:module -- settings`，覆盖[主题与窄窗焦点](../../tests/theme.spec.ts)、[服务地址](../../tests/account.spec.ts)、[语言偏好](../../tests/localization.spec.ts)和[首页搜索联动](../../tests/workbench-home.spec.ts)。语言和外观保存在当前客户端，搜索偏好由首页消费。
- 改搜索设置时联测 `home`，改语言选择时联测 `localization`。修改全局主题偏好或色板时，用 `npm run test:workbench` 验证各页面、弹窗和挂到 `body` 的浮层。

## 账号

- [账号状态与操作](../../src/features/account/account.ts)负责会话、资料与在线服务切换。[登录注册](../../src/features/account/AccountDialogs.vue)和[个人资料](../../src/features/account/AccountSettings.vue)使用同一份状态。[Web 与桌面操作契约](../../src/contracts/account-service.ts)和[服务端接口](../../server/README.md#接口约定)随 API 一起维护。
- [会话凭据与活动监听](../../src/features/account/session.ts)用于启动校验和前台操作续期。连续 7 天未操作或登录满 30 天时会话失效。后台同步、自动重连和启动校验均不续期。Windows 的[凭据保护](../../src-tauri/src/account/credential.rs)和同源网页的 HttpOnly Cookie 支持重启后恢复登录，跨域网页和旧版服务使用窗口会话。
- 检查重启恢复、离线启动、过期后重新登录、显式退出和切换服务。区分[本机数据归属](../architecture.md#数据归属与权限)和有效会话；显式退出后不得自动恢复已清除的凭据。
- [账号入口](../../src/app/WorkspaceProfileEntry.vue)在侧栏展开时位于顶部，收起后移到顶栏。未登录打开登录框，已登录进入「设置 → 账号」。[数据同步](../../src/features/project-todos/ProjectSyncSettings.vue)汇总清单、习惯、笔记和书签；[顶栏状态](../../src/app/WorkspaceSyncIndicator.vue)按上下文显示，首页对应书签，笔记页对应笔记，其余使用清单与习惯状态。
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
- 跨页闹钟与组件库试播共用内容面板右上角的浮层，距离可见上缘与右缘均为 14px。网页滚动时提示保留在可见面板内。
- 运行 `npm run test:module -- shell`，覆盖导航、折叠、浮出导航、焦点和模拟窗口。涉及懒加载或恢复提示时用 `npm run test:workbench` 验证生产分块。原生窗口或权限变更按 [Windows 门禁](../development.md#质量门禁)验证。

## Agent

- 进入 [Agent 页面](../../src/features/agent/AgentPage.vue)时，Windows 桌面版自动检查本机引擎。网页版显示桌面要求。自检不配置模型、不发消息。可手动选择本机 `codex.exe`，选择只在本次 Aye 进程内有效。取消保留原结果，恢复自动查找会清除手动选择。
- [组合层](../../src/app/pages.ts)注入[桌面适配器](../../src/desktop/agent-engine.ts)。[契约](../../src/contracts/agent-engine.ts)只提供选择、重新检查和恢复自动查找。[原生命令](../../src-tauri/src/agent.rs)不接收前端路径或命令行。错误码对应[中英文词表](../../src/localization/messages/agent/)。
- [Windows 选择和签名校验](../../src-tauri/src/agent/windows.rs)按 PATH 查找直接安装的程序和 npm Windows x64 原生包，跳过脚本。只运行通过系统签名校验且签名者为 `OpenAI OpCo, LLC` 的本地 `codex.exe`。离线无法验证信任链时不会启动，更新证书或程序后再试。
- [握手](../../src-tauri/src/agent/probe.rs)在独立临时目录中检查版本、启动 App Server、验证初始化响应并关闭标准输入。自检关闭插件和应用功能，限制 Git 协议，并用 Windows Job 将版本检查和握手分别限制在单个进程内。自检时限 10 秒，退出或超时后回收测试进程。系统延迟释放空目录时会在后台重试清理。握手成功仅表示当前协议可用。运行期间不会修改官方客户端的设置。
- `npm run test:module -- agent` 覆盖[页面与模拟桥接](../../tests/agent.spec.ts)、窄窗键盘、焦点和暗色主题。改导航时联测 `shell`。在 Windows 运行 `cargo test --manifest-path src-tauri/Cargo.toml --release --locked agent::` 验证异常情况。安装了签名版 Codex 后用 `cargo test --manifest-path src-tauri/Cargo.toml --release --locked local_codex_handshake -- --ignored --nocapture` 实测。仅在该测试中可用 `AYE_TEST_CODEX_EXE` 指定原生程序的绝对路径。真实界面另查选择、取消、重试、错误文件、中文路径与焦点。

## 本地化

- [运行时](../../src/localization/index.ts)负责语言切换、加载及回退，[功能词表](../../src/localization/messages/)配对维护。新增键、占位符或词表注册后运行 `npm run test:localization`。
- 运行 `npm run test:module -- localization` 验证语言切换、跟随系统、窄窗和焦点恢复。改全局加载、公共词表或格式规则时，用 `npm run test:workbench` 验证生产资源加载和失败回退。浏览器回归不替代真实 WebView 的 CSP 验收。词表归属和错误码见[本地化约定](../development.md#界面本地化)。
