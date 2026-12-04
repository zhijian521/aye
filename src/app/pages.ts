import { LayoutGrid, Wrench } from '@lucide/vue'
import { ZhijianIcons } from '../ui'
import type { NavigationGroup, NavigationItem } from '../ui'

interface WorkspacePage extends NavigationItem {
  description: string
}

export const workspacePages = {
  home: {
    id: 'home', label: '首页', icon: ZhijianIcons.HomeIcon,
    description: '集中访问你的工具、资料和工作内容。',
  },
  legacy: {
    id: 'legacy', label: '原版首页', icon: ZhijianIcons.DashboardIcon,
    description: '打开原来的 Dashboard，保留布局和示例数据用于对照。',
  },
  'tools-overview': {
    id: 'tools-overview', label: '工具总览', icon: Wrench,
    description: '查看并打开已接入 Aye 的工具。',
  },
  components: {
    id: 'components', label: '组件库', icon: LayoutGrid,
    description: '查看可复用的界面组件、交互演示和接入示例。',
  },
  settings: {
    id: 'settings', label: '外观', icon: ZhijianIcons.SettingsIcon,
    description: '调整当前工作台的界面偏好。',
  },
} as const satisfies Record<string, WorkspacePage>

export type WorkspacePageId = keyof typeof workspacePages

type WorkspaceSection = NavigationItem & {
  pages: readonly [WorkspacePageId, ...WorkspacePageId[]]
}

export const workspaceSections = {
  workbench: {
    id: 'workbench', label: '工作台', icon: ZhijianIcons.HomeIcon,
    pages: ['home'],
  },
  tools: {
    id: 'tools', label: '工具', icon: Wrench,
    pages: ['tools-overview', 'components'],
  },
  legacy: { ...workspacePages.legacy, pages: ['legacy'] },
  settings: {
    id: 'settings', label: '设置', icon: ZhijianIcons.SettingsIcon,
    pages: ['settings'],
  },
} as const satisfies Record<string, WorkspaceSection>

export type WorkspaceSectionId = keyof typeof workspaceSections

export const railItems = Object.values(workspaceSections).filter((section) => section.id !== 'settings')

export function getPageSection(page: WorkspacePageId) {
  // A page belongs to exactly one section; the original dashboard provides its own sidebar.
  return (Object.values(workspaceSections) as WorkspaceSection[])
    .find((section) => section.pages.includes(page))!
}

export function getSidebarGroups(section: WorkspaceSection): readonly NavigationGroup[] {
  return [{ label: section.label, items: section.pages.map((page) => workspacePages[page]) }]
}

export const overviewPages = {
  home: {
    title: 'Aye', linksTitle: '快捷入口', showCount: true,
    destinations: [workspacePages['tools-overview'], workspacePages.legacy,
      { ...workspacePages.settings, label: '设置' }],
  },
  'tools-overview': {
    title: '工具总览', linksTitle: '已接入的工具', showCount: false,
    destinations: workspaceSections.tools.pages.slice(1).map((page) => workspacePages[page]),
  },
} as const
