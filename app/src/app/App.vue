<script setup lang="ts">
import {
    computed,
    defineAsyncComponent,
    h,
    provide,
    nextTick,
    onMounted,
    onUnmounted,
    ref,
    useId,
    useTemplateRef,
    watch,
} from 'vue'

import AccountDialogs from '../features/account/AccountDialogs.vue'
import ServiceSettings from '../features/account/ServiceSettings.vue'
import { fantasyReviewKey } from '../features/fantasy-assistant/sync-review'
import { createFantasySync, fantasyChangeKey } from '../features/fantasy-assistant/sync'
import { localFantasyCopy, stepFantasySync } from '../desktop/fantasy-space'
import { requestWorkspace } from '../desktop/workspace'
import { createWorkspace, moduleSession } from '../shared/workspace'
import { requestDesktopAccount } from '../desktop/account-service'
import { openDesktopTaskLink } from '../desktop/project-todos'
import AccountSettings from '../features/account/AccountSettings.vue'
import { createAccount } from '../features/account/account'
import WindowControls from '../desktop/WindowControls.vue'
import { isDesktopRuntime } from '../desktop/runtime'
import { listenPetActions } from '../desktop/pet'
import PetAssistant from '../features/settings/PetAssistant.vue'
import { createAlarms } from '../features/fantasy-assistant/tools/alarms'
import { createHabitSync } from '../features/project-todos/habits/habit-sync'
import { createProjectTodosSync } from '../features/project-todos/project-todos-sync'
import TeamActivity from '../features/agent/TeamActivity.vue'
import QuickInputDialog from '../features/workbench/QuickInputDialog.vue'
import { reminderKey } from '../shared/reminders'
import { reminderNotices } from './reminder-notices'
import { t } from '../localization'
import {
    AppShell,
    Button,
    IconRail,
    MessageHost,
    RailFlyout,
    SidebarToggle,
    StatusBadge,
    ZhijianIcons,
    createMessageQueue,
} from '../ui'
import type { RailFlyoutMenu } from '../ui'
import brandMark from './brand.svg'
import { accountSettingsId, createWorkspacePages, loadPage, notesPageId } from './pages'
import type { WorkspacePage, WorkspacePageId } from './pages'
import userAvatar from './user-avatar.png'
import WorkspaceProfileEntry from './WorkspaceProfileEntry.vue'
import WorkspaceNavigation from './WorkspaceNavigation.vue'
import WorkspaceSyncIndicator from './WorkspaceSyncIndicator.vue'

const desktop = isDesktopRuntime()
const maximized = ref(false)
const narrowWindow = window.matchMedia('(width < 1180px)')
const floatingOnly = ref(desktop && narrowWindow.matches)
const frame = useTemplateRef('frame')
const shell = useTemplateRef('shell')
const workspacePage = useTemplateRef<HTMLElement>('workspacePage')
const account = createAccount({
    device: desktop ? 'Aye 桌面' : 'Aye 网页',
    sameOrigin: !desktop || import.meta.env.DEV,
    transport: desktop ? requestDesktopAccount : undefined,
})
const { available: accountAvailable } = account
const loginOpen = ref(false)
const accountSyncId = useId()
const WorkspaceSettings = loadPage(() => import('../features/project-todos/WorkspaceSettings.vue'))
const ProjectSyncSettings = loadPage(() => import('../features/project-todos/ProjectSyncSettings.vue'))
const WebDataExport = loadPage(() => import('../features/project-todos/WebDataExport.vue'))
const todoSession = computed(() => {
    const owner = account.workspaceOwner.value
    if (account.user.value && owner) return { owner, session: account.sessionId.value }
})
const workspace =
    desktop && (import.meta.env.MODE !== 'e2e' || Reflect.has(window, 'testWorkspace'))
        ? createWorkspace(requestWorkspace)
        : undefined
