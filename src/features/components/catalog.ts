import { computed, ref, shallowRef } from 'vue'

import { t } from '../../localization'

import { ZhijianIcons } from '../../ui'
import type { NavigationGroup, NavigationItem } from '../../ui'

type CatalogItem = NavigationItem & { detail: string }

const controlExamples = {
  Button: { id: 'Button', label: '按钮', icon: ZhijianIcons.StatusIcon, detail: '主按钮、次按钮、描边和幽灵按钮共用同一交互，支持图标、尺寸、加载及禁用状态。' },
  SegmentedControl: { id: 'SegmentedControl', label: '分段切换', icon: ZhijianIcons.SharedProjectsIcon, detail: '浅色与深色滑块分别复用次按钮和主按钮的材质，保留原生单选的方向键操作。' },
  Kbd: { id: 'Kbd', label: '键帽', icon: ZhijianIcons.StatusIcon, detail: '显示单键或组合键；仅提供视觉提示，不绑定快捷键。' },
  Switch: { id: 'Switch', label: '开关', icon: ZhijianIcons.DashboardIcon, detail: '用于即时开启或关闭某项偏好，支持标签、说明和禁用状态。' },
  SelectField: { id: 'SelectField', label: '下拉选择', icon: ZhijianIcons.ExploreIcon, detail: '内凹风格的单选下拉框，支持占位、禁用选项和键盘导航。' },
  TextField: { id: 'TextField', label: '文本输入', icon: ZhijianIcons.WorkspaceIcon, detail: '带标签的内凹输入框，支持说明和错误提示。' },
  Checkbox: { id: 'Checkbox', label: '复选框', icon: ZhijianIcons.SharedProjectsIcon, detail: '用于独立勾选表单或筛选项，提供常规和小号尺寸，支持键盘操作和禁用状态。' },
} as const satisfies Record<string, CatalogItem>

export type ControlExampleId = keyof typeof controlExamples

export function isControlExample(id: string): id is ControlExampleId {
  return Object.hasOwn(controlExamples, id)
}

interface CatalogGroup extends NavigationItem {
  id: keyof typeof categoryLabels
  section: keyof typeof directorySections
  description: string
  items: readonly CatalogItem[]
}

const directorySections = { basics: 'nav.componentBasics', resources: 'nav.componentResources' } as const
const categoryLabels = { navigation: 'nav.componentNavigation', controls: 'nav.componentControls', content: 'nav.componentContent',
  feedback: 'nav.componentFeedback', charts: 'nav.componentCharts', patterns: 'nav.componentPatterns', icons: 'nav.componentIcons' } as const

