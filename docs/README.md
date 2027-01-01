# Aye 文档导航

[启动项目](../README.md#快速开始) · [仓库目录](standards/architecture.md#目录与依赖) · [长期开发原则](../AGENTS.md#aye-长期开发原则) · [按页面查模块](modules/README.md) · [按 ID 查代码和测试](modules/catalog.md)

## 功能开发

| 要做的事 | 从哪里开始 |
| --- | --- |
| 改已有页面 | [模块索引](modules/README.md) → 对应功能的维护说明。输入 `npm run module:info -- agent.composer` 可直接查代码、调用方和用例 |
| 排查卡顿或减少重复读写 | [重构验收](standards/development.md#重构验收) · [启动与常驻性能](standards/development.md#启动与常驻性能) · [高频操作复测](standards/development.md#高频操作复测) · [工作区固定样本](standards/local-first.md#固定数据复测) |
| 新增功能 | [新增功能的流程](standards/development.md#新增功能的流程) · [接入新功能](standards/architecture.md#接入新功能) · [数据与同步](standards/local-first.md#新增模块与功能) |
| 新增模块或命令 | [目录与依赖](standards/architecture.md#目录与依赖) · [登记与补测](standards/development.md#功能改动与测试同步) |
| 保存数据、同步或恢复 | [数据归属与权限](standards/architecture.md#数据归属与权限) · [本机优先规范](standards/local-first.md) · [多设备同步](standards/synchronization.md) · [新增模块与功能](standards/local-first.md#新增模块与功能) |
| 改登录、服务端或接口 | [账号与会话](modules/workbench.md#账号) · [服务端接口](../server/README.md#接口约定) · [权限与持久化验证](../server/README.md#开发与验证) |
| 改 Agent | [对话与工作台](modules/agent.md) · [工程开发](modules/agent.md#工程开发) · [自建团队](modules/agent.md#自建团队) · [供应商](modules/agent.md#供应商与凭据) |
| 改梦幻助手 | [页面与验证](modules/fantasy.md#页面与验证) · [工作区与同步](modules/fantasy.md#工作区与同步) · [本机数据与备份](modules/fantasy.md#本机数据与备份) |

## 样式与交互

| 要做的事 | 从哪里开始 |
| --- | --- |
| 调整页面或主题 | [主题规范](standards/theme.md) · [颜色速查](standards/theme.md#颜色速查) · [字体与背景](standards/theme.md#字体与背景) · [新增主题](standards/theme.md#新增与维护主题) |
| 复用或修改组件 | [设计系统](design-system.md) · [组件库与示例](modules/workbench.md#组件库) · [浮层通知](design-system.md#浮层通知) |
| 优化操作体验 | [界面专项审查](standards/review.md#界面专项审查) · [同页切换](standards/development.md#同页切换避免闪动) · [界面本地化](standards/development.md#界面本地化) |
| 找设计稿与离线原型 | [设计参考](design-references/README.md) · [待办归档](design-references/todo-archive/README.md) · [外观主题](design-references/theme/README.md) |

## 验证与发布

- 日常改动按[验证等级](standards/development.md#任务类型与验证等级)选择范围，交付前对照[质量门禁](standards/development.md#质量门禁)和[审查清单](standards/review.md#审查清单)。
- 桌面发布查 [Windows 构建与冒烟](standards/development.md#windows-构建与冒烟)、[OCR 资源](../app/tools/chat-ocr/README.md)、[发布约定](standards/development.md#发布约定)和[变更记录](CHANGELOG.md)。服务端按[独立部署指南](../server/README.md#宝塔部署与升级)升级。
- Agent 另查[引擎与桌面联测](modules/agent-distribution.md#桌面验收构建)、[正式分发验收](modules/agent-distribution.md#发布前待验收)和[Windows Sandbox 验收](modules/agent-distribution.md#windows-sandbox-待验收)。

## 新文档放在哪里

- `modules/` 记录当前功能的业务规则、数据和验收方法。入口与用例维护在[模块注册表](../.dev/scripts/module-catalog.mjs)，运行 `npm run module:catalog:write` 更新自动目录。
- `standards/` 记录跨模块的长期约定，同一规则只维护一份。组件包随附的 [design-system.md](design-system.md) 保留公开路径。服务端与独立工具的操作说明跟随各自代码。
- `design-references/` 按功能保留截图、离线原型和设计取舍，标明与现行实现的差异。
- `plans/` 记录未完成的阶段、依赖、验收证据和阻塞项。全部验收后把有效结论写回模块或规范，更新引用再移除计划。