if (workspace) {
    void workspace.select('resume', { origin: account.serviceOrigin.value || window.location.origin })
    // 退出登录只停止在线同步。切换服务才离开当前服务的本机副本。
    watch(
        account.serviceOrigin,
        () => {
            void workspace.select('local')
        },
        { flush: 'sync' },
    )
}
const FantasySyncDialog = defineAsyncComponent(
    () => import('../features/fantasy-assistant/tools/FantasySyncDialog.vue'),
)
const FantasyLocalCopy = defineAsyncComponent(() => import('../features/fantasy-assistant/tools/FantasyLocalCopy.vue'))
const fantasyGeneration = ref(0)
function fantasyCopied() {
    fantasyGeneration.value++
    fantasySync.edited()
}
const localCopy = computed(() => {
    const space = workspace?.current.value
    const identity = account.user.value
    if (!space?.owner || !identity || space.owner !== account.workspaceOwner.value) return
    return localFantasyCopy(space, identity, account.serviceOrigin.value || window.location.origin)
})
const alarms = createAlarms(workspace)
const announcementMessages = createMessageQueue()
watch([account.sessionId, account.announcement], ([, notice]) => {
    announcementMessages.clear()
    if (notice) announcementMessages.show(t('admin.announcement') + ' · ' + notice, { duration: 30_000 })
})
const ReminderEditor = defineAsyncComponent(() => import('../features/reminders/ReminderEditor.vue'))
let alarmTimer: ReturnType<typeof setInterval> | undefined
const projectSync = createProjectTodosSync(
    todoSession,
    account.projectTodos,
    account.projectTodosArchive,
    workspace,
    account.todoExchange,
)
watch(todoSession, (auth) => {
    if (auth)
        void projectSync.desktopBoard
            ?.signIn(auth.owner, () => todoSession.value === auth)
            .catch((cause) => {
                if (workspace && todoSession.value === auth)
                    workspace.problem.value = cause instanceof Error ? cause.message : t('todos.localOpenFailed')
            })
})
const habitSync = createHabitSync(
    computed(() => moduleSession(workspace, todoSession.value, 'habits')),
    computed(() => (workspace ? (workspace.current.value?.owner ?? undefined) : account.workspaceOwner.value)),
    account.habits,
    workspace,
)
async function openProfile() {
    if (!account.user.value) {
        loginOpen.value = true
        return
    }
    activatePage('settings', accountSettingsId)
    revealSidebar()
    await nextTick()
    workspacePage.value?.focus({ preventScroll: true })
}

