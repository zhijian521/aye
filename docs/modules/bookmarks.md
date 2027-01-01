# 首页书签

[工作台工具](../../app/src/features/workbench/bookmark-tools.ts)仅按标题、站点和文件夹分页查询，不返回网址路径、参数或片段。新增书签在审批卡展示完整地址，仅接受无账号密码的 HTTP(S) 地址。保存沿用本机导入去重与后台同步，不自动打开链接。

| 维护入口 | 位置 |
| --- | --- |
| 卡片和操作 | [书签卡片](../../app/src/features/workbench/BookmarkCard.vue)负责交互和表单，与快捷入口共用[首页图标列表](../../app/src/features/workbench/HomeTileList.vue)和[拖动反馈](../../app/src/features/workbench/SortableHomeTile.vue)。[导入解析](../../app/src/features/workbench/bookmark-import.ts)将多层 HTML 文件夹平铺。 |
| 本机与云端 | [书签存储和同步](../../app/src/features/workbench/use-bookmarks.ts)在桌面端使用 SQLite，在网页预览使用 `aye.bookmarks`。按服务和账号同步增量。 |
| 图标 | [站点图标](../../app/src/features/workbench/BookmarkSiteIcon.vue)、[本机图标缓存](../../app/src/features/workbench/bookmark-icons.ts)使用 `aye.bookmark-icons`，缓存按站点读取。 |
| 云端接口 | [书签与图标接口](../../server/README.md#首页书签) |

书签和[工作台偏好](workbench.md)共用工作台同步开关。切页保留同一份状态。暂停、停用或切换空间后，旧请求不得再更新书签、同步状态或图标缓存。即使登录账号未变，恢复同步也要重新核对。云端列表顺序和各项内容（含文件夹路径）均未变化时，跳过本机改写和跨窗通知。

排序按本机最新可见顺序判断，包含待传和待确认的变更。目标位置未变时不写库、不广播、不触发上传。保存成功后直接展示已提交的列表。期间有其他读取或跨窗通知时重新核对，换空间或卸载后丢弃旧结果。在线补传仍在同步锁内重读队列。

## 验收

- Windows 登录后保留访客空间。切换账号不搬运访客书签。[退出登录](../standards/local-first.md#退出登录与空间切换)和离线重启后仍可编辑当前书签，待传操作留在原空间。未登录、未启用书签同步或已暂停时，站点图标只读缓存，缺失时显示书签名称的首字。
- 运行 `npm run test:module -- bookmarks`。查看[首页书签用例](../../.dev/tests/bookmarks.spec.ts)、[跨账号同步](../../.dev/tests/home-sync.spec.ts)与[英文界面用例](../../.dev/tests/localization.spec.ts)中的 `@bookmarks` 标签。
- 导入多级 HTML 后检查去重和跳过提示，书签按图标平铺，悬停或键盘聚焦时显示名称。检查两行和三行布局，超出时在卡片内滚动。检查图标回退和缓存、鼠标及键盘打开、菜单焦点，以及编辑和删除。约 300 ms 长按触发拖动，并保留键盘排序和正常点击。
- 检查跨端同步、账号隔离、断网编辑和重连补传。云端拒绝的新增应保留待确认数据，修改后用最新内容重试。改云端协议、账号权限或图标接口时，加跑[服务端检查](../../server/README.md#开发与验证)。
