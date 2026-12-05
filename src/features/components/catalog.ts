import { ZhijianIcons } from '../../ui'
import type { NavigationItem } from '../../ui'

type CatalogItem = NavigationItem & { detail: string }

const controlExamples = [
  { id: 'Button', label: '按钮', icon: ZhijianIcons.StatusIcon, detail: '主按钮、次按钮、描边和幽灵按钮共用同一交互，支持图标、尺寸、加载及禁用状态。' },
  { id: 'SegmentedControl', label: '分段切换', icon: ZhijianIcons.SharedProjectsIcon, detail: '浅色与深色滑块分别复用次按钮和主按钮的材质，保留原生单选的方向键操作。' },
  { id: 'Kbd', label: '键帽', icon: ZhijianIcons.StatusIcon, detail: '显示单键或组合键；仅提供视觉提示，不绑定快捷键。' },
  { id: 'Switch', label: '开关', icon: ZhijianIcons.DashboardIcon, detail: '用于即时开启或关闭某项偏好，支持标签、说明和禁用状态。' },
  { id: 'SelectField', label: '下拉选择', icon: ZhijianIcons.ExploreIcon, detail: '内凹风格的单选下拉框，支持占位、禁用选项和键盘导航。' },
  { id: 'TextField', label: '文本输入', icon: ZhijianIcons.WorkspaceIcon, detail: '带标签的内凹输入框，支持说明和错误提示。' },
  { id: 'Checkbox', label: '复选框', icon: ZhijianIcons.SharedProjectsIcon, detail: '用于独立勾选表单或筛选项，支持键盘操作和禁用状态。' },
] as const satisfies readonly CatalogItem[]

export type ControlExampleId = (typeof controlExamples)[number]['id']

export function isControlExample(id: string): id is ControlExampleId {
  return controlExamples.some((item) => item.id === id)
}