const page = ref<WorkspacePageId>('home')
const fantasySync = createFantasySync(
    computed(() => {
        const space = workspace?.current.value
        const auth = todoSession.value
        if (space && auth && auth.owner === space.owner && space.settings.fantasy && !space.settings.paused)
            return { space, ...auth }
    }),
    computed(() => page.value === 'fantasy-assistant'),
    stepFantasySync,
    account.exchangeFantasy,
    account.watchFantasy,
    account.timelineFantasy,
)
watch(fantasySync.error, (error, previous) => {
    if (error && !previous) announcementMessages.show(t('nav.fantasy') + ' · ' + error, { duration: 30000 })
})
provide(fantasyChangeKey, fantasySync.changes)
provide(fantasyReviewKey, fantasySync.review)
const {
    pages,
    reminders,
    petActions,
    railItems,
    settingsItem,
    desktopShortcuts,
    zoom,
    quickOpen,
    quickSource,
    toggleQuickInput,
    finishQuickInput,
    isPageId,
    notesActive,
    notesSync,
    notesSyncOpen,
    homeSync,
    workbenchSync,
    shortcutSettings,
    gameReminders,
    teamActivity,
} = createWorkspacePages({
    desktop,
    onFantasyWrite: fantasySync.edited,
    localCopy,
    navigate,
    alarms,
    account,
    projectSync,
    habitSync,
    activePage: page,
    enterAgent: (id) => activatePage('agent', id),
    onOpenSync: openProjectSyncSettings,
    onOpenPetSettings: () => openSettingsSection('pet'),
    onSettingsMounted: focusSettingsSection,
    prepareAccount: () => {
        if (workspace) WorkspaceSettings.prepare()
        else {
            if (!desktop) WebDataExport.prepare()
            if (account.user.value) ProjectSyncSettings.prepare()
        }
    },
    serviceSettings: (checkNotes) => h(ServiceSettings, { account, checkNotes }),
    accountSettings: () =>
        h(
            AccountSettings,
            {
                account,
                defaultAvatar: userAvatar,
                onLogin: () => {
                    loginOpen.value = true
                },
            },
            {
                data: () =>
                    workspace
                        ? h(WorkspaceSettings, {
                              id: accountSyncId,
                              onVnodeMounted: focusSettingsSection,
                              sync: projectSync,
                              inspect: account.inspectTodos,
                              providerRevision: account.providerRevision.value,
                              username: account.user.value?.username,
                              onOpenNotesConflict: openNotesConflict,
                              modulesInfo: [
                                  {
                                      key: 'fantasy',
                                      error: fantasySync.error.value,
                                      conflict: fantasySync.review.conflict.value,
                                      review: () => {
                                          fantasySync.review.open.value = true
                                      },
                                      time: fantasySync.lastSynced.value,
                                      syncing: fantasySync.syncing.value,
                                      retry: fantasySync.sync,
                                  },
                                  {
                                      key: 'reminders',
                                      error: reminders.storage.syncError.value,
                                      conflict: reminders.storage.conflict.value,
                                      time: reminders.storage.lastSynced.value,
                                      syncing: reminders.storage.syncing.value,
                                      retry: () => reminders.storage.sync(),
                                  },
                                  {
                                      key: 'habits',
                                      error: habitSync.error.value,
                                      conflict: false,
                                      time: habitSync.lastSynced.value,
                                      syncing: habitSync.state.value === 'checking',
                                      retry: habitSync.refresh,
                                  },
                                  {
                                      key: 'notes',
                                      error:
                                          notesSync.status.value === 'offline'
                                              ? notesSync.message.value || t('syncSettings.notesFailed')
                                              : '',
                                      conflict: !!notesSync.conflict.value,
                                      time: notesSync.lastChecked.value,
                                      syncing: notesSync.status.value === 'syncing',
                                      retry: notesSync.sync,
                                  },
                                  {
                                      key: 'bookmarks',
                                      error: workbenchSync.value.error,
                                      conflict: !!workbenchSync.value.conflict,
                                      conflictMessage: workbenchSync.value.conflict,
                                      time: workbenchSync.value.lastSynced,
                                      syncing: workbenchSync.value.syncing,
                                      review: workbenchSync.value.conflict ? workbenchSync.value.review : undefined,
                                      reviewLabel: t('home.shortcutReview'),
                                      reviewDialog: false,
                                      retry: workbenchSync.value.retry,
                                  },
                              ],
                          })
                        : !desktop
                          ? h(WebDataExport)
                          : undefined,
                sync: () =>
                    workspace
                        ? undefined
                        : h(ProjectSyncSettings, {
                              id: accountSyncId,
                              onVnodeMounted: focusSettingsSection,
                              sync: projectSync,
                              habits: habitSync,
                              notes: notesSync,
                              workbench: workbenchSync.value,
                              onOpenNotesConflict: openNotesConflict,
                          }),
            },
        ),
})
const sidebarRevealed = ref(false)
const sidebarOpen = computed(() => (sidebarRevealed.value || shortcutSettings.sidebarOpen.value) && !floatingOnly.value)
watch([page, floatingOnly], () => (sidebarRevealed.value = false), { flush: 'sync' })
function revealSidebar() {
    if (!floatingOnly.value) sidebarRevealed.value = true
}
function toggleSidebar() {
    const open = !sidebarOpen.value
    sidebarRevealed.value = false
    void shortcutSettings.savePreference({ sidebarOpen: open })
}
watch(sidebarOpen, (open) => {
    const focused = document.activeElement
    if (!open && focused?.closest('.shell-sidebar')) void nextTick(focusNavigation)
})
watch(shortcutSettings.preferenceError, (error) => {
    if (error) announcementMessages.show(error, { duration: 30000 })
})
provide(reminderKey, reminders.commands)
const alarmMessages = reminderNotices(reminders, desktop, petActions?.enabled, petActions?.links)
watch(reminders.storage.ready, (ready) => {
    if (ready) void reminders.tick()
})
// 精确定时到下一次响铃，保留周期检查应对系统时间改变和睡眠。
watch(
    () => reminders.prefs.value.enabled && reminders.next.value?.at,
    (at, _, cleanup) => {
        if (!at) return
        const timer = setTimeout(reminders.tick, Math.min(2_147_483_647, Math.max(0, at - Date.now())))
        cleanup(() => clearTimeout(timer))
    },
)
const pageAvailable = computed(() => isPageId(page.value))
watch(pageAvailable, (available) => {
    if (available) return
    activatePage('home')
    if (!account.user.value) loginOpen.value = true
})
const activePage = computed<WorkspacePage>(() => pages[page.value])
const selectedPageId = computed(() => activePage.value.subpage?.selected.value ?? page.value)
const selectedChild = computed(() => {
    const menu = activePage.value.subpage?.childMenu
    const item = menu?.items.find(({ id }) => id === selectedPageId.value)
    return menu && item ? { item, parentId: menu.parentId } : undefined
})
const selectedSidebarItem = computed(() => selectedChild.value?.parentId ?? selectedPageId.value)
const contentLabel = computed(() => {
    const { sidebar, label } = activePage.value
    if (sidebar.render) return label
    if (selectedChild.value) return selectedChild.value.item.label
    return (
        sidebar.groups.flatMap(({ items }) => items).find(({ id }) => id === selectedSidebarItem.value)?.label ?? label
    )
})
const railFlyouts = computed<Readonly<Record<string, RailFlyoutMenu>> | undefined>(() => {
    if (sidebarOpen.value) return
    const menus: Record<string, RailFlyoutMenu> = {}
    for (const [id, item] of Object.entries<WorkspacePage>(pages)) {
        if (!isPageId(id) || (item.entry === 'hidden' && id !== page.value)) continue
        const { label, entryLabel, sidebar, icon } = item
        const menu: RailFlyoutMenu = {
            title: sidebar.title ?? entryLabel ?? label,
            groups: sidebar.groups,
            selected: id === page.value ? selectedSidebarItem.value : undefined,
        }
        if (desktop) {
            menu.pinOnClick = true
            menu.icon = icon
            menu.closeLabel = t('shell.closeNavigation')
            menu.renderContent = ({ open, close }) => {
                // 激活的工作区即使收起也保留快捷键。预览其他入口时才挂载其目录。
                if (!open && page.value !== id) return null
                function done() {
                    close()
                    void nextTick(() => {
                        const content = workspacePage.value
                        if (content && document.activeElement === document.body) content.focus({ preventScroll: true })
                    })
                }
                return h(WorkspaceNavigation, {
                    sidebar,
                    selected: menu.selected ?? '',
                    floating: true,
                    open,
                    onSelect: (childId: string) => {
                        close()
                        void selectRail(id, childId)
                    },
                    onDone: done,
                })
            }
        }
        menus[id] = menu
    }
    return menus
})
// Game pages still using Chinese copy retain their original reading language.
const translatedFantasyPages = new Set(['activity-calendar', 'tools', 'settings'])
const contentLanguage = computed(() =>
    page.value === 'fantasy-assistant' && !translatedFantasyPages.has(selectedPageId.value) ? 'zh-CN' : undefined,
)
const renderContent = () =>
    activePage.value.content({
        label: contentLabel.value,
        description: activePage.value.description,
        displayName: account.user.value?.nickname,
        openExternal: desktop ? openDesktopTaskLink : undefined,
    })
