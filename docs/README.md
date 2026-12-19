# Aye 开发导航

[Aye 长期开发原则](../AGENTS.md#aye-长期开发原则) · [模块索引](modules/README.md) · [验证等级](development.md#任务类型与验证等级)

## 先定位再验证

以调整 Agent 模型选择器为例。先查 `npm run module:info -- agent.composer`，按输出打开组件和维护说明。开发期间用 `npm run test:module -- agent.composer` 看局部反馈。交付前用 `npm run verify -- --task ui --module agent.composer --dry-run` 确认范围，再去掉 `--dry-run` 执行。只验证工作区时直接用 `npm run verify`。

| 当前任务 | 优先读 | 额外关注 |
| --- | --- | --- |
| 调整布局、配色或交互 | [主题](theme.md) · [设计系统](design-system.md) | [同页切换](development.md#同页切换避免闪动)、宽窄截图。方案素材见[设计参考](design-references/) |
| 增加入口、修复行为、提取组件 | [所属模块](modules/README.md) · [依赖边界](architecture.md#目录与依赖) | [测试与登记](development.md#功能改动与测试同步)、[审查清单](review.md#审查清单) |
| 增加存储、同步或备份 | [数据归属](architecture.md#数据归属与权限) · [本地优先](local-first.md#新增模块与功能) | 保留退出登录后的本机读写，核对原服务和原账号 |
| 修改服务端、权限或桌面桥接 | [服务端指南](../server/README.md) · [原生验收](development.md#windows-构建与冒烟) | 契约两端、权限拒绝、隔离库、设备实测 |
| 检查发布 | [发布约定](development.md#发布约定) · [变更记录](CHANGELOG.md) | 完整回归、版本、安装和升级 |

## 文档怎么维护

- 稳定决策写入对应规范。模块维护页只保留数据归属、操作约束、关键调用方与验收方法。入口、标签和验证范围由[注册表](../scripts/module-catalog.mjs)生成[查询目录](modules/catalog.md)。
- 多阶段任务可以另建临时计划，记录待办、依赖、验收证明和阻塞项。所有阶段验收后，把仍有效的决定转入长期规范，修正引用，再移除计划。
- [Agent 计划](agent-plan.md)与[梦幻助手计划](fantasy-assistant-plan.md)仍用于跟踪后续阶段。日常维护从 [Agent](modules/agent.md) 或[梦幻助手](modules/fantasy.md)的开发入口开始。
