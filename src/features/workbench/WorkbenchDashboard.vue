<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'

import { bookmarkUrl } from '../../contracts/bookmarks'
import type { Bookmark, BookmarkChange } from '../../contracts/bookmarks'
import type { NotesEntry } from '../../contracts/notes'
import type { ProjectTask } from '../../contracts/project-todos'
import { activeLocale, t } from '../../localization'
import { dailyLineKeys } from '../../localization/daily-lines'
import type { ShortcutItem } from '../../ui'
import { Button, Checkbox, Dialog, EmptyState, IconButton, InlineNotice, LoadingState, SurfacePanel, ZhijianIcons } from '../../ui'
import { ArrowRightIcon, WorkspaceIcon } from '../../ui/icons'
import BookmarkCard from './BookmarkCard.vue'
import HomeComposer from './HomeComposer.vue'
import { readShortcuts, saveShortcuts, type Engine, type HomeLauncher } from './home'

const props = defineProps<{
  destinations: readonly ShortcutItem[]
  displayName?: string
  launcher: HomeLauncher
  readNoteExcerpts: (hashes: string[]) => Promise<string[]>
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
const emit = defineEmits<{ navigate: [page: string]; openTodos: [entry: 'today' | 'capture']; openNote: [id?: string]; openSync: [] }>()
const shortcutIds = ref(readShortcuts(props.destinations.map(item => item.id)))
const shortcuts = computed(() => shortcutIds.value.flatMap(id => props.destinations.filter(item => item.id === id)))
const editing = ref(false)
const selection = ref<string[]>([])
function confirmShortcuts() {
  shortcutIds.value = [...selection.value]
  saveShortcuts(selection.value)
  editing.value = false
}
const recent = computed(() => props.notes.slice(0, 3))
const excerpts = ref<string[]>([])
watch([recent, () => props.session], async ([notes], _, cleanup) => {
  let current = true
  cleanup(() => { current = false })
  excerpts.value = []
  if (!notes.length) return
  const lines = await props.readNoteExcerpts(notes.map(item => item.hash ?? '')).catch(() => [])
  if (current) excerpts.value = lines
}, { immediate: true })
const completed = computed(() => props.tasks.filter(taskChecked).length)
const projectColors = computed(() => {
  const tones = ['var(--zj-control-on)', 'var(--zj-chart-time-event)', 'var(--zj-status-warning-ink)', 'var(--zj-muted)']
  return new Map(props.launcher.projects.map(({ id }, index) => [id, tones[index % tones.length]]))
})
const taskError = ref('')
const taskCompletionOverrides = ref<Record<string, boolean>>({})
const linkError = ref('')
const taskCard = useTemplateRef<HTMLElement>('taskCard')
const bookmarkNoticeTarget = useTemplateRef<HTMLElement>('bookmarkNoticeTarget')
function taskKey(row: { projectId: string; task: ProjectTask }) { return `${row.projectId}:${row.task.id}` }
function taskChecked(row: { projectId: string; task: ProjectTask }) { return taskCompletionOverrides.value[taskKey(row)] ?? row.task.completed }

const todayTasks = computed(() => [
  ...props.tasks.filter(row => !row.task.completed).slice(0, 5),
  ...props.tasks.filter(row => row.task.completed),
])
const canCaptureTask = computed(() => !props.loadingTasks && !props.tasksBusy && !props.tasksUnavailable && !props.taskLoadError)
const noteDateFormat = computed(() => new Intl.DateTimeFormat(activeLocale.value, { month: 'numeric', day: 'numeric' }))
const todayFormat = computed(() => new Intl.DateTimeFormat(activeLocale.value, { month: 'long', day: 'numeric', weekday: 'long' }))
const todayLabel = computed(() => todayFormat.value.format(props.now))
const greeting = computed(() => {
  const hour = props.now.getHours()
  const greeting = t(hour < 11 ? 'home.morning' : hour < 14 ? 'home.noon' : hour < 18 ? 'home.afternoon' : 'home.evening')
  return props.displayName ? t('home.namedGreeting', { greeting, name: props.displayName }) : t('home.greeting', { greeting })
})
const dailyLine = computed(() => {
  const now = props.now
  const day = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000
  return t(dailyLineKeys[((day % dailyLineKeys.length) + dailyLineKeys.length) % dailyLineKeys.length])
})

async function visit(value: string) {
  linkError.value = ''
  try { await openWebLink(value) }
  catch (cause) { linkError.value = cause instanceof Error ? cause.message : t('home.browserError') }
}

async function openWebLink(value: string) {
  const url = bookmarkUrl(value)
  if (!url) throw new Error(t('home.invalidUrl'))
  if (props.openExternal) await props.openExternal(url)
  else window.open(url, '_blank', 'noopener,noreferrer')
}

async function toggleTask(row: (typeof todayTasks.value)[number]) {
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
    const next = taskCard.value?.querySelector<HTMLElement>('input')
      ?? taskCard.value?.parentElement?.querySelector<HTMLElement>('.view-todos')
    next?.focus()
  }
}

