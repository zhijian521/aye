# 开发与发布

## 常用命令

从仓库根目录执行，通常先 `npm ci`：

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 启动 Web 开发预览 |
| `npm run desktop:dev` | 启动 Tauri 开发窗口及其前端开发服务 |
| `npm run check` | 应用类型检查、依赖边界检查、组件库构建、消费端类型检查和 Node 测试 |
| `npm run test:architecture` | 单独检查前端层级和功能目录的导入方向 |
| `npm run test:workbench` | 构建工作台并用 Playwright 验证生产预览；首次先运行 `npx playwright install --only-shell chromium` |
| `npm run build` | 构建 `dist/`（工作台）和 `dist-lib/`（组件库） |
| `npm run preview` | 预览已经构建的 `dist/` |
| `cargo fetch --locked --manifest-path src-tauri/Cargo.toml` | 提前下载 Cargo 锁文件中的桌面依赖，不构建应用 |
| `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` | 检查 Rust 格式 |
| `cargo test --manifest-path src-tauri/Cargo.toml --release --locked` | Windows 原生账本回归，验证文件重开、按日／月查询、组合写入回滚、原 ID 重试、备份恢复及版本隔离 |
| `npm run desktop:build -- -- --locked` | 使用 Rust 锁文件构建 Windows 正式版与 NSIS 安装器 |
| `npm pack --dry-run` | 在组件库构建后，检查 `.tgz` 的分发清单 |

默认 EXE 位于 `src-tauri/target/release/aye.exe`，安装器在同目录的 `bundle/nsis/`。如果旧 EXE 正在运行，可以先由用户关闭旧窗口，或给本次构建单独指定 `CARGO_TARGET_DIR`；不要强制结束其它实例。Web、组件库和桌面编译产物均不入库。

Aye 沿用内部标识 `com.zhijian.workbench`，与更早的 Reagle 原型是不同的安装标识。不从早期 Reagle 原型或旧梦幻助手迁移工作数据；收益账本只归 Aye 当前标识。已安装 Reagle 原型时可先卸载旧版，以免应用列表出现两个入口。若需重制 Windows 图标，从 `src/app/brand.svg` 用 `npm run tauri -- icon src/app/brand.svg --output <临时目录>` 生成，只同步 `icon.ico` 到 `src-tauri/icons/`。

## 质量门禁

- 提交前跑 `npm run check`、`npm run build:frontend` 和 `git diff --check`。涉及导航或外壳时另跑 `npm run test:workbench`。GitHub CI 在 push / PR 时运行这些前端及组件包验证、Chromium 工作台回归和 Rust 格式检查。Windows CI 另验证原生账本构建与测试。CI 不发布产物，也不能替代 Windows 原生手测。
- 导航和外壳检查：默认首页、一级分区与二级高亮联动、所有可见入口、组件库直达及分类选择、搜索有／无结果、焦点与键盘导航、窄窗口（桌面最小 700×600）和减少动态效果。
- 按需加载检查：用 `npm run build:frontend` 及 `npm run preview` 验证生产产物。打开浏览器的网络面板，在首次访问首页时应看不到 `ComponentGallery` 和 `AgentPage` 的 JS 分块；分别打开对应入口才会请求。
  限速时，用窄窗口和键盘打开组件库，确认加载提示和最终标题都在视口内。模拟请求失败时，应显示明确提示且仍能切回首页。
- 收益账本：在隔离测试配置覆盖 v1–v3 升级保留流水、固定／浮动物品速记和今日明细、角色归属、速记保存后改价不改历史、角色计时与补记、退出应用后恢复、切月份、窄窗口和键盘操作；模拟提交响应丢失后验证同笔重试仍只有一条记录；验证无效备份不覆盖原数据，有效备份恢复角色、单价和流水。不要拿真实账本做测试或提交到仓库。旧只读原型仅在 `npm run dev` 时可用：浏览器打开 `/?prototype=ledger-preview`，再点「梦幻助手」；生产构建不包含该原型。
- 桌面检查：透明留白、拖动／双击窗口顶栏、最小化、最大化、还原、关闭。最大化时直边应贴齐窗口外缘并保留圆角，恢复普通窗口后应还原外圈留白。Web 工作台不应出现可操作的原生窗口控制；组件库里的 AppShell 示例只显示不可交互的窗口控制图标。维护公告从工具箱打开主窗内的弹窗；检查普通窗口、最小尺寸和调整大小时网页是否贴合正文区域、顶部无空行、右上悬浮关闭按钮可点击且不遮挡滚动条。Windows 只裁剪原生子视图上按钮所在的小圆区域，按钮仍由主视图渲染和处理；验证列表、分页、正文、细滚动条、Esc 和焦点还原。主窗 capability 只绑定 `main` WebView，不授权给远程子视图。
- 字体检查：确认中文、英文和数字使用主题字体且统一使用 400 字重；用断网的桌面应用验证，检查罕见字回退和两份 OFL 文本是否进包。改动组件包时另跑 `npm pack --dry-run`。组件包只包含公开组件、类型、样式和所需字体与授权，不能带入工作台的 `public/game` 资源。

## 发布约定

1. 更新 `CHANGELOG.md`；版本变更时核对 `package.json`、`package-lock.json`、Tauri 配置、`Cargo.toml` 和 `Cargo.lock` 的应用版本。不要为了日常整理做无关依赖升级。
2. 在 Windows x64 环境运行完整构建和冒烟测试，再确认安装及卸载。未验证的 OS 或架构不当作发布目标。
3. 发布时记录版本、对应 Git 提交和安装器 SHA-256 值；若分发组件包，同步记录包名和版本。代码提交、打 tag、发布安装包是不同动作。
