# 设计系统与字体

工作台保留浮雕表面、深色图标栏、透明留白和细线窗口图标。界面字重统一为 400，颜色和状态通过主题变量表达。应用内连续激活一级导航顶部 Aye 图标五次，可查看隐藏的组件库示例。

| 需要做什么 | 查阅位置 |
| --- | --- |
| 调整配色、分层和间距 | [主题规范](standards/theme.md) · [主题与布局变量](#主题与布局变量) · [图标与主题](#图标与主题) |
| 在其他项目使用组件 | [安装组件包](#安装组件包) · [外壳与导航](#外壳与导航) · [离线字体资产](#离线字体资产) |
| 开发页面和交互 | [页面内容宽度与居中](#页面内容宽度与居中) · [浮层与操作](#浮层与操作) · [基础控件](#基础控件) · [区块、队列与指标](#区块队列与指标) · [图表](#图表) |
| 修改公共接口 | [组件库验收](#组件库验收) |

## 主题与布局变量

- [`app/src/ui/theme.css`](../app/src/ui/theme.css) 提供组件库的默认灰阶与语义变量，组件只消费 `--zj-*`，不感知 Aye 的主题 ID 或设置状态。
- [`app/src/app/theme.css`](../app/src/app/theme.css) 将[色板](../app/src/app/theme-palettes.css)映射为组件角色，用 `html[data-aye-theme]` 将配色映射到每个 `.zhijian-ui`。业务模块不用为每个主题维护 CSS。设置预览复用同一色板；显式挂到 `body` 的浮层仍需 `.zhijian-ui` 容器。桌面窗口的透明外圈不随主题着色。Aye 在 WebView2 和 Chromium 中使用 6 px 的无箭头滚动条，其他浏览器使用支持的细滚动条样式。滑块采用当前主题的次要文字颜色，以 50% 的不透明度显示。
- 「设置 → 通用 → 外观主题」以原岩灰为默认，先浅后深连续编号。所有主题默认使用首页插画，快选卡和主题库共用插画与八格预设色条，快选立即生效。进入「管理外观」可对照场景、调整配色、背景、阴影和字体，保存后应用到本机。具体行为见[预览与本机偏好](standards/theme.md#预览与本机偏好)。
- 页面样式按[颜色速查](standards/theme.md#颜色速查)和[字体与背景](standards/theme.md#字体与背景)选择变量。增改预设按[新增与维护主题](standards/theme.md#新增与维护主题)维护目录、色板、词条与测试，按[验收清单](standards/theme.md#验收清单)核对真实界面。

| 用途 | 变量 |
| --- | --- |
| 表面层级 | `--zj-surface`（外壳、浮起面板、消息）、`--zj-main-surface`（内容底面）、`--zj-select-menu`（弹窗、菜单）、`--zj-panel-quiet-background`（低浮层） |
| 阅读与交互 | `--zj-ink`、`--zj-muted`、`--zj-border`、`--zj-focus`、`--zj-row-hover`、`--zj-menu-hover`、`--zj-glow`、`--zj-control-on` |
| 密度 | `--zj-space-xs` 到 `--zj-space-xl`（4 / 8 / 12 / 16 / 20 px）、`--zj-text-caption` / `--zj-text-control` / `--zj-text-body` / `--zj-text-section`（12 / 13 / 14 / 15 px）、`--zj-radius`、`--zj-control-height` |
| 排版 | `--zj-text-fine`、`--zj-text-subtitle`、`--zj-text-title`、`--zj-text-heading`（默认 11 / 16 / 17 / 18 px）。应用长文还使用 `--zj-reading-font`、`--zj-reading-size`、`--zj-reading-leading`。组件布局须支持正文 12–18 px。 |
| 状态与层次 | `--zj-field-invalid`、`--zj-field-invalid-focus` 配合错误文字，`--zj-chart-grid` 用于图表网格，`--zj-panel-raised-shadow`、`--zj-popup-shadow`、`--zj-drag-shadow` 分别用于面板、浮层与拖动。 |

页面优先组合 `PageHeading`、`SurfacePanel` 和共享控件，再按内容决定实际宽度、断点等布局约束。不把单个页面的特殊几何值拉进全局主题。状态语义、图表数据和品牌素材用独立色值或语义变量，不跟随主题强调色变化。

界面小字、次标题、弹窗标题和页标题依次使用 `--zj-text-fine`、`--zj-text-subtitle`、`--zj-text-title`、`--zj-text-heading`，默认 11、16、17、18 px。页面和分区标题仍优先尊重各组件的尺寸覆盖。输入错误的底色为 `--zj-field-invalid`，聚焦用 `--zj-field-invalid-focus` 配危险状态前景。点阵底纹和当前标记轮廓可分别覆盖 `--zj-chart-grid` 和 `--zj-chart-current-edge`。浮层与玻璃面板使用 `--zj-dialog-shadow`、`--zj-glass-shadow`，浮起面板通过 `--zj-panel-edge` 调整边界。

### 页面内容宽度与居中

页面内容需要限制最大宽度时，在页面根容器设置 `max-inline-size` 和 `margin-inline: auto`。可用宽度低于上限时，内容填满外壳内边距之间的区域。可用宽度超过上限时，两侧均分多余空间。标题、说明、卡片和主要内容网格沿用同一根容器的对齐边缘，文字保持原有对齐方式。

宽度上限按内容选定，通用设置、账号、Agent 设置和助手设置沿用 68rem。横向分栏、全宽数据表和编辑器按自身用途决定可用宽度。验收时以主内容面板为基准，对照 1000 × 640 最小窗口和超过内容上限的宽窗口，分别确认内容填满可用宽度、两侧留白相等。

## Vue 组件库

### 安装组件包

在仓库根目录运行 `npm run build:lib` 和 `npm pack`。在 Vue 3.5+ 项目中运行 `npm install <组件包文件.tgz>`，从 `zhijian-ui` 导入组件，并在应用入口导入一次 `zhijian-ui/style.css`。归档内的 `app/dist-lib/licenses/` 保存两套离线字体的授权文本。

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

组件公开导出以仓库中的 [`app/src/ui/index.ts`](../app/src/ui/index.ts) 为准；用法见下文和应用内示例。

### 外壳与导航

`AppShell` 的 `headerPlacement` 默认是 `full`，顶栏保持跨列；桌面工作台和组件库预览使用 `content`，二级侧栏占满左列，顶栏和内容面板共用 `--zj-shell-content-inset`。`--zj-shell-height` 设置外壳最小高度；未设置时，窄视口按内容高度布局。可用 `--zj-sidebar-width` 调整侧栏宽度、`--zj-shell-toolbar-gap` 调整工具条到面板的间距。配合 `keepSidebarMounted` 可在保留菜单和搜索状态的同时实现收合过渡；收起的侧栏不可聚焦。`SidebarToggle` 通过 `expanded` 表达状态并发出 `toggle`。允许用 `expandLabel` 和 `collapseLabel` 本地化操作名称，不依赖 Tauri。真实的窗口控制由桌面应用通过顶栏插槽接入。应用在切换分区并完成渲染后，可通过 `AppShell` 的模板 ref 调用 `scrollSidebarToTop()`，无须查询组件内部类名；未挂载侧栏时该方法不会执行滚动。

`Tabs` 默认让选中面板进入 Tab 顺序，纯文本内容也能通过键盘到达。如果面板开头已经有键盘可达的控件，可传 `:focus-panel="false"` 直接让 Tab 到达该控件。

卡片和编辑器等空间有限的区域可用 `variant="compact"`，标签单行排列并在溢出时横向滚动。两个外观都支持方向键、Home 和 End。可在组件根节点设置 `--zj-tabs-track-width`（默认 `auto`）与 `--zj-tabs-track-inset`（默认 `0`），调整标签条宽度及两侧留白。交互示例放在组件库的「分段切换」预览中。

`SearchField` 使用 `label` 作为输入框的可访问名称，`placeholder` 提供框内提示，`maxlength` 可选，用于限制输入长度。

`Pagination` 使用「上一页、数字页码、下一页」布局，翻页箭头复用 `IconButton`，数字复用 `Button`。`size="md"`（默认）与 `size="sm"`（小尺寸）沿用按钮尺寸，窄容器下自动收紧。当前页以深灰按钮和 `aria-current="page"` 标记。数字 `v-model` 从第 1 页开始，由调用方加载或切分数据。已知总页数时传非负整数 `page-count`（0 按单个空白页处理），页数较多时保留首尾和当前页附近的页码，用省略号标记未展示区间。不知道总页数时只传 `has-next-page`，展示前面已知页和确认可到达的下一页，不猜测总页数。调用方负责在数据范围变化时重置或校正当前页。`label` 区分分页导航，页码更新通过状态区域播报。可提供 `previousLabel`、`nextLabel` 和 `pageLabel(page, total?)` 本地化控件及播报文案；`disabled` 可用于锁定请求期间的操作，保留已有焦点。

`ProfileHeader` 支持 `compact`、`actions` 和描述或邮件；`IconRail` 默认以 `aria-current="page"` 标记当前页；用于一级分区时可传 `currentKind="location"` 标记当前位置，`settingsActive` 也遵循这一设置。`select` 会在每次点选时触发，即使分区已经选中；`v-model` 仍用于绑定当前项。面向开发者的代码示例保留等宽字体，应用文案、按钮、输入和数字统一走圆体栈。正文、标题和强调文字统一使用 400；保留语义标签，但不使用浏览器默认粗体或合成粗体。

### 页面标题与正文间距

工作台常规页面使用 `PageHeading`，四边内边距由外壳提供，桌面端 18 px，浏览器端 30 px。页面根容器直接排列标题栏和第一块内容，不再叠加顶部内边距、外边距或空白占位。

- 标题栏最小高度取 `--zj-control-height`（34 px），单行垂直居中。无操作、仅图标、小按钮和标准按钮共用相同高度。操作区的单行日期、筛选控件也应与标准按钮等高。
- 主标题 18 px，说明 12 px，字重 400，说明与标题按文字基线对齐。可用 `description` 插槽放置面包屑。空间不足时允许说明和操作自然换行，标题栏随内容增高。工作台二级侧栏标题保持 16 px。
- 页面使用 Grid 或纵向 Flex，行间距取 `--zj-page-gap`。从标题栏下沿到第一块内容上沿通常为 12 px，窗口高度不超过 700 px 时为 8 px。正文内的列表、卡片可以独立分组。带返回按钮的工具页和会话工具栏遵循相同的高度和间距。首页品牌区、弹窗和正文内的分区标题有各自的布局。

```vue
<template>
  <div class="page">
    <PageHeading :title="title" :description="description">
      <template v-if="canCreate" #actions><Button @click="create">{{ createLabel }}</Button></template>
    </PageHeading>
    <SurfacePanel variant="raised">…</SurfacePanel>
  </div>
</template>

<style scoped>
.page { display: grid; gap: var(--zj-page-gap); }
</style>
```

新增页面时，对照「组件库 → 内容容器 → 页面标题 · PageHeading」切换右侧操作，在 1000 × 640、1200 × 760、1280 × 900 下核对单行标题和首块内容的位置。换行时从实际标题栏下沿量起，检查键盘焦点和内容可见性。

### 图标与主题

通用图标使用 `ZhijianIcons`，默认 `1em` 并继承 `currentColor`，次级线条或填色降低不透明度；小尺寸操作可用单线图标。导航可用 `--zj-icon-detail` / `--zj-icon-outline` 调整双色，必要时用 `--zj-icon-stroke-width` 调线宽。图标按钮要有可访问名称，内部 SVG 作为装饰隐藏。品牌、头像和游戏素材不属于通用图标。

「组件库 → 图标资源」每格展示一个图形，侧栏双向共用 `SidebarToggleIcon`，不重复列按钮或控件内部的装饰（角标、勾线、下拉箭头）。

工作台的 01 原岩灰沿用默认灰阶。其他主题在二级导航、侧栏收合按钮和图标资源页共用 `--zj-sidebar-icon-outline` 与 `--zj-sidebar-icon-detail`。一级导航的深底配色用 `--zj-rail-icon`、`--zj-rail-icon-active` 与 `--zj-rail-icon-outline`，选中色块上的图标用 `--zj-rail-current-ink` 与 `--zj-rail-current-icon-outline`。

首页和工具栏等内容区的通用图标用 `--zj-icon-accent` 为次级描边与填色取色，主笔画继承所在控件的文字色。主按钮通过 `--zj-icon-on-primary` 保持字形与按钮底色的对比，通知图标沿用状态色。

主题统一关闭按钮、操作菜单、导航链接、折叠标题和选项标签的文字选择。表单输入、正文、代码和图标组件名可继续选择复制。

### 浮层与操作

`SidebarNav` 的可选 `item-actions` 和 `item-children` 插槽均传出父项 `id`。前者用于导航按钮右侧的操作，后者用于同一列表项内的子列表。调用方管理展开、选中状态和操作。可通过 `itemExpanded(id)` 为含子列表的按钮提供 `aria-expanded`，其他项返回 `undefined`。各按钮可按 Tab 聚焦。悬停底色与选中底板覆盖整行，包括右侧操作区域。

`RailFlyout` 使用原生 Popover 显示分组导航。`menu` 接收标题、`NavigationGroup[]`、可选的选中项 `selected`、标题图标 `icon` 和关闭按钮名称 `closeLabel`。默认插槽把 `triggerAttrs` 绑定到真实按钮，直接点击时调用 `close` 并执行主操作。右方向键或下方向键立即打开，Esc 关闭并返回触发按钮。默认浮层最高为窗口的一半且不超过 25rem，固定标题，列表可滚动。显隐遵循减少动态效果设置。

`IconRail` 可通过 `flyouts` 和 `settingsFlyout` 配置浮层。标准列表选择发出 `subselect` 或 `settings-subselect`。开启 `pinOnClick` 时，一级点击改为切换浮层的固定状态。自定义触发器需在点击时调用插槽的 `toggleMenu($event)`。用 `renderContent({ open, close })` 返回自定义导航或 `null`，由调用方处理选择和关闭。桌面尺寸和交互见[应用外壳](modules/workbench.md#应用外壳)。

`IconRail` 和 `SidebarNav` 的普通导航项在指针进入或聚焦时发出 `prepare(id)`，不改变选中项。使用方可据此预加载页面代码，重复事件应复用同一请求。页面切换和数据操作仍由 `select` 触发。

`SidebarNav` 的 `select` 在再次选中当前项时也会触发。`NavigationGroup.label` 可省略，用于总览等独立入口，保留列表语义。

`ActionMenu` 是卡片等局部操作专用的紧凑浮层，不显示重复标题，也不替换 `RailFlyout`。默认浮层共用 `--zj-select-menu`，桌面导航浮层跟随侧栏主题。传入可访问名称 `label` 和 `ActionMenuItem[]`（`id`、`label`，可选 `icon`）；默认插槽将 `triggerAttrs` 绑定到按钮，并在点击时调用 `openMenu`。鼠标悬停或按右／下方向键也可打开；点击或方向键打开后聚焦首项，可用 Tab 切换。按 Esc 或选中操作时回到触发按钮，`select` 返回操作 ID。浮层对齐按钮右侧，空间不足时向上展开；遵循减少动画设置。禁用时传入 `disabled`，同时禁用触发按钮。

`vTooltip` 可从 `zhijian-ui` 导入，在原生元素或单根按钮上使用，例如 `<Button v-tooltip:bottom="'关闭示例，不保存任何数据。'">完成</Button>`。普通提示共享同一款深灰浮层，适合补充名称或简短说明，不替代按钮的可访问名称，也不放链接、按钮或必须阅读的内容。默认优先在上方，支持 `top`、`bottom`、`left`、`right`，空间不足时自动换边。鼠标稍停或键盘聚焦后显示，支持把鼠标移入浮层阅读，也可用 Esc 关闭；尊重减少动态效果设置。侧栏收起时，有分组菜单的 `IconRail` 入口只打开 `RailFlyout`，不叠加普通提示。

### 浮层通知

应用内无需确认的浮层通知统一使用 `MessageHost`。右上角的跨页通知（如闹钟）设置 `duration: 30_000`，出现时从侧边轻滑淡入，收起时滑回并淡出。开启减少动态效果时直接显示和收起。页面内的简短操作反馈沿用组件默认的 4.2 秒。两类通知均支持手动关闭，悬停或键盘焦点在通知内时暂停计时。需要用户确认或持续查看的状态，在对应页面使用确认对话框或内联提示。

通知可以在 `action` 之外传入同结构的 `secondaryAction`，例如延后与完成。第二操作仅在有主操作时显示。开启[桌面宠物](modules/workbench.md#桌面宠物)时，闹钟改由气泡独立展示，避免重复弹窗。

`Dialog` 是可独立打包的原生模态外壳：通过 `v-model:open` 控制，`title` 提供可访问名称，可选 `description`、`size`（`sm` / `md` / `lg` / `viewport`）。`viewport` 在当前窗口内四周留边并填满可用高度，正文填充标题和页脚之间的区域。尺寸和标题栏样式仅作用于当前弹窗，嵌套的确认框按自身内容布局。默认内容可滚动，`icon` 和 `footer` 可选。阅读场景可使用 `chrome="floating-close"` 隐藏标题栏及页脚，正文从上内边距开始，关闭按钮悬浮在正文右上角；`title` 和 `description` 仍供辅助技术读取。原生模态负责阻止背景交互及管理焦点；用 `autofocus` 指定首次聚焦。关闭按钮的无障碍名称可用 `closeLabel` 覆盖，默认「关闭弹窗」。右上关闭、Esc 和点击遮罩都受 `dismissible` 约束，保存中可禁止意外关闭，保存成功由调用方更新 `open`；原生关闭完成后发出 `closed` 事件。组件不提供业务验证，不访问 Tauri；业务弹窗使用同一外壳，不各自实现遮罩和焦点逻辑。表单需要比标题和按钮多留左右边距时，在表单上使用 `padding-inline: var(--zj-dialog-form-inset)`（默认 24 px），不逐个弹窗写死数值。

`SurfacePanel` 仅提供 `raised`、`glass` 和 `quiet` 三种材质。默认无角标；`corners`（`true`）保留左上、左下双线角标，`corners="all"` 则显示四角。角标只作装饰，不遮挡操作。

`ShortcutCard` 组合四角浮起面板与操作行，列数随卡片宽度调整。传入 `readonly ShortcutItem[]`，每项提供唯一 `id`、`label`，以及可选的 `icon` 和 `description`。点击或通过键盘激活时发出 `select`，参数为入口 ID，由调用方决定如何处理；卡片不依赖应用路由。

## 基础控件

`Switch` 默认显示标签；当相同文案已由外层行标题展示时，可设置 `hide-label` 只显示开关，仍须提供 `label` 作为可访问名称。

组件库的「按钮表单」分类提供交互预览，不依赖第三方组件运行时。控件在 `.zhijian-ui` 主题容器中使用。主按钮使用深灰浮起材质，次按钮使用浅反光，幽灵按钮在静止时保持透明；按下时用轻微位移和内凹阴影反馈。文本输入和下拉不绘制外框，聚焦时用底色区分；系统强制颜色模式仍保留可见焦点标记。

| 组件 | 用法与约定 |
| --- | --- |
| `Button` | `variant` 为 `primary`、`secondary`（默认）、`ghost` 或 `outline`；可用 `outline-style="dashed"` 将描边改为虚线。`size` 为 `md`（默认）或 `sm`。默认 `type="button"`，提交表单时显式传 `type="submit"`。`icon` 插槽可放装饰图标；只有图标时要提供 `aria-label`。`loading` 阻止再次点击或提交，但保留焦点；`disabled` 使用原生禁用。 |
| `SegmentedControl` | 轻量的单选筛选或显示模式，不切换内容面板。传 `label`、`readonly SegmentOption[]`（唯一 `value`、`label`、可选 `icon`、`disabled`）和字符串 `v-model`。`presentation="icon"` 隐藏有图标选项的可见文字，但保留可访问名称；无图标的选项仍显示文字。支持原生方向键、表单 `name`；不同控件须用不同的 `name`，省略则自动生成。切换独立面板仍使用 `Tabs`。 |
| `StatusBadge` | 用可见文字表达状态，`tone` 可选 `neutral`、`success`、`pending`、`warning`、`danger`。`variant="flat"`（默认）保留低亮平面胶囊；`raised` 使用微凸底板和内凹打点。`dot` 或 `icon` 插槽只做辅助；装饰图标需设置 `aria-hidden`。不负责主动播报，不替代只显示数字的 `CountBadge`。 |
| `Kbd` | 使用原生 `<kbd>`，通过默认插槽显示单个键。组合键由各键帽与分隔符组成，不注册快捷键。 |
| `Switch` | 布尔 `v-model`，用于立即生效的开关。`label` 在两种状态下保持不变；可用 `description` 和 `disabled`。 |
| `SelectField` | 字符串 `v-model`，选项类型为 `readonly SelectOption[]`（`value`、`label`、可选的 `disabled`）；每项使用唯一的 `value`。有 `placeholder` 时，用空字符串表示未选择。`truncate` 让收起的选中值居中并单行省略，菜单保留完整选项。支持原生表单提交和键盘交互；忽略会把下拉变成多选或列表框的 `multiple`、`size` 属性。支持自定义原生选择器的浏览器显示 Aye 样式菜单，以细圆环和中心点标识选中项，打开和关闭带短淡入淡出与缩放，遵循系统减少动态效果设置；其他浏览器使用系统菜单。 |
| `DateTimeField` | 字符串 `v-model`，`type` 取 `date`（默认）、`month` 或 `time`。键盘仍可在原生字段中输入；右侧按钮或 Alt+↓ 打开主题化的日历、月份网格或时间选择面板，Esc 取消并返回触发器。日期网格提供行列和完整星期／日期名称；日期和月份网格的方向键跳过不满足步长的选项，翻页按钮停在范围边界；不生成时间戳、不转换时区。`min/max/required` 等传到输入框。可传 `pickerLabel` 设置触发器及浮层的可访问名称，`pickerLocale` 格式化星期、日期和月份，`pickerLabels` 自定义翻页及时间选择面板的文案；不传时保留原样。 |
| `TextareaField` | 字符串 `v-model`；`rows` 默认 3，支持 `readonly`、`maxlength`。和单行字段一样，`label`、`description`、`error` 与原生控件关联，不接管业务校验。 |
| `FileField` | 单文件 `v-model`（`File \| null`），`accept` 限定选择提示。支持清除、原生表单与禁用；嵌入式选择按钮与只读文件名分区显示并垂直居中，长文件名省略，悬停可查看全名；可用 `chooseLabel`、`emptyLabel`、`clearLabel` 和 `clearAriaLabel` 覆盖默认中文文案；文件大小、内容检查、读取、解析和上传由宿主决定。 |
| `TextField` | 字符串 `v-model`、可见 `label`，可选 `description` 和 `error`。错误文字会取代说明并关联输入框，校验规则由使用方决定。数字形式的 `size`（如 `:size="12"` 或 `size="12"`）传给原生输入框，`size="lg"` 只控制组件外观。 |
| `Checkbox` | 布尔 `v-model`，适合可独立勾选的表单选项；不替代即时生效的开关。`size="md"`（默认）用于常规表单，`size="sm"` 使用 12 px 方框与标签字号，适合日历等紧凑列表；点击标签或按空格均可勾选。 |

表单组件将 `id`、`name`、适用的原生校验属性和外部 ARIA 描述转发到实际控件。预览数据仅用于组件展示。

`DateTimeField` 与 `TextField` 支持 `presentation="large"`。适用于弹窗中的主要日期、时间、分钟或金额字段。字段与标签居中，宽度最多 13 rem，窄窗口随容器收缩。采用等宽数字与更高的输入区，保留原有表单属性和日期选择器。价格单位、格式校验和换算由使用方处理。组件库的「日期时间」与「文本输入」提供可编辑示例。

`EmptyState` 默认用于卡片和列表内部。待办清单、项目、习惯、闹钟提醒和笔记的空页面使用 `variant="page"`，通过 `icon` 传入图标。组件将 32px 图标置于随主题配色的 56px 底板上，下面放简短标题和一个主操作。需要第二个入口时使用次要按钮，窄窗可换行。读取失败和筛选无结果应分别提供重试和清除筛选。

`DateTimeField` 与 `TextField` 另有 `size="lg"`：比常规输入框大一档（更高、数字更大），左对齐并撑满所在列，用于表单里最重要的字段，例如闹钟弹窗的日期和时间。它与 `presentation="large"` 的区别是不居中、不限制宽度。

新增和修改内容的弹窗遵循同一套约定：标题为「新增X」「修改X」；表单左右各留 `--zj-dialog-form-inset`；取消和保存在弹窗底部，保存用「保存」而不是「创建」；名称类字段在最前。待办、习惯、闹钟、项目、书签和笔记的操作弹窗都已按此对齐。页面标题行不放说明文字。

### 按钮与选中滑块

- `Button` 常规 34 px、紧凑 28 px；`--zj-button-label-offset` 默认将文字视觉中心下校正 1 px，前后图标与加载环留在几何中心。纯图标交互用 `IconButton`，不应用文字偏移。
- `SegmentedControl` 仍使用原生单选。默认 `variant="light"`，跟随次按钮的 `--zj-button-secondary-surface`、`-light` 和 `-shadow`；`variant="dark"` 沿用主按钮的 `--zj-button-primary-*`。两档都可在控件容器上覆盖 `--zj-control-selected` 及对应的 `-ink`、`-light`、`-shadow`，背景和文字应配对调整。
- `IconRail` 的主区、`SidebarNav` 的同一组菜单实例和 `SegmentedControl` 各自复用一块选中底板。二级底板可跨分组并跟随目录滚动；切换一级分区时，新目录的选中项直接就位，不从旧目录飞过来。独立设置区也不跨区滑动。
- 选中动效共用 `--zj-motion-selection`（240 ms）与 `--zj-motion-selection-ease`。只移动底板，不挤动文字和图标；连续切换从当前位置转向，无回弹。系统开启「减少动态效果」时直接就位。底板不参与焦点或鼠标交互。

## 区块、队列与指标

| 组件 | 使用约定 |
| --- | --- |
| `SectionHeader` | `title`、可选 `description`，默认生成 `h2`，用 `as` 改标题级别，可传 `headingId` 供容器引用。`badge` 插槽在标题旁放计数，不改变标题名称；`actions` 插槽放次要操作，在窄容器可独立换行；不自带卡片表面。 |
| `InlineNotice` | 默认插槽为正文，可用 `tone` 与 `actions`。常驻提示不设 `alert`；动态反馈若需要播报，在具体更新文案上设置 `role="status"`。 |
| `MessageHost` | 用 `createMessageQueue()` 新建一个作用域内独立的队列，在同一作用域挂载一个 `<MessageHost :queue="message" />`。调用 `message.success(text)`、`info`、`warning`、`error` 或 `show(text, { tone, duration, action })`。默认显示 4.2 秒、最多 3 条，支持手动关闭，悬停或聚焦时暂停。`dismissLabel(text)` 设置关闭按钮的无障碍名称，手动关闭时发出 `dismiss(id)` 事件。`duration: 0` 保持显示至手动关闭或队列更新。默认在窗口顶部居中、距顶 28px。`placement="top-end"` 固定在顶端行尾，距顶 64px、距行尾 36px，进入时轻微滑入。可通过 `--zj-message-top` 调整顶距，用 `icon` 指定宿主的提示图标。提示使用当前主题的面板底色和中性边框，图标颜色区分状态。显示时保留当前焦点和页面布局，并尊重减少动画设置。临时操作（如撤销）用 `action: { label, onClick }`，回调完成后可用消息 ID 调用 `dismiss(id)`。仅在原操作入口已移除、需要明确交接键盘焦点时，渲染后调用宿主的 `focusAction(id)`。表单错误和需要持续可见的处理入口仍用内联提示。 |
| `IconButton` / `IndicatorDot` | 图标按钮复用 `Button` 的 34 / 28 px 尺寸、禁用、加载和焦点；必须传 `label`。提醒点放在 `indicator` 插槽，或与可见状态文字并列。圆点不播报；例如未读时按钮标签应写成「通知，有未读消息」。 |
| `ContextMenu` | 通过组件引用调用 `show(event, id, items)`，接收右击、按钮点击、Shift+F10 或菜单键事件。选中后发出 `choose(id, action)`。`ContextMenuItem` 支持图标、分隔、快捷键提示、危险项、禁用、单选和说明，`close(true)` 恢复焦点。普通 `ActionMenu` 也支持禁用项。 |
| `DocumentTree` | 开启 `explorer` 时整行折叠文件夹，Alt 递归，方向键移动焦点，打开文档发出 `open`。`context(node,event)`、`rename` 和 `remove` 由调用方处理。用 `editingId/editLabel/editError/pending` 和可选的 `confirmLabel` 控制行内输入，监听 `commit/cancel`。节点可传 `icon/description`，`contextId` 标出正在操作的条目，行尾 `actions` 插槽接收 node，`focusNode(id)` 用于定位。以下为默认模式。  `nodes` 接收 `DocumentNode`，使用稳定 `id` 和 `label`。`kind` 可为 `folder` 或 `document`，可用 `children` 描述层级。文件夹的名称负责选中，独立箭头负责展开，空文件夹仍可选中。省略 `kind` 的旧节点保留点击名称同时选中和展开的行为。`v-model` 控制选中 ID，`v-model:expanded` 控制展开 ID，`query` 按标题筛选并展开匹配路径。长标题在行内省略，完整标题可通过按钮提示查看。`label`、`emptyText` 和 `noMatchesText` 可本地化。`toggleLabel(label, expanded)` 为各层文件夹的展开／收起按钮提供可访问名称。 |
| `Disclosure` | `summary` 为触发文字，默认插槽放内容；可选 `v-model:open` 与原生 `details` 双向同步，默认关闭，不套卡片。使用旋转的灰阶箭头，支持的浏览器平滑收合，减少动画时即时切换。 |
| `ConfirmDialog` | `v-model:open`、`title`、`description` 必填；`confirmLabel`、`cancelLabel`、`closeLabel` 可覆盖默认中文文案。默认聚焦取消；`confirm` 只通知，不自动关闭。宿主在提交时设置 `busy` 锁定关闭和重复确认，失败设置 `error` 保留弹窗，成功后关闭；`closed` 在底层原生弹窗关闭完成后转发。 |
| `DataTable` | `label` 命名表格，`columns: readonly DataTableColumn[]` 按 `key` 取值，`numeric` 指定右对齐；`rows: readonly DataTableRow[]` 的 `id` 稳定，`cells` 按列键存已格式化字符串或数值。首列是行标题；0、负数原样显示，缺值显示「—」，空表可用 `emptyLabel` 说明。仅溢出时增加可键盘聚焦的滚动区域，可通过 `scrollLabel` 本地化该区域的名称。 |
| `ProgressIndicator` | `label` 命名进度，`percent` 限在 0–100，`null`/非有限值用 `missingLabel` 显示未知，零进度保留空刻度或 0% 读数；`valueText` 可提供带单位的读数。`shape` 为 `ticks`（默认）或 `ring`，`caption` 是环内短说明，`--zj-progress-fill` 可调强调色。 |
| `QueueItem` | `title`、可选 `reference`、`time` 和常驻 `summary`；材质 `variant` 复用 `SurfacePanel` 的 `quiet`（默认）、`raised` 和 `glass`，展开不提亮卡面。箭头和详情同步过渡，收起立即移出键盘导航；减少动画时即时切换。摘要在折叠时也可读，`v-model` 控制展开（也可不传，默认折叠）；默认插槽和 `actions` 分别接详情与操作。列表内用 `as="li"`。单项或互斥展开、审批及快捷键逻辑均由宿主决定。 |
| `ActivityStrip` / `StatusRow` | 活动条按输入顺序呈现；`ActivityMark` 的 `id` 唯一，`label` 应描述该刻度的含义，`state` 分正常、异常与缺失。状态行用可见 `status`，可加图标、描述和 `activity` 插槽；用 `--zj-status-row-badge-width` 可统一同一列表的状态列；列数据需要比较时仍使用表格。 |
| `MetricBreakdown` | `label` 命名明细，`items: readonly MetricBreakdownItem[]` 接收稳定的 `id`、标签和已格式化的 `value`。使用原生 `dl/dt/dd`，保留零、负数、单位与缺失占位，不自行计算或换算。 |
| `MetricCard` | 新增 `unit`、`comparison`（`value` / `baseline` / `direction` / 可选 `tone`），以及在已有面板内使用的 `variant="plain"`。比较文字应自带正负号或「增加／减少」含义，不依赖颜色和箭头。旧 `change` 保留，提供 `comparison` 时只显示新比较内容。 |

## 图表

- [`TrendChart`](../app/src/ui/TrendChart.vue) 用于同一单位的两组非负计数。传入 `label`、`lineLabel`、`barLabel` 与按时间排序的 `points`。每个 `TrendPoint` 包含唯一 `id`、完整 `label`、可选短刻度 `tickLabel`、折线值 `line` 和柱形值 `bar`。零值保留，`null` 或非法计数显示缺失，折线在缺失处断开。
- 默认同轴对照，选择任一图例只显示该项，再选恢复对照。悬停、左右方向键、Home 和 End 逐点读数。展开数据表可核对两项原值。可覆盖 `categoryLabel`、`dataLabel`、`emptyLabel`、`missingLabel` 和 `--zj-chart-height`。折线和柱形分别沿用 `--zj-chart-current-edge`、`--zj-chart-time-event`。组件库的「双指标趋势图」展示常规、大计数和空数据。

- `DotDistributionChart`：传唯一 `id`、顺序明确的 `label`、`actual`、`planned`，可加 `current` 和 `event`，用 `tickLabel` 缩写视觉刻度（如 `08`），传空字符串可省略部分刻度，形成更清晰的时间轴；表格与提示仍显示完整 `label`。悬停任意时段列可查看原始次数、当前时段及事件，沿用组件库浮层；键盘和读屏用户可通过数据表读取同一组数据。`currentMarker` 可指定当前标线上的文字（如 `当前 11:02`），不传则使用当前时段的 `label`。次数必须为非负安全整数，`null` 或无效次数显示为缺失，不当作零。用实心／空心区分已发生与计划；数量较大时会按统一比例合并，图例说明比例，数据表保留原始数值。稀疏刻度下，点径和间距随容器宽度缩小；只有低于列宽下限才允许局部横向滚动。
- `IsometricBarChart`：复用 `DotDistributionPoint`，以立体实面、虚线轮廓分别绘制已发生与计划，图例说明两种柱形及当前时段、事件与缺失标记。支持 `tickLabel` 和 `currentMarker`，每张图只绘制第一个当前标记。柱高基于同一比例，精确比较请使用数据表。

- `highlightedEventId` 可选：显示对应数据点的时间和事件短注释。未选中有效事件时不占空间；其余事件仍在精确数据表中。总览样板原位切换视图，时间范围独立；两种图表的对照保留在实验样板中。
- 两种图表都可通过 `categoryLabel`、`dataLabel` 和 `emptyLabel` 调整文案。Tab 聚焦「查看图表数据」，Enter 或 Space 展开原生数据表；图形不要求逐个标记进入 Tab 顺序。绘图区仅在横向溢出时进入 Tab 顺序，可用左右方向键滚动；展开的表格可换行。
- 可使用 `--zj-chart-height` 调整点阵图绘图区高度；两种图表共用同一数据表样式，并使用 `--zj-chart-time-ink`、`--zj-chart-time-event`、`--zj-chart-planned-edge` 和 `--zj-chart-current-accent` 调整时间线墨色、事件色、计划边线和当前标记。当前时间标签的底色和文字可用 `--zj-chart-time-label-surface` 和 `--zj-chart-time-label-ink` 配对调整，不影响时间线及点阵。等距柱图与点阵图的独立示例使用同一条 24 小时时间轴：浅色实面是已发生，虚线框是计划，珊瑚色标出事件。语义色用 `--zj-status-*` 一起调整状态标签和内联提示；次要文案使用 `--zj-ui-muted` 保持灰绿背景上的可读性。

## 组件库验收

- 公开接口变化同时更新 `app/src/ui/index.ts`、`app/src/features/components/`、`.dev/tests/package-consumer.ts`、`.dev/tests/package.test.mjs` 及本文。运行 `npm run test:package` 检查产物和消费端，`npm run test:module -- components` 检查示例交互。主题调整另检查刷新、未知 ID 回退、浮层继承及切换时不重挂载页面。
- 基础交互件共享控件高度（34 / 28 px）、内圆角和主题焦点色。用字号、留白和表面层级区分主次，不靠加粗；状态颜色与文字配对。避免用动画掩盖选中、加载和错误状态。
- 预览按用途分组，支持中文名、组件名和分类搜索。窄窗口目录独立滚动，不将预览推到整个菜单之后。单组件页统一标题、预览和导入信息；组合样板是示例，不展示不存在的包导出。样板使用可独立运行的假数据，不访问桌面 API 或业务存储。
- 检查 1000 × 640 最小窗口、宽窗口、键盘焦点和减少动态效果。区分「控件间对齐」与「布局需要换行」；换行后仍保留相同的阅读顺序。新增颜色必须在当前各套主题的表面上检查文字与焦点对比。

## 离线字体资产

- 英文／数字：Nunito Variable，使用锁定的 `@fontsource-variable/nunito` 正体 WOFF2，项目只使用 400 字重。升级依赖后核对 `app/src/ui/fonts/fonts.css` 中的子集范围及授权文本。
- 中文：**Zhijian Rounded SC**，由 [Resource Han Rounded v0.990](https://github.com/CyanoHao/Resource-Han-Rounded/releases/tag/v0.990) 的简体字 `RHR-CN-0.990.7z` 派生，仅保留 GB 2312 字符及可用的标点，仅提供常规（400）字重。未覆盖的字回退到 Microsoft YaHei 或系统字体。中文字体文件约 1.16 MB。
- 两套字体均按 SIL OFL 1.1 分发。授权正本在 `app/public/licenses/`，Vite 随应用与组件包复制；运行时不访问字体 CDN。

中文 WOFF2 已存放在 `app/src/ui/fonts/`，开发与构建直接使用，无需 Python。原始压缩包的 SHA-256 为 `e7005f7b4a7a0b8352d32c4a1358ff47564eb73be7fdb2db00d9f792755e9dc7`，源字体为 `ResourceHanRoundedCN-Regular.ttf`。替换字体时保留授权与署名，并用修改后的名称区分上游；不要提交原始大字体、压缩包或系统商业字体。
