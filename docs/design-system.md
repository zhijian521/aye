# 设计系统与字体

工作台保留灰阶浮雕、黑色图标栏、透明留白和细线窗口图标。业务页面优先组合现有组件；不需要为每个模块复制一套按钮、颜色或交互。

## Vue 组件库

通过「工具 → 组件库」查看可交互示例。运行 `npm run build:lib` 后可用 `npm pack` 生成 `.tgz`，再在 Vue 3.5+ 项目中本地安装。

```vue
<script setup lang="ts">
import { AppShell, MetricCard } from 'zhijian-ui'
import 'zhijian-ui/style.css'
</script>

<template>
  <AppShell>
    <MetricCard label="可用模块" :value="2" />
  </AppShell>
</template>
```

`AppShell` 带 `.zhijian-ui` 主题容器；单用组件时自行在父容器添加 `.zhijian-ui`。容器上可覆盖 `--zj-font`、`--zj-metric-font`、`--zj-surface`、`--zj-main-surface`、`--zj-ink`、`--zj-muted`、`--zj-radius` 和 `--zj-motion-*`。默认遵循系统的减少动态效果设置。

| 能力 | 公共组件 |
| --- | --- |
| 布局 | `AppShell`（`rail` / `sidebar` / `header` / 默认插槽；可控制侧栏挂载） |
| 导航与身份 | `IconRail`、`SidebarNav`、`ProfileHeader`、`Tabs`、`ZhijianIcons` |
| 交互与数据展示 | `SearchField`、`DocumentTree`、`ActionRow`、`MetricCard`、`CountBadge` |
| 结构与状态 | `PageHeading`、`SurfacePanel`、`EmptyState`、`LoadingState` |

`ProfileHeader` 支持 `compact`、`actions` 和描述或邮件；`IconRail` 默认以 `aria-current="page"` 标记当前页；用于一级分区时可传 `currentKind="location"` 标记当前位置，`settingsActive` 也遵循这一设置。`select` 会在每次点选时触发，即使分区已经选中；`v-model` 仍用于绑定当前项。面向开发者的代码示例保留等宽字体，应用文案、按钮、输入和数字统一走圆体栈。正文、标题和强调文字统一使用 400；保留语义标签，但不使用浏览器默认粗体或合成粗体。原版对照页也遵循此规范。

## 离线字体资产

- 英文／数字：Nunito Variable，使用锁定的 `@fontsource-variable/nunito` 正体 WOFF2，项目只使用 400 字重。升级依赖后核对 `src/ui/fonts/fonts.css` 中的子集范围及授权文本。
- 中文：**Zhijian Rounded SC**，由 [Resource Han Rounded v0.990](https://github.com/CyanoHao/Resource-Han-Rounded/releases/tag/v0.990) 的简体字 `RHR-CN-0.990.7z` 派生，仅保留 GB 2312 字符及可用的标点，仅提供常规（400）字重。未覆盖的字回退到 Microsoft YaHei 或系统字体。中文字体文件约 1.16 MB。
- 两套字体均按 SIL OFL 1.1 分发。授权正本在 `public/licenses/`，Vite 随应用与组件包复制；运行时不访问字体 CDN。

仅在维护中文字体资产时需要 Python。先下载并核对原始 `.7z`（SHA-256：`e7005f7b4a7a0b8352d32c4a1358ff47564eb73be7fdb2db00d9f792755e9dc7`），从中解出原始 `ResourceHanRoundedCN-Regular.ttf`，然后运行：

```powershell
python -m pip install fonttools==4.63.0 brotli==1.2.1
python scripts/subset-rounded-font.py <包含原始 Regular 字体的目录>
```

生成物写入 `src/ui/fonts/`，用修改后名称区分上游，保留授权与署名。不要将原始大字体、压缩包或系统商业字体提交入库。