function focusNavigation() {
    const button = frame.value?.querySelector<HTMLElement>(
        '.rail-entry[aria-current], .rail-settings[aria-current], .workspace-brand[aria-expanded]',
    )
    const target = button ?? workspacePage.value
    target?.focus({ preventScroll: true })
}

function resizeSidebar() {
    const root = frame.value
    if (floatingOnly.value === narrowWindow.matches) return
    root?.classList.add('resizing-sidebar')
    const focused = document.activeElement
    const restore =
        root &&
        focused instanceof HTMLElement &&
        root.contains(focused) &&
        focused.closest('.shell-sidebar, .rail-flyout, .sidebar-toggle, .workspace-toolbar .profile-entry')
    // 缩放中打开的对话框可能失去原先的侧栏触发按钮。
    focused?.closest('dialog:modal')?.addEventListener(
        'close',
        () => {
            if (document.activeElement === document.body) focusNavigation()
        },
        { once: true },
    )
    floatingOnly.value = narrowWindow.matches
    void nextTick(() => {
        if (restore && (!focused.isConnected || focused.closest('[inert]') || !focused.getClientRects().length)) {
            focusNavigation()
        }
        requestAnimationFrame(() => root?.classList.remove('resizing-sidebar'))
    })
}

function prepareRail(id: string) {
    if (!isPageId(id) || (desktop && !sidebarOpen.value)) return
    const { subpage, sidebar }: WorkspacePage = pages[id]
    sidebar.prepare?.(subpage?.resetOnEntry ?? id)
}

