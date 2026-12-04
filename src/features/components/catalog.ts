import { ZhijianIcons } from '../../ui'
import type { NavigationItem } from '../../ui'

const catalogGroups = [
  { label: '布局与导航', items: [
    { id: 'AppShell', label: '三栏布局', icon: ZhijianIcons.SidebarToggleIcon, detail: '组合图标栏、侧栏和内容区，也可以用独立插槽加一条跨栏的顶部工具栏。' },
    { id: 'IconRail', label: '图标栏', icon: ZhijianIcons.HomeIcon, detail: '试着点击图标，在同一位置切换工作区入口。' },
    { id: 'SidebarNav', label: '分组导航', icon: ZhijianIcons.DashboardIcon, detail: '通过数据配置分组、图标和计数徽标，点击条目查看选中效果。' },
    { id: 'ProfileHeader', label: '账号头部', icon: ZhijianIcons.ReviewIcon, detail: '显示头像、姓名和邮箱。展开账号菜单可以看到插槽效果。' },
  ] },
  { label: '输入与数据', items: [
    { id: 'SearchField', label: '搜索框', icon: ZhijianIcons.ExploreIcon, detail: '内凹和描边两种样式绑定同一个值，可直接输入试用。' },
    { id: 'DocumentTree', label: '文件树', icon: ZhijianIcons.FolderOpenIcon, detail: '点击文件夹展开或选中。输入关键词可过滤节点并显示其父级。' },
    { id: 'Tabs', label: '标签页', icon: ZhijianIcons.SharedProjectsIcon, detail: '点击标签或用方向键切换，面板内容随当前标签变化。' },
    { id: 'MetricCard', label: '指标卡片', icon: ZhijianIcons.ActivityIcon, detail: '展示指标名称、数值与变化率。调整下方数值可更新示例。' },
    { id: 'CountBadge', label: '计数徽标', icon: ZhijianIcons.StatusIcon, detail: '显示数量，并根据数字位数自动拓宽，也可显示零。' },
  ] },
  { label: '内容与状态', items: [
    { id: 'PageHeading', label: '页面标题', icon: ZhijianIcons.SidebarToggleIcon, detail: '组合标题、说明和右侧操作，可按页面层级使用不同级别的标题。' },
    { id: 'SurfacePanel', label: '内容面板', icon: ZhijianIcons.WorkspaceIcon, detail: '支持浮起、反光和浅底三种面板材质，可加上参考图里的角标细节。' },
    { id: 'ActionRow', label: '操作行', icon: ZhijianIcons.SharedProjectsIcon, detail: '适合报告入口、展开操作或其他整行按钮，支持前置图标。' },
    { id: 'EmptyState', label: '空状态', icon: ZhijianIcons.FolderOpenIcon, detail: '展示空结果的标题、说明和下一步操作。' },
    { id: 'LoadingState', label: '加载骨架', icon: ZhijianIcons.ActivityIcon, detail: '用状态文字和骨架占位展示真实的等待状态。可切换体验加载与内容。' },
  ] },
  { label: '图标', items: [
    { id: 'ZhijianIcons', label: '描边图标', icon: ZhijianIcons.WorkspaceIcon, detail: '项目公开导出的 SVG 图标，名称可用于在 Vue 组件中引用。' },
  ] },
] as const satisfies readonly { label: string; items: readonly (NavigationItem & { detail: string })[] }[]

export const componentGroups = catalogGroups.map((group) => ({
  label: group.label,
  items: group.items.map((item) => ({ ...item, label: item.id })),
}))

export const componentCatalog = catalogGroups.flatMap((group) => [...group.items])
