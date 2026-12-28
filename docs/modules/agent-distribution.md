# Agent 运行环境与分发验收

[Agent 维护说明](agent.md#引擎与桥接) · [阶段验收](../plans/agent.md#e-安装与发布) · [固定版本清单](../../app/src-tauri/src/agent/opencode/releases.json) · [版本管理](../../app/src-tauri/src/agent/opencode/manager.rs)

## Windows x64 资源

Aye 安装包不内嵌 OpenCode。Windows x64 统一使用经过核验的 OpenCode 2.6.7 Server。缺少运行环境时，用户在「Agent 设置 → 运行环境」选择下载安装，也可导入对应的官方 tgz。通过校验和自检后可立即使用对话、工作台和工程。旧版安装目录、PATH 和历史版本选择均不参与检测。

- 包内仅提取 `package/bin/opencode.exe`，存入本机数据目录的 `engines/opencode/<version>/opencode.exe`。不运行安装脚本，不解出链接、包内目录或其他资源。每次安装前要求可用字节数至少为压缩包、EXE 加 32 MiB。
- 下载按 2 MiB 分段，最多同时取 4 段，按顺序写入暂存文件。每段核对 HTTP 206、Content-Range 和实际字节数，每段最多尝试 3 次。连接超时 15 秒，读取连续停滞 45 秒超时，整次下载最多 20 分钟。取消后释放临时文件。代理不支持分段响应时可导入同一官方离线包。
- 核验平台包长度、SHA-512、EXE 长度、SHA-256、Windows 信任链、签名者 `Anomaly Innovations, Inc https://anoma.ly/` 和 Server 回环会话自检。运行中的会话持有引擎租约，安装不会覆盖正在使用的程序。引擎安装不会改动程序之外的项目、凭据、会话或工作台数据。
- 技能、插件、LSP、模型目录和自动升级不会随引擎下载。自检和一般聊天不需要 npm、Node.js 或编译器。完全访问使用用户本机的开发工具。受限模式的可选 Node 测试使用系统 Windows Sandbox 与本机已签名 Node.js，缺任一依赖均不改在宿主执行。
### 2.6.7 Server

- 官方平台包 [@opencode/cli-windows-x64@2.6.7](https://registry.npmjs.org/@opencode/cli-windows-x64/-/cli-windows-x64-2.6.7.tgz) 为 131326699 字节，解包后程序为 273401224 字节。包 SHA-512 为 `19cc94ee3fb843c4965f7ba79beff5e5b864a767bcdb33020b3bdd1a61b9ccacdef0ea2a141e140ee12502d403c0b5443decd14ce775913b30e641b393242c16`，程序 SHA-256 为 `0cdf1fac4df2697fee155a193063796b4c5fa95ab52afa68599c948c88f3482e`。
- 安装前预留至少 440 MB。自检仅验证回环认证与临时会话，不发供应商请求。旧对话和工程回执可继续查看。旧工程的私有会话不会打开，续聊时会新建 Server 会话。
- 下方保留 OpenCode 的上游许可声明。若未来随安装器捆绑程序，须逐项核对对应制品及第三方依赖的发布条件。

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

~~~powershell
$env:AYE_OPENCODE_MANIFEST_URL = $manifestUrl
$env:AYE_OPENCODE_MANIFEST_PUBLIC_KEY = $publicKey
$env:AYE_REQUIRE_SIGNED_OPENCODE_MANIFEST = '1'
npm run desktop:build -- --bundles nsis -- --locked
~~~

Windows CI 用一次性密钥生成制品并交给 Rust 验签，同时运行过期、签名篡改、固定包不符、离线缓存、撤下及恢复用例。Windows CI 还会单独检查常规构建，防止测试专用编译条件掩盖发布问题。NSIS 在准备好 [OCR 资源](../../app/tools/chat-ocr/README.md)的 Windows 发布环境构建。CI 不需要发布私钥，不上传清单，也不发布安装器。线上演练需包括首次安装时清单不可用、已安装版本仍可启动、清单恢复后重新下载，以及撤下只限制在线下载。

## 验收流程

1. 核对 [Windows 构建与冒烟](../standards/development.md#windows-构建与冒烟)。记录 NSIS 文件长度与 SHA-256。用空白 Windows x64 测试机快照，确认 PATH 和用户目录没有 Node、OpenCode 和开发工具。安装后首先检查离线启动和非 Agent 模块，再测试进入 Agent、网络中断、取消、重试、导入损坏包、错误平台和可用空间不足。
2. 在线安装后，在独立测试账号配置获准的供应商。用合成输入完成对话、工作台审批与工程任务，重启后验证历史可读、同版本工程续聊和取消后进程退出。确认旧版本单独存在时仍需安装，旧程序和本机数据保持原状。
3. 将官方包保存为 `2.6.7.tgz`，设置 `AYE_ENGINE_PACKAGES` 指向该目录。在 Windows 运行 `cargo test --manifest-path app/src-tauri/Cargo.toml --release --locked isolated_distribution_preflight -- --ignored --test-threads=1`。离线验收使用独立用户目录和含中文、空格的安装路径。联网下载另跑 `download_server_verified_package`。
4. 有 Windows Sandbox 的开发机另用一次性工程运行 `node --test`。在沙箱内核对仅有只读快照、无宿主令牌、项目外哨兵文件不可见、无网络与剪贴板，验证异常退出、取消及临时目录清理。不要用真实密钥或工作区做边界测试。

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

## P1.3 桌面验收构建

`agent.engine` 负责 Windows 桌面验收入口，联测普通对话、工作台和工程。验收构建用独立的应用标识与新建的访客数据，供应商限定为本机回环模拟服务，工程限定为生成的测试目录。界面仍走同一套 Tauri 命令、工具审批和业务存储。脚本从隔离数据目录使用已经下载并签名的程序。

脚本先验证只有旧版本时提示安装。再将经过校验的 2.6.7 程序放入隔离安装目录，验证就绪、对话、工作台审批、受限工程、完全访问工程、重启续聊和取消。脚本不访问日常应用的供应商或项目。

在 Windows 开发机按 [Agent 计划](../plans/agent-bots.md#候选版本和复跑方法)准备签名版 OpenCode 2.6.7，将可执行文件绝对路径放入当前 PowerShell 会话的 `AYE_P0_EXE`，从仓库根目录执行。

```powershell
New-Item -ItemType Directory -Force -Path .dev/output/agent-desktop | Out-Null
npm run desktop:build -- --features agent-desktop-acceptance --no-bundle -- --locked
Copy-Item -LiteralPath app/src-tauri/target/release/aye.exe -Destination .dev/output/agent-desktop/aye-acceptance.exe
node .dev/tests/agent-desktop/run.mjs
```

仅在本机使用该构建。脚本在测试窗口打开期间允许本机 WebView 调试，结束时关闭测试窗口。每次运行生成新的应用标识并打印其数据目录，以便查看结果。发布仍使用无验收 feature 的常规构建命令。