function selectSidebarItem(id: string) {
    const { subpage } = activePage.value
    if (subpage) subpage.selected.value = id
    else navigate(id)
}

function activatePage(id: keyof typeof pages, childId?: string) {
    const { subpage }: WorkspacePage = pages[id]
    const selected = childId ?? subpage?.resetOnEntry
    if (subpage && selected !== undefined) subpage.selected.value = selected
    page.value = id
}

function navigate(id: string, childId?: string) {
    if (!isPageId(id)) return
    activatePage(id, childId)
}

let brandActivations = 0
let lastBrandActivation = 0

function resetBrandActivations() {
    brandActivations = 0
}

function activateBrand() {
    const now = performance.now()
    if (now - lastBrandActivation > 1500) resetBrandActivations()
    lastBrandActivation = now
    if (++brandActivations !== 5) return
    resetBrandActivations()
    navigate('components')
    revealSidebar()
}

function preventBrandKeyRepeat(event: KeyboardEvent) {
    if (event.repeat) event.preventDefault()
}

async function selectRail(id: string, childId?: string) {
    if (!isPageId(id)) return
    if (sidebarOpen.value) {
        navigate(id)
        return
    }
    const samePage = page.value === id
    const { subpage, sidebar }: WorkspacePage = pages[id]
    activatePage(id, childId ?? subpage?.resetOnEntry ?? sidebar.groups[0]?.items[0]?.id)
    if (samePage) {
        await nextTick()
        if (workspacePage.value) revealPage(workspacePage.value)
    }
}

function openSettings(childId?: string) {
    if (settingsItem) void selectRail(settingsItem.id, childId)
}

function openNotesConflict() {
    if (!notesSync.conflict.value) return
    activatePage('home', notesPageId)
    notesSyncOpen.value = true
}

// 直达设置时先完成页面导航，再等待目标面板。加载期间转移焦点就不再打断用户。
type SettingsSection = 'sync' | 'pet'
let pendingFocus: { section: SettingsSection; from?: Element | null } | undefined
watch(
    [page, selectedPageId, account.sessionId],
    () => {
        pendingFocus = undefined
    },
    { flush: 'sync' },
)

function openProjectSyncSettings() {
    if (account.user.value) void openSettingsSection('sync')
}

async function openSettingsSection(section: SettingsSection) {
    activatePage('settings', section === 'sync' ? accountSettingsId : undefined)
    if (section === 'sync') revealSidebar()
    const request = { section }
    pendingFocus = request
    await nextTick()
    if (pendingFocus !== request) return
    pendingFocus.from = document.activeElement
    focusSettingsSection()
}

function focusSettingsSection() {
    if (!pendingFocus || pendingFocus.from === undefined) return
    const sync = pendingFocus.section === 'sync'
    const section = sync
        ? document.getElementById(accountSyncId)
        : document.querySelector('[aria-labelledby="pet-settings-title"]')
    if (!section) return
    const { from } = pendingFocus
    pendingFocus = undefined
    if (document.activeElement !== from) return
    section.scrollIntoView({ block: sync ? 'start' : 'center' })
    const target = sync ? section : section.querySelector('[role="switch"]')
    if (target instanceof HTMLElement) target.focus({ preventScroll: true })
}

