# Aye 项目约定

先查[模块索引](docs/modules/README.md)。用 `npm run module:info -- agent.composer` 查页面入口、相关模块和用例。任务分类与 L0～L5 见[验证等级](docs/standards/development.md#任务类型与验证等级)。新增功能按[新增功能的流程](docs/standards/development.md#新增功能的流程)执行：先定归属并更新维护说明，再写代码、登记用例和验证。

## Aye 长期开发原则

1. 按需阅读。先读当前功能的维护说明，再按改动查[专项规范](docs/README.md)。
2. 按功能定位。每个页面和业务能力都要有明确的代码、数据与测试归属。
3. 按实际影响选测。开发时用 `npm run test:module -- <模块 ID>` 快测，只改规则时用 `npm run test:logic -- <模块 ID>`，交付时合并所有改动的范围。
4. 样式调整用宽窄窗截图对照，核对主题、键盘、焦点和必要交互。
5. 新功能、行为变化和修复同批补用例，维护模块归属。
6. 公共能力覆盖实际调用方。涉及数据、权限、接口和原生能力时扩大验证。
7. 临时计划与长期规范分开。计划全部验收后，把结论写回规范，更新引用并移除已完成的计划。保留未完成阶段。
8. 本地优先快速反馈，PR 按影响验证，主分支、标签和手动 CI 保留完整回归。
9. 能删除的复杂度就删除，能复用的能力就复用。
10. 每一次重构都必须有可以证明的收益。
11. 让用户每一次操作更简单，让开发者每一次修改更轻松。按[重构验收](docs/standards/development.md#重构验收)核对。

提交前运行 `npm run format`，源码格式以 [Prettier](.prettierrc.json)输出为准，其余文本文件遵守 [.editorconfig](.editorconfig)。保持命令、props、事件、模块 ID 和存储键稳定。根项目与 `server/` 分别用 `npm ci` 安装，依赖变化一并更新相应锁文件。

## 代码放在哪里

客户端放在 `app/`，从仓库根目录运行 npm 命令。开发脚本、前端与组件包测试、Playwright 配置和提交钩子分别放在 `.dev/{scripts,tests,playwright,hooks}/`。前端测试构建与结果写入 `.dev/output/`。服务端用例随 `server/` 维护。

- `app/src/app` 负责外壳、导航、焦点、快捷键与页面接线。业务页面、状态和用例放在 `app/src/features/<feature>`；不反向依赖外壳 `app/src/app`，不跨功能导入内部实现。由组合层注入依赖，应用内共享能力放在 `app/src/shared`。见[依赖边界](docs/standards/architecture.md#目录与依赖)。
- `app/src/ui` 是独立 Vue 组件包，不依赖业务、应用样式、翻译运行时或 Tauri。公开接口变化同步更新导出、组件示例、消费端类型用例及[设计系统](docs/design-system.md)。演示数据只放在示例或对照页，正式功能不可用时显示真实状态。
- `app/src/contracts` 定义客户端契约；`app/src/desktop` 是 Tauri JS API 唯一入口。`app/src-tauri` 负责 Rust 校验、存储、原生配置和权限。仅授权必要命令和窗口，不让有原生权限的窗口加载远程内容。
- `server/` 独立安装、测试和部署，不导入前端运行时代码。API 变更同步维护客户端操作映射、服务端权限测试和[接口文档](server/README.md#接口约定)。追加迁移，不改写已交付迁移；集成测试只用隔离空库。密钥不进前端，不提交真实配置、用户数据或生成物。

## 界面与数据

- 新增或优化页面、调整组件样式和增改主题时遵循[主题规范](docs/standards/theme.md)。优先复用现有组件、`ZhijianIcons` 和 `--zj-*` 主题变量，界面字重统一为 400。按[本地化约定](docs/standards/development.md#界面本地化)维护功能词表；翻译不参与业务判断。
- 普通浮层通知复用 `MessageHost`。右上角跨页通知按[浮层通知规范](docs/design-system.md#浮层通知)在 30 秒后自动收起，并保留手动关闭。
- [同页切换](docs/standards/development.md#同页切换避免闪动)只更新内容，保持标题栏、工具栏、面板和滚动容器稳定。不要用整页动画或闪烁的占位符掩盖重排。
- 排序和改期优先直接长按内容约 300 ms 拖动，不额外加拖动图标，保留点击和键盘操作。检查 1000 × 640 最小窗、焦点恢复和减少动态效果。涉及导航时加测 1200 × 760 紧凑窗和 1280 × 900 标准窗，按[应用外壳](docs/modules/workbench.md#应用外壳)核对收起与恢复。
- 修改同步前核对[数据归属](docs/standards/architecture.md#数据归属与权限)。本机副本不代表在线授权；切换账号、服务或当前条目后，旧请求不得覆盖新状态。
- 新增或修改工作区同步时遵循[退出登录与空间切换](docs/standards/local-first.md#退出登录与空间切换)。退出登录后保留当前空间的本机读写并停止同步，待传修改只在原服务、原账号验证通过且对应模块开启并未暂停时补传。
- 可离线编辑的数据遵守[本机保存与后台同步](docs/standards/architecture.md#本机保存与后台同步)。本机写入成功后立即更新界面，后台同步失败或需要处理冲突时再提示。

## 交付前

1. 新增入口或依赖时同步维护[模块注册表](.dev/scripts/module-catalog.mjs)、[跨模块规则](.dev/scripts/test-scopes.mjs)与测试。运行 `npm run module:catalog:write` 更新目录。
2. 运行 `git diff --check`、`git diff --cached --check`、`npm run verify -- --dry-run`，确认计划后运行 `npm run verify`（与 `npm run test:changed` 共用执行器，二选一）。按[质量门禁](docs/standards/development.md#质量门禁)补测实际消费者、Windows 构建与原生冒烟或服务端。纯文档另查链接和命令。
3. 按[审查指南](docs/standards/review.md)核对边界、交互和复用，说明已执行和未覆盖的验证。提交、推送、部署与发布分别按请求执行。
