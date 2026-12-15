# 架构与模块接入

## 目录与依赖

从 [main.ts](../src/main.ts) 进入 [App.vue](../src/app/App.vue)，由 [pages.ts](../src/app/pages.ts) 组装导航、功能页面和数据适配器。查具体功能与回归入口见[模块索引](modules/README.md)。

| 路径 | 职责 |
| --- | --- |
| `src/main.ts`、`src/app/` | Web 与 WebView 入口；应用外壳、导航、焦点、快捷键和依赖接线。 |
| `src/features/` | 业务页面、状态和用例；`components/` 仅放组件库示例，不向业务提供数据。 |
| `src/shared/markdown/` | 应用内复用的 Markdown 阅读组件、排版和语法高亮。业务模块可使用它，组件包独立发布。 |
| `src/localization/` | 应用语言偏好、词表与格式化入口；可被组合层、业务和桌面 UI 使用，不依赖任何业务或 `src/ui`。 |
| `src/contracts/` | 客户端与桌面适配器共用的类型、错误类、常量和无副作用的校验规则，如[账号操作](../src/contracts/account-service.ts)和[书签地址校验](../src/contracts/bookmarks.ts)。不访问网络或存储。 |
| `src/desktop/`、`src-tauri/` | 分别封装 WebView 原生调用，以及 Rust 命令、SQLite、窗口权限和打包。 |
| `src/ui/`、`src/lib.ts` | 可独立使用的 Vue 组件、主题、图标、类型与组件包入口。 |
| `server/` | 独立安装和部署的 API；客户端经 `/api/v1/` 访问，不直连 MySQL。 |
| `tests/`、`scripts/`、`.github/workflows/` | 前端与包测试、按改动选测的规则与执行器、CI 调度。 |
| `public/`、`tools/chat-ocr/` | 分别存放随应用分发的静态资源、Windows OCR 工作进程的构建与资源检查工具。 |

### 导入边界

| 导入方 | 允许引用的其他 `src` 层 |
| --- | --- |
| `app` | `desktop`、`features`、`localization`、`shared`、`ui` |
| `features/<id>` | `contracts`、`localization`、`shared`、`ui`；不得直接导入另一个功能目录 |
| `desktop` | `contracts`、`localization`、`ui` |
| `shared` | `localization`、`ui` |
| `contracts`、`localization`、`ui` | 各自只引用本层，不互相依赖 |

[架构测试](../tests/architecture.test.mjs)也检查类型导入、动态导入和再导出。Tauri JS API 仅在 `desktop` 引入，Vue I18n 仅在 `localization` 引入。用 `npm run test:architecture` 单独验证。

### 状态的生命周期

- 页面内的临时状态随页面释放，例如捉鬼识别。跨页服务由组合层创建并注入，例如游戏提醒、定时提醒、项目板和笔记工作区。切换页面不应重复创建监听器或重新打开同一份存储。
- 首页用组合层提供的今日待办与最近笔记，日历和待办共用项目板。跨模块复用数据时传入所需状态和操作，不在展示页复制业务规则或发起第二套同步。
- 新增长时任务时明确谁启动、在哪里停止、切页是否保留、如何丢弃过期结果。切换账号或服务必须重新核对会话，不能把当前本机副本当作在线身份。

## 后端模块化单体