export const componentGroups: readonly CatalogGroup[] = [
  { id: 'navigation', section: 'basics', label: '布局导航', icon: ZhijianIcons.SidebarToggleIcon, description: '应用外壳、侧栏、标签页、分页与文件树。', items: [
    { id: 'AppShell', label: '三栏布局', icon: ZhijianIcons.SidebarToggleIcon, detail: '与桌面工作台一致：一级入口切换二级菜单，顶栏和内容面板左对齐，可直接收起侧栏。' },
    { id: 'IconRail', label: '图标栏', icon: ZhijianIcons.HomeIcon, detail: '试着点击图标，在同一位置切换工作区入口。' },
    { id: 'RailFlyout', label: '浮出导航', icon: ZhijianIcons.SidebarToggleIcon, detail: '悬停、点击或按右／下方向键打开分组导航。' },
    { id: 'ActionMenu', label: '紧凑操作菜单', icon: ZhijianIcons.ReviewIcon, detail: '卡片的少量操作用小浮层承载；悬停、点击或按方向键打开。' },
    { id: 'SidebarNav', label: '分组导航', icon: ZhijianIcons.DashboardIcon, detail: '点击或用键盘选择分组中的条目，查看同一块底板在分组间的移动。' },
    { id: 'SidebarToggle', label: '侧栏开关', icon: ZhijianIcons.SidebarToggleIcon, detail: '悬停或用 Tab 键聚焦，查看统一提示；展开时深色竖条在左，收起时在右，操作名称同步切换。' },
    { id: 'Tabs', label: '标签页', icon: ZhijianIcons.SharedProjectsIcon, detail: '点击标签或用方向键切换，面板内容随当前标签变化。' },
    { id: 'Pagination', label: '分页', icon: ZhijianIcons.ReviewIcon, detail: '翻页箭头复用图标按钮，当前页用深灰底板标记。支持默认和小尺寸，总页数未知时只展示可到达的页码。' },
    { id: 'DocumentTree', label: '文件树', icon: ZhijianIcons.FolderOpenIcon, detail: '点击名称选中文档或文件夹，使用箭头展开子节点。搜索保留匹配节点及其父级。' },
  ] },
  { id: 'controls', section: 'basics', label: '按钮表单', icon: ZhijianIcons.SharedProjectsIcon, description: '对照按钮样式，试用输入、选择与开关。', items: [
    controlExamples.Button,
    { id: 'IconButton', label: '图标按钮', icon: ZhijianIcons.UpdatesIcon, detail: '复用按钮的尺寸与焦点规则；支持小号、禁用、加载和装饰提醒点。' },
    controlExamples.SegmentedControl,
    controlExamples.Kbd,
    { id: 'SearchField', label: '搜索框', icon: ZhijianIcons.ExploreIcon, detail: '工作台默认使用占满可用宽度的内凹搜索。试着输入，对比可选的描边样式。' },
    controlExamples.TextField,
    controlExamples.SelectField,
    controlExamples.Switch,
    { id: 'DateTimeField', label: '日期时间', icon: ZhijianIcons.WorkspaceIcon, detail: '通过工作台选择面板选日期、月份和时间，也可直接键盘输入。' },
    { id: 'TextareaField', label: '多行文本', icon: ZhijianIcons.WorkspaceIcon, detail: '用于长文本和只读原文，支持说明、错误状态和调整高度。' },
    { id: 'FileField', label: '文件选择', icon: ZhijianIcons.FolderOpenIcon, detail: '选择或清除本地文件；只向宿主报告所选文件，不读取或上传。' },
    controlExamples.Checkbox,
    { id: 'ActionRow', label: '操作行', icon: ZhijianIcons.SharedProjectsIcon, detail: '适合报告入口、展开操作或其他整行按钮，支持前置图标。' },
  ] },
  { id: 'content', section: 'basics', label: '内容容器', icon: ZhijianIcons.LibraryIcon, description: '组织页面标题、资料卡片、列表与面板。', items: [
    { id: 'PageHeading', label: '页面标题', icon: ZhijianIcons.SidebarToggleIcon, detail: '组合标题、说明和右侧操作，可按页面层级使用不同级别的标题。' },
    { id: 'SectionHeader', label: '区块标题', icon: ZhijianIcons.SidebarToggleIcon, detail: '区块使用说明和尾部操作的统一对齐，狭窄时自然换行。' },
    { id: 'SurfacePanel', label: '内容面板', icon: ZhijianIcons.WorkspaceIcon, detail: '支持浮起、反光和浅底三种面板材质，可加上四角的双线装饰。' },
    { id: 'Disclosure', label: '折叠区', icon: ZhijianIcons.SidebarToggleIcon, detail: '原生折叠区保留键盘操作，不额外绘制卡片底板。' },
    { id: 'ProfileHeader', label: '账号头部', icon: ZhijianIcons.ReviewIcon, detail: '对比工作台侧栏的展开资料和顶栏紧凑资料，也可试用可选的账号菜单。' },
    { id: 'ShortcutCard', label: '快捷入口卡片', icon: ZhijianIcons.LibraryIcon, detail: '工作台同款四角浮起卡片，可配置入口图标与说明，宽度不足时自动换列。' },
    { id: 'QueueItem', label: '队列条目', icon: ZhijianIcons.ReviewIcon, detail: '对照浅底、浮起和反光三种材质；展开可查看详情与操作。' },
  ] },
  { id: 'feedback', section: 'basics', label: '状态反馈', icon: ZhijianIcons.StatusIcon, description: '呈现提醒、状态、空结果、加载与弹窗。', items: [
    { id: 'StatusBadge', label: '状态标签', icon: ZhijianIcons.StatusIcon, detail: '平面与立体两种低亮标签，通过文字表达状态；圆点只作辅助。' },
    { id: 'CountBadge', label: '计数徽标', icon: ZhijianIcons.StatusIcon, detail: '显示数量，并根据数字位数自动拓宽，也可显示零。' },
    { id: 'IndicatorDot', label: '提醒圆点', icon: ZhijianIcons.UpdatesIcon, detail: '作为图标或文字的视觉提示，不代替可见状态或可访问名称。' },
    { id: 'MessageHost', label: '消息提示', icon: ZhijianIcons.StatusIcon, detail: '操作后的短时悬浮反馈，可自动消失或手动关闭，不挤动页面。' },
    { id: 'InlineNotice', label: '内联提示', icon: ZhijianIcons.StatusIcon, detail: '在内容旁呈现提示及可选操作，颜色有语义，但不会自动打断读屏。' },
    { id: 'StatusRow', label: '紧凑状态行', icon: ZhijianIcons.SharedProjectsIcon, detail: '将标题、说明、活动条和状态组合为同一行，也可用于较窄的列表。' },
    { id: 'ConfirmDialog', label: '确认弹窗', icon: ZhijianIcons.ReviewIcon, detail: '取消优先；确认后由宿主控制等待、错误与关闭。' },
    { id: 'Dialog', label: '弹窗', icon: ZhijianIcons.WorkspaceIcon, detail: '体验原生模态、键盘焦点、页脚和保存时的关闭保护。' },
    { id: 'EmptyState', label: '空状态', icon: ZhijianIcons.FolderOpenIcon, detail: '展示空结果的标题、说明和下一步操作。' },
    { id: 'LoadingState', label: '加载骨架', icon: ZhijianIcons.ActivityIcon, detail: '用状态文字和骨架占位展示真实的等待状态。可切换体验加载与内容。' },
  ] },
  { id: 'charts', section: 'resources', label: '数据可视化', icon: ZhijianIcons.ActivityIcon, description: '在同一页查看指标、活动记录和各类图表。', items: [
    { id: 'DotDistributionChart', label: '点阵分布图', icon: ZhijianIcons.ActivityIcon, detail: '显示已发生与计划次数、当前时段及事件。悬停任意时段查看原始次数，也可展开数据表。' },
    { id: 'IsometricBarChart', label: '等距柱状图', icon: ZhijianIcons.WorkspaceIcon, detail: '以立体实面、虚线轮廓区分已运行与计划，标出当前时间和事件。展开数据表可查看精确次数。' },
    { id: 'DataTable', label: '数据表', icon: ZhijianIcons.DashboardIcon, detail: '展示精确的行列数据，数字右对齐，窄窗可横向查看。' },
    { id: 'MetricCard', label: '指标卡片', icon: ZhijianIcons.ActivityIcon, detail: '展示指标单位、比较方向与比较基准，支持独立卡片和面板内平铺两种布局。' },
    { id: 'MetricBreakdown', label: '指标明细', icon: ZhijianIcons.DashboardIcon, detail: '用紧凑的标签与对齐数值解释主指标；单位和正负号由调用方提供。' },
    { id: 'ProgressIndicator', label: '进度指示', icon: ZhijianIcons.ActivityIcon, detail: '用环形或分段刻度表示进度，缺失值不会被读作零。' },
    { id: 'ActivityStrip', label: '活动条', icon: ZhijianIcons.ActivityIcon, detail: '以等距刻度展示由旧到新的记录，区分正常、异常与缺失。' },
  ] },
  { id: 'patterns', section: 'resources', label: '组合样板', icon: ZhijianIcons.DashboardIcon, description: '查看多个组件组合成的完整界面。', items: [
    { id: 'OverviewPattern', label: '总览样板', icon: ZhijianIcons.DashboardIcon, detail: '用工作流示例演示指标、时间分布、状态列表与待处理队列如何组合。' },
    { id: 'IsometricBarPattern', label: '等距柱图实验', icon: ZhijianIcons.WorkspaceIcon, detail: '用同一组 24 小时数据对照等距柱状图和点阵分布图，比较两种图形的呈现方式。' },
  ] },
  { id: 'icons', section: 'resources', label: '图标资源', icon: ZhijianIcons.WorkspaceIcon, description: '查看项目使用的图标及其组件名。', items: [
    { id: 'ZhijianIcons', label: '双灰阶图标', icon: ZhijianIcons.WorkspaceIcon, detail: '应用的双灰阶图形与单线操作符号；侧栏两个方向共用同一图标。' },
  ] },
]

