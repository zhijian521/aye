# 设计系统与字体

工作台保留灰阶浮雕、黑色图标栏、透明留白和细线窗口图标。业务页面优先组合现有组件；不需要为每个模块复制一套按钮、颜色或交互。

## Vue 组件库

点击最左窄栏的「组件库」，在二级侧栏按类别查看可交互示例。运行 `npm run build:lib` 后可用 `npm pack` 生成 `.tgz`，再在 Vue 3.5+ 项目中本地安装。

```vue
<script setup lang="ts">
import { ref } from 'vue'
import { AppShell, MetricCard, SidebarToggle } from 'zhijian-ui'
import 'zhijian-ui/style.css'

const sidebarOpen = ref(true)
</script>

<template>
  <AppShell header-placement="content" :sidebar-open="sidebarOpen" keep-sidebar-mounted>
    <template #header>
      <SidebarToggle :expanded="sidebarOpen" expand-label="展开侧栏" collapse-label="收起侧栏"
        @toggle="sidebarOpen = !sidebarOpen" />
    </template>
    <template #sidebar><nav aria-label="二级导航">工作台</nav></template>
    <MetricCard label="可用模块" :value="2" />
  </AppShell>
</template>
```

`AppShell` 带 `.zhijian-ui` 主题容器；单用组件时自行在父容器添加 `.zhijian-ui`。容器上可覆盖 `--zj-font`、`--zj-metric-font`、`--zj-surface`、`--zj-main-surface`、`--zj-ink`、`--zj-muted`、`--zj-radius` 和 `--zj-motion-*`。默认遵循系统的减少动态效果设置。

`SurfacePanel` 的静态面板（`variant="quiet"`）可通过作用域内的 `--zj-panel-quiet-background` 统一设置背景，例如在模块根容器设置 `--zj-panel-quiet-background: var(--zj-surface)`；无需逐个卡片指定颜色。

| 能力 | 公共组件 |
| --- | --- |
| 基础控件 | `Button`、`Switch`、`SelectField`、`TextField`、`Checkbox` |
| 布局 | `AppShell`（`rail` / `sidebar` / `header` / 默认插槽；可控制侧栏挂载） |
| 导航与身份 | `IconRail`、`RailFlyout`、`SidebarNav`、`SidebarToggle`、`ProfileHeader`、`Tabs`、`ZhijianIcons` |
| 交互与数据展示 | `SearchField`、`DocumentTree`、`ActionRow`、`MetricCard`、`CountBadge` |
| 结构与状态 | `PageHeading`、`SurfacePanel`、`ShortcutCard`、`EmptyState`、`LoadingState` |

`AppShell` 的 `headerPlacement` 默认是 `full`，顶栏保持跨列；桌面工作台和组件库预览使用 `content`，二级侧栏占满左列，顶栏和内容面板共用 `--zj-shell-content-inset`。`--zj-shell-height` 设置外壳最小高度；未设置时，窄视口按内容高度布局。可用 `--zj-sidebar-width` 调整侧栏宽度、`--zj-shell-toolbar-gap` 调整工具条到面板的间距。配合 `keepSidebarMounted` 可在保留菜单和搜索状态的同时实现收合过渡；收起的侧栏不可聚焦。`SidebarToggle` 通过 `expanded` 表达状态并发出 `toggle`，允许用 `expandLabel` 和 `collapseLabel` 本地化操作名称，不依赖 Tauri。真实的窗口控制由桌面应用通过顶栏插槽接入。应用在切换分区并完成渲染后，可通过 `AppShell` 的模板 ref 调用 `scrollSidebarToTop()`，无须查询组件内部类名；未挂载侧栏时该方法不会执行滚动。

`Tabs` 默认让选中面板进入 Tab 顺序，纯文本内容也能通过键盘到达。如果面板开头已经有键盘可达的控件，可传 `:focus-panel="false"` 直接让 Tab 到达该控件。

`ProfileHeader` 支持 `compact`、`actions` 和描述或邮件；`IconRail` 默认以 `aria-current="page"` 标记当前页；用于一级分区时可传 `currentKind="location"` 标记当前位置，`settingsActive` 也遵循这一设置。`select` 会在每次点选时触发，即使分区已经选中；`v-model` 仍用于绑定当前项。面向开发者的代码示例保留等宽字体，应用文案、按钮、输入和数字统一走圆体栈。正文、标题和强调文字统一使用 400；保留语义标签，但不使用浏览器默认粗体或合成粗体。

工作台一级导航使用 18 px 单色图标：通用入口使用 Lucide 线框图标（1.65 描边），梦幻助手使用书法「梦」字 SVG。所有图标继承按钮的文字颜色，默认浅灰，悬停、聚焦和选中时提亮。首页快捷入口复用相同的图形，顶部品牌标记独立显示。

