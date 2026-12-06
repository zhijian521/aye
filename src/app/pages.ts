import { defineAsyncComponent, h, ref, shallowRef, watch } from 'vue'
import type { AsyncComponentLoader, Component, Ref, VNode } from 'vue'

import { desktopCharacterStore } from '../desktop/character-store'
import { desktopEconomy } from '../desktop/economy-store'
import { desktopEarningsStore } from '../desktop/earnings-store'
import { desktopGoalStore } from '../desktop/goal-store'
import { desktopMaintenanceViewer } from '../desktop/maintenance'
import { desktopOcr } from '../desktop/ocr'
import { desktopWindowCapture } from '../desktop/window-capture'
import ComponentIndex from '../features/components/ComponentIndex.vue'
import { componentNavigation, useComponentDirectory } from '../features/components/catalog'
import SettingsPage from '../features/settings/SettingsPage.vue'
import type { Alarms } from '../features/fantasy-assistant/tools/alarms'
import WorkbenchHome from '../features/workbench/WorkbenchHome.vue'
import { EmptyState, LoadingState, ZhijianIcons } from '../ui'
import type { NavigationGroup, NavigationItem, ShortcutItem } from '../ui'
import FantasyAssistantIcon from './FantasyAssistantIcon.vue'

export interface WorkspacePage extends Omit<NavigationItem, 'id'> {
  description: string
  entry: 'rail' | 'settings'
  entryLabel?: string
  homeOrder?: number
  desktopKey?: string
  showProfile?: boolean
  sidebar: { label: string; groups: readonly NavigationGroup[]; render?: () => VNode }
  content: (context: PageContentContext) => VNode
  subpage?: { selected: Ref<string>; resetOnEntry?: string; childMenu?: { parentId: string; items: readonly NavigationItem[] } }
}

interface PageContentContext {
  label: string
  description: string
  homeDestinations: readonly ShortcutItem[]
}

interface WorkspaceContext {
  desktop: boolean
  navigate: (id: string) => void
  sidebarOpen: Ref<boolean>
  alarms: Alarms
  accountSettings: () => VNode
  serviceSettings: () => VNode
}

const homeItem = { id: 'home', label: '首页', icon: ZhijianIcons.HomeIcon }
const agentOverview = { id: 'agent', label: 'Agent 概览', icon: ZhijianIcons.AgentIcon }
const generalItem = { id: 'settings', label: '通用', icon: ZhijianIcons.SettingsIcon }
const earningsItem = { id: 'earnings', label: '收益账本', icon: ZhijianIcons.BookOpenIcon }
const toolboxItem = { id: 'tools', label: '工具箱', icon: ZhijianIcons.ToolboxIcon }
const maintenanceItem = { id: 'maintenance-notices', label: '维护公告', icon: ZhijianIcons.MegaphoneIcon }
const toolboxItems: readonly NavigationItem[] = [
  maintenanceItem,
  { id: 'activity-calendar', label: '活动日历', icon: ZhijianIcons.CalendarIcon },
  { id: 'growth-calculator', label: '养成计算器', icon: ZhijianIcons.CalculatorIcon },
]
const fantasyAssistantGroups: readonly NavigationGroup[] = [
  { items: [{ id: 'overview', label: '总览', icon: ZhijianIcons.OverviewIcon }] },
  { label: '记账经营', items: [
    earningsItem,
    { id: 'accounts', label: '经营收支', icon: ZhijianIcons.WalletIcon },
    { id: 'prices', label: '物价行情', icon: ZhijianIcons.ChartLineIcon },
    { id: 'warehouse', label: '仓库', icon: ZhijianIcons.ArchiveIcon },
  ] },
  { label: '角色养成', items: [
    { id: 'characters', label: '角色档案', icon: ZhijianIcons.CharactersIcon },
    { id: 'goals', label: '养成目标', icon: ZhijianIcons.TargetIcon },
  ] },
  { label: '游戏日常', items: [
    { id: 'ghost-hunt', label: '捉鬼助手', icon: ZhijianIcons.MapPinIcon },
    { id: 'game-reminders', label: '游戏提醒', icon: ZhijianIcons.UpdatesIcon },
    { id: 'alarm', label: '定时提醒', icon: ZhijianIcons.AlarmClockIcon },
  ] },
  { label: '资料工具', items: [
    { id: 'game-resources', label: '游戏图鉴', icon: ZhijianIcons.LibraryIcon },
    toolboxItem,
  ] },
  { items: [{ id: 'settings', label: '助手设置', icon: ZhijianIcons.SettingsIcon }] },
]

