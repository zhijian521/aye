<script setup lang="ts">
import { reminderKey } from '../../shared/reminders'
import ReminderTime from '../../shared/ReminderTime.vue'
import { computed, inject, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue'

import { openWebLink } from './useQuickComposer'
import type { Bookmark, BookmarkChange } from '../../contracts/bookmarks'
import { shortcutLimit } from '../../contracts/home-shortcuts'
import type { NoteExcerpt, NotesEntry } from '../../contracts/notes'
import type { ProjectTask } from '../../contracts/project-todos'
import { activeLocale, t } from '../../localization'
import { dailyLineKeys } from '../../localization/daily-lines'
import type { ShortcutItem } from '../../ui'
import {
    Button,
    Checkbox,
    Dialog,
    EmptyState,
    IconButton,
    InlineNotice,
    LoadingState,
    SurfacePanel,
    vTooltip,
    ZhijianIcons,
} from '../../ui'
import { ArrowRightIcon, WorkspaceIcon } from '../../ui/icons'
import BookmarkCard from './BookmarkCard.vue'
import QuickComposer from './QuickComposer.vue'
import HomeTileList from './HomeTileList.vue'
import RecentNotes from './RecentNotes.vue'
import type { Engine, HomeLauncher } from './home'
import type { HomeShortcutSettings } from './home-shortcuts'

const composer = useTemplateRef<InstanceType<typeof QuickComposer>>('composer')
const bookmarkCard = useTemplateRef<InstanceType<typeof BookmarkCard>>('bookmarkCard')
defineExpose({ focus: () => composer.value?.focus(), focusLocal: () => composer.value?.focusLocal() })

const props = defineProps<{
    destinations: readonly ShortcutItem[]
    shortcutGroups: readonly { id: string; label: string; items: readonly ShortcutItem[]; hidden?: boolean }[]
    shortcutSettings: HomeShortcutSettings
    displayName?: string
    launcher: HomeLauncher
    simple: boolean
    pinned: readonly string[]
    recent: readonly NotesEntry[]
    excerpts: readonly (NoteExcerpt | undefined)[]
    now: Date
    searchEngine: Engine
    tasks: readonly { projectId: string; projectTitle: string; task: ProjectTask }[]
    loadingTasks: boolean
    tasksBusy: boolean
    tasksUnavailable: boolean
    taskLoadError: string
    completeTask: (projectId: string, id: string, completed: boolean) => Promise<string>
    retryTasks: () => Promise<void>
    notes: readonly NotesEntry[]
    loadingNotes: boolean
    notesError: string
    retryNotes: () => Promise<void>
    bookmarks: readonly Bookmark[]
    bookmarksLoading: boolean
    bookmarksError: string
    editBookmark: (change: BookmarkChange) => Promise<void>
    importBookmarks: (bookmarks: Bookmark[]) => Promise<number>
    loadBookmarkIcon: (host: string) => Promise<string | undefined>
    retryBookmarks: () => Promise<void>
    bookmarkConflicts: number
    resolveBookmarkConflicts: (mode: 'retry' | 'discard') => Promise<void>
    session: number
    openExternal?: (url: string) => Promise<void>
}>()
const emit = defineEmits<{
    toggleMode: []
    togglePin: [id: string]
    navigate: [page: string]
    openTodos: [entry: 'today' | 'capture']
    createPlan: []
    openNote: [id?: string]
    openSync: []
}>()
const groups = computed(() => [
    {
        id: 'common',
        label: t('home.commonShortcuts'),
        items: [
            ...props.destinations,
            {
                id: 'action-bookmark',
                label: t('home.addBookmark'),
                icon: ZhijianIcons.LinkIcon,
                run: () => bookmarkCard.value?.add(),
            },
            {
                id: 'action-plan',
                label: t('habits.newPlan'),
                icon: ZhijianIcons.CalendarPlusIcon,
                run: () => emit('createPlan'),
            },
            {
                id: 'action-search',
                label: t('home.localSearch'),
                icon: ZhijianIcons.SearchIcon,
                run: () => composer.value?.focusLocal(),
            },
        ],
    },
    ...props.shortcutGroups.filter((group) => !group.hidden),
])
const hiddenIds = computed(
    () => new Set(props.shortcutGroups.flatMap((group) => (group.hidden ? group.items.map((item) => item.id) : []))),
)
const available = computed(() => groups.value.flatMap((group) => group.items))
const byId = computed(() => new Map(available.value.map((item) => [item.id, item])))
const shortcutSettings = props.shortcutSettings
function visibleShortcuts(ids: string[] | null) {
    const visible = ids?.flatMap((id) => byId.value.get(id) ?? [])
    return visible?.length ? visible : props.destinations.slice(0, shortcutLimit)
}
const shortcuts = computed(() => visibleShortcuts(shortcutSettings.ids.value))
const editing = ref(false)
const savingShortcuts = ref(false)
const shortcutEditButton = useTemplateRef<InstanceType<typeof IconButton>>('shortcutEditButton')
const selection = ref<string[]>([])
const selectionBase = shallowRef<string[] | null>(null)
const reserved = computed(() => selectionBase.value?.filter((id) => hiddenIds.value.has(id)).length ?? 0)
const selectionLimit = computed(() => shortcutLimit - reserved.value)
const shortcutSaveError = ref('')

watch(editing, (open) => {
    if (!open) shortcutSaveError.value = ''
})

function preserveHiddenShortcuts(ids: string[], base: string[] | null) {
    if (!base || !hiddenIds.value.size) return ids
    const ordered = ids.slice()
    base.forEach((id, index) => {
        if (hiddenIds.value.has(id)) ordered.splice(index, 0, id)
    })
    return ordered
}

async function applyShortcuts(ids: string[], base: string[] | null) {
    if (savingShortcuts.value) return false
    const scope = shortcutSettings.scope.value
    savingShortcuts.value = true
    shortcutSaveError.value = ''
    try {
        const saved = await shortcutSettings.save(preserveHiddenShortcuts(ids, base), base)
        if (scope !== shortcutSettings.scope.value) return false
        if (!saved) {
            if (editing.value) editShortcuts()
            shortcutSaveError.value = t('home.shortcutChanged')
        }
        return saved
    } catch {
        if (scope === shortcutSettings.scope.value) shortcutSaveError.value = t('home.shortcutSaveFailed')
        return false
    } finally {
        savingShortcuts.value = false
    }
}

async function reorderShortcut(id: string, beforeId: string | null) {
    const current = shortcuts.value.map((item) => item.id)
    const ids = current.filter((value) => value !== id)
    const index = beforeId === null ? ids.length : ids.indexOf(beforeId)
    if (index < 0 || ids.length === current.length) return
    ids.splice(index, 0, id)
    await applyShortcuts(ids, shortcutSettings.ids.value)
}

async function confirmShortcuts() {
    const initial = visibleShortcuts(selectionBase.value)
    const unchanged =
        initial.length === selection.value.length && initial.every((item, i) => item.id === selection.value[i])
    if (unchanged || (await applyShortcuts(selection.value, selectionBase.value))) editing.value = false
}

async function resolveShortcutConflict(choice: 'cloud' | 'local') {
    const trigger = document.activeElement
    const scope = shortcutSettings.scope.value
    await shortcutSettings.sync(choice)
    await nextTick()
    if (
        scope === shortcutSettings.scope.value &&
        trigger instanceof HTMLElement &&
        !trigger.isConnected &&
        document.activeElement === document.body
    ) {
        const button = shortcutEditButton.value?.$el
        if (button instanceof HTMLElement) button.focus()
    }
}
const reminders = inject(reminderKey, undefined)
const upcoming = computed(() => reminders?.upcoming())
const completed = computed(() => props.tasks.filter(taskChecked).length)
const projectColors = computed(() => {
    const tones = [
        'var(--zj-control-on)',
        'var(--zj-chart-time-event)',
        'var(--zj-status-warning-ink)',
        'var(--zj-muted)',
    ]
    return new Map(props.launcher.projects.map(({ id }, index) => [id, tones[index % tones.length]]))
})
const taskError = ref('')
const taskCompletionOverrides = ref<Record<string, boolean>>({})
const linkError = ref('')
const taskCard = useTemplateRef<HTMLElement>('taskCard')
const bookmarkNoticeTarget = useTemplateRef<HTMLElement>('bookmarkNoticeTarget')
function taskKey(row: { projectId: string; task: ProjectTask }) {
    return `${row.projectId}:${row.task.id}`
}
function taskChecked(row: { projectId: string; task: ProjectTask }) {
    return taskCompletionOverrides.value[taskKey(row)] ?? row.task.completed
}

const canCaptureTask = computed(
    () => !props.loadingTasks && !props.tasksBusy && !props.tasksUnavailable && !props.taskLoadError,
)
const todayFormat = computed(
    () => new Intl.DateTimeFormat(activeLocale.value, { month: 'long', day: 'numeric', weekday: 'long' }),
)
const modeLabel = computed(() => (props.simple ? t('home.detailedMode') : t('home.simpleMode')))
const todayLabel = computed(() => todayFormat.value.format(props.now))
const greeting = computed(() => {
    const hour = props.now.getHours()
    const greeting = t(
        hour < 11 ? 'home.morning' : hour < 14 ? 'home.noon' : hour < 18 ? 'home.afternoon' : 'home.evening',
    )
    return props.displayName
        ? t('home.namedGreeting', { greeting, name: props.displayName })
        : t('home.greeting', { greeting })
})
const dailyLine = computed(() => {
    const now = props.now
    const day = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000
    return t(dailyLineKeys[((day % dailyLineKeys.length) + dailyLineKeys.length) % dailyLineKeys.length])
})

async function visit(value: string) {
    linkError.value = ''
    try {
        await openWebLink(value, props.openExternal)
    } catch (cause) {
        linkError.value = cause instanceof Error ? cause.message : t('home.browserError')
    }
}

async function toggleTask(row: (typeof props.tasks)[number], event: MouseEvent) {
    if (props.tasksBusy) return event.preventDefault()
    const session = props.session
    const input = event.currentTarget as HTMLInputElement
    const hadFocus = document.activeElement === input
    const keyboard = event.detail === 0
    const item = input.closest('li')
    let previous = item?.previousElementSibling
    function restoreFocus() {
        if (!hadFocus || session !== props.session || !taskCard.value) return
        // 预览已完成换位时，确认保存不能打断用户后续的滚动。
        if (input.isConnected && previous === item?.previousElementSibling) return
        previous = item?.previousElementSibling
        const active = document.activeElement
        if (active !== input && active !== document.body) return
        // 勾选后同一行会移入已完成区。保留原控件，避免下一次空格误改第一条。
        const target = input.isConnected
            ? input
            : taskCard.value.parentElement?.querySelector<HTMLElement>('.view-todos')
        if (active !== target) target?.focus({ preventScroll: true })
        if (keyboard && input.isConnected) item?.scrollIntoView({ block: 'nearest' })
    }
    taskError.value = ''
    const key = taskKey(row)
    const completed = !taskChecked(row)
    taskCompletionOverrides.value[key] = completed
    const saving = props.completeTask(row.projectId, row.task.id, completed)
    await nextTick()
    restoreFocus()
    const error = await saving
    if (session !== props.session) return
    delete taskCompletionOverrides.value[key]
    taskError.value = error
    await nextTick()
    restoreFocus()
}

watch(
    () => props.session,
    () => {
        taskError.value = ''
        taskCompletionOverrides.value = {}
        linkError.value = ''
    },
)

function editShortcuts() {
    selectionBase.value = shortcutSettings.ids.value
    selection.value = shortcuts.value.map((item) => item.id)
    shortcutSaveError.value = ''
    editing.value = true
}

watch(shortcutSettings.scope, () => {
    editing.value = false
    shortcutSaveError.value = ''
})
</script>

<template>
    <div class="workbench-dashboard">
        <IconButton
            class="home-view-toggle"
            size="sm"
            :icon="simple ? ZhijianIcons.DashboardIcon : ZhijianIcons.CollapseIcon"
            :label="modeLabel"
            :title="modeLabel"
            :aria-expanded="!simple"
            @click="emit('toggleMode')"
        />
        <section class="search-hero" :class="{ 'is-simple': simple }" :aria-label="t('home.searchRegion')">
            <h1 class="brand-title">Aye</h1>
            <p class="daily-line" :title="dailyLine">
                <span>{{ greeting }}</span><span>{{ todayLabel }}</span>
                <button
                    v-if="upcoming"
                    type="button"
                    class="home-reminder"
                    :title="upcoming.name"
                    @click="reminders?.manage()"
                >
                    <ZhijianIcons.AlarmClockIcon class="zj-icon" />{{ upcoming.time }} <span>{{ upcoming.name }}</span>
                </button>
            </p>
            <QuickComposer
                ref="composer"
                :key="session"
                :launcher="launcher"
                :search-engine="searchEngine"
                :notes="notes"
                :bookmarks="bookmarks"
                :open-external="openExternal"
            />
            <InlineNotice v-if="linkError" tone="warning" role="status">{{ linkError }}</InlineNotice>
        </section>

        <div v-if="!simple" class="dashboard-grid">
            <SurfacePanel as="section" class="dashboard-card todo-card" aria-labelledby="todo-title">
                <header class="card-heading">
                    <span
                        v-if="tasks.length"
                        class="task-progress"
                        aria-hidden="true"
                        :style="{ '--done': (completed / tasks.length) * 100 + '%' }"
                    />
                    <span v-else class="section-mark"><ZhijianIcons.ChecklistIcon /></span>
                    <div class="card-copy">
                        <h2 id="todo-title">{{ t('home.todayTasks') }}</h2>
                        <span
                            v-if="tasks.length"
                            class="item-meta"
                            role="status"
                            :aria-label="t('home.progress', { done: completed, total: tasks.length })"
                        >
                            {{ completed }} / {{ tasks.length }}
                        </span>
                    </div>
                    <IconButton
                        class="card-action"
                        size="sm"
                        :label="t('home.addTask')"
                        :title="t('home.addTask')"
                        :icon="ZhijianIcons.PlusIcon"
                        aria-haspopup="dialog"
                        :aria-disabled="!canCaptureTask || undefined"
                        @click="canCaptureTask && emit('openTodos', 'capture')"
                    />
                    <IconButton
                        class="card-action view-todos"
                        size="sm"
                        :label="t('home.viewAll')"
                        :icon="ZhijianIcons.ArrowRightIcon"
                        @click="emit('openTodos', 'today')"
                    />
                </header>
                <div ref="taskCard" class="card-content">
                    <LoadingState v-if="loadingTasks" :label="t('home.loadingTasks')" :rows="1" />
                    <InlineNotice v-else-if="taskLoadError || tasksUnavailable" tone="warning" role="status">
                        {{ taskLoadError || t('home.tasksNeedSync') }}
                        <template #actions>
                            <Button v-if="taskLoadError" size="sm" @click="retryTasks">{{ t('common.reload') }}</Button>
                            <Button v-else size="sm" @click="emit('openSync')">{{ t('home.openSync') }}</Button>
                        </template>
                    </InlineNotice>
                    <ul v-else-if="tasks.length" class="item-list today-task-list">
                        <li
                            v-for="row in tasks"
                            :key="taskKey(row)"
                            class="dashboard-item task-item"
                            :title="row.task.title"
                            :class="{ 'is-completed': taskChecked(row) }"
                        >
                            <Checkbox
                                :model-value="taskChecked(row)"
                                :label="row.task.title"
                                :aria-disabled="tasksBusy || undefined"
                                @click="toggleTask(row, $event)"
                            />
                            <span class="task-details item-meta">
                                <ReminderTime
                                    :id="row.task.id"
                                    :due-date="row.task.dueDate"
                                    :placeholder="row.task.completed || !reminders?.time('task', row.task.id)"
                                />
                                <span
                                    class="project-name"
                                    :title="row.projectTitle"
                                    :style="{ '--dot': projectColors.get(row.projectId) }"
                                    >{{ row.projectTitle }}</span
                                >
                            </span>
                        </li>
                    </ul>
                    <EmptyState v-else class="card-empty" :title="t('home.noTasks')" />
                    <InlineNotice v-if="taskError" tone="warning" role="status">{{
                        t('home.taskSaveError', { error: taskError })
                    }}</InlineNotice>
                </div>
            </SurfacePanel>

            <SurfacePanel as="section" class="dashboard-card notes-card" aria-labelledby="notes-title">
                <header class="card-heading">
                    <span class="section-mark"><ZhijianIcons.NotebookIcon /></span>
                    <div class="card-copy">
                        <h2 id="notes-title">{{ t('home.recentNotes') }}</h2>
                    </div>
                    <IconButton
                        class="card-action"
                        size="sm"
                        :label="t('home.allNotes')"
                        :icon="ZhijianIcons.ArrowRightIcon"
                        @click="emit('openNote')"
                    />
                </header>
                <LoadingState v-if="loadingNotes" :label="t('home.loadingNotes')" :rows="1" />
                <InlineNotice v-else-if="notesError" tone="warning" role="status">
                    {{ notesError }}
                    <template #actions
                        ><Button size="sm" @click="retryNotes">{{ t('common.reload') }}</Button></template
                    >
                </InlineNotice>
                <RecentNotes
                    v-else-if="recent.length"
                    :key="session"
                    :pinned="pinned"
                    :recent="recent"
                    @toggle-pin="emit('togglePin', $event)"
                    :excerpts="excerpts"
                    @open-note="emit('openNote', $event)"
                />
                <EmptyState v-else class="card-empty" :title="t('home.noNotes')" />
            </SurfacePanel>

            <SurfacePanel class="shelf">
                <BookmarkCard
                    ref="bookmarkCard"
                    class="dashboard-card"
                    :bookmarks="bookmarks"
                    :bookmarks-loading="bookmarksLoading"
                    :bookmarks-error="bookmarksError"
                    :edit-bookmark="editBookmark"
                    :import-bookmarks="importBookmarks"
                    :retry-bookmarks="retryBookmarks"
                    :load-bookmark-icon="loadBookmarkIcon"
                    :bookmark-conflicts="bookmarkConflicts"
                    :resolve-bookmark-conflicts="resolveBookmarkConflicts"
                    :session="session"
                    :open-link="visit"
                    :import-notice-target="bookmarkNoticeTarget"
                />
                <section class="dashboard-card shortcuts" aria-labelledby="shortcuts-title">
                    <header class="card-heading">
                        <span class="section-mark"><WorkspaceIcon /></span>
                        <div class="card-copy">
                            <h2 id="shortcuts-title">{{ t('home.shortcuts') }}</h2>
                        </div>
                        <IconButton
                            ref="shortcutEditButton"
                            size="sm"
                            :icon="ZhijianIcons.PencilIcon"
                            :label="t('home.editShortcuts')"
                            :title="t('home.editShortcuts')"
                            :disabled="!shortcutSettings.ready.value || savingShortcuts"
                            @click="editShortcuts"
                        />
                    </header>
                    <HomeTileList
                        class="compact-list"
                        :class="{ 'is-dense': shortcuts.length > 4 }"
                        kind="shortcut"
                        :items="shortcuts"
                        :move="reorderShortcut"
                        :aria-label="t('home.shortcuts')"
                        :disabled="editing || savingShortcuts || !shortcutSettings.ready.value"
                    >
                        <template #default="{ item, sorting }">
                            <button
                                class="item-action"
                                type="button"
                                :disabled="item.id === 'action-task' && !canCaptureTask"
                                v-tooltip="sorting ? undefined : item.label"
                                :aria-label="item.run ? item.label : t('home.openShortcut', { name: item.label })"
                                @click="item.run ? item.run() : emit('navigate', item.id)"
                            >
                                <span class="item-mark tile-face" :data-tone="available.indexOf(item) % 4"
                                    ><component :is="item.icon ?? ArrowRightIcon"
                                /></span>
                                <span class="item-label">{{ item.label }}</span>
                            </button>
                        </template>
                    </HomeTileList>
                    <InlineNotice v-if="shortcutSettings.error.value" tone="warning" role="status">
                        {{ shortcutSettings.error.value }}
                        <template #actions>
                            <Button size="sm" @click="shortcutSettings.load()">{{ t('common.reload') }}</Button>
                        </template>
                    </InlineNotice>
                    <InlineNotice v-else-if="shortcutSettings.conflict.value" tone="warning" role="status">
                        {{ t('home.shortcutConflict') }}
                        <template #actions>
                            <Button
                                size="sm"
                                :disabled="shortcutSettings.syncing.value"
                                @click="resolveShortcutConflict('cloud')"
                            >
                                {{ t('home.shortcutUseCloud') }}
                            </Button>
                            <Button
                                size="sm"
                                :disabled="shortcutSettings.syncing.value"
                                @click="resolveShortcutConflict('local')"
                            >
                                {{ t('home.shortcutKeepLocal') }}
                            </Button>
                        </template>
                    </InlineNotice>
                    <InlineNotice v-if="shortcutSaveError && !editing" tone="warning" role="status">
                        {{ shortcutSaveError }}
                    </InlineNotice>
                    <InlineNotice
                        v-if="shortcutSettings.pending.value && shortcutSettings.syncError.value"
                        tone="warning"
                        role="status"
                    >
                        {{ shortcutSettings.syncError.value }}
                        <template v-if="!shortcutSettings.conflict.value" #actions>
                            <Button
                                size="sm"
                                :disabled="shortcutSettings.syncing.value"
                                @click="shortcutSettings.sync()"
                            >
                                {{ t('todos.retrySync') }}
                            </Button>
                        </template>
                    </InlineNotice>
                </section>
            </SurfacePanel>
            <Dialog
                v-model:open="editing"
                :dismissible="!savingShortcuts"
                size="lg"
                :title="t('home.editShortcuts')"
                :close-label="t('common.closeDialog')"
            >
                <div v-if="editing" class="shortcut-options">
                    <section v-for="group in groups" :key="group.id" class="shortcut-group">
                        <h3>{{ group.label }}</h3>
                        <div class="shortcut-option-grid" role="group" :aria-label="group.label">
                            <label v-for="item in group.items" :key="item.id" class="shortcut-option">
                                <input
                                    v-model="selection"
                                    type="checkbox"
                                    class="zj-choice-input"
                                    :value="item.id"
                                    :disabled="
                                        savingShortcuts ||
                                        (selection.length >= selectionLimit && !selection.includes(item.id))
                                    "
                                />
                                <span class="shortcut-option-content zj-choice-indicator">
                                    <component
                                        :is="item.icon ?? ArrowRightIcon"
                                        class="shortcut-option-icon"
                                        aria-hidden="true"
                                    />
                                    <span>{{ item.label }}</span>
                                    <span
                                        v-if="selection.includes(item.id)"
                                        class="shortcut-option-order"
                                        aria-hidden="true"
                                        >{{ selection.indexOf(item.id) + 1 }}</span
                                    >
                                </span>
                            </label>
                        </div>
                    </section>
                </div>
                <template #footer>
                    <InlineNotice v-if="shortcutSaveError" tone="warning" role="status">{{
                        shortcutSaveError
                    }}</InlineNotice>
                    <div class="shortcut-actions">
                        <div class="shortcut-summary">
                            <span v-if="reserved">{{
                                t('home.shortcutReserved', { count: reserved, limit: selectionLimit })
                            }}</span>
                            <span v-else>{{ t('home.shortcutHint', { limit: selectionLimit }) }}</span>
                            <output>{{ selection.length }} / {{ selectionLimit }}</output>
                        </div>
                        <Button :disabled="savingShortcuts" @click="editing = false">{{ t('common.cancel') }}</Button>
                        <Button
                            variant="primary"
                            :disabled="!selection.length || selection.length > selectionLimit || savingShortcuts"
                            @click="confirmShortcuts"
                            >{{ t('common.save') }}</Button
                        >
                    </div>
                </template>
            </Dialog>
        </div>
        <div ref="bookmarkNoticeTarget" class="bookmark-notice-target" />
        <slot name="taskCapture" />
    </div>
</template>

<style scoped src="./dashboard-list.css"></style>
<style scoped src="./dashboard.css"></style>