function revealPage(content: HTMLElement) {
    if (desktop) {
        content.scrollTo(0, 0)
    } else {
        window.scrollTo(0, 0)
        // 窄窗口的堆叠侧栏可以占满内容上方的视口。
        if (content.getBoundingClientRect().top >= window.innerHeight) content.scrollIntoView({ block: 'start' })
    }
    content.focus({ preventScroll: true })
}

const pageMotion = window.matchMedia('(prefers-reduced-motion: no-preference)')
function finishPageEntrance(event: AnimationEvent) {
    if (event.animationName === 'workspace-enter' && event.currentTarget instanceof HTMLElement) {
        delete event.currentTarget.dataset.enter
    }
}

watch(
    [page, selectedPageId, selectedSidebarItem],
    ([nextPage, , nextItem], [previousPage, , previousItem]) => {
        const content = workspacePage.value
        if (!content) return
        // 仅标记导航，异步页面的实际根元素出现后才开始过渡。
        if (pageMotion.matches) content.dataset.enter = nextPage !== previousPage ? 'section' : 'page'
        else delete content.dataset.enter
        if (nextPage !== previousPage) {
            if (desktop) shell.value?.scrollSidebarToTop()
            if (document.activeElement?.closest('.rail-flyout:popover-open')) content.scrollTo(0, 0)
            else revealPage(content)
            return
        }
        // 工具箱与子页共用高亮项，但切换时原按钮已卸载，需要将焦点移到新页面。
        if (nextItem === previousItem) {
            revealPage(content)
            return
        }
        if (desktop) {
            content.scrollTo(0, 0)
        }
        if (
            document.activeElement === document.body ||
            (!desktop && content.getBoundingClientRect().top >= window.innerHeight)
        ) {
            revealPage(content)
        }
    },
    { flush: 'post' },
)

function handleDesktopShortcut(event: KeyboardEvent) {
    if (event.defaultPrevented || event.altKey || event.metaKey || event.isComposing || event.keyCode === 229) return
    if (zoom && event.ctrlKey && ['+', '=', '-', '0'].includes(event.key) && (!event.shiftKey || event.key === '+')) {
        event.preventDefault()
        if (event.key === '0') zoom.reset()
        else zoom.step(event.key === '-' ? -1 : 1)
        return
    }
    if (event.shiftKey) return
    if (event.key === 'F1' && !event.ctrlKey) {
        event.preventDefault()
        if (event.repeat || document.querySelector('dialog:modal:not(.quick-input-dialog)')) return
        toggleQuickInput()
        return
    }
    if (!event.ctrlKey || document.querySelector('dialog:modal')) return
    const id = desktopShortcuts.get(event.key)
    if (!id) return
    event.preventDefault()
    navigate(id)
}

let todoSyncTimer: ReturnType<typeof setInterval> | undefined
function refreshTodos() {
    if (document.visibilityState === 'hidden') return
    void projectSync.poll()
    void habitSync.refresh()
}

onMounted(() => {
    todoSyncTimer = setInterval(refreshTodos, 30_000)
    window.addEventListener('focus', refreshTodos)
    window.addEventListener('online', refreshTodos)
    document.addEventListener('visibilitychange', refreshTodos)
    if (desktop) {
        window.addEventListener('keydown', handleDesktopShortcut)
        window.addEventListener('resize', resizeSidebar)
    }
    reminders.tick()
    alarmTimer = setInterval(reminders.tick, 15_000)
    window.addEventListener('focus', reminders.tick)
    document.addEventListener('visibilitychange', reminders.tick)
})
onUnmounted(() => {
    clearInterval(todoSyncTimer)
    window.removeEventListener('focus', refreshTodos)
    window.removeEventListener('online', refreshTodos)
    document.removeEventListener('visibilitychange', refreshTodos)
    window.removeEventListener('keydown', handleDesktopShortcut)
    window.removeEventListener('resize', resizeSidebar)
    window.removeEventListener('focus', reminders.tick)
    document.removeEventListener('visibilitychange', reminders.tick)
    clearInterval(alarmTimer)
})
</script>

