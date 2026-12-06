# 项目约定

- `src/app` 是组合层，负责外壳、导航、焦点、快捷键和页面接线。业务状态、页面和用例放到 `src/features/<feature>`，模块不反向依赖 `src/app`。
- `src/ui` 是可单独打包的 Vue 组件库，不依赖工作台功能、Tauri API 或应用级样式。公共接口有变化时，更新组件库示例、类型用例及设计文档。
- `src/desktop` 封装 WebView 端的原生访问，`src-tauri` 持有 Rust、原生配置和权限。新增权限只给明确需要的命令和窗口，不将远程内容接入拥有原生权限的窗口。
- `server/` 独立安装、测试和部署，不导入前端运行时代码。API、客户端操作映射、服务端权限测试与接口文档一同维护；数据库变更追加迁移，不改写已交付的迁移。
- 演示数据只放在对应组件库或对照页中，不要将演示数据放到正式模块、将密钥放到前端或提交生成物。根项目和 `server/` 分别用 `npm ci` 安装；依赖变更同时提交对应锁文件。
- 遵守 `.editorconfig`；命令、props、事件、模块 ID 使用语义清楚且稳定的名称。UI 更改要检查窄窗口、键盘焦点和减少动画设置；界面字体统一使用 400 字重。
- 提交前运行 `npm run check`、`npm run build:frontend` 和 `git diff --check`。桌面边界或打包发生变化时，另运行 `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` 及 `npm run desktop:build -- -- --locked`，并做原生冒烟验证。涉及服务端另跑 `npm --prefix server run check`。详细标准见 `docs/development.md`。