`RailFlyout` 是可复用的分组浮出导航。`menu` 接收标题、`NavigationGroup[]` 和可选的选中项；默认插槽将 `triggerAttrs` 绑定到真实按钮，直接点击时调用插槽提供的 `close` 并执行主操作。鼠标悬停或按右／下方向键打开，`Esc` 可退出并返回触发按钮，`select` 返回子项 ID。组件用原生 Popover 避免被父级裁切，不依赖工作台路由。浮层随内容自适应，最多占窗口高度的一半且不超过 25rem；标题固定，仅分组列表滚动。鼠标短暂停留才打开，离开有跨越间距的缓冲；显隐使用短淡入淡出并尊重减少动态效果设置。方向键不等待悬停延迟。`IconRail` 可通过按 ID 配置的 `flyouts` 及 `settingsFlyout` 直接使用，分别发出 `subselect` 和 `settings-subselect`；原有一级点击事件不变。`SidebarNav` 的 `select` 在再次选中当前项时也会触发。

`vTooltip` 可从 `zhijian-ui` 导入，在原生元素或单根按钮上使用，例如 `<Button v-tooltip:bottom="'关闭示例，不保存任何数据。'">完成</Button>`。普通提示共享同一款深灰浮层，适合补充名称或简短说明，不替代按钮的可访问名称，也不放链接、按钮或必须阅读的内容。默认优先在上方，支持 `top`、`bottom`、`left`、`right`，空间不足时自动换边。鼠标稍停或键盘聚焦后显示，支持把鼠标移入浮层阅读，也可用 Esc 关闭；尊重减少动态效果设置。侧栏收起时，有分组菜单的 `IconRail` 入口只打开 `RailFlyout`，不叠加普通提示。

`Dialog` 是可独立打包的原生模态外壳：通过 `v-model:open` 控制，`title` 提供可访问名称，可选 `description`、`size`（`sm` / `md` / `lg`）。默认内容可滚动，`icon` 和 `footer` 可选。原生模态负责阻止背景交互及管理焦点；用 `autofocus` 指定首次聚焦。右上关闭、Esc 和点击遮罩都受 `dismissible` 约束，保存中可禁止意外关闭，保存成功由调用方更新 `open`。组件不提供业务验证，不访问 Tauri；业务弹窗使用同一外壳，不各自实现遮罩和焦点逻辑。

`SurfacePanel` 默认无角标；`corners`（`true`）保留左上、左下双线角标，`corners="all"` 则显示四角。角标只作装饰，不遮挡操作。

`ShortcutCard` 组合四角浮起面板与操作行，列数随卡片宽度调整。传入 `readonly ShortcutItem[]`，每项提供唯一 `id`、`label`，以及可选的 `icon` 和 `description`。点击或通过键盘激活时发出 `select`，参数为入口 ID，由调用方决定如何处理；卡片不依赖应用路由。

## 基础控件

`Switch` 默认显示标签；当相同文案已由外层行标题展示时，可设置 `hide-label` 只显示开关，仍须提供 `label` 作为可访问名称。

组件库的「基础控件」分类提供交互预览，不依赖第三方组件运行时。控件在 `.zhijian-ui` 主题容器中使用。主按钮使用深灰浮起材质，次按钮使用浅反光，幽灵按钮在静止时保持透明；按下时用轻微位移和内凹阴影反馈。文本输入和下拉不绘制外框，聚焦时用底色区分；系统强制颜色模式仍保留可见焦点标记。

| 组件 | 用法与约定 |
| --- | --- |
| `Button` | `variant` 为 `primary`、`secondary`（默认）或 `ghost`；`size` 为 `md`（默认）或 `sm`。默认 `type="button"`，提交表单时显式传 `type="submit"`。`icon` 插槽可放装饰图标；只有图标时要提供 `aria-label`。`loading` 阻止再次点击或提交，但保留焦点；`disabled` 使用原生禁用。 |
| `Switch` | 布尔 `v-model`，用于立即生效的开关。`label` 在两种状态下保持不变；可用 `description` 和 `disabled`。 |
| `SelectField` | 字符串 `v-model`，选项类型为 `readonly SelectOption[]`（`value`、`label`、可选的 `disabled`）；每项使用唯一的 `value`。有 `placeholder` 时，用空字符串表示未选择。支持原生表单提交和键盘交互；忽略会把下拉变成多选或列表框的 `multiple`、`size` 属性。支持自定义原生选择器的浏览器显示 Aye 样式菜单，以细圆环和中心点标识选中项，打开和关闭带短淡入淡出与缩放，遵循系统减少动态效果设置；其他浏览器使用系统菜单。 |
| `TextField` | 字符串 `v-model`、可见 `label`，可选 `description` 和 `error`。错误文字会取代说明并关联输入框；校验规则由使用方决定。 |
| `Checkbox` | 布尔 `v-model`，适合可独立勾选的表单选项；不会冒充即时生效的开关。 |

表单组件将 `id`、`name`、适用的原生校验属性和外部 ARIA 描述转发到实际控件。预览数据仅用于组件展示。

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