export const componentCatalog = componentGroups.flatMap(group => group.items.map(item => ({ ...item, categoryId: group.id })))

export const componentNavigation = computed<readonly NavigationGroup[]>(() => Object.entries(directorySections).map(([section, label]) => ({
  label: t(label),
  items: componentGroups.filter(group => group.section === section).map(({ id, icon }) => ({ id, label: t(categoryLabels[id]), icon })),
})))

export function searchComponents(query: string) {
  const term = query.trim().toLowerCase()
  return componentGroups.map(({ id, label, items }) => ({
    label: t(categoryLabels[id]),
    items: items.filter(item => `${item.id} ${item.label} ${label} ${t(categoryLabels[id])}`.toLowerCase().includes(term))
      .map(({ id, icon }) => ({ id, label: id, icon })),
  })).filter(({ items }) => items.length)
}

export interface ComponentLocation {
  categoryId: string
  exampleId?: string
}

export function useComponentDirectory() {
  const category = ref<string>(componentGroups[0].id)
  const navigationRequest = shallowRef<ComponentLocation>()

  function selectCategory(id: string) {
    category.value = id
    navigationRequest.value = { categoryId: id }
  }

  function selectExample(id: string) {
    const entry = componentCatalog.find(item => item.id === id)
    if (!entry) return
    category.value = entry.categoryId
    navigationRequest.value = { categoryId: entry.categoryId, exampleId: id }
  }

  function completeNavigation(request: ComponentLocation) {
    if (navigationRequest.value === request) navigationRequest.value = undefined
  }

  return { category, navigationRequest, selectCategory, selectExample, completeNavigation }
}
