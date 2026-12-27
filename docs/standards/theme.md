# Aye 主题规范

**页面按用途选样式，主题统一决定外观。** 新增页面、优化现有界面和制作预设都遵循这份规范。用户切换主题后，正在编辑的内容、选中项、焦点和滚动位置应当保留。

| 正在做什么 | 从哪里开始 | 完成时应能回答 |
| --- | --- | --- |
| 新页面、新弹窗或组件 | [新增功能页面](#新增功能页面) · [颜色速查](#颜色速查) | 每块内容落在哪层底色上，各状态是否清楚？ |
| 优化已有页面 | [改造现有页面](#改造现有页面) · [字体与背景](#字体与背景) | 固定值由谁维护，其他主题及调用方有没有变化？ |
| 新增或修改预设 | [新增与维护主题](#新增与维护主题) · [验收清单](#验收清单) | 色卡、实际界面、深浅模式和重新启动后的结果是否一致？ |
| 调整外观设置 | [预览与本机偏好](#预览与本机偏好) | 用户在看原版、试调还是已保存的效果？能否单独恢复？ |

组件 API、间距和交互由[设计系统](../design-system.md)维护。先从[模块索引](../modules/README.md)找到调用方和验证入口。用户在[通用设置](../modules/workbench.md#通用设置)快选配色，进入[管理外观](../../app/src/features/settings/AppearanceDialog.vue)预览和细调。[设计参考](../design-references/theme/README.md)保留了早期的离线网页与七张示意图。正式编辑器使用本机偏好，未接入原型的 JSON 文件交换。

## 样式归属

| 位置 | 负责内容 | 约束 |
| --- | --- | --- |
| [组件默认主题](../../app/src/ui/theme.css) | 独立组件的 `--zj-*` 语义变量、灰阶、排版、间距、焦点和动效 | 组件包能独立使用，不读取 Aye 主题 ID、设置或业务状态。原岩灰复用这些默认值。 |
| [应用色板](../../app/src/app/theme-palettes.css) | 每套预设的 `--aye-*` 原色、渐变和可选材质 | 同一份定义供真实页面和预设小样使用。 |
| [应用映射](../../app/src/app/theme.css)与[外壳布局](../../app/src/app/workbench.css) | 把原色转换成组件变量，处理明暗、原生控件、首页及内容页背景 | 逐个覆盖 `.zhijian-ui` 作用域。桌面透明外圈、Web 网页底和应用画布分开处理。 |
| [主题目录](../../app/src/features/settings/theme-catalog.ts)、[偏好](../../app/src/features/settings/theme-preferences.ts)和[启动入口](../../app/src/main.ts) | 管理 ID、顺序、明暗模式、读取与首帧应用 | 由组合层设置 `html[data-aye-theme][data-aye-mode]`。业务组件不监听或判断具体主题。 |
| [颜色与色阶](../../app/src/features/settings/theme-colors.ts)、[外观规则](../../app/src/features/settings/theme-appearance.ts)和[应用接线](../../app/src/app/appearance.ts) | 从隔离小样读取原色，预览与应用共用一套样式生成逻辑 | 草稿只传给示例。启动和保存后使用同一条作用域规则更新工作台及浮层，每次切换先清除旧覆盖。 |
| 业务页面和共享内容 | 使用组件及 `--zj-*`，为领域含义派生局部变量 | 例如 [Markdown](../../app/src/shared/markdown/markdown.css) 在容器内定义 `--md-*`。局部样式不改全局根节点。 |

已有变量语义吻合时直接使用。只有一个模块需要时，先在模块容器内命名。多个消费者共享同一用途且需要独立调节时，才扩充公共变量。新增公共变量要写明用途、默认值、明暗差异、配对前景或底色及实际使用方，补齐独立组件和应用两条验证路径。

## 颜色速查

制作主题卡时，按下表顺序展示八格色条。业务页面按右列选变量。除原岩灰外，每套预设提供八个角色的原色和选中项前景色，共九项输入。

| 色卡角色 | 预设输入 | 组件使用 |
| --- | --- | --- |
| 画布 | `--aye-canvas` | `--zj-main-surface`，主内容区底色 |
| 面板 | `--aye-frame` | `--zj-surface`，卡片和面板底色 |
| 浮层 | `--aye-overlay` | `--zj-select-menu`，下拉与菜单底色 |
| 导航栏 | `--aye-rail` | `--zj-rail-dark`，搭配 `--zj-rail-icon` 等图标色 |
| 选中项 | `--aye-rail-key`，前景 `--aye-key-ink` | `--zj-rail-selected`，配 `--zj-rail-current-ink` 或组件默认前景 |
| 强调色 | `--aye-accent` | `--zj-button-primary-surface`，配 `--zj-button-primary-ink` |
| 正文 | `--aye-ink` | `--zj-ink` |
| 辅助文字 | `--aye-muted` | `--zj-muted`，特定控件可用 `--zj-ui-muted` |

**注意 `--zj-accent` 表示高光。** 主操作优先使用公共按钮。需要展示主按钮的实际颜色时，读取 `--zj-button-primary-surface`。导航和选中项可能包含多层渐变，用 `background` 保留各层渐变。小样可标注代表色，详情和实景保留完整渐变。

- **控件。** 主按钮悬停、按下使用 `--zj-button-primary-hover`、`--zj-button-primary-pressed`。开关使用 `--zj-control-on` 和 `--zj-control-off`。焦点用 `--zj-focus`。列表悬停、菜单悬停分别用 `--zj-row-hover`、`--zj-menu-hover`。
- **状态。** 成对使用 `--zj-status-*-ink` 和 `--zj-status-*-surface`。中性、成功、待处理、警告、危险对应 `neutral`、`success`、`pending`、`warning`、`danger`。搭配文字或图标说明状态，切换强调色不改变业务含义。
- **图表和素材。** 图表网格、标线、提示框跟随对应表面。分类色保持同一分类在图例、图形和详情中的对应关系，提供标签、形状或数据表。品牌图、地图标注、代码语法色独立校验。普通图标复用 `ZhijianIcons` 和 `currentColor`，导航图标按[专用规则](../design-system.md#图标与主题)处理。

## 字体与背景

- 界面使用 `--zj-font`，默认沿用 Nunito Variable、Zhijian Rounded SC 和系统回退字体。**字重统一 400**，用字号、行高、色彩和留白区分层级。说明、控件、正文、分区标题依次使用 `--zj-text-caption`、`--zj-text-control`、`--zj-text-body`、`--zj-text-section`，默认 12、13、14、15 px。新页面按[页面标题与正文间距](../design-system.md#页面标题与正文间距)使用 `PageHeading` 和 `--zj-page-gap`，复查有无右侧操作时的对齐。
- `--zj-text-fine` 用于细注，默认 11 px。副标题、标题、页标题用 `--zj-text-subtitle`、`--zj-text-title` 和 `--zj-text-heading`，默认 16、17、18 px。界面正文支持 12–18 px，其他级别随正文变化，细注和说明下限 11 px，控件下限 12 px。字号变大时允许换行和局部滚动，避免固定高度截字。
- 界面可用圆体或系统黑体。选「阅读宋体」只改笔记和对话的阅读字体 `--zj-reading-font`。笔记正文 `--zj-reading-size` 比界面正文大 1 px，Agent 回复沿用界面正文字号。两处共用 `--zj-reading-leading`，默认 1.75，可调 1.3–2.1。品牌字、图标、图表刻度、紧凑日期标记与大号指标按用途独立定尺寸。字体资源遵守[离线字体约定](../design-system.md#离线字体资产)。
- 行内文本、路径、快捷键和色值沿用所在区域字体。笔记和对话的纯文本块（含 `txt`、`text` 和无语言标记的块）跟随阅读字体。源码、程序代码和终端输出用 [应用主题](../../app/src/app/theme.css) 的 `--zj-code-font` 保留西文等宽和独立行高，中文回到 `--zj-font`。避免局部指定通用 `monospace` 截断中文回退。检查中英混排时同时核对编辑、阅读和外观预览。
- 首页优先使用 `--aye-home-finish`，缺省沿用 `--aye-canvas-finish`。内容页只取后者，缺省显示画布底色。大幅插画限首页。笔记、对话和密集表格要有稳定的阅读底色。装饰层不拦截点击或遮盖焦点，关闭装饰后仍有足够层次。
- 所有主题默认用「首页插画」。「跟随预设」保留预设材质，纯色清除装饰。柔光、首页插画和双色渐变支持 0–100% 强度，渐变可调起止色和 0–360° 角度。内容页只取渐变强度的 12%，插画模式的内容页使用柔光。[本地矢量插画](../../app/src/features/settings/theme-art.ts)按主题 ID 生成，用 `--aye-home-size` 保持比例。搜索框和标题区用 `--aye-home-search`、`--aye-hero-finish` 衬底。阴影可选原生、轻盈或平面。
- 阴影按用途选用面板、浮层、凹陷、拖起、落位等变量，如 `--zj-panel-raised-shadow`、`--zj-popup-shadow`、`--zj-inset-shadow`、`--zj-drag-shadow`、`--zj-drop-shadow`。平面样式下通过底色或分隔线保持边界。沿用[全局滚动条样式](../design-system.md#主题与布局变量)，动效遵循系统的减少动态效果设置。

## 新增功能页面

1. 列出页面会出现的表面和状态，至少核对正常、空、加载、失败、选中、悬停、按下、禁用和键盘聚焦中适用的部分。优先组合 `PageHeading`、`SurfacePanel`、公共表单、菜单和对话框。
2. 从上表选底色和对应前景。正文继承主题字体。需要专门表达的局部内容用模块变量命名。例如下方的统计说明与分隔线随主题变化，分类色仍由图表管理。
3. 在 `.zhijian-ui` 作用域中渲染。菜单或弹窗挂到 `body` 时，检查实际挂载节点，必要时补主题容器。弹窗收起后焦点回到触发控件。组件包保持独立，功能词条按[界面本地化](development.md#界面本地化)维护。
4. 同页切换只更新内容和样式。保持外壳、标题、工具栏和滚动容器稳定，不将主题 ID 作为页面的 `key`。补所属模块用例，按[验收清单](#验收清单)复查。

```css
.summary {
  --summary-divider: var(--zj-border);
  color: var(--zj-ink);
  font-size: var(--zj-text-body);
}

.summary .summary-detail {
  border-block-start: 1px solid var(--summary-divider);
  padding-block-start: var(--zj-space-sm);
  color: var(--zj-muted);
  font-size: var(--zj-text-caption);
}
```

## 改造现有页面

1. 先复现问题，记录主题、窗口尺寸、控件状态和实际承载文字的背景。对照默认灰阶、一套彩色浅色和一套深色，区分局部覆盖、共享组件缺省、应用映射和预设本身的问题。
2. 逐项审查颜色字面量、固定字号、渐变、投影及 SVG 的 `fill`、`stroke`。保留有独立含义的分类色、语法色、品牌资产、系统强制颜色与独立组件回退。优先修正最接近问题来源的那一层。
3. 替换后同时核对组件示例和实际页面。例如归档弹窗底色随主题，项目分类保持可辨，点阵网格仍能衬托数据。拖动待办时检查拖起、落位和释放后恢复。不要批量用同一种颜色覆盖这些用途。
4. 保存改造前后的可复现步骤。共享变量改动要列出实际消费者，复测交互、焦点和数据展示。专项审查见[界面审查指南](review.md#界面专项审查)。

## 新增与维护主题

1. 在[主题目录](../../app/src/features/settings/theme-catalog.ts)的 `lightThemes` 或 `darkThemes` 注册唯一、稳定的 ID。`stone` 始终居首，其余先浅后深，编号由顺序生成。改名只改词条，停用的 ID 不复用于其他主题。
2. 在[中文](../../app/src/localization/messages/settings/zh-CN.json)和[英文](../../app/src/localization/messages/settings/en-US.json)维护 `settings.theme.<id>.label`、`settings.theme.<id>.description`。说明选用能辨识配色的短语。名称和编号用于展示，持久化使用 ID。
3. 在[应用色板](../../app/src/app/theme-palettes.css)按 `[data-aye-theme='…'], [data-aye-swatch='…']` 成对定义选择器。按[颜色速查](#颜色速查)提供九个输入，包含 `--aye-key-ink`。浅色可参考 `seal`，深色可参考 `nacre`。原岩灰继续走组件默认值。
4. 需要时增加选中高光 `--aye-key-light`、导航色调 `--aye-nav-tint`、面板阴影 `--aye-panel-shadow` 或背景装饰。每种新增的预设可选变量都在 `:where([data-aye-swatch])` 中用 `initial` 清除继承，防止当前主题污染其他小样。深色模式单独核对状态色、按钮前景、`color-scheme` 与原生表单的明暗。
5. 更新[主题用例](../../.dev/tests/theme.spec.ts)中的目录顺序、数量和预期显示。对照预设卡、实景、切回原岩灰和重启。新增主题应当通过现有映射适配业务页。若某页需要单独判断新 ID，回到[样式归属](#样式归属)查找缺失的语义。

## 预览与本机偏好

- **快速切换。** 「设置 → 通用」选择预设后即刻生效。`aye.settings.theme` 仅存 ID，启动时在首帧应用。空值、未知或已移除 ID 回退到 `stone`。本机存储不可用时仍能在当前会话切换。外观是设备偏好，不依赖账号、网络或工作区数据。
- **预览隔离。** [主题库](../../app/src/features/settings/ThemeLibrary.vue)仅按明暗筛选。快选卡与主题库共用由预设原色生成的本地插画和八格色条。用 `.zhijian-ui[data-aye-swatch][data-aye-mode]` 隔离明暗和变量，清除可选的阅读字体、面板和背景覆盖。[四种场景](../../app/src/features/settings/ThemeScene.vue)只渲染当前示例，不读取用户的待办、笔记或对话。对照原版时保持场景和布局，退出对照后恢复草稿。窄窗主题库使用抽屉，Esc 先退出顶层抽屉或放大预览，焦点回到触发按钮。
- **颜色编辑。** 色阶从浅到深按 `50 / 100 / 200 / 300 / 400 / 500 / 600 / 700 / 800 / 900 / 950` 展示。用轮廓标出选中项，悬停可查看色值和预设原色标记。[调色面板](../../app/src/features/settings/ThemeColors.vue)只展示当前角色的可编辑 HEX。色卡和渐变端点复用[拾色器](../../app/src/features/settings/ThemeColorField.vue)，明暗、背景和排版复用支持键盘调节的[滑块](../../app/src/features/settings/ThemeSlider.vue)。还原直接取预设值，避免反复调节导致偏色。色阶编号只用于选色，业务页面继续使用语义变量。
- **试调与恢复。** 细调只作用于预览，明确区分保存、取消、恢复单项、恢复分组与恢复全部。颜色覆盖按预设 ID 隔离，通用字体和背景样式独立保存。单纯浏览预设时可连续切换。已有细调尚未保存时，关闭或换预设前允许保存、放弃或继续编辑。
- **恢复范围。** 「恢复此项」还原当前色卡或滑块。「恢复本组」仅还原当前页签。「恢复默认」需确认，恢复当前预设的全部颜色、通用背景、阴影和排版，保留其他主题的颜色。以上都要保存才生效。
- **对比度。** [管理外观](../../app/src/features/settings/AppearanceDialog.vue)在编辑时自动检查画布、面板、浮层的纯色底与正文、辅助文字和焦点。未达下表门槛时指出问题并保留草稿，修正后才能保存。原岩灰的默认焦点与主按钮颜色分别读取。渐变、插画、透明叠层和业务图表仍要在实际页面检查。

### 本机记录

`aye.settings.theme` 延续原 ID 字符串。`aye.settings.appearance` 是独立的本机 JSON，示例如下。

```json
{
  "version": 1,
  "options": { "wall": "glow", "depth": "lightShadow", "font": "serif", "size": 16 },
  "colors": { "seal": { "accent": "#853922" } }
}
```

- `options` 对全部预设生效，字段包括 `wall`、`depth`、`font`、`size`、`leading`、`strength`、`angle`、`from`、`to`。默认值与枚举见[外观规则](../../app/src/features/settings/theme-appearance.ts)。`colors` 只存各预设 ID 下已编辑角色的 `#RRGGBB`。两组都为空时移除扩展记录。
- 读取时逐项校验 ID、枚举、颜色与数值范围，忽略无效字段。仅有旧 ID 或未存背景选项时使用首页插画。已明确保存的其他有效背景模式继续生效，启动不主动写回。遇到未知版本保留记录并阻止编辑器覆盖，快选仍可用。严禁将任意 CSS、外部 URL 或脚本写入样式。
- 保存先写扩展项，再写主题 ID，两处都成功才应用。第二步失败时尽可能恢复扩展项原值，回滚失败需提示部分写入。任一步失败均保留草稿供重试。外观与业务空间、SQLite 和云同步相互独立。

## 验收清单

| 检查 | 通过条件 |
| --- | --- |
| 颜色与层次 | 正文、辅助文字、代码注释和主按钮常规、悬停、按下文字对比度至少 4.5∶1。关键图标、焦点标记至少 3∶1。半透明颜色先与真实底色合成，渐变与插画检查文字覆盖区域内最不利的位置。另看禁用、错误和强制颜色模式。 |
| 实际使用 | 工作台看导航、装饰和菜单，归档看统计和表格，笔记看长文与选区，Agent 看气泡和代码。按影响加测梦幻助手、图表、拖放和挂到 `body` 的浮层。 |
| 键盘与窗口 | 1000 × 640 和宽窗均可完成操作。中英文、较大字号、Tab、方向键、Esc、返回焦点和减少动态效果可用。无整页横向溢出、切换闪白或内容重置。 |
| 主题与偏好 | 页面改造至少看原岩灰、彩色浅色、深色和受影响预设。公共映射与预设调整遍历全部主题，核对明暗嵌套、切换、重启、未知 ID、存储不可用及桌面透明外圈。 |

按[质量门禁](development.md#质量门禁)执行选测。页面改动验证所属模块，主题快测用 `npm run test:module -- settings`，公共主题或色板调整执行 `npm run test:workbench`。改组件包加 `npm run test:package` 和应用内 `components` 用例，改词条加 `npm run test:localization`。在 Windows 上复核涉及的原生窗口表现，交付时分开记录自动验证和人工检查结果。
