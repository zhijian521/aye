import { computed, defineAsyncComponent, h, ref, shallowRef, watch } from 'vue'
import type { AsyncComponentLoader, Component, Ref, VNode } from 'vue'

import { desktopCharacterStore } from '../desktop/character-store'
import { desktopEconomy } from '../desktop/economy-store'
import { desktopEarningsStore } from '../desktop/earnings-store'
import { desktopGoalStore } from '../desktop/goal-store'
import { desktopMaintenanceViewer } from '../desktop/maintenance'
import { desktopOcr } from '../desktop/ocr'
import { desktopWindowCapture } from '../desktop/window-capture'
import type { Account, Collection } from '../features/account/account'
import ComponentIndex from '../features/components/ComponentIndex.vue'
import { componentNavigation, useComponentDirectory } from '../features/components/catalog'
import SettingsPage from '../features/settings/SettingsPage.vue'
import type { Alarms } from '../features/fantasy-assistant/tools/alarms'
import { createNotesWorkspace } from '../features/notes/notes-workspace'
import type { HabitSync } from '../features/project-todos/habits/habit-sync'
import type { ProjectTodosSync } from '../features/project-todos/project-todos-sync'
import WorkbenchDashboard from '../features/workbench/WorkbenchDashboard.vue'
import { useTodayTasks } from '../features/project-todos/use-today-tasks'
import { useBookmarks } from '../features/workbench/use-bookmarks'
import { createBookmarkIconLoader } from '../features/workbench/bookmark-icons'
import { readSearchEngine } from '../features/settings/search-preferences'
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
  available?: () => boolean
  sidebar: { label: string; groups: readonly NavigationGroup[]; render?: () => VNode }
  content: (context: PageContentContext) => VNode
  subpage?: { selected: Ref<string>; resetOnEntry?: string; childMenu?: { parentId: string; items: readonly NavigationItem[] } }
}

interface PageContentContext {
  label: string
  description: string
  displayName?: string
  homeDestinations: readonly ShortcutItem[]
  openExternal?: (url: string) => Promise<void>
}

interface WorkspaceContext {
  desktop: boolean
  activePage: Readonly<Ref<string>>
  navigate: (id: string) => void
  alarms: Alarms
  account: Account
  projectSync: ProjectTodosSync
  habitSync: HabitSync
  onOpenSync: () => void
  onOpenBookmarks: () => void
  accountSettings: () => VNode
  serviceSettings: () => VNode
}

const homeItem = { id: 'home', label: '首页', icon: ZhijianIcons.HomeIcon }
const agentOverview = { id: 'agent', label: 'Agent 概览', icon: ZhijianIcons.AgentIcon }
const projectListItem = { id: 'project-todos', label: '待办清单', icon: ZhijianIcons.DashboardIcon }
const calendarItem = { id: 'personal-calendar', label: '日历', icon: ZhijianIcons.CalendarIcon }
const notesItem = { id: 'notes', label: '笔记文档', icon: ZhijianIcons.BookOpenIcon }
const generalItem = { id: 'settings', label: '通用', icon: ZhijianIcons.SettingsIcon }
export const accountSettingsId = 'account-profile'
export const bookmarkSettingsId = 'bookmark-settings'
type AdminItem = NavigationItem & { id: Collection; description: string }
const adminUsers: AdminItem = { id: 'users', label: '用户管理', icon: ZhijianIcons.CharactersIcon, description: '管理用户资料、账号状态和会话' }
const adminGroups: readonly { label: string; items: readonly AdminItem[] }[] = [
  { label: '账号与访问', items: [
    adminUsers,
    { id: 'invites', label: '注册码', icon: ZhijianIcons.ArchiveIcon, description: '生成、查看和撤销注册码' },
  ] },
  { label: '工作台与日志', items: [
    { id: 'workspaces', label: '工作台元数据', icon: ZhijianIcons.WorkspaceIcon, description: '查看工作台归属与会话，不读取个人内容' },
    { id: 'audit', label: '操作日志', icon: ZhijianIcons.ReviewIcon, description: '查看登录、注册码和管理操作' },
  ] },
]
const adminItems = adminGroups.flatMap(({ items }) => items)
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

