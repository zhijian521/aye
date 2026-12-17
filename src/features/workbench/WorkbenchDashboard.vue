<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'

import { bookmarkUrl } from '../../contracts/bookmarks'
import type { Bookmark, BookmarkChange } from '../../contracts/bookmarks'
import type { NotesEntry } from '../../contracts/notes'
import type { ProjectTask } from '../../contracts/project-todos'
import { activeLocale, t } from '../../localization'
import { dailyLineKeys } from '../../localization/daily-lines'
import type { ShortcutItem } from '../../ui'
import { Button, Checkbox, EmptyState, IconButton, InlineNotice, LoadingState, SearchField, SurfacePanel, ZhijianIcons } from '../../ui'
import { ArrowRightIcon, WorkspaceIcon } from '../../ui/icons'
import BookmarkCard from './BookmarkCard.vue'

const props = defineProps<{
  destinations: readonly ShortcutItem[]
  displayName?: string
  now: Date
  searchEngine: 'google' | 'bing' | 'duckduckgo'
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
const query = ref('')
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
async function searchWeb() {
  const value = query.value.trim()
  if (!value) return
  const direct = /^https?:\/\//i.test(value) || /^[\w-]+(?:\.[\w-]+)+(?:[/:?#].*)?$/i.test(value)
  if (direct) {
    const target = /^https?:\/\//i.test(value) ? value : `https://${value}`
    await visit(target)
    return
  }
  const targets = { google: 'https://www.google.com/search?q=', bing: 'https://www.bing.com/search?q=', duckduckgo: 'https://duckduckgo.com/?q=' }
  await visit(`${targets[props.searchEngine]}${encodeURIComponent(value)}`)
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
      <p class="search-caption">
        <span class="brand-signature">AYE · ZHIJIAN</span>
        <span class="daily-line">{{ todayLabel }} · {{ greeting }} {{ dailyLine }}</span>
      </p>
      <form class="search-form" role="search" @submit.prevent="searchWeb">
        <SearchField v-model="query" class="home-search-field" :label="t('home.search')" :placeholder="t('home.searchPlaceholder')" />
        <Button class="search-submit" type="submit" variant="ghost" :aria-label="t('home.openBrowser')" :title="t('home.openBrowser')">
          <template #icon><ZhijianIcons.GlobeIcon class="zj-icon" /></template>
        </Button>
      </form>
      <InlineNotice v-if="linkError" tone="warning" role="status">{{ linkError }}</InlineNotice>
    </section>

    <div class="dashboard-grid">
      <SurfacePanel as="section" class="dashboard-card todo-card" aria-labelledby="todo-title">
        <header class="card-heading">
          <span class="section-mark"><ZhijianIcons.ChecklistIcon /></span>
          <div class="card-copy">
            <h2 id="todo-title">{{ t('home.todayTasks') }}</h2>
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
              <Checkbox :model-value="taskChecked(row)" :label="row.task.title" size="sm"
                :aria-disabled="tasksBusy || undefined" @click="toggleTask(row)" />
              <span class="item-meta project-name" :title="row.projectTitle">{{ row.projectTitle }}</span>
            </li>
          </ul>
          <EmptyState v-else class="card-empty" :title="t('home.noTasks')" />
          <InlineNotice v-if="taskError" tone="warning" role="status">{{ t('home.taskSaveError', { error: taskError }) }}</InlineNotice>
        </div>
      </SurfacePanel>

      <SurfacePanel as="section" class="dashboard-card" aria-labelledby="notes-title">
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
        <ul v-else-if="notes.length" class="item-list">
          <li v-for="note in notes" :key="note.id" class="dashboard-item">
            <button type="button" class="item-action" :title="note.title" @click="emit('openNote', note.id)">
              <span class="item-mark"><ZhijianIcons.FileTextIcon /></span>
              <span class="item-label">{{ note.title }}</span>
              <span class="item-meta">{{ noteDateFormat.format(note.updatedAt) }}</span>
              <ZhijianIcons.ArrowRightIcon class="item-arrow" />
            </button>
          </li>
        </ul>
        <EmptyState v-else class="card-empty" :title="t('home.noNotes')" />
      </SurfacePanel>

      <BookmarkCard class="dashboard-card" :bookmarks="bookmarks" :bookmarks-loading="bookmarksLoading" :bookmarks-error="bookmarksError"
        :edit-bookmark="editBookmark" :import-bookmarks="importBookmarks" :load-bookmark-icon="loadBookmarkIcon"
        :retry-bookmarks="retryBookmarks" :bookmark-conflicts="bookmarkConflicts" :resolve-bookmark-conflicts="resolveBookmarkConflicts"
        :session="session" :open-link="visit" :import-notice-target="bookmarkNoticeTarget" />

      <SurfacePanel as="section" class="dashboard-card" aria-labelledby="shortcuts-title">
        <header class="card-heading">
          <span class="section-mark"><WorkspaceIcon /></span>
          <div class="card-copy">
            <h2 id="shortcuts-title">{{ t('home.shortcuts') }}</h2>
          </div>
        </header>
        <ul class="item-list compact-list">
          <li v-for="item in destinations" :key="item.id" class="dashboard-item">
            <button class="item-action" type="button" :title="item.label" @click="emit('navigate', item.id)">
              <span class="item-mark"><component :is="item.icon ?? ArrowRightIcon" /></span>
              <span class="item-label">{{ item.label }}</span>
              <ArrowRightIcon class="item-arrow" />
            </button>
          </li>
        </ul>
      </SurfacePanel>
    </div>
    <div ref="bookmarkNoticeTarget" class="bookmark-notice-target" />
    <slot name="taskCapture" />
  </div>
</template>

<style scoped>
.workbench-dashboard {
  display: flex;
  flex: 1 0 auto;
  flex-direction: column;
  gap: 20px;
  min-inline-size: 0;
  container: workbench-home / inline-size;
}
.search-hero {
  display: grid;
  background-image: var(--aye-hero-finish, none);
  justify-items: center;
  gap: 9px;
  padding: clamp(32px, 6vh, 64px) 10px clamp(20px, 4vh, 36px);
  text-align: center;
}
.brand-title {
  margin: 0;
  color: var(--zj-display-ink);
  font: 400 64px/1.08 var(--zj-brand-font);
  letter-spacing: -.055em;
  text-shadow: var(--zj-display-shadow);
}
.search-caption {
  display: grid;
  justify-items: center;
  gap: 7px;
  min-inline-size: 0;
  margin: 0 0 8px;
  color: var(--zj-display-muted);
  font-size: var(--zj-text-fine, 11px);
  line-height: 1.5;
  text-shadow: var(--zj-caption-shadow);
  overflow-wrap: anywhere;
}
.brand-signature {
  letter-spacing: .18em;
}
.search-form {
  position: relative;
  inline-size: min(100%, 720px);
  background-color: var(--aye-home-search, transparent);
  border-radius: 999px;
}
.search-form .home-search-field {
  block-size: 48px;
  padding-inline: 16px 52px;
  border-radius: 999px;
}
.search-form .search-submit {
  --zj-button-label-offset: 0px;
  position: absolute;
  inset-block: 0;
  inset-inline-end: 6px;
  margin-block: auto;
  inline-size: var(--home-search-action-size, 36px);
  block-size: var(--home-search-action-size, 36px);
  min-block-size: 0;
  padding: 0;
  border-radius: 50%;
}

.bookmark-notice-target { display: contents; }
.dashboard-grid {
  display: grid;
  flex: 1;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-auto-rows: minmax(146px, 1fr);
  gap: 14px;
}
.dashboard-card {
  --zj-panel-padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.dashboard-card:not(.bookmark-card) { min-block-size: 146px; }
.todo-card { min-block-size: 0; max-block-size: min(22rem, 45vh); }
.card-heading, .bookmark-card :deep(.card-heading) {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-block-end: 8px;
  border-block-end: 1px solid var(--zj-border);
  box-shadow: var(--zj-rule);
}
.card-copy, .bookmark-card :deep(.card-copy) { min-inline-size: 0; flex: 1; }
.card-copy h2, .bookmark-card :deep(.card-copy h2) { margin: 0; font-size: var(--zj-text-control, 13px); font-weight: 400; overflow-wrap: anywhere; }
.section-mark, .item-mark, .bookmark-card :deep(.section-mark) {
  display: grid;
  place-items: center;
  flex: none;
  inline-size: 28px;
  block-size: 28px;
  border-radius: 8px;
  background: var(--zj-control-track);
  box-shadow: var(--zj-inset-shadow);
}
.section-mark, .bookmark-card :deep(.section-mark) { inline-size: 30px; block-size: 30px; border-radius: 7px; }
.section-mark svg, .item-mark svg, .bookmark-card :deep(.section-mark svg) { inline-size: 15px; block-size: 15px; }
.card-action, .bookmark-card :deep(.card-action) { flex: none; }
.card-action[aria-disabled='true'] { opacity: .55; cursor: not-allowed; }
.card-action :deep(svg), .bookmark-card :deep(.card-action svg) { inline-size: 14px; block-size: 14px; }

.item-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); gap: 6px; margin: 0; padding: 0; list-style: none; }
.compact-list { grid-template-columns: repeat(auto-fit, minmax(min(100%, clamp(9.625rem, 16cqi, 12rem)), 1fr)); }
.dashboard-item {
  display: flex;
  align-items: center;
  min-inline-size: 0;
  min-block-size: 42px;
  border-radius: 8px;
  background: var(--zj-control-track);
}
.dashboard-item:is(:hover, :focus-within) { background: var(--zj-button-secondary-surface); }
.item-action {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 8px;
  min-inline-size: 0;
  min-block-size: 42px;
  padding: 6px 8px;
  border: 0;
  border-radius: inherit;
  background: transparent;
  color: inherit;
  text-align: start;
  font-size: var(--zj-text-control, 13px);
}
.item-label, .project-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.item-label { flex: 1; }
.item-meta { color: var(--zj-ui-muted); font-size: var(--zj-text-caption, 12px); }
.item-arrow { flex: none; inline-size: 13px; block-size: 13px; color: var(--zj-ui-muted); }
.todo-card > .card-content {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-block-size: 0;
  overflow: hidden;
  container: today-tasks / inline-size;
}
.today-task-list { flex: 1; align-content: start; min-block-size: 0; overflow-y: auto; overscroll-behavior: contain; }
@container today-tasks (width >= 18rem) {
  .today-task-list:not(:has(> :nth-child(3))) { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
.task-item { padding-inline: 10px; gap: 8px; }
.task-item > label { flex: 1; min-inline-size: 0; min-block-size: 42px; padding-block: 6px; }
.task-item > :deep(.checkbox-field.is-sm) { font-size: var(--zj-text-control, 13px); }
.task-item > :deep(.checkbox-field > span:last-child) { display: -webkit-box; min-inline-size: 0; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.task-item.is-completed :deep(.checkbox-field > span:last-child) { text-decoration: line-through; }
.project-name { max-inline-size: 32%; }

.card-content { display: grid; gap: 10px; }
.card-empty { padding: 8px; }

@container workbench-home (width < 40rem) {
  .dashboard-grid { grid-template-columns: minmax(0, 1fr); grid-auto-rows: auto; }
  .dashboard-card:not(.bookmark-card) { min-block-size: 0; }
  .search-hero { gap: 4px; padding-block: 4px 2px; }
  .search-caption { gap: 4px; margin-block-end: 4px; }
}
@media (min-width: 1600px) and (min-height: 900px) {
  .workbench-dashboard {
    inline-size: min(100%, 1440px);
    margin-inline: auto;
    padding-block: clamp(14px, 2vh, 24px);
  }
  .search-hero {
    gap: 12px;
    padding-block: clamp(68px, 7.5vh, 88px) clamp(44px, 5vh, 56px);
  }
  .search-form { inline-size: min(100%, 840px); }
  .search-form .home-search-field { block-size: 60px; padding-inline: 20px 64px; }
  .home-search-field :deep(input) { font-size: var(--zj-text-body, 14px); }
  .search-form .search-submit { --home-search-action-size: 44px; inset-inline-end: 8px; }
  .search-submit .zj-icon { inline-size: 18px; block-size: 18px; }
  .bookmark-card { --bookmark-card-min-height: 200px; }
}
@media (max-width: 700px) {
  .brand-title { font-size: 46px; }
}
@media (prefers-reduced-motion: no-preference) {
  .dashboard-item { transition: background-color var(--zj-motion-fast) ease-out; }
}
</style>