服务以单个 Fastify 进程和 MySQL 库部署。账号、管理、项目待办、书签、习惯和笔记分模块维护，共用连接池与鉴权。新增后端业务在 `server/src/modules/<feature>/` 实现，由 `server/src/app.ts` 注册；不导入前端运行时代码，不跨模块调用内部 SQL 或路由。详见[服务端模块边界](../server/README.md#模块边界)与[部署升级流程](../server/README.md#宝塔部署与升级)。

## 接入新功能

1. 在 `src/features/<id>/` 按实际职责组织页面、状态和规则。只有能独立使用的展示组件才进入 `src/ui`。
2. 在 `src/app/pages.ts` 的 `createWorkspacePages` 登记稳定 ID、名称、图标和内容。导航、首页快捷入口和桌面快捷键据此生成。首页同步加载，重页面用 `loadPage`；子页明确重进时保留还是重置状态。页面选择仅保存在当前会话，不提供深链接或历史栈。
3. 定义输入、输出和错误契约，再由组合层注入适配器。区分空、加载、失败和原生能力不可用，不用演示数据代替正式存储。Agent 的 Windows 引擎、模型服务和本机对话按此方式接入。[模块入口](modules/workbench.md#agent)
4. 新增原生命令时在 Rust 端验证输入，按命令和窗口最小授权。账号 API 变更同时核对[操作契约](../src/contracts/account-service.ts)、[Web 调用](../src/features/account/account.ts)、[桌面桥接](../src/desktop/account-service.ts)、[Rust 映射](../src-tauri/src/account.rs)和[服务端接口](../server/README.md#接口约定)，不增加通用网络或文件代理。
5. 登记功能词表、[模块索引](modules/README.md)和选测映射，按[质量门禁](development.md#质量门禁)验证页面、契约与权限。

## 数据归属与权限

| 数据 | 本机与云端边界 |
| --- | --- |
| 待办清单 | 当前客户端只有一份 IndexedDB 清单，不按账号拆分本机副本。登录后按修订号核对；双方各有不同修改，或本机清单来自其他账号且与当前账号不一致时，在「设置 → 账号 → 数据同步」确认。可导出双方 JSON 快照留档，不支持导入。 |
| 习惯与打卡 | 本机副本按服务地址和账号隔离，离线可记录，联网后合并；未登录的数据需手动确认迁入。删除习惯同时删除打卡，已同步的删除不会被旧副本恢复。周期切换不清除历史。 |
| 书签 | 访客列表与服务、账号各自的缓存和待传改动隔离。登录时将访客书签一次性加入该账号，离线可增删、编辑和排序，联网后补传。浏览器书签文件按网址去重并展开目录。 |
| 笔记 | IndexedDB 分开保存目录、Markdown 正文与草稿；按服务地址和账号确定云端归属。备份、恢复及冲突规则见[笔记文档](notes.md)。 |
| 梦幻助手 | 桌面 SQLite 按业务分库，不随账号上传。备份范围见[梦幻助手维护指南](fantasy-assistant.md#本机数据与备份)。 |
| Agent 模型服务 | Windows 本机 `agent.sqlite3` 按访客或经原生端验证的服务地址和账号 ID 分区。退出或离线启动时显示访客配置。每个服务可绑定多把密钥。DPAPI 将密钥绑定到所有者、服务 ID、凭据 ID 和模型服务地址。发送前检查服务和密钥的启用状态、编辑版本与修订号，原生端读取绑定地址并解密指定凭据。停用或删除默认项后需重新指定。见[模型服务](modules/workbench.md#agent)。 |
| Agent 对话 | Rust 按访客或服务域与账号 ID 隔离本机 `agent.sqlite3` 中的线程引用、配置修订、时间和 DPAPI 保护的标题。原始正文由 Codex 存入每段对话独立的本机 `CODEX_HOME`，按普通本地文件管理。`agent_chat_routes` 按轮记录地址、凭据 ID、模型和推理强度。`agent_chat_receipts` 按所有者、会话和请求关联引擎轮次 ID、配置修订、时间、用量和错误码，跨站分支按轮次 ID 恢复。原服务 ID 与地址匹配时可更换密钥和模型续聊。跨站携带历史时，`agent_chat_branches` 记录原线程、目标线程与请求关系。目标站回复成功后，在同一事务中核对原线程和最近请求、切换当前线程并保存配置。摘要使用独立的新线程。全局默认值用于新会话。`agent_chat_labels` 保存 DPAPI 保护的分组、归档状态与编辑版本，`agent_chat_files` 标记含附件的会话。删除时在事务内清理所属索引，`agent_chat_cleanup` 记录待删除的会话目录，重读时重试。草稿、待发附件、未读和阅读位置仅在当前窗口内保存。不同会话可并发，单段会话的目录读写串行。切页继续接收，切换所有者时清空并释放所有相关会话。重启打开最近可用的对话，用户发送时才恢复原线程。[模块入口](modules/workbench.md#agent) |
| 账号与配置 | 账号资料、注册码、会话、工作台元数据和审计存于服务端。会话连续 7 天未使用或登录满 30 天失效。Windows 使用绑定服务地址的 DPAPI 密文，同源网页使用 HttpOnly Cookie 和配对标识，跨域网页使用内存令牌。切换服务需重新登录。服务地址与本机偏好保存在本机。 |

**退出不等于清空本机。** [账号模块](../src/features/account/account.ts)按服务地址记住最近使用者。习惯和书签在退出、会话过期或离线启动后仍可使用该账号的本机副本，恢复同一账号的有效会话后再同步。不要把这一规则套到共用一份本机清单的待办或使用目录合并的笔记。新数据域先明确归属、离线行为和恢复方式；重试写入保持幂等，冲突未确认前保留两端数据。

主 WebView 只加载本地应用；维护公告在系统浏览器中打开固定的官网地址。账号请求走专用命令，管理员权限由服务端验证。不要把密钥、令牌或用户数据写进源码、前端构建变量或日志。
