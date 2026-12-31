import { workbenchTools } from './workbench-tools'
import { usePetLinks } from './pet-links'
import { landingPage, preference } from '../features/fantasy-assistant/preferences'
import ReminderSummary from '../features/reminders/ReminderSummary.vue'
import { createReminders } from '../features/reminders/reminders'
import { createReminderStorage } from '../features/reminders/storage'
import { reminderSources } from './reminder-sources'
import { moduleSession } from '../shared/workspace'
import { computed, defineAsyncComponent, h, nextTick, ref, shallowRef, watch } from 'vue'
import type { AsyncComponentLoader, Component, Ref, VNode } from 'vue'

import { desktopAgentChat, previewAgentChats } from '../desktop/agent-chat'
import { desktopAgentEngine } from '../desktop/agent-engine'
import { desktopAgentProjects } from '../desktop/agent-projects'
import { createTodoQueries } from '../features/project-todos/todo-queries'
import { desktopAgentExtensions, desktopAgentClient } from '../desktop/agent-extensions'
import { desktopAgentMemory } from '../desktop/agent-memory'
import { desktopAgentProvider } from '../desktop/agent-provider'
import { fantasyStores, type localFantasyCopy } from '../desktop/fantasy-space'
import { openDesktopMaintenanceNotices } from '../desktop/maintenance'
import { desktopOcr } from '../desktop/ocr'
import { configurePet } from '../desktop/pet'
import { desktopWindowCapture } from '../desktop/window-capture'
import type { Account } from '../features/account/account'
import { createAgentChat, type ChatAttachment } from '../features/agent/chat'
import AgentShortcuts from '../features/agent/AgentShortcuts.vue'
import { ConversationIcon, AssistantIcon } from '../features/agent/workspace-icons'
import AgentSectionActions from '../features/agent/AgentSectionActions.vue'
import ChatSessionLinks from '../features/agent/ChatSessionLinks.vue'
import { createProjectDirectory, projectDirectoryLabel } from '../features/agent/project-directory'
import { activeWork, createProjectWork } from '../features/agent/project-work'
import ProjectSessionLinks from '../features/agent/ProjectSessionLinks.vue'
import { createTeamActivity } from '../features/agent/team-activity'
import type { AdminView, Destination } from '../features/account/admin/admin-api'
import ComponentIndex from '../features/components/ComponentIndex.vue'
import { componentNavigation, useComponentDirectory } from '../features/components/catalog'
import { useDesktopPet } from '../features/settings/desktop-pet'
import { useWindowZoom } from '../features/settings/window-zoom'
import { setWindowZoom } from '../desktop/window-zoom'
import type { Alarms } from '../features/fantasy-assistant/tools/alarms'
import { useWindowRecognition } from '../features/fantasy-assistant/recognition/window-recognition'
import { createNotesWorkspace } from '../features/notes/notes-workspace'
import { isEncrypted } from '../features/notes/note-encryption'
import type { PlanLibrary } from '../features/project-todos/habits/habit-plan'
import { readBody, readNoteExcerpts } from '../features/notes/notes-storage'
import type { HabitSync } from '../features/project-todos/habits/habit-sync'
import type { ProjectTodosSync } from '../features/project-todos/project-todos-sync'
import TodoEditorDialog from '../features/project-todos/TodoEditorDialog.vue'
import WorkbenchDashboard from '../features/workbench/WorkbenchDashboard.vue'
import { useHomeShortcuts } from '../features/workbench/home-shortcuts'
import { createQuickDraft } from '../features/workbench/useQuickComposer'
import { useHomeView, useRecentNotes, type HomeLauncher, type HomeTask } from '../features/workbench/home'
import { useTodayTasks } from '../features/project-todos/use-today-tasks'
import { useBookmarks } from '../features/workbench/use-bookmarks'
import { createBookmarkIconLoader } from '../features/workbench/bookmark-icons'
import { dismissMessageLabel, t } from '../localization'
import { EmptyState, LoadingState, MessageHost, ZhijianIcons } from '../ui'
import type { NavigationGroup, NavigationItem } from '../ui'
import brandMark from './brand.svg'
import FantasyAssistantIcon from './FantasyAssistantIcon.vue'

export interface WorkspacePage extends Omit<NavigationItem, 'id'> {
    description: string
    entry: 'rail' | 'settings' | 'hidden'
    entryLabel?: string
    desktopKey?: string
    available?: () => boolean
    sidebar: {
        label: string
        title?: string
        groups: readonly NavigationGroup[]
        toggleItem?: (id: string) => void
        prepare?: (id: string) => void
        preview?: (open: boolean) => void
        itemExpanded?: (id: string) => boolean | undefined
        render?: (done: () => void) => VNode
        renderFooter?: (done: () => void) => VNode
        renderShortcuts?: (done: () => void) => VNode
        renderItemActions?: (id: string, done: () => void) => VNode | VNode[] | undefined
        renderItemChildren?: (id: string, done: () => void) => VNode | undefined
    }
    content: (context: PageContentContext) => VNode
    subpage?: {
        selected: Ref<string>
        resetOnEntry?: string
        childMenu?: { parentId: string; items: readonly NavigationItem[] }
    }
}

interface PageContentContext {
    label: string
    description: string
    displayName?: string
    openExternal?: (url: string) => Promise<void>
}

interface WorkspaceContext {
    onFantasyWrite: () => void
    localCopy: Readonly<Ref<ReturnType<typeof localFantasyCopy> | undefined>>
    desktop: boolean
    activePage: Readonly<Ref<string>>
    navigate: (id: string, childId?: string) => void
    enterAgent: (id: string) => void
    alarms: Alarms
    account: Account
    projectSync: ProjectTodosSync
    habitSync: HabitSync
    onOpenSync: () => void
    onOpenPetSettings: () => Promise<void>
    onSettingsMounted: () => void
    accountSettings: () => VNode
    prepareAccount: () => void
    serviceSettings: (checkNotes?: () => Promise<boolean>) => VNode
}

