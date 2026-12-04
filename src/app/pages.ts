import {
  AlarmClock, Bell, BookOpen, Calculator, CalendarDays, ChartColumn, ChartLine,
  FolderOpen, LayoutGrid, MapPin, Megaphone, ScanText, Target, Users, Wallet,
} from '@lucide/vue'
import { defineAsyncComponent, h, ref, shallowRef, watch } from 'vue'
import type { AsyncComponentLoader, Component, Ref, VNode } from 'vue'

import { desktopCharacterStore } from '../desktop/character-store'
import { desktopEconomy } from '../desktop/economy-store'
import { desktopEarningsStore } from '../desktop/earnings-store'
import { desktopGoalStore } from '../desktop/goal-store'
import { openMaintenanceNotices } from '../desktop/maintenance'
import { desktopOcr } from '../desktop/ocr'
import { desktopWindowCapture } from '../desktop/window-capture'
import ComponentIndex from '../features/components/ComponentIndex.vue'
import { componentCatalog, componentNavigation } from '../features/components/catalog'
import LegacySidebar from '../features/legacy-home/LegacySidebar.vue'
import { legacyNavigation } from '../features/legacy-home/examples'
import SettingsPage from '../features/settings/SettingsPage.vue'
import type { Alarms } from '../features/fantasy-assistant/tools/alarms'
import WorkbenchHome from '../features/workbench/WorkbenchHome.vue'
import { EmptyState, LoadingState, ZhijianIcons } from '../ui'
import type { NavigationGroup, NavigationItem, ShortcutItem } from '../ui'

export interface WorkspacePage extends Omit<NavigationItem, 'id'> {
  description: string
  entry: 'rail' | 'settings'
  entryLabel?: string
  homeOrder?: number
  desktopKey?: string
  showProfile?: boolean
  legacyLayout?: boolean
  sidebar: { label: string; groups: readonly NavigationGroup[]; render?: () => VNode }
  content: (context: PageContentContext) => VNode
  subpage?: { selected: Ref<string>; resetOnEntry?: string; revealOnSelection?: boolean }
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
}

const homeItem = { id: 'home', label: '首页', icon: ZhijianIcons.HomeIcon }
const appearanceItem = { id: 'settings', label: '外观', icon: ZhijianIcons.SettingsIcon }
const earningsItem = { id: 'earnings', label: '收益账本', icon: BookOpen }
const fantasyAssistantGroups: readonly NavigationGroup[] = [
  { label: '经营账目', items: [
    { id: 'overview', label: '总览', icon: ChartColumn },
    earningsItem,
    { id: 'accounts', label: '账号', icon: Wallet },
    { id: 'prices', label: '物价', icon: ChartLine },
    { id: 'warehouse', label: '仓库', icon: FolderOpen },
  ] },
  { label: '角色养成', items: [
    { id: 'characters', label: '角色', icon: Users },
    { id: 'goals', label: '目标', icon: Target },
  ] },
  { label: '游戏工具', items: [
    { id: 'game-reminders', label: '提醒助手', icon: Bell },
    { id: 'ghost-hunt', label: '捉鬼助手', icon: MapPin },
    { id: 'growth-calculator', label: '养成计算器', icon: Calculator },
    { id: 'ocr-lab', label: 'OCR 与匹配', icon: ScanText },
  ] },
  { label: '日程与资料', items: [
    { id: 'alarm', label: '闹钟', icon: AlarmClock },
    { id: 'activity-calendar', label: '活动日历', icon: CalendarDays },
    { id: 'maintenance-notices', label: '维护公告', icon: Megaphone },
    { id: 'game-resources', label: '游戏资源', icon: FolderOpen },
  ] },
  { label: '偏好', items: [{ id: 'settings', label: '设置', icon: ZhijianIcons.SettingsIcon }] },
]

