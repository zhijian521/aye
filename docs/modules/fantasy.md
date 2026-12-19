# 梦幻助手开发入口

从[模块目录](catalog.md)查具体文件，或运行 `npm run module:info -- fantasy`。整组快测用 `npm run test:module -- fantasy`。本机数据、账本与识别能力以[维护指南](../fantasy-assistant.md)为准。

| 要改的页面 | 快测 ID | 需要一起检查的场景 |
| --- | --- | --- |
| 导航和工具箱 | `fantasy.navigation` | 入口唯一、默认账本、折叠、维护公告。应用级页面接线走生产回归 |
| 总览、流水、点卡、物价 | `fantasy.overview`、`fantasy.earnings`、`fantasy.economy` | 日期边界、签名金额、货币独立、余额与图表一致。共用账本规则跑整个助手 |
| 角色、目标与试算 | `fantasy.characters`、`fantasy.goals`、`fantasy.growth` | [角色数据](fantasy-character-data.md)、缺失字段、目标进度、试算不回写 |
| 闹钟、活动日历 | `fantasy.alarm`、`fantasy.calendar` | 北京时间跨日、唤醒补发、重复提醒、跨页收起和语音。改定时逻辑覆盖备份和识别 |
| 资源图鉴 | `fantasy.resources` | 本机资源缺失、窄窗、键盘焦点 |
| 窗口识别、截图导入 | `fantasy.recognition`、`fantasy.ocr` | [跨页监听](../fantasy-assistant.md#窗口识别与跨页提醒)、过期结果和角色草稿保护 |
| 设置、备份与恢复 | `fantasy.backup` | [本机数据与备份](../fantasy-assistant.md#本机数据与备份)、确认替换、失败回滚、重启读回 |

示例命令 `npm run verify -- --task ui --module fantasy.alarm --dry-run` 合并本地改动。浏览器使用模拟桥接。涉及 SQLite、真实截图、OCR 工作进程或原生权限时按 [Windows 验收](../development.md#windows-构建与冒烟)另测。未完成的阶段见[开发计划](../fantasy-assistant-plan.md)。
