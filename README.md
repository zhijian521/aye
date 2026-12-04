# Reagle UI

Rust + Tauri 桌面应用，包含 Vue 3 Dashboard 和可交互组件库。

## Windows 桌面应用

使用 Node.js 20.19+（20.x）或 22.12+，通过 `npm ci` 按锁文件安装依赖。桌面构建使用 Rust 的 Windows MSVC 工具链，运行时使用 Windows WebView2。

```sh
npm ci
npm run desktop:dev
npm run desktop:build
```

- 桌面开发命令使用 `127.0.0.1:1420`。正式版本内置前端资源，启动时无需运行 Vite。
- 右上角在内容面板外提供最小化、最大化／还原和关闭按钮，不绘制标题栏底色或分隔线。拖动按钮左侧的顶部留白可移动窗口，双击可最大化或还原。
- 图标栏与工作区各自保留面板底色，两者之间和窗口四周可以透出桌面。视觉透明不等于鼠标点击穿透。
- 点击侧栏四格图标进入组件库，点击房子图标返回仪表盘。左栏可按组件名或中文用途筛选。也可以用 `Ctrl+1` 打开仪表盘，`Ctrl+2` 打开组件库。
- 指标数字使用本地随包分发的 Figtree（SIL OFL 1.1）；其余文字沿用 DM Sans。字体授权随构建放在 `licenses/Figtree-OFL.txt`。
- Windows 打包输出位于 `src-tauri/target/release/`。可以直接运行 `reagle-desktop.exe`，或使用 `bundle/nsis/` 中的安装程序。

## Web 预览和组件构建

```sh
npm ci
npm run dev
npm run build
```

- `/` 展示可交互的 Dashboard。文件夹、搜索结果和报表使用示例数据，新增文件夹只保留在当前会话中；网页刷新或应用重启后会恢复示例数据。
- `/?reference` 按参考图宽高比显示构图。右缘裁切和虚化由该视图负责。建议用 1455 × 2048 视口截图对照。
- `npm run test:package` 验证组件包的严格 TypeScript 导入、运行时导出和样式资源。
- `npm run build` 生成 `dist/` 中的示例站点，以及 `dist-lib/` 中的组件、样式和 TypeScript 声明。可单独运行 `npm run build:lib` 更新组件产物。

## 在其他项目使用

在这里运行 `npm pack` 生成 `.tgz`，然后在使用 Vue 3.5 或更新 3.x 版本的项目中安装该包。

```sh
npm install ./reagle-ui-0.1.2.tgz
```

```vue
<script setup lang="ts">
import { AppShell, MetricCard } from 'reagle-ui'
import 'reagle-ui/style.css'
</script>

<template>
  <AppShell>
    <MetricCard label="Executions" :value="340" change="204%" />
  </AppShell>
</template>
```

单独使用组件时，在公共容器上加 `.reagle-ui`，以加载字体、颜色和焦点样式。可在容器上覆盖 `--rg-surface`、`--rg-main-surface`、`--rg-ink`、`--rg-muted`、`--rg-glow`、`--rg-radius` 等 CSS 变量。`AppShell` 自带该类。

| 组件 | 接入方式 |
| --- | --- |
| `AppShell` | `rail`、`sidebar` 和默认插槽；可选 `header` 插槽横跨侧栏和内容区。用 `sidebarOpen` 控制侧栏可见性；`keepSidebarMounted` 可让收起后的侧栏保留挂载且不可交互，供自定义过渡使用。 |
| `IconRail` | `items` 传入图标和名称，使用 `v-model` 绑定当前项。`brand` 和 `settings` 插槽可自定义。 |
| `ProfileHeader` | 传入 `name`、`email` 和 `avatar`。可用 `menu` 插槽和 `toggle` 事件接入账号菜单，或用 `actions` 插槽追加操作；`compact` 可缩小头像和名称。 |
| `SidebarNav` | 通过 `groups` 接收分组配置，通过 `v-model` 绑定当前项。 |
| `DocumentTree` | 通过 `nodes` 传入递归数据，`v-model` 绑定选中 ID，`v-model:expanded` 绑定展开 ID，`query` 过滤文件夹。 |
| `SearchField` | `v-model` 绑定搜索词，`label` 提供可访问名称，`variant` 选择内凹或描边样式。 |
| `MetricCard` | 传入 `label`、`value`、可选的 `change`，或用 `summary` 插槽补充数据；`--rg-metric-font` 可单独覆盖数字字体。 |
| `Tabs` | 传入 `items`，`v-model` 绑定当前项，默认插槽提供 `active`。支持方向键、Home 和 End。 |
| `CountBadge` | 传入 `count`，包括数字 `0`。 |
| `PageHeading` | 传入 `title` 和可选的 `description`，通过 `as` 选择标题层级，`actions` 插槽可放操作。 |
| `SurfacePanel` | `variant` 支持 `raised`、`glass`、`quiet`，可用 `corners` 显示角标。 |
| `ActionRow` | 传入 `label`，监听原生 `click`。可从 `icon` 插槽加入前置图标。 |
| `EmptyState` | 传入 `title` 和可选的 `description`。支持 `icon` 和 `actions` 插槽。 |
| `LoadingState` | 用 `label` 提供状态文字、`rows` 指定骨架行数。在数据请求期间渲染。 |

可在主题容器中用 `--rg-motion-fast`、`--rg-motion-enter` 和 `--rg-motion-ease` 调整界面切换的节奏。启用系统的减少动态效果设置后，组件使用静态骨架和即时状态切换。

通过 `import { ReagleIcons } from 'reagle-ui'` 引用这组描边图标。例如，向 `IconRail` 的项目传入 `icon: ReagleIcons.HomeIcon`，或向 `SidebarNav` 传入 `icon: ReagleIcons.UpdatesIcon`。
