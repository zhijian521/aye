# 开发与发布

## 常用命令

从仓库根目录执行，通常先 `npm ci`：

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 启动 Web 开发预览 |
| `npm run desktop:dev` | 启动 Tauri 开发窗口及其前端开发服务 |
| `npm run check` | 应用类型检查、组件库构建、消费端类型检查和 Node 测试 |
| `npm run build` | 构建 `dist/`（工作台）和 `dist-lib/`（组件库） |
| `npm run preview` | 预览已经构建的 `dist/` |
| `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` | 检查 Rust 格式 |
| `npm run desktop:build -- -- --locked` | 使用 Rust 锁文件构建 Windows 正式版与 NSIS 安装器 |
| `npm pack --dry-run` | 在组件库构建后，检查 `.tgz` 的分发清单 |

默认 EXE 位于 `src-tauri/target/release/reagle-desktop.exe`，安装器在同目录的 `bundle/nsis/`。如果旧 EXE 正在运行，可以先由用户关闭旧窗口，或给本次构建单独指定 `CARGO_TARGET_DIR`；不要强制结束其它实例。Web、组件库和桌面编译产物均不入库。

## 质量门禁

- 提交前跑 `npm run check`、`npm run build:frontend` 和 `git diff --check`。GitHub CI 在 push / PR 时执行前端及组件包验证和 Rust 格式检查；不发布产物，也不能替代 Windows 原生手测。
- 导航和外壳检查：默认首页、原版首页往返、所有可见入口、进出组件库、搜索有／无结果、焦点与键盘导航、窄窗口（桌面最小 700×600）和减少动态效果。
- 桌面检查：透明留白、拖动／双击窗口顶栏、最小化、最大化、还原、关闭。Web 预览不应出现原生窗口控制。
- 字体检查：确认中文、英文和数字使用主题字体且统一使用 400 字重；用断网的桌面应用验证，检查罕见字回退和两份 OFL 文本是否进包。改动组件包时另跑 `npm pack --dry-run`。

## 发布约定

1. 更新 `CHANGELOG.md`；版本变更时核对 `package.json`、`package-lock.json`、Tauri 配置、`Cargo.toml` 和 `Cargo.lock` 的应用版本。不要为了日常整理做无关依赖升级。
2. 在 Windows x64 环境运行完整构建和冒烟测试，再确认安装及卸载。未验证的 OS 或架构不当作发布目标。
3. 发布时记录版本、对应 Git 提交和安装器 SHA-256 值；若分发组件包，同步记录包名和版本。代码提交、打 tag、发布安装包是不同动作。
