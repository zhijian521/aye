# Agent 运行环境与分发验收

[Agent 维护说明](agent.md#引擎与桥接) · [阶段验收](../plans/agent.md#e-安装与发布) · [原生清单](../../app/src-tauri/src/agent/opencode.rs) · [版本管理](../../app/src-tauri/src/agent/opencode/manager.rs)

## Windows x64 资源

Aye 安装包不内嵌 OpenCode。首次使用缺少兼容版本时，应用按固定地址下载平台包。用户可在「Agent 设置 → 运行环境 → 管理版本」导入对应的官方 tgz、切换或移除私有版本。在线安装默认 1.19.6，1.19.5 仅供已核验的离线回退。

- 包内仅提取 `package/bin/opencode.exe`，存入本机数据目录的 `engines/opencode/<version>/opencode.exe`。不运行安装脚本，不解出链接、包内目录或其他资源。两版同时保留约 425 MB。每次安装前要求可用字节数至少为压缩包、EXE 加 32 MiB。
- 下载按 2 MiB 分段，最多同时取 4 段，按顺序写入暂存文件。每段核对 HTTP 206、Content-Range 和实际字节数，每段最多尝试 3 次。连接超时 15 秒，读取连续停滞 45 秒超时，整次下载最多 20 分钟。取消后释放临时文件。代理不支持分段响应时可导入同一官方离线包。
- 核验平台包长度、SHA-512、EXE 长度、SHA-256、Windows 信任链、签名者 `Anomaly Innovations, Inc https://anoma.ly/` 以及与该版本匹配的 ACP 握手。更换版本或卸载前确认没有正在使用引擎的会话。私有副本以外的程序、项目、凭据、会话和工作台数据不参与卸载。
- 技能、插件、LSP、模型目录和自动升级不会随引擎下载。自检和一般聊天不需要 npm、Node.js 或编译器。完全访问使用用户本机的开发工具。受限模式的可选 Node 测试使用系统 Windows Sandbox 与本机已签名 Node.js，缺任一依赖均不改在宿主执行。
- 两个版本的 `opencode-ai` 包均含相同 MIT 声明，平台包本身只有程序与平台元数据。下方保留上游声明。它只覆盖相应上游许可，不代替内嵌依赖的第三方清单。以后如需随安装器捆绑任何程序，须先逐项核实发布条件。不要将用户环境中的 Node、开发工具、Windows 系统组件或用户配置打包。

### 1.19.6

- 官方平台包 [opencode-windows-x64@1.19.6](https://registry.npmjs.org/opencode-windows-x64/-/opencode-windows-x64-1.19.6.tgz) 为 79835475 字节，解包后程序为 213026184 字节。
- 包 SHA-512 为 `a82877e213615f8c9a36639f5d95e3c5b6a2e58fc75e04e058a69393fe537c3100b3ed105abf4e16279b254fc9dedbd99c22e4b63b043005c9b28630288da6c6`。
- 程序 SHA-256 为 `9a735720499bfaed8fc62db6f45123aebff929f33af885038068e8068da51cf5`。

### 1.19.5

- 官方平台包 [opencode-windows-x64@1.19.5](https://registry.npmjs.org/opencode-windows-x64/-/opencode-windows-x64-1.19.5.tgz) 为 79636104 字节，解包后程序为 211564424 字节。
- 包 SHA-512 为 `c4255bac0f00fea41301d0482b284ae6dc77fe672ad7cc85f36322f2986bcb43096f6eb7d679e7a7117d9ba1457d60151f27abe2a146aceee16d65deb074351a`。
- 程序 SHA-256 为 `d7b473388cb62555970e400ce54cdfb6d6573608beea6f8fdf382cd1a698a3fa`。

## 验收流程

1. 核对 [Windows 构建与冒烟](../standards/development.md#windows-构建与冒烟)。记录 NSIS 文件长度与 SHA-256。用空白 Windows x64 测试机快照，确认 PATH 和用户目录没有 Node、OpenCode 和开发工具。安装后首先检查离线启动和非 Agent 模块，再测试进入 Agent、网络中断、取消、重试、导入损坏包、错误平台和可用空间不足。
2. 在线安装成功后，在独立测试账号添加获准供应商，使用合成输入完成普通聊天和工作台待办审批，重启核对历史。运行中尝试切换应被拒绝。导入另一批准版本，核对旧记录可读、完全访问新开引擎会话、回退、卸载与重启。确认外部安装、用户数据和凭据不变。测完还原测试机快照。
3. 开发机快速复核可把两份平台包分别命名为 `1.19.5.tgz` 和 `1.19.6.tgz`，在当前 PowerShell 会话将 `$env:AYE_ENGINE_PACKAGES` 指向该目录，运行 `cargo test --manifest-path app/src-tauri/Cargo.toml --release --locked isolated_distribution_preflight -- --ignored --test-threads=1`。子进程清空继承环境和 PATH，使用临时用户目录与含中文、空格的安装路径。此项只验证引擎安装与回退，无法证明整机首次安装和 WebView 行为。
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

`agent.engine` 负责 Windows 桌面验收入口，联测普通对话、工作台和工程。验收构建用独立的应用标识与新建的访客数据，供应商限定为本机回环模拟服务，工程限定为生成的测试目录。界面仍走同一套 Tauri 命令、工具审批和业务存储。候选版不会加入供应商设置或版本安装清单。

候选与 ACP 对照分两次启动，使用同一份验收数据。验收记录区分桌面结果、原生专项与正式安装器结果。验收环境不读取日常应用中的供应商或项目。

在 Windows 开发机上按 [Agent 计划](../plans/agent-bots.md#候选版本和复跑方法)准备签名版 OpenCode 2.6.7 和 1.19.6。分别将其绝对路径放入当前 PowerShell 会话的 `AYE_P0_EXE` 和 `AYE_DESKTOP_ACP_EXE`，然后在仓库根目录执行。

```powershell
New-Item -ItemType Directory -Force -Path .dev/output/agent-desktop | Out-Null
npm run desktop:build -- --features agent-desktop-acceptance --no-bundle -- --locked
Copy-Item -LiteralPath app/src-tauri/target/release/aye.exe -Destination .dev/output/agent-desktop/aye-acceptance.exe
node .dev/tests/agent-desktop/run.mjs
```

仅在本机使用该构建。脚本在测试窗口打开期间允许本机 WebView 调试，结束时关闭测试窗口。每次运行生成新的应用标识并打印其数据目录，以便查看结果。发布仍使用无验收 feature 的常规构建命令。
