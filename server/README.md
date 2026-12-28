# Aye 账号服务

[本地联调](#本地联调) · [客户端配置](#客户端配置自建服务) · [接口约定](#接口约定) · [开发与验证](#开发与验证) · [部署升级](#宝塔部署与升级) · [待办增量升级](#待办增量升级)

独立部署的 Node.js 24 / Fastify / MySQL（InnoDB）模块化单体，提供注册码注册、会话、资料与管理，以及待办清单、习惯、笔记与书签同步。注册时，创建账号、个人工作台元数据与核销注册码在同一事务中完成。数据归属见[架构说明](../docs/standards/architecture.md#数据归属与权限)。

## 模块边界

`src/app.ts` 只组装 Fastify、公共钩子、就绪检查和模块；`src/main.ts` 管启动、清理任务与退出。`src/modules/` 按业务划分：

| 模块 | 职责 |
| --- | --- |
| `account` | 注册、登录、会话、资料及共享的鉴权接口。 |
| `admin` | 管理概览、用户、注册码、工作台元数据、会话与审计。变更和审计在同一事务中完成。 |
| `project-todos` | 待办命令、项目板、版本冲突与幂等。 |
| `bookmarks` | 当前账号的首页书签和增量同步。 |
| `home-shortcuts` | 当前账号的快捷入口、搜索引擎和导航状态。 |
| `agent-providers` | 当前账号的 Agent 供应商配置快照。 |
| `fantasy` | 梦幻助手增量、计时归属、恢复点和变更通知。 |
| `habits` | 目标、打卡和版本化增量。 |
| `notes` | 笔记目录、正文、配额和暂存清理。 |

模块共享连接池、错误类型与账号鉴权，不直接调用其他业务的路由或存储实现。事务仍在同一个 MySQL 库内。新增业务先作为模块接入，不为拆分而增加 Redis 或进程；只有出现需要重启续跑、独立限流或重试的长任务时，再引入持久化作业和独立 Worker。不把内存定时清理当持久队列用。

## 本地联调

以下服务端命令在 `server/` 执行。先运行 `npm ci`；没有 `.env` 时，复制[配置示例](.env.example)并填写专用连库账号。

### 使用现有测试数据库

将 `server/.env` 指向已初始化的测试库（可使用远程测试库）。运行 `npm run build`；若测试库尚有未应用的迁移，先确认目标库与备份，再运行 `npm run migrate`。最后执行 `npm start` 启动。默认通过 `http://127.0.0.1:3100/api/v1/health` 检查就绪状态；修改接口后重新构建并重启。

另开终端从仓库根目录运行 `npm run dev` 或 `npm run desktop:dev`。清空「设置 → 通用 → 服务连接」的自定义地址后，开发客户端通过同源代理访问本地 API。代理优先读取启动环境的 `PORT`，其次是 `server/.env` 的 `PORT`；改端口后重启两边并确认配置一致。用已打包的桌面版联调时，显式填写本机回环地址，如 `http://127.0.0.1:3100`。

本地 DNS 无法正确解析书签图标的域名时，在 `server/.env` 设置 `AYE_BOOKMARK_DNS_OVER_HTTPS=true` 后重启 API。该选项默认关闭，开启后使用 Google DNS over HTTPS 解析图标来源域名，仍然只连接通过校验的公网 IP。

### 首次初始化测试库

在确认目标后运行 `npm run admin:init`。它会构建并显示库名和主机，确认用户名与密码后输入 `YES` 进行迁移并创建管理员。命令隐藏密码输入并保留现有同名账号。创建失败时可在修正问题后重试，已完成的迁移会保留。

远程直连 MySQL 开启 `MYSQL_TLS=true`，生产使用与证书匹配的域名。自签证书优先通过 `MYSQL_CA_FILE` 指定可信 CA；仅有 IP 时可用 SSH 隧道，或同机通过回环访问。临时联调必须保留 TLS；仅 `NODE_ENV=development` 时可使用 `MYSQL_DEV_SKIP_CERT_VERIFY=true`，不关闭全局 TLS 验证。

## 宝塔部署与升级

- **工作目录**：宝塔 Node 项目指向 `server/`，保留锁文件与 `migrations/`。生产 `.env` 单独管理并限制读取权限；服务目录不能作为静态网站根目录。
- **反代**：Nginx 经 HTTPS 将 `/api/v1/` 转到 `http://127.0.0.1:3100`（示例；以服务实际监听的 `PORT` 为准，Node 项目与 Nginx 上游必须一致）；勿公开 Node 端口。如需部署网页，静态根目录指向前端构建产物 `app/dist/`，服务端产物保留在 `server/dist/`。Nginx 用 `proxy_set_header X-Forwarded-For $remote_addr;` 覆盖客户端传入的头，同时设置 `TRUST_LOCAL_PROXY=true` 并重启服务，避免登录限流共享同一个代理 IP。本地直连保持 `false`。
- **启动与升级**：已有库先备份并验证可恢复，再依次执行 `npm ci`、`npm run build`、`npm run migrate`，最后用 `npm start` 启动或在宝塔重启，检查健康状态。迁移账号可按需授予建表权限，运行账号仅授权业务库所需操作。服务启动会验证表结构，并定期批量清理过期会话。
- **发布检查**：在宝塔服务器的 `server/` 工作目录执行 `npm run deploy:check -- https://aye-api.yuwb.dev`。命令分别检查 `127.0.0.1:$PORT/api/v1/health` 和公网入口，失败退出非零。本机就绪但公网返回 502 时，先核对宝塔进程监听端口和 Nginx 上游。省略域名只检查本机。
- **日志**：`AYE_LOG_LEVEL=info` 默认输出结构化请求日志；`X-Request-Id` 可用于查找同一次请求。日志不写令牌、查询参数、请求体或 SQL 错误正文。部署后可通过宝塔进程日志查看状态码、接口、耗时和失败类别。
- **非交互运维**：构建后可分开运行 `npm run migrate` 与 `npm run admin:create -- <用户名>`。`npm run admin:reset -- <用户名>` 可重设已有管理员密码并撤销其会话。两个账号命令都从标准输入读取密码，不从命令参数读取。

迁移按 `migrations/` 中的数字版本顺序执行，成功后记入 `aye_schema_migrations`。每个新 SQL 文件放一条可安全重试的语句，编号在已有迁移后追加。MySQL DDL 会独立提交，需能从语句成功、版本尚未记入的状态重试。

### 008 迁移与回滚

运行 `npm run migrate` 创建习惯修订号表（007）和条目表（008）。习惯同步仅使用 `habits/changes`。升级前备份数据库，核对 `SELECT COUNT(*) FROM aye_habits WHERE JSON_TYPE(habits) = 'ARRAY'` 的结果。若仍有数组快照，先处理这些账号的数据再升级。服务会拒绝读写未转换的快照，返回 `habit_storage_invalid`，避免覆盖。

## 客户端配置自建服务

在「设置 → 通用 → 服务连接」填 HTTPS 根地址（比如 `https://aye.example.com`），不要加 `/api/v1`。点「测试连接」检查服务版本与迁移状态，再点「保存地址」。地址保存在当前客户端，切换后需要重新登录，不会把旧会话令牌发送给新服务，也不迁移数据。仅本机回环 `127.0.0.1` / `[::1]` 允许显式配置 HTTP。请只连接自己信任的服务。

已登录用户可在「设置 → 账号 → 编辑资料」修改显示名称或更换头像。头像在客户端裁切并预览，只有确认保存时才提交转换后的像素，不上传原图。

- 桌面正式版留空时离线；网页和开发桌面留空时请求同源 API（开发时由 Vite 代理）。给克隆仓库的用户预置地址，可在根目录 `.env.local` 写 `VITE_AYE_SERVICE_ORIGIN=https://aye.example.com` 再构建；本机设置可覆盖默认值。这个地址是公开客户端配置，切勿在 `VITE_` 变量中存密码或令牌。
- 桌面的账号请求从受限原生命令发送，只开放给主 WebView，不加载远程页面，不放宽 WebView CSP。网页跨域时，在 API 的 `server/.env` 设置 `AYE_WEB_ORIGINS=https://workbench.example.com`（多个来源用逗号分隔）；同源网页与桌面不需要 CORS 配置。

## 接口约定

[待办清单](#待办清单) · [习惯](#习惯) · [笔记](#笔记文档) · [首页书签](#首页书签) · [Agent 供应商配置](#agent-供应商配置)

API 错误沿用原有 HTTP 状态和 `{ error }` 文案，并附带稳定 `code`（如 `invalid_credentials`、`session_expired`、`rate_limited`）。客户端按 `code` 本地化，不能用 `error` 的文字判断行为。旧服务没有 `code` 时，英文界面按操作及 HTTP 状态显示通用提示；中文保留原有说明。此变更无需数据库迁移，不改变业务冲突响应或重试规则。

JSON 请求失败时返回 `{ "error": "可展示的原因", "code": "错误码" }`。400 表示输入或注册码无效，401 表示登录失败或会话失效，403 表示角色不允许，409 表示状态冲突，429 表示限流。

会话连续 7 天未使用即失效，单次登录最长 30 天。服务端以 UTC 计算，到达任一截止时间后均需重新登录。复用 `aye_sessions.created_at` 和 `expires_at`，升级后已有会话沿用原截止时间，仍有效时可按新规则续期。

- 已认证请求携带 `X-Aye-Activity: active` 时，服务端把截止时间更新到「本次操作后 7 天」和「登录后 30 天」中较早的时间。工作台在可见窗口内响应点击、按键或滚轮，每分钟至多发送一次主动 `GET me`。重启校验、重连及定时同步均省略该标记。
- Windows 桌面通过原生桥接使用 `Authorization: Bearer <token>`，由 DPAPI 按当前 Windows 用户和服务地址保护凭据。跨域网页的 Bearer 令牌保存在窗口内存中。
- 同源网页登录发送 `X-Aye-Session: cookie`。服务端校验 `Sec-Fetch-Site: same-origin` 后写入 `__Host-aye-session`（Secure、HttpOnly、SameSite=Strict、Path=/，最长 30 天）。后续请求须同时携带此 Cookie、同源请求元数据和 `Authorization: Aye <browserSession>`。反向代理需透传这些请求头和 `Set-Cookie`。旧标签页的会话标识不能与新账号的 Cookie 配对。
- 客户端重启后通过 `GET me` 验证凭据，再恢复同步。显式退出或切换地址时清除本机凭据并向原服务请求撤销。已失效的会话返回 401，网络故障可在重连后重试。

| 操作 | 输入 / 输出 |
| --- | --- |
| GET health | 无需登录 → service、apiVersion、status；就绪检查，不返回配置。 |
| POST register | username、password、invite → ok |
| POST login | username、password、device、version → user、rolling=true 及 token 或同源网页的 browserSession |
| GET me / POST logout | 当前会话 → user / ok |
| PATCH me | 当前会话本人；nickname 必填，avatarRgb 可选：96×96 RGB 像素的 Base64，省略保留、null 清除 → user。login / me 返回头像 PNG data URI 或 null。 |
| POST project-todos/changes | 会话内的待办增量同步。先用 `{"inspect":true}` 读取版本、活动数、历史数及预计字节。上传 `send` 包含操作 UUID、本机修订和命令与基线。下载 `pull` 包含 `since`、可选 `through`、`after`、`recent` 和 `phase`。空白设备从 `since=0` 先取 `phase=active`（包含已恢复记录的保护期），再以相同的 `through` 从头取 `phase=history`。每个阶段分别按 `next` 续传，只有两阶段均完成才确认游标。省略 `phase` 时仍按统一变更流读取。每页最多 100 条、正文 230 KiB。 |
| GET project-todos | 当前账号的项目板 → revision、projects，含归档项目及尚在活动清单中的任务。读取时处理到期的待办自动归档。首次读取返回版本 0 和空列表。 |
| POST project-todos | revision、command → status、board。HTTP 200 表示命令已保存，或需要根据返回的最新版本处理冲突。 |
| GET project-todos/archive | 当前账号归档摘要，支持零起始 `page`、`limit`（最多 25）、`search`、`month`（YYYY-MM）和 `projectId`。返回 `page`、`pageSize`、`total`、`items`。 |
| GET project-todos/archive/detail | `archiveId` → `task`。 |
| GET project-todos/archive/stats | 当前账号未恢复的归档记录 → `total`、`months`、`projects`。 |
| POST project-todos/archive | `revision`、`scope`（`olderThanWeek`、`olderThanMonth` 或 `all`）→ `status`、`board`、`archived`。 |
| POST project-todos/archive/restore | `revision`、`archiveId` → `status`、`board`。 |
| GET / POST habits/changes | 当前账号的分页增量；GET 可带 `since`、`through`、`offset`，POST 带 `revision`、`changes`。 |
| GET / POST notes/catalog | 当前账号的笔记目录。GET 返回 `revision`、`entries` 及能力标记 `directoryMetadata: true`。POST 只提交 `revision` 与 `entries`，返回 `status`、`catalog`。 |
| POST notes/recovery/create | 已登录用户提交 `{}`，返回一次生成的随机恢复密钥 `key` 和当前账号专属的密封票据 `ticket`。 |
| POST notes/recovery/open | 提交 `ticket` 和当前账号登录密码 `password`，通过会话、账号和密码验证后返回 `key`。 |
| GET / POST notes/body | GET 用 `?hash=` 查询正文，返回 `markdown`。POST 传 `hash`、`markdown` 暂存正文，返回 `status: "saved"`。 |
| GET / POST agent/providers | 读取和保存当前账号的 [Agent 供应商配置](#agent-供应商配置)。 |
| GET / POST bookmarks | 返回当前账号的 `bookmarks`。POST 提交 `changes`，保存后返回最新列表。 |
| GET / POST home-shortcuts | 按账号读取或保存工作台偏好。升级时运行迁移至 [021_workbench_preferences.sql](migrations/021_workbench_preferences.sql)。 |
| GET bookmark-icon?host=example.com | 无需登录。依次尝试站点声明的图标、Web App Manifest、常见 favicon 路径和公共图标源；支持有限次 HTTPS 重定向及 IPv4/IPv6 地址回退。仅接受 HTTPS、解析到公网地址且通过图片格式和大小校验的资源，返回 `{ icon }` 图片 data URL 或 `null`。 |
| GET admin/overview | 用户数、最近 30 天趋势、注册码状态与 72 小时到期提醒、有效会话与所属账号数、版本分布、最近 5 条非登录事件、服务统计、权限和公告。 |
| GET admin/{users,invites,batches,workspaces,sessions,audit} | `page` 从 1 开始，`search` 可选。返回 `items`、`more`、`total`、`pageSize`（20）与 `filtersApplied`。用户、注册码、批次和会话列表另含 `permissions`。 |
| GET admin/users 的额外筛选 | `status` 可选 `enabled`、`disabled` 或 `today`（今天成功登录），`batch` 精确指定注册批次，`from`、`to` 按注册日期筛选。 |
| GET admin/invites 的额外筛选 | `status` 可选 `available`、`used`、`revoked`、`expired`、`expiring`（72 小时内到期的可用码）。`batch` 精确指定批次。批次列表按名称汇总发放、已用和可用数量。 |
| GET admin/sessions 的额外筛选 | 默认按用户名模糊查找，带 `match=exact` 时按完整用户名匹配。只返回有效会话，含设备、版本、创建及到期时间和专用操作标识。 |
| GET admin/audit 的额外筛选 | 可选 `action`：`auth.login`、`invite.create`、`invite.redeem`、`invite.revoke`、`user.edit`、`user.enable`、`user.disable`、`user.revoke`、`user.revokeSession`。省略时查看全部类型。`search` 按操作者用户名匹配，`from`、`to` 按操作日期筛选。响应另含 `appliedAction`，为实际应用的类型或 `null`。 |
| POST admin/invites | batch、count (1–50)、days (1–90) → codes；仅本次响应含完整码 |
| POST admin/revoke-invite | id → ok；只允许撤销尚有效且未使用的码 |
| POST admin/update-user | id、action；edit 另传 nickname、note。enable / disable / revoke 分别恢复、停用、撤销全部会话 |
| POST admin/revoke-session | `id`（会话列表的操作标识）、`userId`（该行的 `user_id`）→ ok。只允许撤销普通用户的有效会话，已失效返回 409。 |

### 管理中心

列表汇总保留 MySQL 5.7 兼容查询。升级服务后即可使用，无新增迁移。日期筛选使用数据库日历的 `YYYY-MM-DD`，含首尾两天。趋势按天统计新增账号和成功登录的不同账号数。有效会话受空闲期和最长周期限制，不能据此推断实时在线人数。版本分布按有效会话数取前十。

`activity` 仅统计当前进程启动后完成的 HTTP 请求，重启清零。服务错误统计 5xx，登录失败及同步错误统计 4xx 和 5xx。同步统计包含各模块的读取与写入。最近十次异常仅保留时间、类别和状态码，不采集请求正文、令牌或个人内容。

以下设置修改后重启账号服务生效。

- `AYE_ANNOUNCEMENT` 是最多 500 字的纯文本公告。非空时，登录与 GET me 响应包含 `announcement`，客户端登录或恢复会话后展示 30 秒，允许提前关闭。
- `AYE_ADMIN_WRITES` 是管理员 UUID 到写权限列表的 JSON 映射。未配置、空字符串或 `{}` 时所有管理员沿用完整写权限。配置非空映射后，未列出或列表为空的管理员只读。示例 `AYE_ADMIN_WRITES='{"00000000-0000-4000-8000-000000000001":["invites"]}'` 仅给指定管理员发放和撤销注册码的权限。请换成实际管理员 ID。
- `users` 可编辑、停用和恢复普通用户，停用时清除其会话。`sessions` 可单次或全部撤销普通用户会话。所有操作仍需管理员身份，写入在事务内复核权限，配置无法将普通用户提升为管理员。管理员账号仅限服务器维护。

操作日志沿用现有审计表，不需要数据库迁移。部署新版后开始记录成功登录和注册码使用，不补写历史事件，也不记录失败登录、密码、会话令牌或完整注册码。创建、使用和撤销注册码的目标均为内部 ID。旧版账号服务仍可查看全部类型，但需更新服务才能按类型筛选。

### 待办清单

待办清单需要迁移 `004_project_todos.sql`。版本和项目列表按账号存储，管理 API 不提供读取入口。项目含 `id`、`title`、`archived`、`tasks`，任务含 `id`、`title`、`description`、`dueDate`、`completed`。列表顺序即展示顺序。

| command.type | 其他字段 |
| --- | --- |
| board.replace | projects（完整项目列表，包含任务与归档状态） |
| project.create / project.edit | id、title，可选 description、dueDate（YYYY-MM-DD 或 null） |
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

创建待办可直接写入说明和待办日期。`dueDate` 是唯一待办日期。`plan` 只包含 `checklist`（最多 30 项，每项包含唯一 `id`、`title` 和 `completed`）和 `link`（HTTP 或 HTTPS 地址，最多 1000 字符，或 `null`）。编辑时省略 `plan` 会保留原计划，传 `null` 会清除计划。`destinationProjectId` 在同一版本写入中移动任务。保留 ID `00000000-0000-4000-8000-000000000001` 代表收件箱，在首次写入收件箱任务时创建；空收件箱不占用项目快照。项目级命令适用于普通项目。

`board.replace` 在一次事务中替换当前登录账号的清单，必须携带所比较的云端版本，项目 ID 和同一项目内的任务 ID 均不可重复。客户端用此接口后台上传已保存在本机的待办，也用于首次上传本机清单和选择使用本机版本。在线删除、撤销和排序使用对应命令。内容相同的保存会返回当前版本。待办清单 POST 请求上限为 256 KiB。本机清单也按 240 KiB 校验。已有超限的本机清单可以继续编辑，精简后可重试同步。

项目支持项目说明和截止日期。项目说明最多 1500 字符；编辑时省略字段保留原值，空说明或 `dueDate: null` 清除对应字段。这些字段随项目快照保存，不需要数据库迁移。

`task.complete` 可在完成操作中传 `completedOn`（`YYYY-MM-DD`，客户端本地日期）。旧客户端省略该字段时以服务端 UTC 日期记录新的完成操作；重新打开任务会删除日期，重复完成不会覆盖原日期。旧快照中没有日期的已完成任务保持无日期。该字段随任务快照存储，无需迁移。

归档功能需要迁移 013。归档和恢复与项目板版本变化在同一事务中提交。自动归档在已登录账号读取项目板时触发，按 UTC 日期计算三个日历月。旧无日期记录仅匹配 `all`，恢复会保留完成日期并暂停该任务的自动归档三个月。活动清单替换包含未恢复的归档任务时，服务返回 `archived_task_in_board`，客户端保留待处理的本机修改。

### 梦幻助手

追加 [017 增量日志](migrations/017_fantasy_changes.sql)、[018 当前版本](migrations/018_fantasy_records.sql) 和 [019 同步设备](migrations/019_fantasy_devices.sql)。`POST /api/v1/fantasy/changes` 只接受登录会话所属账号。桌面端操作名为 `exchangeFantasy`，后台不发送活动标记。

- `{ pull: { since, through? } }` 以账号内递增序号读取完整操作，第一页固定上界。返回 `{ status: 'ready', through, groups: [{ seq, operation, changes }] }`，每页最多 64 笔，累计约 4 MiB。游标超界返回 `reset`，不得直接清空或覆盖客户端。
- `{ send: { operation, device?, since, changes: [{ kind, id, base, value }] } }` 使用 UUID 操作号、已确认游标和逐记录基线。删除用 null 保留版本。单批最多 10000 条、4 MiB。写事务锁定会话和用户，校验类型、关联、库存、资产及计时。成功返回 `{ status: 'saved', operation, seq }`。原样重传返回原回执，编号复用且内容不同返回 409。基线过期返回 `{ status: 'conflict', latest }`，先拉取再重算。
- `GET /api/v1/fantasy/events?since=N` 复用会话，返回单次 SSE 信号。提交后通知同账号等待者，10 秒后重新鉴权。事件仅含 1（有变化）或 0（到期），不带业务内容。实际拉取仍须鉴权，并保留定时核对。多实例间没有共享进程内通知。
- 设备使用每个空间随机生成的 32 位小写十六进制标识，只用于标注来源。计时归属 `timer` 以角色为键，开始时要求设备与批次一致。结束或接管须在同一事务写入对应的 `session`，复核起点、单价、计费开关与重叠区间。窗口检测结果和设备偏好保留在本机。按整秒核算点卡，计费金额为 `floor((seconds × unitCoins + 300) / 600)`，免计费金额为零。角色当前档案和成长记录中的装备、召唤兽均需提供 `assetId`，同一版本的档案和历史内容必须一致。恢复较早档案时，必须在同一批次移除该角色高于目标版本的成长记录，否则整批拒绝。
- `POST /api/v1/fantasy/timeline`（`timelineFantasy`）接受空对象，返回当前账号的 `{latest,points:[{seq,at}],devices:[{device,seq,at}]}`。时间为毫秒，最多列出最近上传的 32 台设备。恢复点合并最近 10 个历史版本和按日、周、月的末次操作，去重后排除当前版本。恢复复用固定上界的增量接口，确认后按新操作上传，不能改写旧日志。
- 日志与回执共用同一行，当前没有过期清理，禁止独立截断日志。启用前核对反向代理请求体限制和数据库容量。

### 闹钟提醒

部署前追加 [016_reminders.sql](migrations/016_reminders.sql)。`GET /api/v1/reminders` 按当前会话读取 `{ revision, rules }`，首次为空数组、修订号 0。客户端单独开启本模块后才同步。

`POST /api/v1/reminders` 提交同结构的完整规则集，最多 500 条、请求体上限 1 MiB。事务内复核登录、锁定账号记录并比较修订号，成功时修订号加一，返回 `{ revision, rules, conflict: false }`。过期写入返回当前版本与 `conflict: true`，客户端重新读取并合并，禁止直接覆盖。

规则见[校验和路由](src/modules/reminders/routes.ts)。待办和习惯仅传目标类型和 ID 与提醒设置。待办提醒可以带单独的提醒日期，`date` 为空表示跟随待办日期；习惯提醒的 `date` 必须为空。旧版本客户端读取到带日期的待办提醒会校验失败，服务端与客户端需要一同升级。活动提醒、延后、语音、桌宠和本机投递状态均不上传。禁止客户端指定账号。权限、冲突与无效输入见[接口测试](tests/access.test.mjs)。

### 习惯

`GET /api/v1/habits/changes` 不带 `since` 时分页重建；带上一次确认的 `since` 时只返回更新后的条目。响应为 `{ status: "ready", revision, reset, changes, nextOffset }`。`reset: true` 表示从空白快照应用变更，不能对旧快照追加。翻页沿用同一个 `since`，并把第一页的 `revision` 作为 `through`、`nextOffset` 作为 `offset`。单页最多 200 条；`nextOffset: null` 表示结束。若分页期间修订号变化，返回 `{ status: "conflict" }`，客户端丢弃未完成的读取后重试。

`POST /api/v1/habits/changes` 带客户端比较的云端 `revision` 和 1–256 条 `changes`。条目为 `{ type: "goal", habitId, value }` 或 `{ type: "record", habitId, recordId, value }`，其中 `value: null` 表示删除，目标删除会同时产生打卡删除。目标值包括 `title`、`period`、`unit`、`target`、`paused`、`position`；打卡值包括 `date`、`amount`。返回 `{ status: "saved" | "conflict", revision }`。每批原子写入；断网或丢回执后先读修订号再合并，不盲重放。保留删除标记，避免长期离线的设备复活已删除的数据。

每个非空目标必须带有 `plan`，标题只存于目标的 `title`。排期包括开始日期、周数（0 为不限）、星期、七个按星期日到周六排列的章节标识、主笔记 ID、可选活动名列表 `activities`（最多 12 项，不重复）、置顶和归档状态。打卡可带活动名快照 `activity` 和独立的多行纯文本 `reflection`（1 至 1000 个 UTF-16 码元，不能仅含空白），历史不随选项变更。活动名为 1 至 20 个 UTF-16 码元，首尾无空白。缺少排期的写入返回 400。部署前备份并按账号处理旧数据，客户端与服务端一同升级。

读写请求样例见[客户端和服务端共用的习惯增量契约](tests/fixtures/habit-delta.json)。

### 笔记文档

账号笔记找回无需新增数据库迁移。上线前在服务端安全生成 32 个随机字节，编码为 64 位十六进制，配置到 `AYE_NOTE_RECOVERY_KEY` 并重启服务。所有实例使用同一值，单独加密备份，禁止放入前端、仓库、日志或请求跟踪。迁移和重启保留原值。丢失或直接更换主密钥后，旧票据无法找回，只能用原笔记密码打开后重新设密。未配置时两个恢复接口返回 503，已有笔记读写不受影响。

客户端只通过安全连接请求密钥。六位笔记密码不发往服务端。每次设密生成独立的恢复密钥，服务端以 AES-256-GCM 和会话账号 ID 封装成票据，票据随笔记密文同步。拥有主密钥和对应密文的人员可以恢复笔记，请严格限制主密钥访问权限。找回时登录密码错误或票据不匹配返回 403。单进程按账号记录最近一分钟的失败，连续三次密码错误后冻结 60 秒并返回 429。每个恢复接口另按来源 IP 每分钟限 12 次，多实例应在网关统一限流。

`005_notes.sql` 创建目录表，`006_note_bodies.sql` 创建正文表。两表都按登录账号隔离，管理接口不提供正文或目录读取。每次写入都在事务中重新检查会话。首次读取目录返回修订号 `0` 和空数组。目录节点可携带同级手动顺序 `rank`（0–239 整数）和收藏标志 `favorite`（布尔值）。沿用原目录 JSON，无需迁移。请先更新服务端，再使用新客户端的收藏与手动排序。

每个目录节点包含 `id`、`parentId`、`kind`、`title`、`updatedAt`、`deletedAt` 和 `hash`。根节点的 `parentId` 为 `null`，文件夹的 `hash` 为 `null`，文档的 `hash` 是 UTF‑8 正文的 64 位小写十六进制 SHA‑256。`updatedAt` 和 `deletedAt` 使用毫秒时间戳，未删除时 `deletedAt` 为 `null`。最多 240 个节点（含回收站）、12 层文件夹和 96 KiB 单篇正文。

客户端先提交缺少的正文，再带读取时的修订号提交目录。正文哈希已存在时可以重复提交。目录内容相同时返回 `status: "saved"` 和现有版本。修订号过期且内容不同时返回 HTTP 200、`status: "conflict"` 和最新目录。HTTP 409 表示有被引用的正文未暂存，或暂存空间已达账号上限。已引用正文保留，未引用正文满一天后可由清理任务移除。每个账号的正文与暂存一并计入 64 MiB 配额。

### 工作台偏好

`GET /api/v1/home-shortcuts` 返回 `{ revision, ids, searchEngine?, sidebarOpen? }`。未设置时 `revision` 为 0 且 `ids` 为 `null`。`POST` 提交当前修订号及完整的偏好。至少设置一项。快捷入口为 `null` 或 1 至 8 个互异的有序 ID，搜索引擎接受 `google`、`bing`、`duckduckgo`，手动导航状态为布尔值。写入事务复核会话并锁定账号。重复提交相同偏好复用当前修订号，过期的不同偏好返回云端值和 `conflict: true`。书签继续使用增量接口。

### 首页书签

升级账号服务前执行 `npm run migrate`。`009_bookmarks.sql` 创建按账号隔离的书签表，`010_bookmark_folders.sql` 增加旧客户端可选目录路径，`011_bookmark_order.sql` 保存账号书签顺序。读取和写入书签都需要 Bearer 会话，归属由服务端从会话确定。

写入每批 1–50 项。新增格式为 `{ type: "add", bookmark: { id, title, url } }`，编辑为 `{ type: "edit", id, title, url }`，删除为 `{ type: "remove", id }`，移动为 `{ type: "move", id, beforeId }`。`beforeId` 为 `null` 时移到末尾。ID 为 UUID，名称最多 160 字符，网址最多 2048 字符，支持无账号信息的 HTTP 或 HTTPS。每个账号最多 1000 条有效书签，响应上限为 4 MiB。不同设备的新增按 ID 合并，已删除的书签不会因旧设备补传而恢复。超过云端容量时返回 409，该批改动不写入。

图标接口只接收域名，向网站通过 HTTPS 请求 `/favicon.ico`、首页声明的图标或 Manifest 图标，限制响应大小并按域名缓存。服务端会跟随有限次 HTTPS 重定向，并在多个公网 IPv4/IPv6 地址之间回退；私网地址以及非图片响应会被过滤。

### Agent 供应商配置

升级时应用 `012_agent_providers.sql`。两个接口使用现有账号会话，服务端从会话确定所有者。

- GET 返回 `{ revision, providers }`，新账号初值为版本 0 和空列表。
- POST 提交同一结构，以当前本机列表替换云端快照。内容相同时返回状态 `saved` 与现有快照。版本不一致时返回状态 `conflict` 和最新 `snapshot`。成功变更后版本递增，响应为 `{ status: 'saved', snapshot }`。
- 每份快照最多 30 个供应商，字段为 `name`、`baseUrl`、`model` 以及可选的 `models`、`contextWindow`、`effort`、`modelSettings`。后者用附加模型 ID 作键，各项可设置 `effort` 与 `contextWindow`。主模型设置仍在供应商级 `effort` 与 `contextWindow` 字段。模型请求由桌面客户端发起。每个供应商必须携带桌面端生成的 `keyBundle`，只接受 `v2.` 格式，使用 6 位数字口令和 Argon2id（64 MiB、3 轮、并行度 1）。版本前缀后为无填充 Base64URL，含随机盐、随机 nonce 和 AES-256-GCM 密文及认证标签，整个字段最多 262144 字符，请求上限 2 MiB。同步口令和明文密钥不进入接口。客户端确认清空后提交当前 `revision` 和 `providers: []`。使用原有 JSON 列，无需新迁移。升级前检查已有快照，未包含密钥包的快照须在用户确认后备份、清空并递增修订号，再由原设备加密上传。凭据 ID、对话和工程数据保留在本机。

## 开发与验证

入口在 `src/main.ts`，各模块路由在 `src/modules/<模块>/routes.ts`。所有管理路由先验证服务端角色；管理变更和审计记录同事务。新增接口同步更新此表、前端调用及角色/错误用例。待办清单的 [命令用例](tests/fixtures/project-todo-commands.json) 同时用于本机写入和服务端接口测试。`npm run check` 运行格式、类型和测试；默认不读取开发 `.env`，不写真实数据库。集成用例仅在 `AYE_TEST_MYSQL=1` 时运行，且只接受 `127.0.0.1` 上的空库 `aye_ci_test`。CI 为该隔离库使用 TLS，以支持 MySQL 默认的账号认证。

Windows 上验证梦幻助手双向同步时，在同一空库测试环境另设 `AYE_TEST_FANTASY_DESKTOP=1`，再运行 `npm --prefix server run check`。需安装项目的 Rust 工具链并完成前端构建。用例在回环地址启动临时服务，创建两个测试会话，调用 [原生集成用例](../app/src-tauri/src/assistant_backup/sync/tests.rs)核对两份临时 SQLite 的首次交换、丢回执重试、增量回传、变更信号、计时交接和恢复点。另输出 20 次改价的本机写入和回环交换耗时。无需启动日常使用的应用。

### 待办增量升级

迁移 014、015 分别追加变更记录、操作回执。可在 `server/` 构建并迁移后运行 `npm run backfill:todos`，按账号加锁，从原项目板与 013 的历史表预先建立变更流。命令只输出核对的账号数量，支持中断后重跑。未预建的账号首次增量请求时自动处理。每次同步核对原项目板修订，升级期间旧进程产生的修改会追加到变更流，保留删除信息和已有游标。后续新旧命令均在同一事务更新原记录及增量。旧接口不能表示的超大清单拒绝修改。不要在已经启用变更流的数据库上运行不写增量的旧服务进程。

每次上传按账号与操作 ID 去重。相同内容重放返回原回执，内容不同返回 409。同字段冲突返回 `conflict` 与当前值，解决后用新 ID 提交。删除以 `value: null` 表示。项目、任务携带绝对顺序，历史携带原快照和恢复时间。下载固定上界，到 `next` 为 null 后再提交游标，收到 `reset` 时保留待传并从零重建。按需模式首次只取最近三个月及恢复保护，已下载的旧历史保留。当前不自动清理回执和变更记录。
