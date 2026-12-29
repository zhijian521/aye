<script setup lang="ts">
import { reminderKey } from '../../shared/reminders'
import ReminderTime from '../../shared/ReminderTime.vue'
import { computed, inject, nextTick, ref, useTemplateRef, watch } from 'vue'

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
defineExpose({ focus: () => composer.value?.focus(), focusLocal: () => composer.value?.focusLocal() })

const props = defineProps<{
    destinations: readonly ShortcutItem[]
    shortcutGroups: readonly { id: string; label: string; items: readonly ShortcutItem[] }[]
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
    openNote: [id?: string]
    openSync: []
}>()
const groups = computed(() => [
    { id: 'common', label: t('home.commonShortcuts'), items: props.destinations },
    ...props.shortcutGroups,
])
const available = computed(() => groups.value.flatMap((group) => group.items))
const availableIds = computed(() => new Set(available.value.map((item) => item.id)))
const shortcutSettings = props.shortcutSettings
const shortcuts = computed(() => {
    const visible = shortcutSettings.ids.value?.flatMap((id) => available.value.filter((item) => item.id === id))
    return visible?.length ? visible : props.destinations.slice(0, shortcutLimit)
})
const legacySelection = computed(() => shortcutSettings.legacy?.filter((id) => availableIds.value.has(id)))
const editing = ref(false)
const savingShortcuts = ref(false)
const shortcutEditButton = useTemplateRef<InstanceType<typeof IconButton>>('shortcutEditButton')
const selection = ref<string[]>([])
const shortcutSaveError = ref('')
let selectionBase: string[] = []

function preserveHiddenShortcuts(ids: string[], base: string[]) {
    const hidden = new Set(base.filter((id) => !availableIds.value.has(id)).slice(0, shortcutLimit - ids.length))
    const remaining = ids.slice()
    const ordered = base.flatMap((id) => {
        if (hidden.has(id)) return [id]
        return availableIds.value.has(id) ? remaining.splice(0, 1) : []
    })
    return [...ordered, ...remaining]
}

async function applyShortcuts(ids: string[], base: string[]) {
    if (savingShortcuts.value) return false
    const scope = shortcutSettings.scope.value
    savingShortcuts.value = true
    shortcutSaveError.value = ''
    try {
        await shortcutSettings.save(preserveHiddenShortcuts(ids, base))
        return scope === shortcutSettings.scope.value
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
    await applyShortcuts(ids, shortcutSettings.ids.value ?? [])
}

async function confirmShortcuts() {
    if (await applyShortcuts(selection.value, selectionBase)) editing.value = false
}

function loadLegacyShortcuts() {
    selectionBase = shortcutSettings.legacy ?? []
    selection.value = [...(legacySelection.value ?? [])]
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

async function toggleTask(row: (typeof props.tasks)[number]) {
    if (props.tasksBusy) return
    const session = props.session
    const input = document.activeElement
    const hadFocus = input instanceof HTMLInputElement && taskCard.value?.contains(input)
    taskError.value = ''
    const key = taskKey(row)
    const completed = !taskChecked(row)
    taskCompletionOverrides.value = { ...taskCompletionOverrides.value, [key]: completed }
    const error = await props.completeTask(row.projectId, row.task.id, completed)
    if (session !== props.session) return
    if (error) {
        const next = { ...taskCompletionOverrides.value }
        delete next[key]
        taskCompletionOverrides.value = next
        taskError.value = error
    }
    await nextTick()
    if (!error) {
        const next = { ...taskCompletionOverrides.value }
        delete next[key]
        taskCompletionOverrides.value = next
    }
    if (hadFocus && document.activeElement === document.body) {
        const next =
            taskCard.value?.querySelector<HTMLElement>('input') ??
            taskCard.value?.parentElement?.querySelector<HTMLElement>('.view-todos')
        next?.focus()
    }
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
    selectionBase = shortcutSettings.ids.value ?? []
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
                            :key="`${row.projectId}:${row.task.id}`"
                            class="dashboard-item task-item"
                            :title="row.task.title"
                            :class="{ 'is-completed': row.task.completed }"
                        >
                            <Checkbox
                                :model-value="taskChecked(row)"
                                :label="row.task.title"
                                :aria-disabled="tasksBusy || undefined"
                                @click="toggleTask(row)"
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
                            :disabled="!shortcutSettings.ready.value"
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
                size="lg"
                :title="t('home.editShortcuts')"
                :close-label="t('common.closeDialog')"
            >
                <div class="shortcut-options">
                    <div class="shortcut-summary">
                        <span>{{ t('home.shortcutHint', { limit: shortcutLimit }) }}</span>
                        <output>{{ selection.length }} / {{ shortcutLimit }}</output>
                    </div>
                    <div v-if="shortcutSettings.accountSpace.value && legacySelection?.length">
                        <Button size="sm" :disabled="savingShortcuts" @click="loadLegacyShortcuts">
                            {{ t('home.shortcutLoadLegacy') }}
                        </Button>
                    </div>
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
                                        (selection.length >= shortcutLimit && !selection.includes(item.id))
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
                    <InlineNotice v-if="shortcutSaveError" tone="warning" role="status">{{
                        shortcutSaveError
                    }}</InlineNotice>
                </div>
                <template #footer>
                    <div class="shortcut-actions">
                        <Button @click="editing = false">{{ t('common.cancel') }}</Button>
                        <Button
                            variant="primary"
                            :disabled="!selection.length || savingShortcuts"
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