watch(() => props.session, () => {
  taskError.value = ''
  taskCompletionOverrides.value = {}
  linkError.value = ''
})
</script>

<template>
  <div class="workbench-dashboard">
    <section class="search-hero" :aria-label="t('home.searchRegion')">
      <h1 class="brand-title">Aye</h1>
      <p class="daily-line" :title="dailyLine"><span>{{ greeting }}</span><span>{{ todayLabel }}</span></p>
      <HomeComposer :key="session" :launcher="launcher" :search-engine="searchEngine" :notes="notes" :bookmarks="bookmarks"
        @visit="visit" @open-note="emit('openNote', $event)" />
      <InlineNotice v-if="linkError" tone="warning" role="status">{{ linkError }}</InlineNotice>
    </section>

    <div class="dashboard-grid">
      <SurfacePanel as="section" class="dashboard-card todo-card" aria-labelledby="todo-title">
        <header class="card-heading">
          <span v-if="tasks.length" class="task-progress" aria-hidden="true" :style="{ '--done': completed / tasks.length * 100 + '%' }" />
          <span v-else class="section-mark"><ZhijianIcons.ChecklistIcon /></span>
          <div class="card-copy">
            <h2 id="todo-title">{{ t('home.todayTasks') }}</h2>
            <span v-if="tasks.length" class="item-meta" role="status" :aria-label="t('home.progress', { done: completed, total: tasks.length })">
              {{ completed }} / {{ tasks.length }}
            </span>
          </div>
          <IconButton class="card-action" size="sm" :label="t('home.addTask')" :title="t('home.addTask')" :icon="ZhijianIcons.PlusIcon"
            aria-haspopup="dialog" :aria-disabled="!canCaptureTask || undefined" @click="canCaptureTask && emit('openTodos', 'capture')" />
          <IconButton class="card-action view-todos" size="sm" :label="t('home.viewAll')" :icon="ZhijianIcons.ArrowRightIcon"
            @click="emit('openTodos', 'today')" />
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
          <ul v-else-if="todayTasks.length" class="item-list today-task-list">
            <li v-for="row in todayTasks" :key="`${row.projectId}:${row.task.id}`" class="dashboard-item task-item"
              :class="{ 'is-completed': row.task.completed }">
              <Checkbox :model-value="taskChecked(row)" :label="row.task.title"
                :aria-disabled="tasksBusy || undefined" @click="toggleTask(row)" />
              <span class="item-meta project-name" :title="row.projectTitle" :style="{ '--dot': projectColors.get(row.projectId) }">{{ row.projectTitle }}</span>
            </li>
          </ul>
          <EmptyState v-else class="card-empty" :title="t('home.noTasks')" />
          <InlineNotice v-if="taskError" tone="warning" role="status">{{ t('home.taskSaveError', { error: taskError }) }}</InlineNotice>
        </div>
      </SurfacePanel>

      <SurfacePanel as="section" class="dashboard-card notes-card" aria-labelledby="notes-title">
        <header class="card-heading">
          <span class="section-mark"><ZhijianIcons.NotebookIcon /></span>
          <div class="card-copy">
            <h2 id="notes-title">{{ t('home.recentNotes') }}</h2>
          </div>
          <IconButton class="card-action" size="sm" :label="t('home.allNotes')" :icon="ZhijianIcons.ArrowRightIcon"
            @click="emit('openNote')" />
        </header>
        <LoadingState v-if="loadingNotes" :label="t('home.loadingNotes')" :rows="1" />
        <InlineNotice v-else-if="notesError" tone="warning" role="status">
          {{ notesError }}
          <template #actions><Button size="sm" @click="retryNotes">{{ t('common.reload') }}</Button></template>
        </InlineNotice>
        <ul v-else-if="recent.length" class="item-list recent-list">
          <li v-for="(note, index) in recent" :key="note.id">
            <button type="button" class="note-action" :title="note.title" @click="emit('openNote', note.id)">
              <span class="notebook" aria-hidden="true">
                <svg viewBox="0 0 40 50" fill="currentColor">
                  <circle v-if="index !== 2" :cx="index === 0 ? 29 : 14" cy="11" r="5.5" />
                  <path v-else d="M12 10q3 0 4 2 1-3 4-3m2-3q2 0 3 2 1-3 4-3" fill="none" stroke="currentColor" />
                  <path d="M0 27 9 19 16 26 24 22 29 24 36 18 40 21V50H0Z" opacity=".24" />
                  <path d="M0 29 6 26 10 29 14 28 20 33 28 29 31 31 40 25V50H0Z" opacity=".38" />
                  <path d="M0 39 11 35 17 39 23 38 35 32 40 34V50H0Z" opacity=".6" />
                  <path v-if="index === 2" d="M22 21v17h-8Zm2 4v13h5ZM13 40h18l-3 2H16Z" />
                  <path d="M3 1V48M3 47H38" stroke="var(--zj-select-menu)" stroke-width="2" />
                </svg>
              </span>
              <span class="note-copy">
                <span class="note-top"><span class="item-label">{{ note.title }}</span>
                  <span class="item-meta">{{ noteDateFormat.format(note.updatedAt) }}</span></span>
                <span v-if="excerpts[index]" class="item-meta excerpt">{{ excerpts[index] }}</span>
              </span>
            </button>
          </li>
        </ul>
        <EmptyState v-else class="card-empty" :title="t('home.noNotes')" />
      </SurfacePanel>

      <SurfacePanel class="shelf">
        <BookmarkCard class="dashboard-card" :bookmarks="bookmarks" :bookmarks-loading="bookmarksLoading" :bookmarks-error="bookmarksError"
          :edit-bookmark="editBookmark" :import-bookmarks="importBookmarks" :retry-bookmarks="retryBookmarks" :load-bookmark-icon="loadBookmarkIcon"
          :bookmark-conflicts="bookmarkConflicts" :resolve-bookmark-conflicts="resolveBookmarkConflicts"
          :session="session" :open-link="visit" :import-notice-target="bookmarkNoticeTarget" />
        <section class="dashboard-card shortcuts" aria-labelledby="shortcuts-title">
          <header class="card-heading">
            <span class="section-mark"><WorkspaceIcon /></span>
            <div class="card-copy"><h2 id="shortcuts-title">{{ t('home.shortcuts') }}</h2></div>
            <IconButton size="sm" :icon="ZhijianIcons.PencilIcon" :label="t('home.editShortcuts')" :title="t('home.editShortcuts')"
              @click="selection = [...shortcutIds]; editing = true" />
          </header>
          <ul class="item-list compact-list">
            <li v-for="item in shortcuts" :key="item.id">
              <button class="item-action" type="button" :title="item.label" :aria-label="t('home.openShortcut', { name: item.label })"
                @click="emit('navigate', item.id)">
                <span class="item-mark"><component :is="item.icon ?? ArrowRightIcon" /></span>
                <span class="item-label">{{ item.label }}</span>
              </button>
            </li>
          </ul>
        </section>
      </SurfacePanel>
      <Dialog v-model:open="editing" size="sm" :title="t('home.editShortcuts')" :close-label="t('common.closeDialog')">
        <div class="shortcut-options">
          <span class="item-meta">{{ t('home.shortcutHint') }}</span>
          <div class="shortcut-option-grid" role="group" :aria-label="t('home.shortcuts')">
            <label v-for="item in destinations" :key="item.id" class="shortcut-option">
              <input v-model="selection" type="checkbox" class="zj-choice-input" :value="item.id"
                :disabled="selection.length >= 4 && !selection.includes(item.id)" />
              <span class="shortcut-option-content zj-choice-indicator">
                <component :is="item.icon ?? ArrowRightIcon" class="shortcut-option-icon" aria-hidden="true" />
                <span>{{ item.label }}</span>
                <span v-if="selection.includes(item.id)" class="shortcut-option-order" aria-hidden="true">{{ selection.indexOf(item.id) + 1 }}</span>
              </span>
            </label>
          </div>
          <div class="shortcut-actions">
            <Button @click="editing = false">{{ t('common.cancel') }}</Button>
            <Button variant="primary" :disabled="!selection.length" @click="confirmShortcuts">{{ t('common.save') }}</Button>
          </div>
        </div>
      </Dialog>
    </div>
    <div ref="bookmarkNoticeTarget" class="bookmark-notice-target" />
    <slot name="taskCapture" />
  </div>
</template>

<style scoped src="./dashboard.css"></style>
