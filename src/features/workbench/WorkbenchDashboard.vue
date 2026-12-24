<script setup lang="ts">
import { reminderKey } from '../../shared/reminders'
import ReminderTime from '../../shared/ReminderTime.vue'
import { computed, inject, nextTick, ref, shallowReactive, useTemplateRef, watch } from 'vue'

import { bookmarkUrl } from '../../contracts/bookmarks'
import type { Bookmark, BookmarkChange } from '../../contracts/bookmarks'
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
import HomeComposer from './HomeComposer.vue'
import HomeTileList from './HomeTileList.vue'
import RecentNotes from './RecentNotes.vue'
import { readShortcuts, saveShortcuts, shortcutLimit, type Engine, type HomeLauncher } from './home'

const composer = useTemplateRef<InstanceType<typeof HomeComposer>>('composer')
defineExpose({ focusLocal: () => composer.value?.focusLocal() })

const props = defineProps<{
    destinations: readonly ShortcutItem[]
    shortcutGroups: readonly { id: string; label: string; items: readonly ShortcutItem[] }[]
    displayName?: string
    launcher: HomeLauncher
    readNoteExcerpts: (hashes: string[]) => Promise<NoteExcerpt[]>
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
// 默认只放「常用」里的操作入口，页面入口由用户按需添加。
const shortcutIds = ref(
    readShortcuts(
        available.value.map((item) => item.id),
        props.destinations.map((item) => item.id),
    ),
)
const shortcuts = computed(() => shortcutIds.value.flatMap((id) => available.value.filter((item) => item.id === id)))
const editing = ref(false)
const selection = ref<string[]>([])
function applyShortcuts(ids: string[]) {
    shortcutIds.value = ids
    saveShortcuts(ids)
}
function reorderShortcut(id: string, beforeId: string | null) {
    const ids = shortcutIds.value.filter((value) => value !== id)
    const index = beforeId === null ? ids.length : ids.indexOf(beforeId)
    if (index < 0 || ids.length === shortcutIds.value.length) return
    ids.splice(index, 0, id)
    applyShortcuts(ids)
}
function confirmShortcuts() {
    applyShortcuts([...selection.value])
    editing.value = false
}
const reminders = inject(reminderKey, undefined)
const upcoming = computed(() => reminders?.upcoming())
const recent = computed(() => props.notes.slice(0, 6))
// 窗口恢复时会重读目录，按正文版本复用最近六篇的摘要，避免先清空再显示。
const excerptsByHash = shallowReactive(new Map<string, NoteExcerpt>())
const excerpts = computed(() => recent.value.map((note) => (note.hash ? excerptsByHash.get(note.hash) : undefined)))
watch(
    [recent, () => props.session],
    async ([notes, session], [, previousSession], cleanup) => {
        if (session !== previousSession) excerptsByHash.clear()
        const hashes = new Set(notes.flatMap((note) => (note.hash ? [note.hash] : [])))
        for (const hash of excerptsByHash.keys()) if (!hashes.has(hash)) excerptsByHash.delete(hash)
        const missing = [...hashes].filter((hash) => !excerptsByHash.has(hash))
        if (!missing.length) return
        let current = true
        cleanup(() => {
            current = false
        })
        const lines = await props.readNoteExcerpts(missing).catch(() => [])
        if (current) lines.forEach((line, index) => excerptsByHash.set(missing[index], line))
    },
    { immediate: true },
)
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
        await openWebLink(value)
    } catch (cause) {
        linkError.value = cause instanceof Error ? cause.message : t('home.browserError')
    }
}

async function openWebLink(value: string) {
    const url = bookmarkUrl(value)
    if (!url) throw new Error(t('home.invalidUrl'))
    if (props.openExternal) await props.openExternal(url)
    else window.open(url, '_blank', 'noopener,noreferrer')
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
    selection.value = [...shortcutIds.value]
    editing.value = true
}
</script>

<template>
    <div class="workbench-dashboard">
        <section class="search-hero" :aria-label="t('home.searchRegion')">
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
            <HomeComposer
                ref="composer"
                :key="session"
                :launcher="launcher"
                :search-engine="searchEngine"
                :notes="notes"
                :bookmarks="bookmarks"
                @visit="visit"
                @open-note="emit('openNote', $event)"
            />
            <InlineNotice v-if="linkError" tone="warning" role="status">{{ linkError }}</InlineNotice>
        </section>

        <div class="dashboard-grid">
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
                    :recent="recent"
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
                            size="sm"
                            :icon="ZhijianIcons.PencilIcon"
                            :label="t('home.editShortcuts')"
                            :title="t('home.editShortcuts')"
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
                        :disabled="editing"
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
                    <section v-for="group in groups" :key="group.id" class="shortcut-group">
                        <h3>{{ group.label }}</h3>
                        <div class="shortcut-option-grid" role="group" :aria-label="group.label">
                            <label v-for="item in group.items" :key="item.id" class="shortcut-option">
                                <input
                                    v-model="selection"
                                    type="checkbox"
                                    class="zj-choice-input"
                                    :value="item.id"
                                    :disabled="selection.length >= shortcutLimit && !selection.includes(item.id)"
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
                    <div class="shortcut-actions">
                        <Button @click="editing = false">{{ t('common.cancel') }}</Button>
                        <Button variant="primary" :disabled="!selection.length" @click="confirmShortcuts">{{
                            t('common.save')
                        }}</Button>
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