// Read translated labels in render effects; navigation and subpage identity always use IDs.
const homeItem = {
    id: 'home',
    get label() {
        return t('nav.home')
    },
    icon: () => h(ZhijianIcons.HomeIcon, { class: 'workspace-home-icon' }),
}
const agentSettings = {
    id: 'agent',
    get label() {
        return t('nav.agentSettings')
    },
    icon: ZhijianIcons.SettingsIcon,
}
const agentChat = {
    id: 'agent-chat',
    get label() {
        return t('agent.chat.title')
    },
    icon: ConversationIcon,
}
const agentServices = {
    id: 'agent-providers',
    get label() {
        return t('agent.services')
    },
    icon: ZhijianIcons.ServersIcon,
}
const agentDevelopment = {
    id: 'agent-development',
    get label() {
        return t('agent.nav.development')
    },
    icon: ZhijianIcons.CodeIcon,
}
const agentAssistant = {
    id: 'agent-assistant',
    get label() {
        return t('agent.nav.assistant')
    },
    icon: AssistantIcon,
}
const agentWorkspaces = [agentAssistant, agentDevelopment]
const agentSections = [agentChat, ...agentWorkspaces]
const agentPreferences = [agentServices, agentSettings]
const projectListItem = {
    id: 'project-todos',
    get label() {
        return t('nav.tasks')
    },
    icon: ZhijianIcons.DashboardIcon,
}
const habitsItem = {
    id: 'habits',
    get label() {
        return t('habits.page')
    },
    icon: ZhijianIcons.TargetIcon,
}
const reminderItem = {
    id: 'alarm',
    get label() {
        return t('reminders.title')
    },
    icon: ZhijianIcons.AlarmClockIcon,
}
const calendarItem = {
    id: 'personal-calendar',
    get label() {
        return t('nav.calendar')
    },
    icon: ZhijianIcons.CalendarIcon,
}
export const notesPageId = 'notes'
const notesItem = {
    id: notesPageId,
    get label() {
        return t('nav.notes')
    },
    icon: ZhijianIcons.BookOpenIcon,
}
const workbenchGroups = [
    {
        get label() {
            return t('nav.schedule')
        },
        items: [calendarItem, projectListItem, reminderItem],
    },
    {
        get label() {
            return t('nav.records')
        },
        items: [habitsItem, notesItem],
    },
]
const generalItem = {
    id: 'settings',
    get label() {
        return t('nav.general')
    },
    icon: ZhijianIcons.SettingsIcon,
}
export const accountSettingsId = 'account-profile'
const preferenceItems = [
    generalItem,
    {
        id: accountSettingsId,
        get label() {
            return t('nav.account')
        },
        icon: ZhijianIcons.CharactersIcon,
    },
]
export const gameRemindersPageId = 'game-reminders'
type AdminItem = NavigationItem & { id: AdminView; description: string }
const adminUsers: AdminItem = {
    id: 'users',
    get label() {
        return t('nav.users')
    },
    icon: ZhijianIcons.CharactersIcon,
    get description() {
        return t('admin.usersDescription')
    },
}
const adminOverview: AdminItem = {
    id: 'overview',
    get label() {
        return t('admin.overview')
    },
    icon: ZhijianIcons.OverviewIcon,
    get description() {
        return t('admin.overviewDescription')
    },
}
const adminGroups: readonly { label?: string; items: readonly AdminItem[] }[] = [
    { items: [adminOverview] },
    {
        get label() {
            return t('nav.access')
        },
        items: [
            adminUsers,
            {
                id: 'invites',
                get label() {
                    return t('nav.invites')
                },
                icon: ZhijianIcons.ArchiveIcon,
                get description() {
                    return t('admin.invitesDescription')
                },
            },
            {
                id: 'sessions',
                get label() {
                    return t('admin.devices')
                },
                icon: ZhijianIcons.RecentIcon,
                get description() {
                    return t('admin.deviceDescription')
                },
            },
        ],
    },
    {
        get label() {
            return t('nav.logGroup')
        },
        items: [
            {
                id: 'workspaces',
                get label() {
                    return t('nav.workspaces')
                },
                icon: ZhijianIcons.WorkspaceIcon,
                get description() {
                    return t('admin.workspacesDescription')
                },
            },
            {
                id: 'monitor',
                get label() {
                    return t('admin.monitor')
                },
                icon: ZhijianIcons.ServersIcon,
                get description() {
                    return t('admin.monitorDescription')
                },
            },
            {
                id: 'audit',
                get label() {
                    return t('nav.audit')
                },
                icon: ZhijianIcons.ReviewIcon,
                get description() {
                    return t('admin.auditDescription')
                },
            },
        ],
    },
]
const adminItems = adminGroups.flatMap(({ items }) => items)
const earningsItem = {
    id: 'earnings',
    get label() {
        return t('nav.earnings')
    },
    icon: ZhijianIcons.BookOpenIcon,
}
const toolboxItem = {
    id: 'tools',
    get label() {
        return t('nav.toolbox')
    },
    icon: ZhijianIcons.ToolboxIcon,
}
const maintenanceItem = {
    id: 'maintenance-notices',
    get label() {
        return t('nav.maintenance')
    },
    icon: ZhijianIcons.MegaphoneIcon,
}
const toolboxItems: readonly NavigationItem[] = [
    maintenanceItem,
    {
        id: 'activity-calendar',
        get label() {
            return t('nav.activityCalendar')
        },
        icon: ZhijianIcons.CalendarIcon,
    },
    {
        id: 'growth-calculator',
        get label() {
            return t('nav.growthCalculator')
        },
        icon: ZhijianIcons.CalculatorIcon,
    },
]
const fantasyAssistantGroups: readonly NavigationGroup[] = [
    {
        items: [
            {
                id: 'overview',
                get label() {
                    return t('nav.overview')
                },
                icon: ZhijianIcons.OverviewIcon,
            },
        ],
    },
    {
        get label() {
            return t('nav.economy')
        },
        items: [
            earningsItem,
            {
                id: 'accounts',
                get label() {
                    return t('nav.accounts')
                },
                icon: ZhijianIcons.WalletIcon,
            },
            {
                id: 'prices',
                get label() {
                    return t('nav.prices')
                },
                icon: ZhijianIcons.ChartLineIcon,
            },
            {
                id: 'warehouse',
                get label() {
                    return t('nav.warehouse')
                },
                icon: ZhijianIcons.ArchiveIcon,
            },
        ],
    },
    {
        get label() {
            return t('nav.characterGroup')
        },
        items: [
            {
                id: 'characters',
                get label() {
                    return t('nav.characters')
                },
                icon: ZhijianIcons.CharactersIcon,
            },
            {
                id: 'goals',
                get label() {
                    return t('nav.goals')
                },
                icon: ZhijianIcons.TargetIcon,
            },
        ],
    },
    {
        get label() {
            return t('nav.dailies')
        },
        items: [
            {
                id: 'ghost-hunt',
                get label() {
                    return t('nav.ghostHunt')
                },
                icon: ZhijianIcons.MapPinIcon,
            },
            {
                id: gameRemindersPageId,
                get label() {
                    return t('nav.gameReminders')
                },
                icon: ZhijianIcons.UpdatesIcon,
            },
        ],
    },
    {
        get label() {
            return t('nav.resources')
        },
        items: [
            {
                id: 'game-resources',
                get label() {
                    return t('nav.gameResources')
                },
                icon: ZhijianIcons.LibraryIcon,
            },
            toolboxItem,
        ],
    },
    {
        items: [
            {
                id: 'settings',
                get label() {
                    return t('nav.assistantSettings')
                },
                icon: ZhijianIcons.SettingsIcon,
            },
        ],
    },
]