export function createWorkspacePages({ desktop, navigate, sidebarOpen, alarms }: WorkspaceContext) {
  const legacyLanding = 'dashboard'
  const legacyPage = ref(legacyLanding)
  const fantasyPage = ref(earningsItem.id)
  type QuickReference = Awaited<ReturnType<typeof desktopEconomy.listPrices>>[number]
  const quickReference = shallowRef<QuickReference>()
  watch(fantasyPage, (selection) => { if (selection !== earningsItem.id) quickReference.value = undefined }, { flush: 'sync' })
  const selectedComponent = ref<string>(componentCatalog[0].id)
  const ComponentGallery = loadPreview(() => import('../features/components/ComponentGallery.vue'))
  const LegacyDashboard = loadPreview(() => import('../features/legacy-home/LegacyDashboard.vue'))
  const AlarmPage = loadPreview(() => import('../features/fantasy-assistant/tools/AlarmPage.vue'))
  const CalendarPage = loadPreview(() => import('../features/fantasy-assistant/tools/CalendarPage.vue'))
  const GrowthPage = loadPreview(() => import('../features/fantasy-assistant/tools/GrowthPage.vue'))
  const ResourcesPage = loadPreview(() => import('../features/fantasy-assistant/tools/ResourcesPage.vue'))
  const MaintenancePage = loadPreview(() => import('../features/fantasy-assistant/tools/MaintenancePage.vue'))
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
    legacy: {
      label: '原版首页', icon: ZhijianIcons.DashboardIcon, entry: 'rail', homeOrder: 2, legacyLayout: true,
      description: '打开原来的 Dashboard，保留布局和示例数据用于对照。',
      sidebar: {
        label: '原版首页二级导航', groups: legacyNavigation,
        render: () => h(LegacySidebar, {
          desktop,
          modelValue: legacyPage.value,
          'onUpdate:modelValue': (id) => { legacyPage.value = id },
        }),
      },
      content: () => h(LegacyDashboard, { activePage: legacyPage.value }),
      subpage: { selected: legacyPage, resetOnEntry: legacyLanding, revealOnSelection: true },
    },
    components: {
      label: '组件库', icon: LayoutGrid, entry: 'rail', homeOrder: 1, desktopKey: '2',
      description: '按类别查看可复用组件、交互演示和接入示例。',
      sidebar: {
        label: '组件分类', groups: componentNavigation(),
        render: () => h(ComponentIndex, {
          class: 'workspace-sidebar',
          modelValue: selectedComponent.value,
          'onUpdate:modelValue': (id) => { selectedComponent.value = id },
        }),
      },
      content: () => h(ComponentGallery, { selected: selectedComponent.value }),
      subpage: { selected: selectedComponent },
    },
    'fantasy-assistant': {
      label: earningsItem.label, icon: earningsItem.icon, entry: 'rail', entryLabel: '梦幻助手', homeOrder: 0,
      description: '快速记收入、记录角色点卡，查看本机流水。',
      sidebar: { label: '梦幻助手二级导航', groups: fantasyAssistantGroups },
      subpage: { selected: fantasyPage, resetOnEntry: earningsItem.id },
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
        })
        if (fantasyPage.value === 'goals') return h(GoalsPage, { store: desktop ? desktopGoalStore : undefined, characterStore: desktop ? desktopCharacterStore : undefined })
        if (fantasyPage.value === 'characters') return h(CharactersPage, { store: desktop ? desktopCharacterStore : undefined })
        if (fantasyPage.value === 'ocr-lab') return h(RecognitionPage, { key: fantasyPage.value, title: label, mode: 'ocr', engine: desktop ? desktopOcr : undefined })
        if (fantasyPage.value === 'ghost-hunt') return h(RecognitionPage, { key: fantasyPage.value, title: label, mode: 'ghost', engine: desktop ? desktopOcr : undefined, capture: desktop ? desktopWindowCapture : undefined })
        if (fantasyPage.value === 'game-reminders') return h(RecognitionPage, { key: fantasyPage.value, title: label, mode: 'announcement', engine: desktop ? desktopOcr : undefined, capture: desktop ? desktopWindowCapture : undefined, speak: alarms.announce })
        if (selection === 'alarm') return h(AlarmPage, { alarms })
        if (selection === 'activity-calendar') return h(CalendarPage, { alarms })
        if (selection === 'growth-calculator') return h(GrowthPage)
        if (selection === 'game-resources') return h(ResourcesPage)
        if (selection === 'maintenance-notices') return h(MaintenancePage, { openOfficial: desktop ? openMaintenanceNotices : undefined })
        if (selection === 'settings') return h(AssistantSettings, { alarms, onLedger: () => { fantasyPage.value = earningsItem.id } })
        return LedgerPreview ? h(LedgerPreview) : h(EarningsPage, { store: desktop ? desktopEarningsStore : undefined, reference: quickReference.value, onClearReference: () => { quickReference.value = undefined } })
      },
    },
    settings: {
      label: appearanceItem.label, icon: appearanceItem.icon, entry: 'settings', entryLabel: '设置', homeOrder: 3,
      description: '调整当前工作台的界面偏好。',
      sidebar: { label: '设置二级导航', groups: [{ label: '工作台偏好', items: [appearanceItem] }] },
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
