# Aye

Aye 是基于 Vue、TypeScript 和 Tauri 的 Windows 桌面工作台。待办清单可在本机使用，登录后与账号同步。服务不可用时可继续在本机编辑，两端修改冲突时，在登录后可见的「设置 → 账号 → 数据同步」选择保留的版本。「待办清单 → 习惯」可按天、周或月累计次数与分钟数，也能在「今天」打卡、在「未来 7 天」查看周期；登录后同步当前账号的习惯与打卡记录，未登录时保存的习惯可手动迁入。「工作台 → 日历」以月／周视图查看待办计划、节假日和节气，选中日期即可新增待办。梦幻助手数据保存在本机。独立组件包 `zhijian-ui` 的安装与 API 见[设计系统与字体](docs/design-system.md#安装组件包)。

## 快速开始

前端使用 Node.js `20.19+`（20.x）或 `22.12+`；桌面开发另需 Rust MSVC、Visual Studio C++ 构建工具和 WebView2。只开发网页或组件库不需要 Rust。

```powershell
npm ci
npm run dev          # Web 预览；不要求数据库
npm run desktop:dev  # 可选：启动 Windows 原生窗口
```

网页可预览工作台、组件库及账号界面。梦幻账本写入、原生 OCR 和窗口捕获使用桌面应用。账号联调可按 `server/README.md` 启动本地服务，也可在「设置 → 通用 → 服务连接」填写自己的 HTTPS 根地址。

## 仓库文档

| 要做什么 | 从这里开始 |
| --- | --- |
| 查看模块及数据边界、接入新页面 | `docs/architecture.md` |
| 运行检查、构建、桌面验收和发布 | `docs/development.md` |
| 开发组件或调整主题 | [设计系统与字体](docs/design-system.md)；应用内「组件库」有交互示例 |
| 修改梦幻助手、确认账本和备份范围 | `docs/fantasy-assistant.md` |
| 配置 MySQL、初始化管理员、部署服务或改 API | `server/README.md` |
| 了解仓库约定和历史版本 | `AGENTS.md`、`CHANGELOG.md` |
