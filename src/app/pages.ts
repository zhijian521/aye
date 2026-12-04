import { LayoutGrid } from '@lucide/vue'
import { ZhijianIcons } from '../ui'
import type { NavigationGroup, NavigationItem } from '../ui'

export const workspacePages = {
  home: {
    id: 'home', label: '首页', icon: ZhijianIcons.HomeIcon,
    description: '从这里打开常用入口，集中访问你的工作内容。',
  },
  legacy: {
    id: 'legacy', label: '原版首页', icon: ZhijianIcons.DashboardIcon,
    description: '打开原来的 Dashboard，保留布局和示例数据用于对照。',
  },
  components: {
    id: 'components', label: '组件库', icon: LayoutGrid,
    description: '按类别查看可复用组件、交互演示和接入示例。',
  },
  settings: {
    id: 'settings', label: '外观', icon: ZhijianIcons.SettingsIcon,
    description: '调整当前工作台的界面偏好。',
  },
} as const satisfies Record<string, NavigationItem & { description: string }>

export type WorkspacePageId = keyof typeof workspacePages

export const railItems = [
  { ...workspacePages.home, label: '工作台' },
  workspacePages.legacy,
  workspacePages.components,
] as const

export const sidebarGroups = {
  home: [{ label: '工作台', items: [workspacePages.home] }],
  settings: [{ label: '设置', items: [workspacePages.settings] }],
} as const satisfies Record<'home' | 'settings', readonly NavigationGroup[]>

export const homeDestinations = [
  workspacePages.components,
  workspacePages.legacy,
  { ...workspacePages.settings, label: '设置' },
] as const
