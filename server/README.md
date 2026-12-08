# Aye 账号服务

独立部署的 Node.js 24 / Fastify / MySQL（InnoDB）服务，提供注册码注册、会话、资料、管理、待办清单、习惯与笔记文档同步。注册时，创建账号、个人工作台元数据与核销注册码在同一事务中完成。数据归属见[架构说明](../docs/architecture.md#数据归属与权限)。

## 本地联调

以下服务端命令在 `server/` 执行。先运行 `npm ci`；没有 `.env` 时，复制[配置示例](.env.example)并填写专用连库账号。

### 使用现有测试数据库

将 `server/.env` 指向测试数据库，可以使用远程测试库。运行 `npm run build` 后执行 `npm start`。修改接口后重新构建并重启本地进程即可。服务默认监听 `127.0.0.1:3100`，访问 `/api/v1/health` 检查是否就绪。

另开终端从仓库根目录运行 `npm run dev` 或 `npm run desktop:dev`。清空「设置 → 通用 → 服务连接」的自定义地址后，开发客户端通过同源代理访问本地 API。代理读取 `server/.env` 的 `PORT`，改端口后重启两边。用已打包的桌面版联调时，显式填写本机回环地址，如 `http://127.0.0.1:3100`。

### 首次初始化测试库

在确认目标后运行 `npm run admin:init`。它会构建并显示库名和主机，确认用户名与密码后输入 `YES` 进行迁移并创建管理员。命令隐藏密码输入并保留现有同名账号。创建失败时可在修正问题后重试，已完成的迁移会保留。

远程直连 MySQL 要使用 TLS；生产使用与证书匹配的域名。仅有 IP 时优先使用 SSH 隧道，或同机部署并通过回环访问。自签证书优先配置可信 CA；临时开发跳过证书验证仅用示例中的专用开关，不关闭全局 TLS 验证。

## 宝塔部署与升级

- **运行**：Node 项目工作目录设为 `server/`，保留锁文件与 `migrations/`。安装依赖、构建、迁移后以 `npm start` 启动。生产 `.env` 单独管理并限制读取权限；服务目录不能作为静态网站根目录。
- **反代**：Nginx 经 HTTPS 将 `/api/v1/` 转到 `http://127.0.0.1:3100`（或实际端口）；勿公开 Node 端口。如需部署网页，静态根目录指向仓库根的前端构建产物 `dist/`，不是 `server/dist/`。Nginx 用 `proxy_set_header X-Forwarded-For $remote_addr;` 覆盖客户端传入的头，同时设置 `TRUST_LOCAL_PROXY=true` 并重启服务，避免登录限流共享同一个代理 IP。本地直连保持 `false`。
- **升级**：备份并验证可恢复，再依次执行 `npm ci`、`npm run build`、`npm run migrate`，重启后检查健康状态。迁移账号可按需授予建表权限，运行账号仅授权业务库所需操作。服务启动会验证表结构，并定期批量清理过期会话。
- **非交互运维**：构建后可分开运行 `npm run migrate` 与 `npm run admin:create -- <用户名>`。`npm run admin:reset -- <用户名>` 可重设已有管理员密码并撤销其会话。两个账号命令都从标准输入读取密码，不从命令参数读取。

迁移按 `migrations/` 中的数字版本顺序执行，成功后记入 `aye_schema_migrations`。每个新 SQL 文件放一条可安全重试的语句，编号在已有迁移后追加。MySQL DDL 会独立提交，需能从语句成功、版本尚未记入的状态重试。

## 客户端配置自建服务

在「设置 → 通用 → 服务连接」填 HTTPS 根地址（比如 `https://aye.example.com`），不要加 `/api/v1`。点「测试连接」检查服务版本与迁移状态，再点「保存地址」。地址保存在当前客户端，切换后需要重新登录，不会把旧会话令牌发送给新服务，也不迁移数据。仅本机回环 `127.0.0.1` / `[::1]` 允许显式配置 HTTP。请只连接自己信任的服务。

已登录用户可在「设置 → 账号 → 编辑资料」修改显示名称或更换头像。头像在客户端裁切并预览，只有确认保存时才提交转换后的像素，不上传原图。

- 桌面正式版留空时离线；网页和开发桌面留空时请求同源 API（开发时由 Vite 代理）。给克隆仓库的用户预置地址，可在根目录 `.env.local` 写 `VITE_AYE_SERVICE_ORIGIN=https://aye.example.com` 再构建；本机设置可覆盖默认值。这个地址是公开客户端配置，切勿在 `VITE_` 变量中存密码或令牌。
- 桌面的账号请求从受限原生命令发送，只开放给主 WebView，不加载远程页面，不放宽 WebView CSP。网页跨域时，在 API 的 `server/.env` 设置 `AYE_WEB_ORIGINS=https://workbench.example.com`（多个来源用逗号分隔）；同源网页与桌面不需要 CORS 配置。

## 接口约定

JSON；失败统一为 `{ "error": "可展示的原因" }`。400 表示输入或注册码无效，401 表示登录失败/会话失效，403 表示角色不允许，409 表示状态冲突，429 表示限流。会话有效期一天；客户端仅在窗口内存持有。显式退出会请求撤销，关闭窗口不保证服务端收到撤销请求。

| 操作 | 输入 / 输出 |
| --- | --- |
| GET health | 无需登录 → service、apiVersion、status；就绪检查，不返回配置。 |
| POST register | username、password、invite → ok |
| POST login | username、password、device、version → token、user |
| GET me / POST logout | Bearer 会话 → user / ok |
| PATCH me | 当前会话本人；nickname 必填，avatarRgb 可选：96×96 RGB 像素的 Base64，省略保留、null 清除 → user。login / me 返回头像 PNG data URI 或 null。 |
| GET project-todos | 当前账号的项目板 → revision、projects，含归档项目。首次读取返回版本 0 和空列表。 |
| POST project-todos | revision、command → status、board。HTTP 200 表示命令已保存，或需要根据返回的最新版本处理冲突。 |
| GET / POST habits | 当前账号的习惯目标和打卡；POST 提交 `revision`、`habits`，返回 `status`、`board`。 |
| GET / POST notes/catalog | 当前账号的笔记目录。GET 返回 `revision`、`entries`。POST 提交同样结构，返回 `status`、`catalog`。 |
| GET / POST notes/body | GET 用 `?hash=` 查询正文，返回 `markdown`。POST 传 `hash`、`markdown` 暂存正文，返回 `status: "saved"`。 |
| GET admin/{users,invites,workspaces,audit} | page 从 1 开始，search 可选 → items、more，每页 25 条 |
| GET admin/audit 的额外筛选 | 可选 `action`：`auth.login`、`invite.create`、`invite.redeem`、`invite.revoke`、`user.edit`、`user.enable`、`user.disable`、`user.revoke`；不传则查看全部，`search` 按操作者用户名匹配。响应另含 `appliedAction`，为实际应用的类型或 `null`。 |
| POST admin/invites | batch、count (1–50)、days (1–90) → codes；仅本次响应含完整码 |
| POST admin/revoke-invite | id → ok；只允许撤销尚有效且未使用的码 |
| POST admin/update-user | id、action；edit 另传 nickname、note。enable / disable / revoke 分别恢复、停用、撤销全部会话 |

操作日志沿用现有审计表，不需要数据库迁移。部署新版后开始记录成功登录和注册码使用，不补写历史事件，也不记录失败登录、密码、会话令牌或完整注册码。创建、使用和撤销注册码的目标均为内部 ID。旧版账号服务仍可查看全部类型，但需更新服务才能按类型筛选。

### 待办清单

待办清单需要迁移 `004_project_todos.sql`。版本和项目列表按账号存储，管理 API 不提供读取入口。项目含 `id`、`title`、`archived`、`tasks`，任务含 `id`、`title`、`description`、`dueDate`、`completed`。列表顺序即展示顺序。

| command.type | 其他字段 |
| --- | --- |
| board.replace | projects（完整项目列表，包含任务与归档状态） |
| project.create / project.edit | id、title，可选 description、dueDate（YYYY-MM-DD 或 null） |
| project.rename | id、title（仅改名，兼容旧客户端） |
| project.reorder | id、index（未归档项目中的目标位置，从 0 开始，收件箱除外） |
| project.delete | id（永久删除项目及其中的所有任务，收件箱除外） |
| project.archive | id、archived（false 恢复项目） |
| task.create | projectId、id、title，可选 description、dueDate、plan |
| task.edit | projectId、id、title、description、dueDate（YYYY-MM-DD 或 null），可选 plan 和 destinationProjectId |
| task.complete | projectId、id、completed（false 恢复任务） |
| task.reorder | projectId、id、index（同一项目、同完成状态内的目标位置，从 0 开始） |
| task.move | projectId、id、offset（在同完成状态内上移或下移一位） |
| task.delete | projectId、id；删除指定任务，删除收件箱最后一项后清除空容器 |
| task.restore | projectId、id、task（原任务快照，ID 相同）、index（从 0 开始，超出末尾则追加）；已有同 ID 时不覆盖 |

ID 使用 UUID。标题去除首尾空白，最多 80 字符，保留任务标题中的换行；任务说明最多 1500 字符。归档项目及其中的任务可以查看，恢复项目后可编辑。

- **HTTP 200**：保存成功及内容未变均返回 `status: "saved"` 和项目板。修订号不匹配时返回 `status: "conflict"` 和最新项目板，客户端保留草稿供用户核对。
- **HTTP 409**：业务规则拒绝写入，例如项目已归档、清单超出 240 KiB，或在当前修订号下提交了内容不同的同 ID 创建命令。响应使用 `{ "error": "原因" }`。

重试创建须使用原 ID 和相同创建字段。已保存的相同创建命令即使携带旧修订号，也返回当前项目板和 `status: "saved"`。客户端在创建回执丢失时先重新读取，只有下一修订号和预期清单完全一致时才按成功处理。

支持在创建时直接写入说明和截止日的项目板声明 `supportsTaskCreateDetails: true`；旧服务仍接受带版本校验的完整快照。支持任务计划的响应在项目板中声明 `supportsPlanning: true`。`plan` 包含 `date`（计划处理日，格式同 `dueDate`）、`checklist`（最多 30 项，每项包含唯一 `id`、`title` 和 `completed`）及 `link`（HTTP 或 HTTPS 地址，最多 1000 字符，或 `null`）。编辑时省略 `plan` 会保留原计划，传 `null` 会清除计划。`destinationProjectId` 在同一版本写入中移动任务。保留 ID `00000000-0000-4000-8000-000000000001` 代表收件箱，在首次写入收件箱任务时创建；空收件箱不占用项目快照。项目级命令适用于普通项目。支持任务删除和撤销的项目板声明 `supportsTaskRemoval: true`，沿用原有数据库结构，无需新迁移。

`board.replace` 在一次事务中替换当前登录账号的清单，必须携带所比较的云端版本，项目 ID 和同一项目内的任务 ID 均不可重复。客户端在首次上传本机清单、选择使用本机版本，或旧版服务不支持相关录入、删除、撤销或排序命令时，用此接口完成原子写入。内容相同的保存会返回当前版本。待办清单 POST 请求上限为 256 KiB。本机清单也按 240 KiB 校验。已有超限的本机清单可以继续编辑，精简后可重试同步。

项目板通过 `supportsProjectRemoval: true` 和 `supportsTaskReordering: true` 分别声明支持项目删除和拖拽排序命令；沿用原有数据库结构。

项目板声明 `supportsProjectDetails: true` 时支持项目说明和截止日期。项目说明最多 1500 字符；编辑时省略字段保留原值，空说明或 `dueDate: null` 清除对应字段。这些字段随项目快照保存，不需要数据库迁移。

项目板声明 `supportsTaskCompletionDate: true` 时，`task.complete` 可在完成操作中传 `completedOn`（`YYYY-MM-DD`，客户端本地日期）。旧客户端省略该字段时以服务端 UTC 日期记录新的完成操作；重新打开任务会删除日期，重复完成不会覆盖原日期。旧快照中没有日期的已完成任务保持无日期。该字段随任务快照存储，无需迁移。

### 习惯

部署时先执行 `npm run migrate` 应用 `007_habits.sql`。`GET /api/v1/habits` 对没有数据的账号返回修订号 `0` 和空列表。`POST` 在事务中按会话锁定当前账号，修订号不一致时返回 `conflict` 和当前快照，不覆盖其他设备写入。习惯快照上限 240 KiB，包含目标、周期、暂停状态和带稳定 ID 的打卡记录。客户端会合并不同设备新增的打卡，且不会自动上传无归属的旧版记录。

### 笔记文档

`005_notes.sql` 创建目录表，`006_note_bodies.sql` 创建正文表。两表都按登录账号隔离，管理接口不提供正文或目录读取。每次写入都在事务中重新检查会话。首次读取目录返回修订号 `0` 和空数组。

每个目录节点包含 `id`、`parentId`、`kind`、`title`、`updatedAt`、`deletedAt` 和 `hash`。根节点的 `parentId` 为 `null`，文件夹的 `hash` 为 `null`，文档的 `hash` 是 UTF‑8 正文的 64 位小写十六进制 SHA‑256。`updatedAt` 和 `deletedAt` 使用毫秒时间戳，未删除时 `deletedAt` 为 `null`。最多 240 个节点（含回收站）、12 层文件夹和 96 KiB 单篇正文。

客户端先提交缺少的正文，再带读取时的修订号提交目录。正文哈希已存在时可以重复提交。目录内容相同时返回 `status: "saved"` 和现有版本。修订号过期且内容不同时返回 HTTP 200、`status: "conflict"` 和最新目录。HTTP 409 表示有被引用的正文未暂存，或暂存空间已达账号上限。已引用正文保留，未引用正文满一天后可由清理任务移除。每个账号的正文与暂存一并计入 64 MiB 配额。

## 开发与验证

入口在 `src/main.ts`，账号路由在 `src/app.ts`，管理路由在 `src/admin.ts`。所有管理路由先验证服务端角色；管理变更和审计记录同事务。新增接口同步更新此表、前端调用及角色/错误用例。待办清单的 [命令用例](tests/fixtures/project-todo-commands.json) 同时用于本机写入和服务端接口测试。`npm run check` 运行格式、类型和测试；默认不读取开发 `.env`，不写真实数据库。集成用例仅在 `AYE_TEST_MYSQL=1` 时运行，且只接受 `127.0.0.1` 上的空库 `aye_ci_test`。CI 为该隔离库使用 TLS，以支持 MySQL 默认的账号认证。