export function createWorkspacePages({
    onFantasyWrite,
    localCopy,
    desktop,
    activePage,
    navigate,
    enterAgent,
    alarms,
    account,
    accountSettings,
    prepareAccount,
    serviceSettings,
    projectSync,
    habitSync,
    onOpenSync,
    onOpenPetSettings,
    onSettingsMounted,
}: WorkspaceContext) {
    const pet = desktop ? useDesktopPet(configurePet) : undefined
    const zoom = desktop ? useWindowZoom(setWindowZoom) : undefined
    const gameReminders = useWindowRecognition(desktop ? desktopWindowCapture : undefined, 'announcement')
    const chat = desktop ? createAgentChat(desktopAgentChat) : undefined
    let tools: ReturnType<typeof workbenchTools> | undefined
    const assistant = desktop ? createAgentChat(desktopAgentChat, true, () => tools) : undefined
    const agentEntry = desktop ? agentChat.id : agentSettings.id
    const agentPage = ref(agentEntry)
    const workspaceMode = ref(agentChat.id)
    const lastAgentWorkspace = ref(agentAssistant.id)
    const inAgent = computed(() => workspaceMode.value !== agentChat.id)
    const activeChat = computed(() => (inAgent.value ? assistant : chat))
    const settingsGroup = {
        get label() {
            return t('nav.settings')
        },
        items: desktop ? agentPreferences : [agentSettings],
    }
    const workspaceGroup = {
        get label() {
            return t('nav.agentWorkspace')
        },
        items: agentSections,
    }
    watch(
        agentPage,
        (id) => {
            if (!agentSections.some((item) => item.id === id)) return
            workspaceMode.value = id
            if (inAgent.value) lastAgentWorkspace.value = id
        },
        { flush: 'sync' },
    )
    const collapsedAgentSections = ref(new Set<string>())
    watch(
        account.sessionId,
        () => {
            collapsedAgentSections.value.clear()
            lastAgentWorkspace.value = agentPage.value === agentDevelopment.id ? agentDevelopment.id : agentAssistant.id
            if (inAgent.value) workspaceMode.value = lastAgentWorkspace.value
        },
        { flush: 'sync' },
    )
    const agentAccount = computed(() =>
        account.user.value
            ? { origin: account.serviceOrigin.value || window.location.origin, userId: account.user.value.id }
            : null,
    )
    const providerCloud = computed(() =>
        agentAccount.value ? account.agentProviders(account.sessionId.value) : undefined,
    )
    const agentActive = computed(() => activePage.value === 'agent')
    const previewOpen = ref(false)
    const agentVisible = computed(() => agentActive.value || previewOpen.value)
    const developmentActive = computed(() => agentActive.value && agentPage.value === agentDevelopment.id)
    const projectDirectory = desktop
        ? createProjectDirectory(desktopAgentProjects, agentAccount, account.sessionId, agentVisible, developmentActive)
        : undefined
    const followWork = ref(false)
    const projectWork = desktop
        ? createProjectWork(
              desktopAgentProjects,
              agentAccount,
              account.sessionId,
              computed(
                  () =>
                      followWork.value ||
                      (agentVisible.value && (activeChat.value?.state.libraryOpen || inAgent.value)),
              ),
          )
        : undefined
    // 跨页悬停只读本机标题。进入 Agent 后由正式页面管理供应商和消息详情。
    const previewStatus = ref<'loading' | 'historyFailed'>()
    watch([previewOpen, agentActive, account.sessionId, agentAccount], async ([open, active], _, cleanup) => {
        previewStatus.value = undefined
        if (!open || active || !chat || !assistant) return
        let stale = false
        cleanup(() => {
            stale = true
        })
        previewStatus.value = 'loading'
        try {
            const rows = await previewAgentChats(agentAccount.value)
            if (stale) return
            chat.state.stored = rows.filter((row) => !row.assistant)
            assistant.state.stored = rows.filter((row) => row.assistant)
            previewStatus.value = undefined
        } catch {
            if (!stale) previewStatus.value = 'historyFailed'
        }
    })
    if (chat) {
        watch([account.sessionId, account.serviceOrigin, () => account.user.value?.id], chat.reset, { flush: 'sync' })
        watch(chat.focusRequest, () => collapsedAgentSections.value.delete(agentChat.id))
    }
    if (assistant) {
        watch([account.sessionId, account.serviceOrigin, () => account.user.value?.id], assistant.reset, {
            flush: 'sync',
        })
        watch(assistant.focusRequest, () => collapsedAgentSections.value.delete(agentAssistant.id))
    }
    if (projectWork)
        watch(projectWork.sidebarSelection, (selection) => {
            if (selection) collapsedAgentSections.value.delete(agentDevelopment.id)
        })

    function openProjectTask(taskId: string, projectId: string) {
        if (projectDirectory && projectDirectory.catalog.value.projects.some((project) => project.id === projectId)) {
            projectDirectory.select(projectId)
        }
        agentPage.value = agentDevelopment.id
        projectWork?.selectFromSidebar(taskId)
    }

    function showProjectTask(taskId: string, projectId: string) {
        enterAgent(agentDevelopment.id)
        openProjectTask(taskId, projectId)
        if (projectDirectory && !projectDirectory.catalog.value.projects.length) void projectDirectory.load(projectId)
    }
    const teamActivity = projectWork
        ? createTeamActivity(
              desktopAgentProjects,
              agentAccount,
              account.sessionId,
              developmentActive,
              projectWork,
              showProjectTask,
          )
        : undefined

    async function chooseProject() {
        if (!projectDirectory || projectDirectory.choosingDisabled.value) return
        const trigger = document.activeElement
        const page = agentPage.value
        const project = await projectDirectory.choose()
        if (!agentActive.value) return
        if (!project && !projectDirectory.error.value) {
            // The disabled picker button loses focus while the native dialog is open.
            await nextTick()
            if (
                agentActive.value &&
                page === agentPage.value &&
                document.activeElement === document.body &&
                trigger instanceof HTMLElement &&
                trigger.isConnected
            )
                trigger.focus({ preventScroll: true })
            return
        }
        agentPage.value = agentDevelopment.id
        if (project) projectWork?.selectFromSidebar('')
    }

    function agentItemExpanded(id: string) {
        return desktop && agentSections.some((item) => item.id === id)
            ? !collapsedAgentSections.value.has(id)
            : undefined
    }

    function selectAgentSection(id: string) {
        collapsedAgentSections.value.delete(id)
        enterAgent(id)
    }

    function activateAgentSection(id: string) {
        if (agentActive.value && agentPage.value === id) toggleAgentSection(id)
        else selectAgentSection(id)
    }

    function toggleAgentSection(id: string) {
        if (!collapsedAgentSections.value.delete(id)) collapsedAgentSections.value.add(id)
    }

    function openConversation(id: string, action: 'new' | 'search' | 'select', sessionId?: string) {
        const conversation = id === agentAssistant.id ? assistant : chat
        if (!conversation) return
        if (action === 'new') {
            // 首次进入时先选定草稿，让编辑器绑定后只刷新列表，避免默认选中最近的会话。
            if (conversation.editorId.value) conversation.startNew()
            else if (!conversation.openDraft('', false)) return
            collapsedAgentSections.value.delete(id)
            enterAgent(id)
            return
        }
        const run = () => {
            if (action === 'search') conversation.state.libraryOpen = true
            else if (sessionId !== undefined && sessionId !== conversation.state.current)
                void conversation.select(sessionId)
        }
        if (action !== 'search' || !agentActive.value) enterAgent(id)
        if (conversation.editorId.value) return run()
        // 首次从其他页面进入，等当前账号的编辑器绑定后再执行一次。
        const stop = watch(
            [conversation.editorId, agentActive, agentPage, account.sessionId, agentAccount],
            ([editor, active, page, session, owner], [, , , previous, previousOwner]) => {
                stop()
                if (editor && active && page === id && session === previous && owner === previousOwner) run()
            },
            { flush: 'post' },
        )
    }

    function renderAgentActions(id: string, done: () => void) {
        const section = agentSections.find((item) => item.id === id)
        if (!desktop || !section) return
        const chatSection = id === agentChat.id ? chat : id === agentAssistant.id ? assistant : undefined
        const directory = id === agentDevelopment.id ? projectDirectory : undefined
        const expanded = !collapsedAgentSections.value.has(id)
        return h(AgentSectionActions, {
            section: section.label,
            current: inAgent.value && agentPage.value === id,
            expanded,
            chat: chatSection,
            addLabel: chatSection
                ? t(chatSection.assistant ? 'agent.assistant.fresh' : 'agent.chat.fresh')
                : directory
                  ? t('agent.nav.addProject')
                  : undefined,
            addDisabled: chatSection
                ? (agentActive.value && !chatSection.editorId.value) || chatSection.switchingLocked.value
                : directory?.choosingDisabled.value,
            onAdd: () => {
                done()
                if (directory) {
                    if (!agentActive.value) enterAgent(id)
                    return void chooseProject()
                }
                openConversation(id, 'new')
            },
            onToggle: () => toggleAgentSection(id),
        })
    }

    function renderAgentSessions(id: string, done: () => void) {
        if (!desktop) return
        const expanded = !collapsedAgentSections.value.has(id)
        const conversation = id === agentAssistant.id ? assistant : id === agentChat.id ? chat : undefined
        if (conversation) {
            if (!expanded) return
            return h(ChatSessionLinks, {
                chat: conversation,
                active: agentActive.value && agentPage.value === id,
                previewStatus: previewStatus.value,
                onSelect: (sessionId: string) => {
                    done()
                    openConversation(id, 'select', sessionId)
                },
            })
        }
        if (id === agentDevelopment.id && projectWork && projectDirectory) {
            return h(ProjectSessionLinks, {
                directory: projectDirectory,
                work: projectWork,
                unread: teamActivity?.unread.value,
                active: developmentActive.value,
                expanded,
                session: account.sessionId.value,
                onOpenProject: (projectId: string) => {
                    done()
                    enterAgent(id)
                    projectDirectory.select(projectId)
                    projectWork.select('')
                },
                onNewTask: (projectId: string) => {
                    done()
                    enterAgent(id)
                    openProjectTask('', projectId)
                },
                onOpenTask: (taskId: string, projectId: string) => {
                    done()
                    enterAgent(id)
                    openProjectTask(taskId, projectId)
                },
            })
        }
    }
    const homePage = ref(homeItem.id)
    const todoHomeEntry = ref<'today' | 'capture'>()
    const planEntry = shallowRef<{ id?: string; date?: string; noteId?: string; create?: boolean }>()
    function openPlan(id: string, date?: string) {
        planEntry.value = { id, date }
        navigate('home', habitsItem.id)
    }
    watch(
        homePage,
        (id) => {
            if (id !== habitsItem.id) planEntry.value = undefined
        },
        { flush: 'sync' },
    )
    const dashboard = shallowRef<InstanceType<typeof WorkbenchDashboard>>()
    const activityDay = ref('')
    const homeTask = ref<HomeTask>()
    const homeCapture = shallowRef<InstanceType<typeof TodoEditorDialog> | null>(null)
    watch(
        account.sessionId,
        () => {
            homeTask.value = undefined
            homeCapture.value?.reset()
        },
        { flush: 'sync' },
    )
    function openHomeTodo(entry: 'today' | 'capture') {
        if (entry === 'capture') {
            homeCapture.value?.show('today')
            return
        }
        todoHomeEntry.value = entry
        homePage.value = projectListItem.id
    }
    watch([activePage, homePage], ([page, child]) => {
        if (page !== homeItem.id || child !== projectListItem.id) {
            todoHomeEntry.value = undefined
            homeTask.value = undefined
        }
    })
    const homeActive = computed(() => activePage.value === homeItem.id && homePage.value === homeItem.id)
    const quickOpen = ref(false)
    const quickDraft = createQuickDraft()
    function finishQuickInput() {
        quickOpen.value = false
        Object.assign(quickDraft, createQuickDraft())
    }
    function toggleQuickInput() {
        if (homeActive.value) dashboard.value?.focus()
        else quickOpen.value = !quickOpen.value
    }
    const workspace = projectSync.workspace
    const homeView = useHomeView(
        homeActive,
        computed(() => (workspace ? workspace.current.value?.id : (account.workspaceOwner.value ?? 'guest'))),
        () => projectSync.messages.show(t('home.preferenceSaveFailed'), { tone: 'warning' }),
    )
    const homeTasks = useTodayTasks(projectSync, homeActive)
    const bookmarkSession = computed(() => moduleSession(workspace, projectSync.session.value, 'bookmarks'))
    const shortcutSettings = useHomeShortcuts(workspace, account.workspaceOwner, bookmarkSession, account.homeShortcuts)
    const launcher = computed<HomeLauncher>(() => ({
        projects: homeTasks.visibleProjects.value,
        setEngine: (searchEngine) => void shortcutSettings.savePreference({ searchEngine }),
        openNote,
        openTask(target) {
            homeTask.value = target
            todoHomeEntry.value = 'today'
            navigate('home', projectListItem.id)
        },
        chat: chat && {
            current: chat.current.value?.archived ? undefined : chat.current.value?.title,
            open(text, resume) {
                if (!chat.openDraft(text, resume)) return false
                collapsedAgentSections.value.delete(agentChat.id)
                enterAgent(agentChat.id)
                return true
            },
        },
        workbench: assistant && {
            open(text) {
                if (!assistant.openDraft(text, false)) return false
                selectAgentSection(agentAssistant.id)
                return true
            },
        },
        development: projectDirectory &&
            projectWork && {
                options: projectDirectory.catalog.value.projects.map(({ id, path }) => ({
                    value: id,
                    label: projectDirectoryLabel(path),
                })),
                busy: projectDirectory.choosingDisabled.value,
                error: projectDirectory.error.value && t(`agent.projects.error.${projectDirectory.error.value}`),
                load() {
                    if (!projectDirectory.busy.value && !projectDirectory.catalog.value.projects.length)
                        void projectDirectory.load()
                },
                choose: () => projectDirectory.choose(false),
                open(text, projectId) {
                    if (
                        !projectDirectory.catalog.value.projects.some((item) => item.id === projectId) ||
                        projectWork.submitting.value ||
                        projectWork.canAppendDraft.value?.(projectId, text) === false
                    )
                        return false
                    projectDirectory.select(projectId)
                    enterAgent(agentDevelopment.id)
                    collapsedAgentSections.value.delete(agentDevelopment.id)
                    projectWork.selectFromSidebar('', text)
                    return true
                },
            },
    }))
    watch(
        [account.sessionId, account.serviceOrigin, () => workspace?.current.value?.lease],
        () => {
            planEntry.value = undefined
            finishQuickInput()
        },
        { flush: 'sync' },
    )
    watch(homeActive, (active) => {
        if (active) quickOpen.value = false
    })
    const reminderSession = computed(
        () => workspace && moduleSession(workspace, projectSync.session.value, 'reminders'),
    )
    const reminders = createReminders({
        storage: createReminderStorage(workspace, reminderSession, account.reminders),
        sources: reminderSources(homeTasks, habitSync, openPlan),
        device: alarms,
        navigate: () => navigate('home', reminderItem.id),
        activity(date) {
            activityDay.value = date
            navigate('fantasy-assistant', 'activity-calendar')
        },
    })
    const bookmarks = useBookmarks(
        bookmarkSession,
        computed(() => (workspace ? (workspace.current.value?.owner ?? undefined) : account.workspaceOwner.value)),
        account.bookmarks,
        workspace,
    )
    function openHomeCards() {
        homeView.revealCards()
        navigate('home', homeItem.id)
    }
    const workbenchSync = computed(() => ({
        review: openHomeCards,
        session: bookmarkSession.value?.session,
        syncing: bookmarks.syncing.value || shortcutSettings.syncing.value,
        error: bookmarks.error.value || shortcutSettings.syncError.value,
        conflict: shortcutSettings.conflict.value
            ? t('home.shortcutConflict')
            : bookmarks.conflicts.value
              ? t('syncSettings.bookmarkConflict')
              : '',
        lastSynced:
            bookmarks.lastSynced.value && shortcutSettings.lastSynced.value
                ? Math.max(bookmarks.lastSynced.value, shortcutSettings.lastSynced.value)
                : 0,
        async retry() {
            await Promise.all([bookmarks.refresh(), shortcutSettings.sync()])
        },
    }))
    const homeSync = computed(() => (homeActive.value ? workbenchSync.value : undefined))
    const bookmarkIcons = computed(() => {
        const origin = account.serviceOrigin.value
        const auth = bookmarkSession.value
        return createBookmarkIconLoader(
            (host) => account.bookmarkIcon(host, origin),
            () => !workspace || (!!auth && bookmarkSession.value === auth && account.serviceOrigin.value === origin),
        )
    })
    const notesActive = computed(() => activePage.value === homeItem.id && homePage.value === notesItem.id)
    const notesSyncOpen = ref(false)
    const notesWorkspace = createNotesWorkspace(
        computed(() => notesActive.value || (activePage.value === homeItem.id && homePage.value === habitsItem.id)),
        computed(() => {
            const session = moduleSession(workspace, projectSync.session.value, 'notes')
            if (session) return { owner: session.owner, generation: session.session }
        }),
        account.notes,
        computed(() => homeActive.value || (quickOpen.value && !notesActive.value)),
        computed(() => {
            const owner = account.user.value && account.workspaceOwner.value
            return owner ? { owner, api: account.noteRecovery(account.sessionId.value) } : undefined
        }),
        workspace,
    )
    // Signing out must also lock notes when sync was already paused.
    watch(projectSync.session, () => notesWorkspace.access.clear())
    const recentNotes = computed(() =>
        notesWorkspace.live.value.filter((item) => item.kind === 'document').sort((a, b) => b.updatedAt - a.updatedAt),
    )
    const planLibrary = computed<PlanLibrary>(() => ({
        notes: notesWorkspace.error.value
            ? []
            : recentNotes.value.flatMap((item) =>
                  item.kind === 'document' && notesWorkspace.protectedHashes.value.get(item.hash) === false
                      ? [{ id: item.id, title: item.title, hash: item.hash }]
                      : [],
              ),
        async create(title, markdown, valid, id = crypto.randomUUID()) {
            if (notesWorkspace.loading.value && valid()) await notesWorkspace.refresh()
            if (notesWorkspace.error.value || notesWorkspace.loading.value || !valid())
                throw new Error(t('habits.noteFailed'))
            const folder = notesWorkspace.live.value.find(
                (item) => item.kind === 'folder' && item.parentId === null && item.title === t('habits.page'),
            )
            const entry = await notesWorkspace.queueEditorWrite(() =>
                notesWorkspace.create('document', title, folder?.id ?? null, markdown, false, { id, valid }),
            )
            return entry.id
        },
        async read(note) {
            const space = workspace?.current.value
            const body = await readBody(note.hash)
            if (
                space === workspace?.current.value &&
                !isEncrypted(body) &&
                planLibrary.value.notes.some((item) => item.id === note.id && item.hash === note.hash)
            )
                return body
        },
        open(noteId, planId) {
            openNote(noteId)
            // 离开计划页时会同步清空入口，返回只恢复计划，不沿用日历预览或新建状态。
            planEntry.value = { id: planId }
        },
    }))
    if (desktop && workspace && assistant) {
        tools = workbenchTools({
            sync: projectSync,
            openPlan,
            habits: {
                sync: habitSync,
                library: () => planLibrary.value,
                async noteExists(id) {
                    await notesWorkspace.refresh()
                    if (notesWorkspace.error.value) throw new Error(t('habits.noteFailed'))
                    const entry = notesWorkspace.byId.value.get(id)
                    return entry?.kind === 'document' && !entry.deletedAt
                },
                async link(id, time, valid) {
                    try {
                        await reminders.link('habit', id, time, '', '', '', valid)
                    } catch {
                        if (valid()) await reminders.storage.load()
                    }
                    if (!valid() || reminders.storage.error.value) return 'uncertain'
                    return reminders.commands.time('habit', id) === time ? 'saved' : 'failed'
                },
                remindersEnabled: () => reminders.prefs.value.enabled,
            },
            notes: notesWorkspace,
            reminders,
            bookmarks,
            openNote,
            openTask: (target) => launcher.value.openTask(target),
            openBookmarks: openHomeCards,
        })
        watch(
            [workspace.current, projectSync.session],
            (_, [old]) => {
                if (!old) return
                assistant.revokeTools()
            },
            { flush: 'sync' },
        )
    }
    const homeNotes = useRecentNotes(
        recentNotes,
        computed(() => homeActive.value && !homeView.simple.value),
        homeView.pinned,
        computed(() => [account.sessionId.value, account.serviceOrigin.value, workspace?.current.value?.lease]),
        readNoteExcerpts,
    )
    const quickSource = computed(() => ({
        launcher: launcher.value,
        searchEngine: shortcutSettings.searchEngine.value,
        notes: recentNotes.value,
        bookmarks: bookmarks.items.value,
        draft: quickDraft,
    }))
    // 首页「新增笔记」：在根目录新建一篇空白文档并打开。
    let creatingHomeNote = false
    async function openNewNote() {
        if (creatingHomeNote) return
        const session = account.sessionId.value
        const space = workspace?.current.value
        const current = () =>
            homeActive.value && session === account.sessionId.value && space === workspace?.current.value
        creatingHomeNote = true
        try {
            if (notesWorkspace.loading.value || notesWorkspace.error.value) await notesWorkspace.refresh()
            if (!current()) return
            if (notesWorkspace.error.value) throw new Error(notesWorkspace.error.value)
            const entry = await notesWorkspace.createBlankDocument(null, false)
            if (current()) openNote(entry.id)
        } catch (cause) {
            if (current())
                projectSync.messages.show(cause instanceof Error ? cause.message : t('notes.notSaved'), {
                    tone: 'warning',
                })
        } finally {
            creatingHomeNote = false
        }
    }
    function openNote(id?: string) {
        const entry = id ? notesWorkspace.byId.value.get(id) : undefined
        if (entry) notesWorkspace.show(entry)
        navigate('home', notesItem.id)
    }
    const preferences = ref('settings')
    const adminPage = ref<string>(adminOverview.id)
    const adminDestination = shallowRef<Destination>()
    watch(
        [adminPage, account.sessionId],
        () => {
            adminDestination.value = undefined
        },
        { flush: 'sync' },
    )
    function openAdmin(destination: Destination) {
        adminPage.value = destination.view === 'batches' ? 'invites' : destination.view
        adminDestination.value = destination
    }
    async function openMaintenance() {
        if (desktop) return openDesktopMaintenanceNotices()
        window.open('https://xyq.163.com/news/update/', '_blank', 'noopener,noreferrer')
    }
    let openingNotice = false
    async function openHomeNotice() {
        if (openingNotice) return
        openingNotice = true
        try {
            await openMaintenance()
        } catch {
            if (homeActive.value) projectSync.messages.show(t('fantasy.maintenance.browserFailed'), { tone: 'warning' })
        } finally {
            openingNotice = false
        }
    }
    // 快捷入口跨分组保存，两个「设置」页面不能共用同一个存储键。
    const fantasyShortcuts = [...fantasyAssistantGroups.flatMap((group) => group.items), ...toolboxItems].map(
        (item) => ({
            id: item.id === 'settings' ? 'fantasy-settings' : item.id,
            get label() {
                return item.label
            },
            icon: item.icon,
            run: item === maintenanceItem ? openHomeNotice : undefined,
        }),
    )
    const shortcutGroups = [
        {
            id: 'home',
            get label() {
                return t('nav.workbench')
            },
            items: workbenchGroups.flatMap((group) => group.items),
        },
        {
            id: 'fantasy-assistant',
            get label() {
                return t('nav.fantasy')
            },
            items: fantasyShortcuts,
        },
        {
            id: 'agent',
            label: 'Agent',
            hidden: !desktop,
            items: [...agentSections, ...agentPreferences],
        },
        {
            id: 'settings',
            get label() {
                return t('nav.settings')
            },
            items: preferenceItems,
        },
    ]
    const fantasyPage = ref(landingPage())
    const fantasy = computed(() => {
        const space = workspace?.current.value
        if (!desktop || (workspace && !space)) return
        return fantasyStores(space, () => workspace?.current.value === space, onFantasyWrite)
    })
    if (desktop)
        watch(
            [activePage, fantasy],
            ([page, stores], _, cleanup) => {
                if (page !== 'fantasy-assistant' || !stores) return
                const capture = () => {
                    if (preference('snapshots'))
                        void import('../features/fantasy-assistant/tools/snapshots').then(({ dailySnapshots }) =>
                            dailySnapshots(stores.backup),
                        )
                }
                capture()
                const timer = setInterval(capture, 60 * 60 * 1000)
                cleanup(() => clearInterval(timer))
            },
            { immediate: true },
        )
    const destination = ref('')
    if (workspace)
        watch(
            workspace.current,
            () => {
                destination.value = ''
            },
            { flush: 'sync' },
        )
    function visitFantasy(id: string, item = '') {
        fantasyPage.value = id
        destination.value = item
    }
    watch(
        fantasyPage,
        () => {
            destination.value = ''
        },
        { flush: 'sync' },
    )
    watch([activePage, fantasyPage], ([page, child]) => {
        if (page === 'fantasy-assistant' && child === gameRemindersPageId) gameReminders.loadPreferences()
    })
    const backToToolbox = () => {
        fantasyPage.value = toolboxItem.id
    }
    const components = useComponentDirectory()
    const AdminOverview = loadPage(() => import('../features/account/admin/AdminOverview.vue'))
    const AdminPage = loadPage(() => import('../features/account/admin/AdminPanel.vue'))
    const AgentPage = loadPage(() => import('../features/agent/AgentPage.vue'))
    const ProjectTodosPage = loadPage(() => import('../features/project-todos/ProjectTodosPage.vue'))
    const HabitPlanner = loadPage(() => import('../features/project-todos/habits/HabitPlanner.vue'))
    const NotesPage = loadPage(() => import('../features/notes/NotesPage.vue'))
    const ComponentGallery = loadPage(() => import('../features/components/ComponentGallery.vue'))
    const SettingsPage = loadPage(() => import('../features/settings/SettingsPage.vue'))
    const ToolDirectory = loadPage(() => import('../features/fantasy-assistant/tools/ToolDirectory.vue'))
    const ReminderPage = loadPage(() => import('../features/reminders/ReminderPage.vue'))
    const CalendarPage = loadPage(() => import('../features/fantasy-assistant/tools/CalendarPage.vue'))
    const GrowthPage = loadPage(() => import('../features/fantasy-assistant/tools/GrowthPage.vue'))
    const ResourcesPage = loadPage(() => import('../features/fantasy-assistant/tools/ResourcesPage.vue'))
    const AssistantSettings = loadPage(() => import('../features/fantasy-assistant/tools/AssistantSettings.vue'))
    const EconomyPage = loadPage(() => import('../features/fantasy-assistant/economy/EconomyPage.vue'))
    const MarketPage = loadPage(() => import('../features/fantasy-assistant/economy/MarketPage.vue'))
    const OverviewPage = loadPage(() => import('../features/fantasy-assistant/overview/OverviewPage.vue'))
    const GoalsPage = loadPage(() => import('../features/fantasy-assistant/goals/GoalsPage.vue'))
    const CharactersPage = loadPage(() => import('../features/fantasy-assistant/characters/CharactersPage.vue'))
    const RecognitionPage = loadPage(() => import('../features/fantasy-assistant/recognition/RecognitionPage.vue'))
    const EarningsPage = loadPage(() => import('../features/fantasy-assistant/earnings/EarningsPage.vue'))

    const pages = {
        home: {
            get label() {
                return homeItem.label
            },
            icon: ZhijianIcons.HomeIcon,
            entry: 'rail',
            get entryLabel() {
                return t('nav.workbench')
            },
            desktopKey: '1',
            get description() {
                return t('nav.workbenchDescription')
            },
            sidebar: {
                get label() {
                    return t('nav.workbenchNav')
                },
                prepare: preparePages({
                    [projectListItem.id]: ProjectTodosPage,
                    [calendarItem.id]: ProjectTodosPage,
                    [reminderItem.id]: ReminderPage,
                    [habitsItem.id]: HabitPlanner,
                    [notesItem.id]: NotesPage,
                }),
                groups: [{ items: [homeItem] }, ...workbenchGroups],
                renderFooter: (done) =>
                    h(ReminderSummary, {
                        reminders,
                        tasks: homeTasks.rows.value.filter((row) => row.section === 'scheduled').length,
                        onOpen: (tasks: boolean) => {
                            done()
                            if (tasks) todoHomeEntry.value = 'today'
                            navigate('home', tasks ? projectListItem.id : reminderItem.id)
                        },
                    }),
            },
            subpage: { selected: homePage, resetOnEntry: homeItem.id },
            content: ({ label, openExternal, displayName }) => {
                if (homePage.value === reminderItem.id)
                    return h(ReminderPage, {
                        reminders,
                        desktop,
                        pet: pet?.enabled.value,
                        key: workspace?.current.value?.lease,
                    })
                if (homePage.value === habitsItem.id)
                    return h(HabitPlanner, {
                        key: workspace?.current.value?.lease ?? account.sessionId.value,
                        sync: habitSync,
                        messages: projectSync.messages,
                        library: planLibrary.value,
                        entry: planEntry.value,
                        openExternal,
                    })
                if (notesActive.value)
                    return h(NotesPage, {
                        onCreatePlan: (noteId: string) => {
                            planEntry.value = { noteId }
                            navigate('home', habitsItem.id)
                        },
                        key: workspace?.current.value?.lease,
                        workspace: notesWorkspace,
                        syncOpen: notesSyncOpen.value,
                        'onUpdate:syncOpen': (open: boolean) => {
                            notesSyncOpen.value = open
                        },
                        openExternal,
                    })
                if (homePage.value === projectListItem.id || homePage.value === calendarItem.id)
                    return h(ProjectTodosPage, {
                        calendar: homePage.value === calendarItem.id,
                        key: account.sessionId.value,
                        title: label,
                        homeEntry: todoHomeEntry.value,
                        homeTask: homeTask.value,
                        sync: projectSync,
                        openExternal,
                    })
                return h(
                    WorkbenchDashboard,
                    {
                        ref: dashboard,
                        simple: homeView.simple.value,
                        onToggleMode: homeView.toggleMode,
                        pinned: homeView.pinned.value,
                        onTogglePin: (id: string) => homeView.togglePin(id, homeNotes.recent.value),
                        key: workspace?.current.value?.lease,
                        destinations: [
                            {
                                id: 'action-task',
                                get label() {
                                    return t('home.addTask')
                                },
                                icon: ZhijianIcons.ChecklistIcon,
                                run: () => openHomeTodo('capture'),
                            },
                            {
                                id: 'action-note',
                                get label() {
                                    return t('notes.newDoc')
                                },
                                icon: ZhijianIcons.FilePlusIcon,
                                run: () => void openNewNote(),
                            },
                            {
                                id: 'action-alarm',
                                get label() {
                                    return t('fantasy.alarms.add')
                                },
                                icon: ZhijianIcons.AlarmClockIcon,
                                run: () => {
                                    reminders.editor.value = { quick: true }
                                },
                            },
                        ],
                        shortcutGroups,
                        shortcutSettings,
                        displayName,
                        openExternal,
                        now: homeTasks.now.value,
                        launcher: launcher.value,
                        tasks: homeTasks.rows.value,
                        loadingTasks: homeTasks.loading.value,
                        tasksBusy: homeTasks.busy.value,
                        taskLoadError: homeTasks.loadError.value,
                        tasksUnavailable: homeTasks.unavailable.value,
                        completeTask: homeTasks.complete,
                        retryTasks: homeTasks.load,
                        onOpenTodos: openHomeTodo,
                        onCreatePlan: () => {
                            planEntry.value = { create: true }
                            navigate('home', habitsItem.id)
                        },
                        onOpenSync,
                        notes: recentNotes.value,
                        loadingNotes: notesWorkspace.loading.value,
                        notesError: notesWorkspace.error.value,
                        retryNotes: notesWorkspace.refresh,
                        onOpenNote: openNote,
                        recent: homeNotes.recent.value,
                        excerpts: homeNotes.excerpts.value,
                        bookmarks: bookmarks.items.value,
                        bookmarksLoading: bookmarks.loading.value,
                        bookmarksError: bookmarks.error.value,
                        editBookmark: bookmarks.edit,
                        retryBookmarks: bookmarks.refresh,
                        bookmarkConflicts: bookmarks.conflicts.value,
                        resolveBookmarkConflicts: bookmarks.resolveConflicts,
                        loadBookmarkIcon: bookmarkIcons.value,
                        importBookmarks: bookmarks.importList,
                        session: account.sessionId.value,
                        searchEngine: shortcutSettings.searchEngine.value,
                        onNavigate: (id: string) => {
                            const group = shortcutGroups.find(
                                (group) => !group.hidden && group.items.some((item) => item.id === id),
                            )
                            if (group?.id === 'agent') selectAgentSection(id)
                            else if (group) navigate(group.id, id === 'fantasy-settings' ? 'settings' : id)
                        },
                    },
                    {
                        taskCapture: () => [
                            h(TodoEditorDialog, {
                                ref: homeCapture,
                                busy: homeTasks.busy.value,
                                destinations: homeTasks.destinations.value,
                                save: homeTasks.capture,
                            }),
                            h(MessageHost, { queue: projectSync.messages, dismissLabel: dismissMessageLabel }),
                        ],
                    },
                )
            },
        },
        components: {
            get label() {
                return t('nav.components')
            },
            icon: ZhijianIcons.WorkspaceIcon,
            entry: 'hidden',
            get description() {
                return t('nav.componentDescription')
            },
            sidebar: {
                get label() {
                    return t('nav.componentCategories')
                },
                get groups() {
                    return componentNavigation.value
                },
                render: (done) =>
                    h(ComponentIndex, {
                        class: 'workspace-sidebar',
                        categoryId: components.category.value,
                        onSelectCategory: (id: string) => {
                            components.selectCategory(id)
                            done()
                        },
                        onSelectExample: (id: string) => {
                            components.selectExample(id)
                            done()
                        },
                    }),
            },
            content: () =>
                h(ComponentGallery, {
                    categoryId: components.category.value,
                    navigationRequest: components.navigationRequest.value,
                    onPositioned: components.completeNavigation,
                }),
            subpage: { selected: components.category },
        },
        'fantasy-assistant': {
            get label() {
                return earningsItem.label
            },
            icon: FantasyAssistantIcon,
            entry: 'rail',
            get entryLabel() {
                return t('nav.fantasy')
            },
            get description() {
                return t('nav.fantasyDescription')
            },
            sidebar: {
                get label() {
                    return t('nav.fantasyNav')
                },
                groups: fantasyAssistantGroups,
                prepare: preparePages({
                    overview: OverviewPage,
                    [earningsItem.id]: EarningsPage,
                    accounts: EconomyPage,
                    warehouse: EconomyPage,
                    prices: MarketPage,
                    characters: CharactersPage,
                    goals: GoalsPage,
                    'ghost-hunt': RecognitionPage,
                    [gameRemindersPageId]: RecognitionPage,
                    'game-resources': ResourcesPage,
                    [toolboxItem.id]: ToolDirectory,
                    settings: AssistantSettings,
                }),
            },
            subpage: {
                selected: fantasyPage,
                get resetOnEntry() {
                    return landingPage()
                },
                childMenu: { parentId: toolboxItem.id, items: toolboxItems },
            },
            content: ({ label }) => {
                const selection = fantasyPage.value
                const stores = fantasy.value
                if (desktop && !stores) return h('span', { role: 'status' }, workspace?.problem.value)
                if (selection === 'prices')
                    return h(MarketPage, {
                        title: label,
                        store: stores?.economy,
                        ledger: stores?.ledger,
                    })
                if (selection === 'accounts' || selection === 'warehouse')
                    return h(EconomyPage, {
                        key: selection,
                        mode: selection,
                        title: label,
                        engine: desktop && selection === 'warehouse' ? desktopOcr : undefined,
                        store: stores?.economy,
                        characters: stores?.characters,
                    })
                if (selection === 'overview')
                    return h(OverviewPage, {
                        store: stores?.ledger,
                        economy: stores?.economy,
                        goals: stores?.goals,
                        characters: stores?.characters,
                        onVisit: visitFantasy,
                        onOpenAccounts: () => {
                            fantasyPage.value = 'accounts'
                        },
                        onOpenGoals: () => {
                            fantasyPage.value = 'goals'
                        },
                        onOpenCharacters: () => {
                            fantasyPage.value = 'characters'
                        },
                    })
                if (selection === 'goals')
                    return h(GoalsPage, {
                        initialId: destination.value,
                        title: label,
                        store: stores?.goals,
                        characterStore: stores?.characters,
                    })
                if (selection === 'characters')
                    return h(CharactersPage, {
                        initialId: destination.value,
                        title: label,
                        engine: desktop ? desktopOcr : undefined,
                        store: stores?.characters,
                        listStock: stores?.economy.listStock,
                    })
                if (selection === toolboxItem.id)
                    return h(ToolDirectory, {
                        title: label,
                        items: toolboxItems,
                        noticeId: maintenanceItem.id,
                        openNotice: openMaintenance,
                        onSelect: (id) => {
                            fantasyPage.value = id
                        },
                    })
                if (selection === 'ghost-hunt')
                    return h(RecognitionPage, {
                        key: selection,
                        title: label,
                        mode: 'ghost',
                        capture: desktop ? desktopWindowCapture : undefined,
                        gameReminders,
                    })
                if (selection === 'game-reminders')
                    return h(RecognitionPage, {
                        key: selection,
                        title: label,
                        mode: 'announcement',
                        engine: desktop ? desktopOcr : undefined,
                        capture: desktop ? desktopWindowCapture : undefined,
                        gameReminders,
                    })
                if (selection === 'activity-calendar')
                    return h(CalendarPage, {
                        title: label,
                        alarms,
                        back: backToToolbox,
                        initialDay: activityDay.value,
                        onMountedDay: () => {
                            activityDay.value = ''
                        },
                    })
                if (selection === 'growth-calculator')
                    return h(GrowthPage, {
                        title: label,
                        back: backToToolbox,
                        characterStore: stores?.characters,
                    })
                if (selection === 'game-resources') return h(ResourcesPage, { title: label })
                if (selection === 'settings')
                    return h(AssistantSettings, {
                        title: label,
                        alarms,
                        ledger: stores?.ledger,
                        desktopBackup: stores?.backup,
                        localCopy: localCopy.value,
                    })
                return h(EarningsPage, { store: stores?.ledger })
            },
        },
        agent: {
            get label() {
                return agentSettings.label
            },
            icon: ZhijianIcons.AgentIcon,
            entry: 'rail',
            entryLabel: 'Agent',
            get description() {
                return t('nav.agentDescription')
            },
            sidebar: {
                title: 'Aye Agent',
                prepare: AgentPage.prepare,
                toggleItem: activateAgentSection,
                itemExpanded: agentItemExpanded,
                preview: (open) => {
                    previewOpen.value = open
                },
                renderShortcuts: chat
                    ? (done) =>
                          h(AgentShortcuts, {
                              title: t('nav.agentWorkspace'),
                              chat: activeChat.value ?? chat,
                              mode:
                                  agentActive.value && agentPage.value !== workspaceMode.value
                                      ? ''
                                      : inAgent.value
                                        ? 'workspaces'
                                        : 'chat',
                              active: agentActive.value,
                              onOpen: (search: boolean) => {
                                  done()
                                  if (!search && developmentActive.value && projectDirectory && projectWork) {
                                      if (projectDirectory.choosingDisabled.value) return
                                      if (projectDirectory.selected.value) projectWork.selectFromSidebar('')
                                      else void chooseProject()
                                      return
                                  }
                                  openConversation(
                                      activeChat.value?.assistant ? agentAssistant.id : agentChat.id,
                                      search ? 'search' : 'new',
                                  )
                              },
                              onSelect: (id: string) =>
                                  selectAgentSection(id === 'workspaces' ? lastAgentWorkspace.value : agentChat.id),
                          })
                    : undefined,
                renderItemActions: renderAgentActions,
                renderItemChildren: renderAgentSessions,
                get label() {
                    return t('nav.agentNav')
                },
                get groups() {
                    const items = !desktop ? agentSections : inAgent.value ? agentWorkspaces : [agentChat]
                    return [{ ...workspaceGroup, items }, settingsGroup]
                },
            },
            subpage: { selected: agentPage, resetOnEntry: agentEntry },
            content: ({ description, openExternal }) =>
                h(AgentPage, {
                    brand: brandMark,
                    settingsTitle: agentSettings.label,
                    description,
                    chat: activeChat.value,
                    otherChat: activeChat.value === chat ? assistant : chat,
                    openExternal,
                    engine: desktop ? desktopAgentEngine : undefined,
                    showChat: agentPage.value === agentChat.id || (desktop && agentPage.value === agentAssistant.id),
                    showServices: agentPage.value === agentServices.id,
                    showProjects: agentPage.value === agentDevelopment.id,
                    projects: desktop ? desktopAgentProjects : undefined,
                    projectDirectory,
                    projectWork,
                    onChooseProject: chooseProject,
                    onRuntime: () => selectAgentSection(agentSettings.id),
                    workspace,
                    transferDraft: (text: string) => {
                        if (!assistant?.openDraft(text, false)) return false
                        assistant.workbench?.modes.set('', 'ask')
                        selectAgentSection(agentAssistant.id)
                        return true
                    },
                    showAssistant: !desktop && agentPage.value === agentAssistant.id,
                    onMode: (mode: 'chat' | 'project') => {
                        agentPage.value =
                            mode === 'project'
                                ? agentDevelopment.id
                                : activeChat.value?.assistant
                                  ? agentAssistant.id
                                  : agentChat.id
                        collapsedAgentSections.value.delete(agentPage.value)
                    },
                    extensions: desktop ? desktopAgentExtensions : undefined,
                    client: desktop && workspace ? desktopAgentClient : undefined,
                    clientSpace: workspace?.current.value?.lease,
                    todayCounts: async () => {
                        if (!workspace) throw new Error()
                        const response = await createTodoQueries(workspace, () => true).counts()
                        if (!response.data) throw new Error()
                        return response.data
                    },
                    memory: desktop ? desktopAgentMemory : undefined,
                    provider: desktop ? desktopAgentProvider : undefined,
                    providerCloud: desktop ? providerCloud.value : undefined,
                    account: agentAccount.value,
                    session: account.sessionId.value,
                }),
        },
        admin: {
            get label() {
                return t('nav.admin')
            },
            icon: ZhijianIcons.ShieldCheckIcon,
            entry: 'rail',
            available: () => account.user.value?.role === 'admin',
            get description() {
                return t('nav.adminDescription')
            },
            sidebar: {
                get label() {
                    return t('nav.adminNav')
                },
                groups: adminGroups,
                prepare: (id) => (id === 'overview' || id === 'monitor' ? AdminOverview : AdminPage).prepare(),
            },
            subpage: { selected: adminPage, resetOnEntry: adminOverview.id },
            content: () => {
                const {
                    id,
                    label: title,
                    description,
                } = adminItems.find((item) => item.id === adminPage.value) ?? adminOverview
                const props = {
                    key: id + account.sessionId.value,
                    admin: account.admin,
                    title,
                    description,
                    onOpen: openAdmin,
                }
                return id === 'overview' || id === 'monitor'
                    ? h(AdminOverview, { ...props, monitor: id === 'monitor' })
                    : h(AdminPage, { ...props, view: id, initial: adminDestination.value })
            },
        },
        settings: {
            get label() {
                return generalItem.label
            },
            icon: generalItem.icon,
            entry: 'settings',
            get entryLabel() {
                return t('nav.settings')
            },
            get description() {
                return t('nav.settingsDescription')
            },
            sidebar: {
                get label() {
                    return t('nav.settingsNav')
                },
                prepare: (id) => (id === accountSettingsId ? prepareAccount() : SettingsPage.prepare()),
                groups: [
                    {
                        get label() {
                            return t('nav.preferences')
                        },
                        items: preferenceItems,
                    },
                ],
            },
            subpage: { selected: preferences, resetOnEntry: generalItem.id },
            content: () => {
                if (preferences.value === accountSettingsId) return accountSettings()
                return h(
                    SettingsPage,
                    {
                        onVnodeMounted: onSettingsMounted,
                        pet,
                        petIcon: brandMark,
                        zoom,
                        searchEngine: shortcutSettings.searchEngine.value,
                        searchReady: shortcutSettings.ready.value,
                        onSearchEngine: (searchEngine) => void shortcutSettings.savePreference({ searchEngine }),
                    },
                    {
                        default: () => [
                            serviceSettings(workspace ? notesWorkspace.checkBeforeServiceChange : undefined),
                        ],
                    },
                )
            },
        },
    } satisfies Record<string, WorkspacePage>

    const entries = Object.entries<WorkspacePage>(pages).map(([id, page]) => ({
        page,
        link: {
            id,
            get label() {
                return page.entryLabel ?? page.label
            },
            icon: page.icon,
            get description() {
                return page.description
            },
        },
    }))
    const railItems = computed(() =>
        entries
            .filter(({ page: { entry, available } }) => entry === 'rail' && (available?.() ?? true))
            .map(({ link }) => link),
    )
    const settingsItem = entries.find(({ page: { entry } }) => entry === 'settings')?.link

    const desktopShortcuts = new Map(
        entries.flatMap(({ page: { desktopKey }, link }) => (desktopKey ? [[desktopKey, link.id]] : [])),
    )

    function isPageId(id: string): id is keyof typeof pages {
        if (!Object.hasOwn(pages, id)) return false
        const page: WorkspacePage = pages[id as keyof typeof pages]
        return page.available?.() ?? true
    }

    const links =
        pet && chat && assistant && projectWork && teamActivity
            ? usePetLinks({
                  active: pet.enabled,
                  chat,
                  assistant,
                  projects: projectWork,
                  team: teamActivity,
                  scope: computed(() =>
                      JSON.stringify([
                          account.sessionId.value,
                          account.serviceOrigin.value,
                          account.user.value?.id,
                          workspace?.current.value?.lease,
                      ]),
                  ),
                  completed: projectSync.desktopBoard?.completed,
                  recorded: habitSync.recorded,
                  remindersOn: computed(() => reminders.prefs.value.enabled),
                  openItem(item) {
                      const source = item.source
                      if (!source) return
                      if (source.kind === 'habit') {
                          if (habitSync.habits.value.some((h) => h.id === source.id)) openPlan(source.id)
                          return
                      }
                      const project = homeTasks.visibleProjects.value.find(
                          (p) => !p.archived && p.tasks.some((task) => task.id === source.id),
                      )
                      if (project) launcher.value.openTask({ projectId: project.id, taskId: source.id })
                  },
                  openChat: (id) => openConversation(agentAssistant.id, 'select', id),
                  openProject: showProjectTask,
              })
            : undefined
    if (links && projectWork)
        watch(
            () => links.active.value && projectWork.sessions.value.some((row) => activeWork(row.status)),
            (value) => {
                followWork.value = value
            },
            { immediate: true },
        )
    const petActions = pet && {
        links,
        enabled: pet.enabled,
        async note(title: string, body: string) {
            const session = account.sessionId.value
            const space = workspace?.current.value
            const entry = await notesWorkspace.create('document', title, null, body, false)
            if (session !== account.sessionId.value || space !== workspace?.current.value) return
            navigate('home', notesItem.id)
            notesWorkspace.show(entry)
        },
        async todo(title?: string) {
            const session = account.sessionId.value
            const space = workspace?.current.value
            navigate('home')
            await nextTick()
            await homeTasks.whenActive()
            await nextTick()
            if (
                session !== account.sessionId.value ||
                space !== workspace?.current.value ||
                !homeActive.value ||
                !homeCapture.value ||
                homeTasks.busy.value ||
                homeTasks.loadError.value
            )
                return false
            homeCapture.value.show('today', title)
            return true
        },
        async search() {
            navigate('home')
            await nextTick()
            dashboard.value?.focusLocal()
        },
        chat(text = '', attachment?: ChatAttachment) {
            if (!chat?.openDraft(text, false, attachment)) return false
            collapsedAgentSections.value.delete(agentChat.id)
            enterAgent(agentChat.id)
            return true
        },
        reminder() {
            reminders.editor.value = { quick: true }
        },
        settings: onOpenPetSettings,
    }

    return {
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
        notesSync: notesWorkspace.sync,
        notesSyncOpen,
        pollBookmarks: bookmarks.poll,
        refreshNotes: notesWorkspace.focus,
        homeSync,
        workbenchSync,
        shortcutSettings,
        gameReminders,
        teamActivity,
    }
}

export type WorkspacePageId = keyof ReturnType<typeof createWorkspacePages>['pages']

function preparePages(pages: Record<string, { prepare(): void }>) {
    return (id: string) => {
        if (Object.hasOwn(pages, id)) pages[id].prepare()
    }
}

export function loadPage<T extends Component>(loader: AsyncComponentLoader<T>) {
    let pending: ReturnType<typeof loader> | undefined
    function request() {
        return (pending ??= loader().catch((error) => {
            pending = undefined
            throw error
        }))
    }
    const page = defineAsyncComponent<T>({
        loader: request,
        delay: 150,
        loadingComponent: () => h(LoadingState, { label: t('shell.loadingPage') }),
        errorComponent: () =>
            h(EmptyState, {
                role: 'alert',
                title: t('shell.pageFailed'),
                description: t('shell.pageRetry'),
            }),
    })
    // 预取失败不打断当前页，真正进入时仍由异步组件处理错误。
    return Object.assign(page, { prepare: () => void request().catch(() => {}) })
}