export const componentGroups = [
  { label: '布局与导航', items: [
    { id: 'AppShell', label: '三栏布局', icon: ZhijianIcons.SidebarToggleIcon, detail: '与桌面工作台一致：一级入口切换二级菜单，顶栏和内容面板左对齐，可直接收起侧栏。' },
    { id: 'IconRail', label: '图标栏', icon: ZhijianIcons.HomeIcon, detail: '试着点击图标，在同一位置切换工作区入口。' },
    { id: 'RailFlyout', label: '浮出导航', icon: ZhijianIcons.SidebarToggleIcon, detail: '悬停或按右箭头查看分组导航，直接点击示例按钮则进入第一项。' },
    { id: 'SidebarNav', label: '分组导航', icon: ZhijianIcons.DashboardIcon, detail: '点击或用键盘选择分组中的条目，查看同一块底板在分组间的移动。' },
    { id: 'SidebarToggle', label: '侧栏开关', icon: ZhijianIcons.SidebarToggleIcon, detail: '悬停或用 Tab 键聚焦，查看统一提示；收起与展开各自显示对应的操作名称。' },
    { id: 'ProfileHeader', label: '账号头部', icon: ZhijianIcons.ReviewIcon, detail: '对比工作台侧栏的展开资料和顶栏紧凑资料，也可试用可选的账号菜单。' },
  ] },
  { label: '基础控件', items: [
    ...controlExamples,
    { id: 'IconButton', label: '图标按钮', icon: ZhijianIcons.UpdatesIcon, detail: '复用按钮的尺寸与焦点规则；支持小号、禁用、加载和装饰提醒点。' },
  ] },
  { label: '输入与数据', items: [
    { id: 'SearchField', label: '搜索框', icon: ZhijianIcons.ExploreIcon, detail: '工作台默认使用占满可用宽度的内凹搜索。试着输入，对比可选的描边样式。' },
    { id: 'DocumentTree', label: '文件树', icon: ZhijianIcons.FolderOpenIcon, detail: '点击文件夹展开或选中。输入关键词可过滤节点并显示其父级。' },
    { id: 'Tabs', label: '标签页', icon: ZhijianIcons.SharedProjectsIcon, detail: '点击标签或用方向键切换，面板内容随当前标签变化。' },
    { id: 'MetricCard', label: '指标卡片', icon: ZhijianIcons.ActivityIcon, detail: '展示指标单位、比较方向与比较基准，支持独立卡片和面板内平铺两种布局。' },
  ] },
  { label: '数据可视化', items: [
    { id: 'DotDistributionChart', label: '点阵分布图', icon: ZhijianIcons.ActivityIcon, detail: '显示已发生与计划次数、当前时段及事件。切换场景并展开数据表，核对缺失和大计数。' },
    { id: 'BarChart', label: '二维柱图', icon: ZhijianIcons.DashboardIcon, detail: '共用零线比较正负数，区分零值和缺失，支持纯负值与空数据场景。' },
  ] },
  { label: '内容容器', items: [
    { id: 'SectionHeader', label: '区块标题', icon: ZhijianIcons.SidebarToggleIcon, detail: '区块使用说明和尾部操作的统一对齐，狭窄时自然换行。' },
    { id: 'QueueItem', label: '队列条目', icon: ZhijianIcons.ReviewIcon, detail: '编号、时间与标题组成可展开摘要，详情和操作由使用方提供。' },
    { id: 'PageHeading', label: '页面标题', icon: ZhijianIcons.SidebarToggleIcon, detail: '组合标题、说明和右侧操作，可按页面层级使用不同级别的标题。' },
    { id: 'Dialog', label: '弹窗', icon: ZhijianIcons.WorkspaceIcon, detail: '体验原生模态、键盘焦点、页脚和保存时的关闭保护。' },
    { id: 'SurfacePanel', label: '内容面板', icon: ZhijianIcons.WorkspaceIcon, detail: '支持浮起、反光和浅底三种面板材质，可加上四角的双线装饰。' },
    { id: 'ShortcutCard', label: '快捷入口卡片', icon: ZhijianIcons.LibraryIcon, detail: '工作台同款四角浮起卡片，可配置入口图标与说明，宽度不足时自动换列。' },
    { id: 'ActionRow', label: '操作行', icon: ZhijianIcons.SharedProjectsIcon, detail: '适合报告入口、展开操作或其他整行按钮，支持前置图标。' },
  ] },
  { label: '状态与反馈', items: [
    { id: 'StatusBadge', label: '状态标签', icon: ZhijianIcons.StatusIcon, detail: '通过文字表达中性、成功、等待、警告和失败；图标与圆点仅作为辅助信息。' },
    { id: 'InlineNotice', label: '内联提示', icon: ZhijianIcons.StatusIcon, detail: '在内容旁呈现提示及可选操作，颜色有语义，但不会自动打断读屏。' },
    { id: 'IndicatorDot', label: '提醒圆点', icon: ZhijianIcons.UpdatesIcon, detail: '作为图标或文字的视觉提示，不代替可见状态或可访问名称。' },
    { id: 'ActivityStrip', label: '活动条', icon: ZhijianIcons.ActivityIcon, detail: '以等距刻度展示由旧到新的记录，区分正常、异常与缺失。' },
    { id: 'StatusRow', label: '紧凑状态行', icon: ZhijianIcons.SharedProjectsIcon, detail: '将标题、说明、活动条和状态组合为同一行，也可用于较窄的列表。' },
    { id: 'CountBadge', label: '计数徽标', icon: ZhijianIcons.StatusIcon, detail: '显示数量，并根据数字位数自动拓宽，也可显示零。' },
    { id: 'EmptyState', label: '空状态', icon: ZhijianIcons.FolderOpenIcon, detail: '展示空结果的标题、说明和下一步操作。' },
    { id: 'LoadingState', label: '加载骨架', icon: ZhijianIcons.ActivityIcon, detail: '用状态文字和骨架占位展示真实的等待状态。可切换体验加载与内容。' },
  ] },
  { label: '组合样板', items: [
    { id: 'IsometricBarPattern', label: '等距柱图实验', icon: ZhijianIcons.WorkspaceIcon, detail: '比较参考图中的等距立体效果和同一组数据的二维柱图；不作为精确对比默认。' },
    { id: 'OverviewPattern', label: '总览样板', icon: ZhijianIcons.DashboardIcon, detail: '用工作流示例演示指标、时间分布、状态列表与待处理队列如何组合。' },
  ] },
  { label: '图标', items: [
    { id: 'ZhijianIcons', label: '描边图标', icon: ZhijianIcons.WorkspaceIcon, detail: '项目公开导出的 SVG 图标，名称可用于在 Vue 组件中引用。' },
  ] },
] as const satisfies readonly { label: string; items: readonly CatalogItem[] }[]

export const componentCatalog = componentGroups.flatMap(({ label, items }) => items.map((item) => ({ ...item, category: label })))

export function componentNavigation(query = '') {
  const term = query.trim().toLowerCase()
  return componentGroups.map(({ label, items }) => ({
    label,
    items: (term ? items.filter((item) => `${item.id} ${item.label} ${label}`.toLowerCase().includes(term)) : items)
      .map(({ id, icon }) => ({ id, label: id, icon })),
  })).filter(({ items }) => items.length)
}
