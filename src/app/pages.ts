import { LayoutGrid } from '@lucide/vue'
import { defineAsyncComponent, h, ref } from 'vue'
import type { AsyncComponentLoader, Component, Ref, VNode } from 'vue'

import ComponentIndex from '../features/components/ComponentIndex.vue'
import { componentCatalog } from '../features/components/catalog'
import LegacySidebar from '../features/legacy-home/LegacySidebar.vue'
import SettingsPage from '../features/settings/SettingsPage.vue'
import WorkbenchHome from '../features/workbench/WorkbenchHome.vue'
import { EmptyState, LoadingState, ZhijianIcons } from '../ui'
import type { NavigationItem, ShortcutItem } from '../ui'

export interface WorkspacePage extends Omit<NavigationItem, 'id'> {
  description: string
  entry: 'rail' | 'settings'
  entryLabel?: string
  homeOrder?: number
  desktopKey?: string
  showProfile?: boolean
  legacyLayout?: boolean
  sidebar: { label: string; group: string } | (() => VNode)
  content: (context: PageContentContext) => VNode
  subpage?: { selected: Ref<string>; resetOnEntry?: string; revealOnSelection?: boolean }
}

interface PageContentContext {
  description: string
  homeDestinations: readonly ShortcutItem[]
}

interface WorkspaceContext {
  desktop: boolean
  navigate: (id: string) => void
  sidebarOpen: Ref<boolean>
}

export function createWorkspacePages({ desktop, navigate, sidebarOpen }: WorkspaceContext) {
  const legacyLanding = 'dashboard'
  const legacyPage = ref(legacyLanding)
  const selectedComponent = ref<string>(componentCatalog[0].id)
  const ComponentGallery = loadPreview(() => import('../features/components/ComponentGallery.vue'))
  const LegacyDashboard = loadPreview(() => import('../features/legacy-home/LegacyDashboard.vue'))

  const pages = {
    home: {
      label: '首页', icon: ZhijianIcons.HomeIcon, entry: 'rail', entryLabel: '工作台', desktopKey: '1', showProfile: true,
      description: '从这里打开常用入口，集中访问你的工作内容。',
      sidebar: { label: '工作台二级导航', group: '工作台' },
      content: ({ description, homeDestinations }) => h(WorkbenchHome, {
        description, destinations: homeDestinations, onNavigate: navigate,
      }),
    },
    legacy: {
      label: '原版首页', icon: ZhijianIcons.DashboardIcon, entry: 'rail', homeOrder: 2, legacyLayout: true,
      description: '打开原来的 Dashboard，保留布局和示例数据用于对照。',
      sidebar: () => h(LegacySidebar, {
        desktop,
        modelValue: legacyPage.value,
        'onUpdate:modelValue': (id) => { legacyPage.value = id },
      }),
      content: () => h(LegacyDashboard, { activePage: legacyPage.value }),
      subpage: { selected: legacyPage, resetOnEntry: legacyLanding, revealOnSelection: true },
    },
    components: {
      label: '组件库', icon: LayoutGrid, entry: 'rail', homeOrder: 1, desktopKey: '2',
      description: '按类别查看可复用组件、交互演示和接入示例。',
      sidebar: () => h(ComponentIndex, {
        class: 'workspace-sidebar',
        modelValue: selectedComponent.value,
        'onUpdate:modelValue': (id) => { selectedComponent.value = id },
      }),
      content: () => h(ComponentGallery, { selected: selectedComponent.value }),
      subpage: { selected: selectedComponent },
    },
    settings: {
      label: '外观', icon: ZhijianIcons.SettingsIcon, entry: 'settings', entryLabel: '设置', homeOrder: 3,
      description: '调整当前工作台的界面偏好。',
      sidebar: { label: '设置二级导航', group: '设置' },
      content: ({ description }) => h(SettingsPage, {
        description,
        sidebarOpen: sidebarOpen.value,
        'onUpdate:sidebarOpen': (open) => { sidebarOpen.value = open },
      }),
    },
  } satisfies Record<string, WorkspacePage>

  const entries = Object.entries<WorkspacePage>(pages).map(([id, page]) => ({
    ...page,
    link: { id, label: page.entryLabel ?? page.label, icon: page.icon, description: page.description },
  }))
  const railItems = entries.filter(({ entry }) => entry === 'rail').map(({ link }) => link)
  const settingsItem = entries.find(({ entry }) => entry === 'settings')?.link
  const homeDestinations = entries
    .flatMap(({ homeOrder, link }) => homeOrder === undefined ? [] : [{ homeOrder, link }])
    .sort((a, b) => a.homeOrder - b.homeOrder)
    .map(({ link }) => link)

  const desktopShortcuts = new Map(entries.flatMap(({ desktopKey, link }) => desktopKey ? [[desktopKey, link.id]] : []))

  function isPageId(id: string): id is keyof typeof pages {
    return Object.hasOwn(pages, id)
  }

  return { pages, railItems, settingsItem, homeDestinations, desktopShortcuts, isPageId }
}

function loadPreview<T extends Component>(loader: AsyncComponentLoader<T>) {
  return defineAsyncComponent({
    loader,
    // 窄窗口在导航定位时需要已经渲染的内容来占位。
    delay: 0,
    loadingComponent: () => h('div', { class: 'workbench-view' }, [h(LoadingState, { label: '正在加载页面…' })]),
    errorComponent: () => h(EmptyState, {
      class: 'workbench-view',
      role: 'alert',
      title: '页面加载失败',
      description: '请返回工作台，或重新打开 Aye 后再试。',
    }),
  })
}