export function createWorkspacePages({
  desktop, activePage, navigate, alarms, account, accountSettings, serviceSettings, projectSync, habitSync, onOpenSync, onOpenBookmarks,
}: WorkspaceContext) {
  const homePage = ref(homeItem.id)
  const todoHomeEntry = ref<'today' | 'capture'>()
  function openHomeTodo(entry: 'today' | 'capture') {
    todoHomeEntry.value = entry
    homePage.value = projectListItem.id
  }
  watch([activePage, homePage], ([page, child]) => {
    if (page !== homeItem.id || child !== projectListItem.id) todoHomeEntry.value = undefined
  })
  const homeActive = computed(() => activePage.value === homeItem.id && homePage.value === homeItem.id)
  const homeTasks = useTodayTasks(projectSync, homeActive)
  const bookmarks = useBookmarks(projectSync.session, account.bookmarks)
  const homeSync = computed(() => homeActive.value ? {
    session: projectSync.session.value?.session,
    syncing: bookmarks.syncing.value,
    error: bookmarks.error.value,
    lastSynced: bookmarks.lastSynced.value,
  } : undefined)
  const bookmarkIcons = computed(() => {
    const origin = account.serviceOrigin.value
    return createBookmarkIconLoader(host => account.bookmarkIcon(host, origin))
  })
  const notesActive = computed(() => activePage.value === homeItem.id && homePage.value === notesItem.id)
  const notesSyncOpen = ref(false)
  const notesWorkspace = createNotesWorkspace(notesActive, computed(() => {
    const user = account.user.value
    if (!user) return
    // 会话代次参与依赖追踪，重新登录同一账号也会废弃旧会话的同步回执。
    const origin = account.serviceOrigin.value || window.location.origin
    return { owner: JSON.stringify([origin, user.id]), generation: account.sessionId.value }
  }), account.notes, homeActive)
  const recentNotes = computed(() => notesWorkspace.live.value.filter(item => item.kind === 'document')
    .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 5))
  function openNote(id?: string) {
    const entry = id ? notesWorkspace.byId.value.get(id) : undefined
    if (entry) notesWorkspace.show(entry)
    homePage.value = notesItem.id
  }
  const preferences = ref('settings')
  const adminPage = ref<string>(adminUsers.id)
  const fantasyPage = ref(earningsItem.id)
  const backToToolbox = () => { fantasyPage.value = toolboxItem.id }
  type QuickReference = Awaited<ReturnType<typeof desktopEconomy.listPrices>>[number]
  const quickReference = shallowRef<QuickReference>()
  watch(fantasyPage, (selection) => { if (selection !== earningsItem.id) quickReference.value = undefined }, { flush: 'sync' })
  const components = useComponentDirectory()
  const AdminPage = loadPage(() => import('../features/account/AdminPanel.vue'))
  const AgentPage = loadPage(() => import('../features/agent/AgentPage.vue'))
  const ProjectTodosPage = loadPage(() => import('../features/project-todos/ProjectTodosPage.vue'))
  const NotesPage = loadPage(() => import('../features/notes/NotesPage.vue'))
  const BookmarkManager = loadPage(() => import('../features/workbench/BookmarkManager.vue'))
  const ComponentGallery = loadPage(() => import('../features/components/ComponentGallery.vue'))
  const ToolDirectory = loadPage(() => import('../features/fantasy-assistant/tools/ToolDirectory.vue'))
  const AlarmPage = loadPage(() => import('../features/fantasy-assistant/tools/AlarmPage.vue'))
  const CalendarPage = loadPage(() => import('../features/fantasy-assistant/tools/CalendarPage.vue'))
  const GrowthPage = loadPage(() => import('../features/fantasy-assistant/tools/GrowthPage.vue'))
  const ResourcesPage = loadPage(() => import('../features/fantasy-assistant/tools/ResourcesPage.vue'))
  const AssistantSettings = loadPage(() => import('../features/fantasy-assistant/tools/AssistantSettings.vue'))
  const EconomyPage = loadPage(() => import('../features/fantasy-assistant/economy/EconomyPage.vue'))
  const OverviewPage = loadPage(() => import('../features/fantasy-assistant/overview/OverviewPage.vue'))
  const GoalsPage = loadPage(() => import('../features/fantasy-assistant/goals/GoalsPage.vue'))
  const CharactersPage = loadPage(() => import('../features/fantasy-assistant/characters/CharactersPage.vue'))
  const RecognitionPage = loadPage(() => import('../features/fantasy-assistant/recognition/RecognitionPage.vue'))
  const EarningsPage = loadPage(() => import('../features/fantasy-assistant/earnings/EarningsPage.vue'))

  const pages = {
    home: {
      label: homeItem.label, icon: homeItem.icon, entry: 'rail', entryLabel: '工作台', desktopKey: '1', showProfile: true,
      description: '搜索、待办与最近打开的内容，都从这里开始。',
      sidebar: {
        label: '工作台二级导航',
        groups: [{ label: '工作台', items: [homeItem] }, { label: '日常事务', items: [calendarItem, projectListItem, notesItem] }],
      },
      subpage: { selected: homePage, resetOnEntry: homeItem.id },
      content: ({ label, homeDestinations, openExternal, displayName }) => {
        if (notesActive.value) return h(NotesPage, { workspace: notesWorkspace, syncOpen: notesSyncOpen.value,
          'onUpdate:syncOpen': (open: boolean) => { notesSyncOpen.value = open },
          openExternal })
        if (homePage.value === projectListItem.id || homePage.value === calendarItem.id) return h(ProjectTodosPage, {
          calendar: homePage.value === calendarItem.id,
          key: account.sessionId.value,
          title: label,
          homeEntry: todoHomeEntry.value,
          sync: projectSync,
          habitSync,
          openExternal,
        })
        return h(WorkbenchDashboard, {
          destinations: homeDestinations, displayName, openExternal, now: homeTasks.now.value,
          tasks: homeTasks.rows.value, loadingTasks: homeTasks.loading.value, tasksBusy: homeTasks.busy.value,
          taskLoadError: homeTasks.loadError.value, tasksUnavailable: homeTasks.unavailable.value,
          completeTask: homeTasks.complete, retryTasks: homeTasks.load, onOpenTodos: openHomeTodo, onOpenSync,
          notes: recentNotes.value, loadingNotes: notesWorkspace.loading.value, notesError: notesWorkspace.error.value,
          retryNotes: notesWorkspace.refresh, onOpenNote: openNote,
          bookmarks: bookmarks.items.value, bookmarksLoading: bookmarks.loading.value,
          bookmarksError: bookmarks.error.value, editBookmark: bookmarks.edit, retryBookmarks: bookmarks.refresh,
          loadBookmarkIcon: bookmarkIcons.value, onOpenBookmarks,
          session: account.sessionId.value, searchEngine: readSearchEngine().value, onNavigate: navigate,
        })
      },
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
        if (selection === 'goals') return h(GoalsPage, { title: label, store: desktop ? desktopGoalStore : undefined, characterStore: desktop ? desktopCharacterStore : undefined })
        if (selection === 'characters') return h(CharactersPage, { title: label, store: desktop ? desktopCharacterStore : undefined, economy: desktop ? desktopEconomy : undefined })
        if (selection === toolboxItem.id) return h(ToolDirectory, {
          title: label,
          items: toolboxItems,
          noticeId: maintenanceItem.id,
          noticeViewer: desktop ? desktopMaintenanceViewer : undefined,
          onSelect: (id) => { fantasyPage.value = id },
        })
        if (selection === 'ghost-hunt') return h(RecognitionPage, { key: selection, title: label, mode: 'ghost', engine: desktop ? desktopOcr : undefined, capture: desktop ? desktopWindowCapture : undefined })
        if (selection === 'game-reminders') return h(RecognitionPage, { key: selection, title: label, mode: 'announcement', engine: desktop ? desktopOcr : undefined, capture: desktop ? desktopWindowCapture : undefined })
        if (selection === 'alarm') return h(AlarmPage, { title: label, alarms })
        if (selection === 'activity-calendar') return h(CalendarPage, { title: label, alarms, back: backToToolbox })
        if (selection === 'growth-calculator') return h(GrowthPage, { title: label, back: backToToolbox, characterStore: desktop ? desktopCharacterStore : undefined })
        if (selection === 'game-resources') return h(ResourcesPage, { title: label })
        if (selection === 'settings') return h(AssistantSettings, { title: label, alarms, onLedger: () => { fantasyPage.value = earningsItem.id } })
        return h(EarningsPage, { store: desktop ? desktopEarningsStore : undefined, reference: quickReference.value, onClearReference: () => { quickReference.value = undefined } })
      },
    },
    agent: {
      label: agentOverview.label, icon: agentOverview.icon, entry: 'rail', entryLabel: 'Agent', homeOrder: 2,
      description: '你的专属 AI 助手工作区。',
      sidebar: { label: 'Agent 二级导航', groups: [{ label: '工作区', items: [agentOverview] }] },
      content: ({ description }) => h(AgentPage, { description }),
    },
    admin: {
      label: '管理中心', icon: ZhijianIcons.ShieldCheckIcon, entry: 'rail',
      available: () => account.user.value?.role === 'admin',
      description: '管理账号、注册码和操作日志。',
      sidebar: { label: '管理中心二级导航', groups: adminGroups },
      subpage: { selected: adminPage, resetOnEntry: adminUsers.id },
      content: () => {
        const { id, label: title, description } = adminItems.find(item => item.id === adminPage.value) ?? adminUsers
        return h(AdminPage, { key: id, account, view: id, title, description })
      },
    },
    settings: {
      label: generalItem.label, icon: generalItem.icon, entry: 'settings', entryLabel: '设置', homeOrder: 3,
      description: '管理工作台偏好和在线服务。',
      sidebar: { label: '设置二级导航', groups: [{ label: '工作台偏好', items: [
        generalItem, { id: accountSettingsId, label: '账号', icon: ZhijianIcons.CharactersIcon },
      ] }] },
      subpage: { selected: preferences, resetOnEntry: generalItem.id },
      content: ({ description }) => {
        if (preferences.value === accountSettingsId) return accountSettings()
        return h(SettingsPage, { description }, {
          default: () => [serviceSettings(), h(BookmarkManager, {
            id: bookmarkSettingsId, key: account.sessionId.value, bookmarks: bookmarks.items.value,
            loading: bookmarks.loading.value, syncing: bookmarks.syncing.value, syncError: bookmarks.error.value,
            edit: bookmarks.edit, importList: bookmarks.importList, retry: bookmarks.refresh,
            loadBookmarkIcon: bookmarkIcons.value,
          })],
        })
      },
    },
  } satisfies Record<string, WorkspacePage>

  const entries = Object.entries<WorkspacePage>(pages).map(([id, page]) => ({
    ...page,
    link: { id, label: page.entryLabel ?? page.label, icon: page.icon, description: page.description },
  }))
  const railItems = computed(() => entries.filter(({ entry, available }) => entry === 'rail' && (available?.() ?? true)).map(({ link }) => link))
  const settingsItem = entries.find(({ entry }) => entry === 'settings')?.link
  const homeDestinations = entries
    .flatMap(({ homeOrder, link }) => homeOrder === undefined ? [] : [{ homeOrder, link }])
    .sort((a, b) => a.homeOrder - b.homeOrder)
    .map(({ link }) => link)

  const desktopShortcuts = new Map(entries.flatMap(({ desktopKey, link }) => desktopKey ? [[desktopKey, link.id]] : []))

  function isPageId(id: string): id is keyof typeof pages {
    if (!Object.hasOwn(pages, id)) return false
    const page: WorkspacePage = pages[id as keyof typeof pages]
    return page.available?.() ?? true
  }

  return { pages, railItems, settingsItem, homeDestinations, desktopShortcuts, isPageId, notesActive, notesSync: notesWorkspace.sync, notesSyncOpen, homeSync }
}

export type WorkspacePageId = keyof ReturnType<typeof createWorkspacePages>['pages']

function loadPage<T extends Component>(loader: AsyncComponentLoader<T>) {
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
