除门派徽记外，角色图标来自本机旧项目 mh-toolbox-rs（96a6ac3）的 public/game/icons。对应原始名录及来源元数据保留在梦幻助手角色模块的 icon-catalog 目录。图标是游戏资源，不是 Aye 组件库的一部分；来源包括《梦幻西游》客户端，不能把本项目授权解释为游戏资源的再分发许可。无名录匹配项显示文字，不用相似图冒充。

角色卡使用 `school/school-<id>.png`，ID 取自 `icon-catalog/schools.json`。21 张圆形徽记取自本机《梦幻西游》客户端的 `res/wzife2.wpk`、`res/wzife3.wpk`，通过本机 MHXY-icons 素材清单与 `res/wzife.idx` 核对，按同包带门派名的标签匹配。保留原始 22、40 或 42 像素 PNG。师门技能仍使用 `school-skill-*.webp`。

提醒助手沿用旧项目 public/game/icons/reminder/reminder-fengyao.webp 及原召唤兽头像。

召唤兽头像、技能只有在文件内容完全相同时才共用图片；保留原条目的 ID、分类和来源。技能默认从 `pet-<categoryId>/` 取图，跨分类共用时以条目的 `iconDir` 为准，`img` 始终指向实际文件名。