<template>
    <div ref="frame" class="workbench" :class="{ 'is-desktop': desktop, 'is-maximized': maximized }">
        <AppShell
            ref="shell"
            class="workspace"
            :header-placement="desktop ? 'content' : 'full'"
            :sidebar-open="sidebarOpen"
            keep-sidebar-mounted
        >
            <template #rail>
                <IconRail
                    :model-value="page"
                    :items="railItems"
                    :navigation-label="t('nav.primary')"
                    current-kind="location"
                    primary-caption="AYE - ZHIJIAN"
                    :settings-caption="settingsItem ? 'PREFERENCES' : undefined"
                    :show-settings="Boolean(settingsItem)"
                    :settings-label="settingsItem?.label"
                    :settings-active="page === settingsItem?.id"
                    :flyouts="railFlyouts"
                    :settings-flyout="settingsItem ? railFlyouts?.[settingsItem.id] : undefined"
                    @prepare="prepareRail"
                    @select="selectRail"
                    @subselect="selectRail"
                    @settings="openSettings()"
                    @settings-subselect="openSettings"
                >
                    <template #brand>
                        <RailFlyout :menu="desktop ? railFlyouts?.components : undefined">
                            <template #default="{ triggerAttrs, toggleMenu }">
                                <button
                                    v-bind="triggerAttrs"
                                    type="button"
                                    class="workspace-brand"
                                    aria-label="Aye"
                                    @click="desktop && railFlyouts?.components ? toggleMenu($event) : activateBrand()"
                                    @blur="resetBrandActivations"
                                    @keydown.enter="preventBrandKeyRepeat"
                                >
                                    <img
                                        :src="brandMark"
                                        class="brand-mark"
                                        alt=""
                                        width="24"
                                        height="24"
                                        draggable="false"
                                    />
                                </button>
                            </template>
                        </RailFlyout>
                    </template>
                </IconRail>
            </template>
            <template #sidebar>
                <div class="workspace-sidebar-frame">
                    <WorkspaceProfileEntry
                        class="workspace-sidebar-profile"
                        :user="account.user.value"
                        @activate="openProfile"
                    />
                    <h2 v-if="page !== 'home' && !activePage.sidebar.renderShortcuts" class="workspace-sidebar-title">
                        {{ activePage.sidebar.title ?? activePage.entryLabel ?? activePage.label }}
                    </h2>
                    <WorkspaceNavigation
                        v-if="!desktop || sidebarOpen"
                        :key="page"
                        :sidebar="activePage.sidebar"
                        :selected="selectedSidebarItem"
                        @select="selectSidebarItem"
                    />
                </div>
            </template>
            <template #header>
                <div class="workspace-toolbar">
                    <SidebarToggle
                        v-if="!floatingOnly"
                        :expanded="sidebarOpen"
                        :expand-label="t('shell.expandSidebar')"
                        :collapse-label="t('shell.collapseSidebar')"
                        :disabled="!shortcutSettings.ready.value"
                        @toggle="toggleSidebar"
                    />
                    <WorkspaceProfileEntry
                        v-if="!sidebarOpen"
                        compact
                        :user="account.user.value"
                        @activate="openProfile"
                    />
                    <div v-if="gameReminders.active.value" class="workspace-reminder-listening">
                        <StatusBadge tone="success" variant="raised" dot>{{
                            t('fantasy.capture.backgroundListening')
                        }}</StatusBadge>
                        <span v-if="gameReminders.notice.value" role="status" class="workspace-reminder-notice">
                            {{ gameReminders.notice.value.kind }} · {{ gameReminders.notice.value.summary }}
                        </span>
                        <Button
                            v-if="gameReminders.notice.value"
                            size="sm"
                            variant="ghost"
                            :aria-label="t('fantasy.capture.dismissNotice')"
                            @click="gameReminders.dismissNotice()"
                        >
                            {{ t('common.close') }}
                        </Button>
                        <Button
                            size="sm"
                            variant="ghost"
                            :aria-label="t('fantasy.capture.stopBackground')"
                            @click="gameReminders.stop()"
                        >
                            {{ t('fantasy.capture.stopBackground') }}
                        </Button>
                    </div>
                    <StatusBadge v-else-if="gameReminders.failure.value" tone="warning" variant="raised" role="status">
                        {{ gameReminders.failure.value }}
                    </StatusBadge>
                    <TeamActivity v-if="teamActivity" :state="teamActivity" />
                    <WorkspaceSyncIndicator
                        :projects="projectSync"
                        :habits="habitSync"
                        :notes="notesActive ? notesSync : undefined"
                        :home="homeSync"
                        @open-settings="openProjectSyncSettings"
                        @open-notes-conflict="openNotesConflict"
                    />
                    <WindowControls v-if="desktop" v-model:maximized="maximized" />
                </div>
            </template>
            <div class="workspace-alarm-layer">
                <div id="workspace-alarm-stack" class="workspace-alarm-stack">
                    <MessageHost
                        v-if="teamActivity"
                        class="workspace-alarm-notice"
                        :queue="teamActivity.messages"
                        placement="top-end"
                        :dismiss-label="() => t('agent.activity.dismiss')"
                        @dismiss="workspacePage?.focus({ preventScroll: true })"
                    />
                    <MessageHost
                        v-if="announcementMessages.items.value.length"
                        class="workspace-alarm-notice"
                        :queue="announcementMessages"
                        placement="top-end"
                        :icon="ZhijianIcons.MegaphoneIcon"
                        :dismiss-label="() => t('admin.dismissAnnouncement')"
                    />
                    <MessageHost
                        class="workspace-alarm-notice"
                        :queue="alarmMessages"
                        @dismiss="workspacePage?.focus({ preventScroll: true })"
                        placement="top-end"
                        :icon="ZhijianIcons.AlarmClockIcon"
                        :dismiss-label="() => t('shell.dismissAlarm')"
                    />
                </div>
            </div>
            <div
                ref="workspacePage"
                class="workspace-page"
                role="region"
                :aria-label="contentLabel"
                tabindex="-1"
                @animationend="finishPageEntrance"
            >
                <div
                    :lang="contentLanguage"
                    class="workspace-page-content"
                    :class="{ 'fantasy-theme': page === 'fantasy-assistant' }"
                >
                    <component
                        v-if="pageAvailable"
                        :is="renderContent"
                        :key="
                            page === 'fantasy-assistant'
                                ? [workspace?.current.value?.lease, fantasyGeneration].join('/')
                                : undefined
                        "
                    />
                    <FantasyLocalCopy
                        v-if="page === 'fantasy-assistant' && localCopy && selectedPageId !== 'settings'"
                        :key="workspace?.current.value?.lease"
                        :source="localCopy"
                        auto
                        @copied="fantasyCopied"
                    />
                </div>
            </div>
            <FantasySyncDialog v-if="fantasySync.review.open.value" :manager="fantasySync.review" />
            <QuickInputDialog
                v-if="quickOpen"
                v-bind="quickSource"
                :open-external="openDesktopTaskLink"
                @dismiss="quickOpen = false"
                @done="finishQuickInput"
            />
            <AccountDialogs v-model:open="loginOpen" :account="account" :available="accountAvailable" />
            <PetAssistant
                v-if="petActions?.enabled.value"
                :actions="petActions"
                :listen="listenPetActions"
                :key="
                    JSON.stringify([
                        account.sessionId.value,
                        account.serviceOrigin.value,
                        workspace?.current.value?.lease,
                    ])
                "
            />
            <ReminderEditor
                v-if="reminders.editor.value"
                :key="workspace?.current.value?.lease"
                :reminders="reminders"
            />
        </AppShell>
    </div>
</template>

<style src="./workbench.css"></style>
<style src="../features/fantasy-assistant/theme.css"></style>