export function createWorkspacePages({ desktop, navigate, sidebarOpen, alarms, accountSettings, serviceSettings }: WorkspaceContext) {
  const preferences = ref('settings')
  const fantasyPage = ref(earningsItem.id)
  const backToToolbox = () => { fantasyPage.value = toolboxItem.id }
  type QuickReference = Awaited<ReturnType<typeof desktopEconomy.listPrices>>[number]
  const quickReference = shallowRef<QuickReference>()
  watch(fantasyPage, (selection) => { if (selection !== earningsItem.id) quickReference.value = undefined }, { flush: 'sync' })
  const components = useComponentDirectory()
  const AgentPage = loadPreview(() => import('../features/agent/AgentPage.vue'))
  const ComponentGallery = loadPreview(() => import('../features/components/ComponentGallery.vue'))
  const ToolDirectory = loadPreview(() => import('../features/fantasy-assistant/tools/ToolDirectory.vue'))
  const AlarmPage = loadPreview(() => import('../features/fantasy-assistant/tools/AlarmPage.vue'))
  const CalendarPage = loadPreview(() => import('../features/fantasy-assistant/tools/CalendarPage.vue'))
  const GrowthPage = loadPreview(() => import('../features/fantasy-assistant/tools/GrowthPage.vue'))
  const ResourcesPage = loadPreview(() => import('../features/fantasy-assistant/tools/ResourcesPage.vue'))
  const AssistantSettings = loadPreview(() => import('../features/fantasy-assistant/tools/AssistantSettings.vue'))
  const EconomyPage = loadPreview(() => import('../features/fantasy-assistant/economy/EconomyPage.vue'))
  const OverviewPage = loadPreview(() => import('../features/fantasy-assistant/overview/OverviewPage.vue'))
  const GoalsPage = loadPreview(() => import('../features/fantasy-assistant/goals/GoalsPage.vue'))
  const CharactersPage = loadPreview(() => import('../features/fantasy-assistant/characters/CharactersPage.vue'))
  const RecognitionPage = loadPreview(() => import('../features/fantasy-assistant/recognition/RecognitionPage.vue'))
  const EarningsPage = loadPreview(() => import('../features/fantasy-assistant/EarningsPage.vue'))
  const LedgerPreview = import.meta.env.DEV && new URLSearchParams(window.location.search).get('prototype') === 'ledger-preview'
    ? loadPreview(() => import('../features/fantasy-assistant/LedgerPreview.vue'))
    : undefined

  const pages = {
    home: {
      label: homeItem.label, icon: homeItem.icon, entry: 'rail', entryLabel: '工作台', desktopKey: '1', showProfile: true,
      description: '从这里打开常用入口，集中访问你的工作内容。',
      sidebar: { label: '工作台二级导航', groups: [{ label: '工作台', items: [homeItem] }] },
      content: ({ description, homeDestinations }) => h(WorkbenchHome, {
        description, destinations: homeDestinations, onNavigate: navigate,
      }),
    },
    components: {
      label: '组件库', icon: ZhijianIcons.WorkspaceIcon, entry: 'rail', homeOrder: 1, desktopKey: '2',
      description: '按类别查看可复用组件、交互演示和接入示例。',
      sidebar: {
        label: '组件分类', groups: componentNavigation,
        render: () => h(ComponentIndex, {
          class: 'workspace-sidebar', categoryId: components.category.value,
          onSelectCategory: components.selectCategory, onSelectExample: components.selectExample,
        }),
      },
      content: () => h(ComponentGallery, {
        categoryId: components.category.value, navigationRequest: components.navigationRequest.value,
        onPositioned: components.completeNavigation,
      }),
      subpage: { selected: components.category },
    },
    'fantasy-assistant': {
      label: earningsItem.label, icon: FantasyAssistantIcon, entry: 'rail', entryLabel: '梦幻助手', homeOrder: 0,
      description: '快速记收入、记录角色点卡，查看本机流水。',
      sidebar: { label: '梦幻助手二级导航', groups: fantasyAssistantGroups },
      subpage: {
        selected: fantasyPage,
        resetOnEntry: earningsItem.id,
        childMenu: { parentId: toolboxItem.id, items: toolboxItems },
      },
      content: ({ label }) => {
        const selection = fantasyPage.value
        if (selection === 'accounts' || selection === 'prices' || selection === 'warehouse') return h(EconomyPage, { key: selection, mode: selection, title: label, store: desktop ? desktopEconomy : undefined, onReference: (quote: QuickReference) => { fantasyPage.value = earningsItem.id; quickReference.value = quote } })
        if (selection === 'overview') return h(OverviewPage, {
          store: desktop ? desktopEarningsStore : undefined,
          economy: desktop ? desktopEconomy : undefined,
          goals: desktop ? desktopGoalStore : undefined,
          characters: desktop ? desktopCharacterStore : undefined,
          onOpenLedger: () => { fantasyPage.value = earningsItem.id },
          onOpenAccounts: () => { fantasyPage.value = 'accounts' },
          onOpenGoals: () => { fantasyPage.value = 'goals' },
          onOpenWarehouse: () => { fantasyPage.value = 'warehouse' },
          onOpenCharacters: () => { fantasyPage.value = 'characters' },
        })
        if (fantasyPage.value === 'goals') return h(GoalsPage, { title: label, store: desktop ? desktopGoalStore : undefined, characterStore: desktop ? desktopCharacterStore : undefined })
        if (fantasyPage.value === 'characters') return h(CharactersPage, { title: label, store: desktop ? desktopCharacterStore : undefined, economy: desktop ? desktopEconomy : undefined })
        if (selection === toolboxItem.id) return h(ToolDirectory, {
          title: label,
          items: toolboxItems,
          noticeId: maintenanceItem.id,
          noticeViewer: desktop ? desktopMaintenanceViewer : undefined,
          onSelect: (id) => { fantasyPage.value = id },
        })
        if (fantasyPage.value === 'ghost-hunt') return h(RecognitionPage, { key: fantasyPage.value, title: label, mode: 'ghost', engine: desktop ? desktopOcr : undefined, capture: desktop ? desktopWindowCapture : undefined })
        if (fantasyPage.value === 'game-reminders') return h(RecognitionPage, { key: fantasyPage.value, title: label, mode: 'announcement', engine: desktop ? desktopOcr : undefined, capture: desktop ? desktopWindowCapture : undefined })
        if (selection === 'alarm') return h(AlarmPage, { title: label, alarms })
        if (selection === 'activity-calendar') return h(CalendarPage, { title: label, alarms, back: backToToolbox })
        if (selection === 'growth-calculator') return h(GrowthPage, { title: label, back: backToToolbox, characterStore: desktop ? desktopCharacterStore : undefined })
        if (selection === 'game-resources') return h(ResourcesPage, { title: label })
        if (selection === 'settings') return h(AssistantSettings, { title: label, alarms, onLedger: () => { fantasyPage.value = earningsItem.id } })
        return LedgerPreview ? h(LedgerPreview) : h(EarningsPage, { store: desktop ? desktopEarningsStore : undefined, reference: quickReference.value, onClearReference: () => { quickReference.value = undefined } })
      },
    },
    agent: {
      label: agentOverview.label, icon: agentOverview.icon, entry: 'rail', entryLabel: 'Agent', homeOrder: 2,
      description: '你的专属 AI 助手工作区。',
      sidebar: { label: 'Agent 二级导航', groups: [{ label: '工作区', items: [agentOverview] }] },
      content: ({ description }) => h(AgentPage, { description }),
    },
    settings: {
      label: generalItem.label, icon: generalItem.icon, entry: 'settings', entryLabel: '设置', homeOrder: 3,
      description: '调整当前工作台的界面偏好。',
      sidebar: { label: '设置二级导航', groups: [{ label: '工作台偏好', items: [generalItem, { id: 'account-profile', label: '账号', icon: ZhijianIcons.CharactersIcon }] }] },
      subpage: { selected: preferences, resetOnEntry: generalItem.id },
      content: ({ description }) => preferences.value === 'account-profile' ? accountSettings() : h(SettingsPage, {
        description,
        sidebarOpen: sidebarOpen.value,
        'onUpdate:sidebarOpen': (open) => { sidebarOpen.value = open },
      }, { default: serviceSettings }),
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
    loadingComponent: () => h(LoadingState, { label: '正在加载页面…' }),
    errorComponent: () => h(EmptyState, {
      role: 'alert',
      title: '页面加载失败',
      description: '请返回工作台，或重新打开 Aye 后再试。',
    }),
  })
}
