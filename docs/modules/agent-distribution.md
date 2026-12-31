# Agent 运行环境与分发验收

[Agent 维护说明](agent.md#引擎与桥接) · [桌面联测](#桌面验收构建) · [发布前待验收](#发布前待验收) · [固定版本清单](../../app/src-tauri/src/agent/opencode/releases.json) · [版本管理](../../app/src-tauri/src/agent/opencode/manager.rs)

## Windows x64 资源

Aye 安装包不内嵌 OpenCode。Windows x64 统一使用经过核验的 OpenCode 2.6.7 Server。缺少运行环境时，用户在「Agent 设置 → 运行环境」选择下载安装，也可导入对应的官方 tgz。通过校验和自检后可立即使用对话、工作台和工程。旧版安装目录、PATH 和历史版本选择均不参与检测。

- 包内仅提取 `package/bin/opencode.exe`，存入本机数据目录的 `engines/opencode/<version>/opencode.exe`。不运行安装脚本，不解出链接、包内目录或其他资源。每次安装前要求可用字节数至少为压缩包、EXE 加 32 MiB。
- 下载按 2 MiB 分段，最多同时取 4 段，按顺序写入暂存文件。每段核对 HTTP 206、Content-Range 和实际字节数，每段最多尝试 3 次。连接超时 15 秒，读取连续停滞 45 秒超时，整次下载最多 20 分钟。取消后不发布程序。下载达到 100% 后仍可能在解包、验签或自检，最后一个使用程序的任务释放文件句柄后再清理本次暂存目录。代理不支持分段响应时可导入同一官方离线包。
- 核验平台包长度、SHA-512、EXE 长度、SHA-256、Windows 信任链、签名者 `Anomaly Innovations, Inc https://anoma.ly/` 和 Server 回环会话自检。运行中的会话持有引擎租约，安装不会覆盖正在使用的程序。引擎安装不会改动程序之外的项目、凭据、会话或工作台数据。
- 技能、插件、LSP、模型目录和自动升级不会随引擎下载。自检和一般聊天不需要 npm、Node.js 或编译器。完全访问使用用户本机的开发工具。受限模式的可选 Node 测试使用系统 Windows Sandbox 与本机已签名 Node.js，缺任一依赖均不改在宿主执行。

### 2.6.7 Server

- 官方平台包 [@opencode/cli-windows-x64@2.6.7](https://registry.npmjs.org/@opencode/cli-windows-x64/-/cli-windows-x64-2.6.7.tgz) 为 131326699 字节，解包后程序为 273401224 字节。包 SHA-512 为 `19cc94ee3fb843c4965f7ba79beff5e5b864a767bcdb33020b3bdd1a61b9ccacdef0ea2a141e140ee12502d403c0b5443decd14ce775913b30e641b393242c16`，程序 SHA-256 为 `0cdf1fac4df2697fee155a193063796b4c5fa95ab52afa68599c948c88f3482e`。
- 安装前预留至少 440 MB。自检仅验证回环认证与临时会话，不发供应商请求。旧对话和工程回执可继续查看。旧工程的私有会话不会打开，续聊时会新建 Server 会话。
- 下方保留 OpenCode 的上游许可声明。若未来随安装器捆绑程序，须逐项核对对应制品及第三方依赖的发布条件。

### 签名程序准备

Windows 专项使用已验证的固定版本。可使用通过 Aye 安装自检的程序，或核对上文的包长度与 SHA-512 后在独立测试目录提取 `package/bin/opencode.exe`。在当前 PowerShell 会话准备绝对路径。下例中 `$enginePath` 指向程序文件，`$packageDirectory` 内应有 `2.6.7.tgz`，仅离线安装专项需要后者。

```powershell
$env:AYE_P0_EXE = (Resolve-Path -LiteralPath $enginePath).Path
Get-FileHash -Algorithm SHA256 -LiteralPath $env:AYE_P0_EXE
Get-AuthenticodeSignature -LiteralPath $env:AYE_P0_EXE | Select-Object Status, SignerCertificate
$env:AYE_ENGINE_PACKAGES = (Resolve-Path -LiteralPath $packageDirectory).Path
```

确认摘要、签名者与上文一致且状态为 `Valid`，再运行[签名引擎专项](agent.md#windows-专项验证)和[桌面验收](#桌面验收构建)。干净系统可能需要先联网建立 Windows 信任链。签名无效时停止，不跳过校验。

## 签名下载清单

正式构建可指定一个固定 HTTPS 清单地址和 Ed25519 公钥。签名清单仅控制在线分发，按 Aye 精确版本和 Windows x64 单独发布。每条记录必须匹配构建已验证的适配协议、包名、长度和摘要。下载仍使用构建内固定的 npm 官方地址。清单不接受外部下载地址，也不会改变 Aye 固定的引擎版本或本机数据。

未配置清单的构建沿用随代码固定的下载目录。已配置的构建先尝试获取清单，响应最多 32 KiB，等待最多 10 秒，不跟随重定向。客户端先验签再读取内容。清单有效期最长 7 天，到了有效期即拒绝。断网或无效响应时可用仍有效的本机清单。有效新清单原子写入本机缓存后生效。已缓存更新的清单时不会接受较早的清单。同一签发秒内容不同会拒绝当次下载。发布替换清单时使用更晚的签发时间。

撤下某个版本只影响新的在线下载。用户可继续使用已安装版本，或者导入与本机固定摘要相符的离线包。已下载但尚未看见撤下信息的客户端仍可在原清单有效期内使用缓存。清单不适合用来远程停用已安装引擎。

### 签名与发布前检查

使用 [分发工具](../../.dev/scripts/opencode-manifest.mjs) 生成独立制品。私钥由发布人员在受控环境保管，使用仓库外的 Ed25519 PEM 文件。工具不覆盖已存在的输出文件，标准输出只有公钥。为当前固定版本授权下载。全部暂停时显式使用 `--withdraw-all`。

~~~powershell
$publicKey = node .dev/scripts/opencode-manifest.mjs sign --key $signingKeyPath --output $manifestPath --valid-hours 168 --version 2.6.7
node .dev/scripts/opencode-manifest.mjs check --manifest $manifestPath --public-key $publicKey --url $manifestUrl
~~~

`check` 在 Windows x64 用同一套 Rust 校验器检查制品，无需传入私钥，也不会请求远程地址。部署前先运行自动验证。待验证通过并获准后，把清单放到该 Aye 版本专用的 HTTPS 地址，直接返回 HTTP 200 并避免 CDN 长时间缓存。用实际地址和公钥构建 NSIS，再按下方流程验收。构建过程只传入公钥和地址。

清单上线后、构建 NSIS 前，用 `check-online` 核对实际返回的清单。预检使用客户端相同的 HTTPS 请求规则和验签器，要求远程签名内容与待发布文件一致。遇到重定向、超时、无效内容或仍在提供旧清单时会失败，不读取本机缓存。

~~~powershell
node .dev/scripts/opencode-manifest.mjs check-online --manifest $manifestPath --public-key $publicKey --url $manifestUrl
~~~

Windows 开发机可用 `node .dev/tests/agent-desktop/manifest-https.mjs` 复跑本机 HTTPS 专项。需要 OpenSSL，可在命令末尾传入其可执行文件路径。临时证书仅在测试客户端内受信任，不写入 Windows 证书存储。专项覆盖正常清单、重定向、错误状态、超大响应和传输中断。

~~~powershell
$env:AYE_OPENCODE_MANIFEST_URL = $manifestUrl
$env:AYE_OPENCODE_MANIFEST_PUBLIC_KEY = $publicKey
$env:AYE_REQUIRE_SIGNED_OPENCODE_MANIFEST = '1'
npm run desktop:build -- --bundles nsis -- --locked
~~~

Windows CI 用一次性密钥生成制品并交给 Rust 验签，同时运行过期、签名篡改、固定包不符、离线缓存、撤下及恢复用例。Windows CI 还会单独检查常规构建，防止测试专用编译条件掩盖发布问题。NSIS 在准备好 [OCR 资源](../../app/tools/chat-ocr/README.md)的 Windows 发布环境构建。CI 不需要发布私钥，不上传清单，也不发布安装器。线上演练需包括首次安装时清单不可用、已安装版本仍可启动、清单恢复后重新下载，以及撤下只限制在线下载。

## 验收流程

### 发布前待验收

**正式签名清单与最终安装器仍待验收（E03、E04、P2.2）。** 准备获准部署的版本专用 HTTPS 地址和公钥。按[签名与发布前检查](#签名与发布前检查)比对线上制品，再用同一地址和公钥构建并签署最终 NSIS。以下检查使用最终签名包，记录 Aye 版本、清单签发时间、系统版本、安装包长度、SHA-256 和各项结果。

- 干净 Windows x64 首装和从旧版升级均要验证。记录 WebView2 的初始状态，缺失时单独验证运行时安装。升级前准备合成历史、凭据和工程，升级后复核保留情况。
- 使用独立测试渠道验证首次获取清单失败、有效缓存、到期、撤下和恢复。客户端收到撤下信息后应拒绝对应在线下载，已安装引擎与匹配的离线包仍可用。恢复后复验在线下载。
- 完成下述安装、异常恢复、真实业务、重启和卸载检查。开发机专项、回环 HTTPS 与隔离安装器只提供预验收证据。

### 安装与异常恢复

1. 核对 [Windows 构建与冒烟](../standards/development.md#windows-构建与冒烟)。记录 NSIS 文件长度与 SHA-256。用空白 Windows x64 测试机快照，确认 PATH 和用户目录没有 Node、OpenCode 和开发工具。安装后首先检查离线启动和非 Agent 模块，再测试进入 Agent、网络中断、取消、重试、导入损坏包、错误平台和可用空间不足。
2. 在线安装后，在独立测试账号配置获准的供应商。用合成输入完成对话、工作台审批与工程任务，重启后验证历史可读、同版本工程续聊和取消后进程退出。确认旧版本单独存在时仍需安装，旧程序和本机数据保持原状。
3. 在开发机按[签名程序准备](#签名程序准备)配置压缩包目录，用含中文和空格的路径及支持 ACL 的本机磁盘运行以下专项。第一项临时拒绝测试引擎目录写入，恢复权限后复测离线安装。第二项联网下载官方平台包。

```powershell
cargo test --manifest-path app/src-tauri/Cargo.toml --release --locked isolated_distribution_preflight -- --ignored --test-threads=1
cargo test --manifest-path app/src-tauri/Cargo.toml --release --locked download_server_verified_package -- --ignored --test-threads=1
```

系统级异常验收使用来宾的测试卷。分别复现安装前空间不足、安装过程中测试卷写满和版本目录无写权限。核对失败提示、临时文件清理、旧程序和本机历史，然后恢复空间或权限并重试。最后经 Windows 的已安装应用列表卸载测试安装，核对工程目录和本机数据仍可访问。开发机上的命令专项与测试包结果分别记录。

### Windows Sandbox 待验收

**受限工程的可选 Node 测试仍需实机验证（C03）。** 在支持并启用 Windows Sandbox、安装了签名 Node.js 的机器上，以一次性工程完成「项目内自动」任务，手动选择「沙箱运行 Node 测试」。准备一个应通过和一个应失败的样例，以来宾控制台的 `node --test` 结果为准。

核对输入快照只读、工程外哨兵和宿主凭据不可见、网络与剪贴板不可用。分别验证异常退出、取消、超时和临时目录清理。只用合成标记。缺少系统沙箱时必须拒绝执行。普通虚拟机安装测试和完全访问宿主重启用例都无法覆盖此项。

### 已验证范围

2026-12-29 在 Windows x64 使用固定签名版与回环模型完成[桌面联测](#桌面验收构建)，包括团队并行、返工、重载、托盘通知和账号切换。开发机另验了临时签名清单、回环 HTTPS、ACL 拒写和在线安装。

Windows 10 x64 隔离安装器未配置正式清单。来宾补齐 WebView2 和系统信任链后，已验证离线导入、安装前空间不足、安装中磁盘耗尽、在线下载中断、下载到 100% 后取消、暂存清理和重试。重试成功后程序摘要匹配，断网仍可自检。系统卸载移除了应用和注册项，保留合成数据、测试工程和引擎。

## 桌面验收构建

`agent.engine` 负责 Windows 桌面验收入口，联测普通对话、工作台和工程。验收构建用独立的应用标识与新建的访客数据，供应商限定为本机回环模拟服务，工程限定为生成的测试目录。界面仍走同一套 Tauri 命令、工具审批和业务存储。脚本从隔离数据目录使用已经下载并签名的程序。

`agent.teams` 在同一脚本中从工程页面发起团队任务，对照受限检查与独立的 Node 样例测试。它还验证拒绝审批、取消、应用重启后旧审批失效及完成汇报可重新打开。复跑需要本机 Git 和仓库规定的 Node 版本。

后台验收在本机模拟模型收到请求后暂缓回复，分别最小化主窗口、切出工程页并关闭主窗口到托盘，再放行回复。核对隐藏期间任务能结束并写入未读记录，随后通过桌面宠物恢复主窗口，从唯一的通知打开原会话，确认读过后清除未读。

恢复验收在审批等待时重启应用，核对旧审批消失，并验证重新核对文件只会开启准备草稿的入口。随后在另一项任务中记录引擎进程 ID，再重载 WebView。等待临时自检结束后，同时核对原进程 ID、隔离安装路径和父进程，只终止该任务的 OpenCode。核对引擎退出被记录为中断、回环模型连接已关闭，且整个过程没有重发请求。

故障验收使用两个回环账号服务和独立测试账号。它在模型请求发出后断开该请求的 TCP 连接，核对任务停止、旧请求未重发和新任务可以发出。切换账号和服务时核对任务、未读结果、旧审批和模型连接的隔离。验收不修改宿主网络设置。

脚本先验证只有旧版本时提示安装。再将经过校验的 2.6.7 程序放入隔离安装目录，验证就绪、对话、工作台审批、受限工程、完全访问工程、重启续聊和取消。团队场景从设置页建队，在工程页核对模型选择、步骤文件范围、两次写入审批、测试失败后的返工与复验。并行场景等待成员请求同时抵达回环服务，验证只读并行及取消，并用 Git for Windows 验证两个开发成员的独立工作树、集成审批和合入后复验。结束后核对临时工作树已清理，原工程的提交和暂存区保持不变。脚本不访问日常应用的供应商或项目。

在 Windows 开发机按[签名程序准备](#签名程序准备)核对 OpenCode 2.6.7，将可执行文件绝对路径放入当前 PowerShell 会话的 `AYE_P0_EXE`，从仓库根目录执行。

```powershell
New-Item -ItemType Directory -Force -Path .dev/output/agent-desktop | Out-Null
npm run desktop:build -- --features agent-desktop-acceptance --no-bundle -- --locked
Copy-Item -LiteralPath app/src-tauri/target/release/aye.exe -Destination .dev/output/agent-desktop/aye-acceptance.exe
node .dev/tests/agent-desktop/run.mjs
```

仅在本机使用该构建。脚本在测试窗口打开期间允许本机 WebView 调试，结束时关闭测试窗口。每次运行生成新的应用标识并打印其数据目录，以便查看结果。发布仍使用无验收 feature 的常规构建命令。

## 升级引擎时的协议验证

变更固定版本时，先核对包名、版本、摘要、签名者与 Server 自检，并同步更新客户端契约、原生清单及[专项脚本](../../.dev/tests/agent-opencode-p0/)的版本约束。准备 Node 24、Windows Python 3.11 或更高版本，将 `AYE_P0_EXE` 指向已验证的程序。以下命令从仓库根目录运行。

```powershell
node .dev/tests/agent-opencode-p0/probe.mjs api
py -3 -u .dev/tests/agent-opencode-p0/job.py
node .dev/tests/agent-opencode-p0/isolation.mjs positive
node .dev/tests/agent-opencode-p0/isolation.mjs default
node .dev/tests/agent-opencode-p0/isolation.mjs direct
node .dev/tests/agent-opencode-p0/native-flow.mjs schemas
node .dev/tests/agent-opencode-p0/native-flow.mjs run
node .dev/tests/agent-opencode-p0/lifecycle.mjs lifecycle
```

核对回环认证、进程树释放、项目配置隔离、实际工具列表、父子会话完成顺序、非零退出码、审批、断线重订阅和取消。原生委派实验只用于判断接口行为。产品中的[团队调度](agent.md#为什么由-aye-调度团队)另做原生与 WebView 联测。

## OpenCode 许可原文

~~~text
MIT License

Copyright (c) 2025 opencode

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
~~~
