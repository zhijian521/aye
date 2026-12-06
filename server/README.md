# Aye 账号服务

后台与桌面独立发布。Node 24、Fastify、MySQL/InnoDB。客户端仅访问所选服务的 `/api/v1/`；不直接连接 MySQL，不上传笔记、账本或 Agent 记忆。注册与个人工作台的创建、注册码核销共用一个事务。

## 本地联调

在本目录执行 `npm ci`、`npm run build`。没有 `.env` 时复制 `.env.example` 并填写数据库配置；不要覆盖现有 `.env`。开发直连远程 MySQL 必须使用 TLS；如需临时忽略自签证书验证，仅使用示例中注明的开发开关，不设置全局 Node TLS 开关。正式环境远程直连须用证书匹配的 DNS 域名；如果只提供 IP，使用 SSH 隧道，或将 API 与 MySQL 部署同机，通过回环连接。

在已备份的目标数据库上初始化管理员：在本目录的 PowerShell 或 Bash 运行 `npm run admin:init`（Windows 也可用 `npm.cmd run admin:init`）。命令自动编译，显示目标主机和库名；按提示输入用户名、密码并再次确认密码。输入 `YES` 才会执行建表和新增账号；输入 `NO` 取消，单独回车会重新提示。密码不会回显，不需要写入 `.env`。同名账号不会被覆盖或提升权限。若创建账号失败，已经成功创建的表会保留，修正后可重试。

自动化部署仍可分开执行 `npm run migrate` 和 `admin:create`（通过标准输入传入密码）；`admin:reset` 单独重设已有管理员密码并撤销其会话。之后执行 `npm start`，默认监听 `127.0.0.1:3100`。根项目另开终端执行 `npm run dev`，点击首页头像登录；登录后从头像或「设置 → 账号」编辑显示名称和头像、进入管理中心；开发代理按服务端 `PORT` 转发（未配置时为 3100）。修改端口后重启账号服务和工作台开发服务。运行管理员初始化命令只创建账号，不会启动 API。`/health` 可在服务器本机检查数据库和账号表就绪状态。

升级已有账号服务：在本目录执行 `npm run build`、`npm run migrate` 后重启服务。迁移补建头像表和会话过期索引，不修改已有用户名或密码；启动和健康检查会核对这些前置条件。服务每分钟分批清理过期会话。

## 宝塔部署边界

Node 项目运行目录设为本目录，启动命令 `npm start`。部署源码（包含锁文件和 migrations），安装依赖、构建后启动。生产 `.env` 单独配置与限权，**不要把服务目录设成网站静态根目录**。网页前端部署 `dist` 的内容，仅 `/api/v1/` 反代到 `http://127.0.0.1:3100`，对外用 HTTPS；不要向公网开放 Node 监听端口。宝塔同机反代必须配套启用以下代理设置，避免所有用户共享一个 IP 的登录限额：Nginx 使用 `proxy_set_header X-Forwarded-For $remote_addr;` 覆盖请求头（不要追加客户端传来的值），服务端设置 `TRUST_LOCAL_PROXY=true` 并重启。API 仅信任来自 127.0.0.1 的该代理；直接访问本地 API 联调时保持 `false`。运行账号仅授权业务库，迁移另配建表权限。备份并验证恢复后再接入实际用户。

## 客户端配置自建服务

在「设置 → 通用 → 服务连接」填 HTTPS 根地址（比如 `https://aye.example.com`），不要加 `/api/v1`。点「测试连接」检查服务版本与迁移状态，再点「保存地址」。地址保存在当前客户端，切换后需要重新登录，不会把旧会话令牌发送给新服务，也不迁移数据。仅本机回环 `127.0.0.1` / `[::1]` 允许显式配置 HTTP。请只连接自己信任的服务。

- 桌面正式版留空时离线；开发桌面和网页留空时沿用同源代理。给克隆仓库的用户预置地址，可在根目录 `.env.local` 写 `VITE_AYE_SERVICE_ORIGIN=https://aye.example.com` 再构建；本机设置可覆盖默认值。这个地址是公开客户端配置，切勿在 `VITE_` 变量中存密码或令牌。
- 桌面的账号请求从受限原生命令发送，只开放给主 WebView，不加载远程页面，不放宽 WebView CSP。网页跨域时，在 API 的 `server/.env` 设置 `AYE_WEB_ORIGINS=https://workbench.example.com`（多个来源用逗号分隔）；同源网页与桌面不需要 CORS 配置。

## 接口约定

JSON；失败统一为 `{ "error": "可展示的原因" }`。400 表示输入或注册码无效，401 表示登录失败/会话失效，403 表示角色不允许，409 表示状态冲突，429 表示限流。会话有效期一天；客户端仅在窗口内存持有，退出时主动撤销。

| 操作 | 输入 / 输出 |
| --- | --- |
| GET health | 无需登录 → service、apiVersion、status；就绪检查，不返回配置。 |
| POST register | username、password、invite → ok |
| POST login | username、password、device、version → token、user |
| GET me / POST logout | Bearer 会话 → user / ok |
| PATCH me | 当前会话本人；nickname 必填，avatarRgb 可选：96×96 RGB 像素的 Base64，省略保留、null 清除 → user。login / me 返回头像 PNG data URI 或 null。 |
| GET admin/{users,invites,workspaces,audit} | page 从 1 开始，search 可选 → items、more，每页 25 条 |
| POST admin/invites | batch、count (1–50)、days (1–90) → codes；仅本次响应含完整码 |
| POST admin/revoke-invite | id → ok；只允许撤销尚有效且未使用的码 |
| POST admin/update-user | id、action；edit 另传 nickname、note。enable / disable / revoke 分别恢复、停用、撤销全部会话 |

## 开发与验证

所有管理路由先验证服务端角色；管理变更和审计记录同事务。新增接口同步更新此表、前端调用及角色/错误用例。`npm run check` 运行格式、类型和测试；默认不读取开发 `.env`，不写真实数据库。CI 独立启动空 MySQL 测试库，设置 `AYE_TEST_MYSQL=1` 才执行注册并发、回滚、撤销与审计集成用例。
