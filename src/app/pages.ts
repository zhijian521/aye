import { LayoutGrid } from '@lucide/vue'
import { ReagleIcons } from '../ui'
import type { NavigationItem } from '../ui'

interface WorkspacePage extends NavigationItem {
  description: string
}

export const workspacePages = {
  home: {
    id: 'home', label: '首页', icon: ReagleIcons.HomeIcon,
    description: '集中访问你的工具、资料和工作内容。',
  },
  components: {
    id: 'components', label: '组件库', icon: LayoutGrid,
    description: '查看可复用的界面组件、交互演示和接入示例。',
  },
  legacy: {
    id: 'legacy', label: '原版首页', icon: ReagleIcons.DashboardIcon,
    description: '打开原来的 Dashboard，保留布局和示例数据用于对照。',
  },
  settings: {
    id: 'settings', label: '设置', icon: ReagleIcons.SettingsIcon,
    description: '调整当前工作台的界面偏好。',
  },
} as const satisfies Record<string, WorkspacePage>

export type WorkspacePageId = keyof typeof workspacePages

export const railItems = [workspacePages.home, workspacePages.legacy, workspacePages.components] as const
export const workspaceGroups = [{ label: '工作空间', items: railItems }] as const
export const destinations = Object.values(workspacePages).filter(
  (page) => page.id !== 'home',
)
