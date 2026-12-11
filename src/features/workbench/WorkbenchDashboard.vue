<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'

import { bookmarkTitleLimit, bookmarkUrl, bookmarkUrlLimit } from '../../contracts/bookmarks'
import type { Bookmark, BookmarkChange } from '../../contracts/bookmarks'
import type { NotesEntry } from '../../contracts/notes'
import type { ProjectTask } from '../../contracts/project-todos'
import { activeLocale, t } from '../../localization'
import { dailyLineKeys } from '../../localization/daily-lines'
import type { ShortcutItem } from '../../ui'
import { Button, Checkbox, ConfirmDialog, Dialog, EmptyState, FileField, IconButton, InlineNotice, LoadingState, SearchField, SurfacePanel, TextField, ZhijianIcons } from '../../ui'
import { ArrowRightIcon, PencilIcon, PlusIcon, TrashIcon, WorkspaceIcon } from '../../ui/icons'
import BookmarkSiteIcon from './BookmarkSiteIcon.vue'
import { readBookmarkExport } from './bookmark-import'

const BookmarkList = defineAsyncComponent(() => import('./BookmarkList.vue'))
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
const bookmarkError = ref('')
const deleteError = ref('')
const bookmarkSorting = ref(false)
const bookmarkFormMode = ref<'add' | 'edit' | 'import'>()
const bookmarkFormTitle = ref('')
const bookmarkFormUrl = ref('')
const bookmarkFile = ref<File | null>(null)
const bookmarkFormError = ref('')
const importSummary = ref<{ added: number; duplicates: number; skipped: number }>()
const bookmarkImportNotice = computed(() => {
  if (!importSummary.value) return ''
  const { added, duplicates, skipped } = importSummary.value
  return [t('home.importAdded', { count: added }, added), duplicates ? t('home.importDuplicates', { count: duplicates }, duplicates) : '',
    skipped ? t('home.importUnsupported', { count: skipped }, skipped) : ''].filter(Boolean).join(t('home.importSeparator')) + t('home.importEnd')
})
const bookmarkFormBusy = ref(false)
const bookmarkToDelete = ref<Bookmark>()
const deleteDialogOpen = ref(false)
const deleteBusy = ref(false)
const deletedBookmarkId = ref<string>()
const contextMenu = ref<{ bookmark: Bookmark; x: number; y: number }>()
const contextMenuElement = useTemplateRef<HTMLElement>('contextMenuElement')
let contextMenuOpener: HTMLElement | undefined
const bookmarkHoldDelay = 300
let bookmarkPointer: { tile: HTMLButtonElement; pointerId: number; x: number; y: number; startedAt: number; moved: boolean } | undefined
let bookmarkSessionGeneration = 0
const taskCard = useTemplateRef<HTMLElement>('taskCard')
function taskKey(row: { projectId: string; task: ProjectTask }) { return `${row.projectId}:${row.task.id}` }
function taskChecked(row: { projectId: string; task: ProjectTask }) { return taskCompletionOverrides.value[taskKey(row)] ?? row.task.completed }

const todayTasks = computed(() => [
  ...props.tasks.filter(row => !row.task.completed).slice(0, 5),
  ...props.tasks.filter(row => row.task.completed),
])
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

function beginBookmarkPointer(event: PointerEvent) {
  const target = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('[data-bookmark-handle]') : null
  if (!event.isPrimary || event.button !== 0 || !target) return
  bookmarkPointer = { tile: target, pointerId: event.pointerId, x: event.clientX, y: event.clientY, startedAt: event.timeStamp, moved: false }
}

function trackBookmarkPointer(event: PointerEvent) {
  const pointer = bookmarkPointer
  if (!pointer || pointer.pointerId !== event.pointerId) return
  if (Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 5) pointer.moved = true
}

function finishBookmarkPointer(event: PointerEvent) {
  const pointer = bookmarkPointer
  if (!pointer || pointer.pointerId !== event.pointerId) return
  bookmarkPointer = undefined
  const bounds = pointer.tile.getBoundingClientRect()
  const releasedInside = event.clientX >= bounds.left && event.clientX <= bounds.right
    && event.clientY >= bounds.top && event.clientY <= bounds.bottom
  const held = event.timeStamp - pointer.startedAt >= bookmarkHoldDelay
  if (!pointer.moved && !held && releasedInside) {
    void visit(pointer.tile.dataset.bookmarkUrl ?? '')
  }
}

function cancelBookmarkPointer(event: PointerEvent) {
  if (bookmarkPointer?.pointerId === event.pointerId) bookmarkPointer = undefined
}

function activateBookmark(event: MouseEvent, url: string) {
  if (event.detail === 0) void visit(url)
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

function showBookmarkForm(mode: 'add' | 'edit' | 'import', bookmark?: Bookmark) {
  contextMenu.value = undefined
  bookmarkFormMode.value = mode
  bookmarkFormTitle.value = bookmark?.title ?? ''
  bookmarkFormUrl.value = bookmark?.url ?? ''
  bookmarkFile.value = null
  bookmarkFormError.value = ''
  importSummary.value = undefined
}

async function submitBookmarkForm() {
  if (bookmarkFormBusy.value || !bookmarkFormMode.value) return
  const session = props.session
  const generation = bookmarkSessionGeneration
  const mode = bookmarkFormMode.value
  bookmarkFormBusy.value = true
  bookmarkFormError.value = ''
  try {
    if (mode === 'import') {
      if (!bookmarkFile.value) return
      const { bookmarks, skipped } = await readBookmarkExport(bookmarkFile.value)
      if (props.session !== session || bookmarkSessionGeneration !== generation) return
      const added = await props.importBookmarks(bookmarks)
      if (props.session !== session || bookmarkSessionGeneration !== generation) return
      const duplicates = bookmarks.length - added
      importSummary.value = { added, duplicates, skipped }
    } else {
      const title = bookmarkFormTitle.value.trim()
      const url = bookmarkUrl(bookmarkFormUrl.value)
      if (!title || !url) throw new Error(!title ? t('home.missingBookmarkTitle') : t('home.invalidUrl'))
      const change: BookmarkChange = mode === 'add'
        ? { type: 'add', bookmark: { id: crypto.randomUUID(), title, url } }
        : { type: 'edit', id: editingBookmark.value!.id, title, url }
      await props.editBookmark(change)
      if (props.session !== session || bookmarkSessionGeneration !== generation) return
    }
    bookmarkFormMode.value = undefined
  } catch (cause) {
    if (props.session === session && bookmarkSessionGeneration === generation) {
      bookmarkFormError.value = cause instanceof Error ? cause.message : t('home.bookmarkError')
    }
  } finally {
    if (bookmarkSessionGeneration === generation) bookmarkFormBusy.value = false
  }
}

const editingBookmark = ref<Bookmark>()
function editFromMenu(bookmark: Bookmark) {
  editingBookmark.value = bookmark
  closeBookmarkMenu(true)
  showBookmarkForm('edit', bookmark)
}

function requestBookmarkDelete(bookmark: Bookmark) {
  bookmarkToDelete.value = bookmark
  deleteError.value = ''
  closeBookmarkMenu(true)
  deleteDialogOpen.value = true
}

async function deleteBookmark() {
  if (!bookmarkToDelete.value || deleteBusy.value) return
  const generation = bookmarkSessionGeneration
  deleteBusy.value = true
  deleteError.value = ''
  try {
    const removedId = bookmarkToDelete.value.id
    await props.editBookmark({ type: 'remove', id: removedId })
    if (bookmarkSessionGeneration !== generation) return
    deletedBookmarkId.value = removedId
    deleteDialogOpen.value = false
    bookmarkToDelete.value = undefined
  } catch (cause) {
    if (bookmarkSessionGeneration === generation) deleteError.value = cause instanceof Error ? cause.message : t('home.bookmarkDeleteError')
  } finally {
    if (bookmarkSessionGeneration === generation) deleteBusy.value = false
  }
}

async function restoreBookmarkFocus() {
  const removedId = deletedBookmarkId.value
  if (!removedId) return
  deletedBookmarkId.value = undefined
  await nextTick()
  const remaining = document.querySelector<HTMLElement>(`.bookmark-card [data-bookmark-id]:not([data-bookmark-id="${CSS.escape(removedId)}"]) .bookmark-tile`)
    ?? document.querySelector<HTMLElement>('.bookmark-card .bookmark-tile')
    ?? document.querySelector<HTMLElement>('.bookmark-card .card-action')
  remaining?.focus({ preventScroll: true })
}

async function openBookmarkMenu(event: MouseEvent, bookmark: Bookmark, opener?: HTMLElement) {
  event.preventDefault()
  contextMenuOpener = opener ?? (event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined)
  const width = 156
  const height = 82
  contextMenu.value = {
    bookmark,
    x: Math.max(8, Math.min(event.clientX, window.innerWidth - width - 8)),
    y: Math.max(8, Math.min(event.clientY, window.innerHeight - height - 8)),
  }
  await nextTick()
  contextMenuElement.value?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
}

function handleBookmarkKeydown(event: KeyboardEvent, bookmark: Bookmark) {
  if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
  event.preventDefault()
  const opener = event.currentTarget as HTMLElement
  const bounds = opener.getBoundingClientRect()
  void openBookmarkMenu(new MouseEvent('contextmenu', { clientX: bounds.left + bounds.width / 2,
    clientY: bounds.top + bounds.height / 2, bubbles: true, cancelable: true }), bookmark, opener)
}

function closeBookmarkMenu(restoreFocus = false) {
  contextMenu.value = undefined
  if (restoreFocus && contextMenuOpener?.isConnected) contextMenuOpener.focus({ preventScroll: true })
  contextMenuOpener = undefined
}

function handleBookmarkMenuKeydown(event: KeyboardEvent) {
  const menu = contextMenuElement.value
  if (!menu) return
  const items = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
  const current = items.indexOf(document.activeElement as HTMLButtonElement)
  let target = -1
  if (event.key === 'ArrowDown') target = (current + 1) % items.length
  else if (event.key === 'ArrowUp') target = (current - 1 + items.length) % items.length
  else if (event.key === 'Home') target = 0
  else if (event.key === 'End') target = items.length - 1
  else if (event.key === 'Escape') {
    event.preventDefault()
    closeBookmarkMenu(true)
    return
  } else if (event.key === 'Tab') {
    closeBookmarkMenu(true)
    return
  }
  if (target >= 0) {
    event.preventDefault()
    items[target]?.focus()
  }
}

function onDocumentPointerDown(event: PointerEvent) {
  if (contextMenu.value && !contextMenuElement.value?.contains(event.target as Node)) closeBookmarkMenu()
}

function onDocumentKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && contextMenu.value) {
    event.preventDefault()
    closeBookmarkMenu(true)
  }
}

async function reorderBookmark(id: string, beforeId: string | null) {
  if (bookmarkSorting.value) return
  const session = props.session
  bookmarkError.value = ''
  bookmarkSorting.value = true
  try { await props.editBookmark({ type: 'move', id, beforeId }) }
  catch (cause) {
    if (props.session === session) bookmarkError.value = cause instanceof Error ? cause.message : t('home.bookmarkSortError')
    throw cause
  } finally {
    if (props.session === session) bookmarkSorting.value = false
  }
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

onMounted(() => {
  document.addEventListener('pointerdown', onDocumentPointerDown)
  document.addEventListener('keydown', onDocumentKeydown)
  window.addEventListener('pointerdown', beginBookmarkPointer, true)
  window.addEventListener('pointermove', trackBookmarkPointer, true)
  window.addEventListener('pointerup', finishBookmarkPointer, true)
  window.addEventListener('pointercancel', cancelBookmarkPointer, true)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown)
  document.removeEventListener('keydown', onDocumentKeydown)
  window.removeEventListener('pointerdown', beginBookmarkPointer, true)
  window.removeEventListener('pointermove', trackBookmarkPointer, true)
  window.removeEventListener('pointerup', finishBookmarkPointer, true)
  window.removeEventListener('pointercancel', cancelBookmarkPointer, true)
})

watch(() => props.session, () => {
  bookmarkSessionGeneration++
  taskError.value = ''
  taskCompletionOverrides.value = {}
  linkError.value = ''
  bookmarkError.value = ''
  deleteError.value = ''
  bookmarkSorting.value = false
  bookmarkFormMode.value = undefined
  bookmarkFormBusy.value = false
  bookmarkFormError.value = ''
  importSummary.value = undefined
  bookmarkFile.value = null
  bookmarkToDelete.value = undefined
  deleteDialogOpen.value = false
  deleteBusy.value = false
  deletedBookmarkId.value = undefined
  closeBookmarkMenu()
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
      <SurfacePanel as="section" class="dashboard-card" aria-labelledby="todo-title">
        <header class="card-heading">
          <span class="section-mark"><ZhijianIcons.ChecklistIcon /></span>
          <div class="card-copy">
            <h2 id="todo-title">{{ t('home.todayTasks') }}</h2>
          </div>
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
          <EmptyState v-else class="card-empty" :title="t('home.noTasks')">
            <template #actions>
              <Button size="sm" variant="ghost" aria-haspopup="dialog" @click="emit('openTodos', 'capture')">
                <template #icon><ZhijianIcons.PlusIcon class="zj-icon" /></template>{{ t('home.addTask') }}
              </Button>
            </template>
          </EmptyState>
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

      <SurfacePanel as="section" class="dashboard-card bookmark-card" aria-labelledby="bookmark-title">
        <header class="card-heading">
          <span class="section-mark"><ZhijianIcons.LibraryIcon /></span>
          <div class="card-copy">
            <h2 id="bookmark-title">{{ t('home.bookmarks') }}</h2>
          </div>
          <IconButton class="card-action" size="sm" :label="t('home.addBookmark')" :icon="PlusIcon"
            @click="showBookmarkForm('add')" />
        </header>
        <InlineNotice v-if="bookmarkConflicts" tone="warning" role="status">
          {{ bookmarksError }}{{ t('home.bookmarkConflicts', { count: bookmarkConflicts }, bookmarkConflicts) }}
          <template #actions>
            <Button size="sm" @click="resolveBookmarkConflicts('retry')">{{ t('home.retryBookmarks') }}</Button>
            <Button size="sm" @click="resolveBookmarkConflicts('discard')">{{ t('home.discardBookmarkChanges') }}</Button>
          </template>
        </InlineNotice>
        <InlineNotice v-else-if="bookmarksError" tone="warning" role="status">
          {{ bookmarksError }}
          <template #actions><Button size="sm" @click="retryBookmarks">{{ t('common.retry') }}</Button></template>
        </InlineNotice>
        <InlineNotice v-if="bookmarkError" tone="warning" role="status">{{ bookmarkError }}</InlineNotice>
        <LoadingState v-if="bookmarksLoading" :label="t('home.loadingBookmarks')" :rows="1" />
        <BookmarkList v-else-if="bookmarks.length" compact :bookmarks="bookmarks" :disabled="bookmarkSorting" :move="reorderBookmark">
          <template #default="{ bookmark }">
            <button class="bookmark-tile" type="button" :title="bookmark.title" data-bookmark-handle
              :data-bookmark-url="bookmark.url" :aria-description="t('home.bookmarkTileHint', { title: bookmark.title })"
              @click="activateBookmark($event, bookmark.url)"
              @contextmenu="openBookmarkMenu($event, bookmark)" @keydown="handleBookmarkKeydown($event, bookmark)">
              <BookmarkSiteIcon :url="bookmark.url" :load="loadBookmarkIcon" />
              <span>{{ bookmark.title }}</span>
            </button>
          </template>
        </BookmarkList>
        <EmptyState v-else class="card-empty" :title="t('home.noBookmarks')" />
      </SurfacePanel>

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

    <Dialog :open="!!bookmarkFormMode" :close-label="t('common.closeDialog')" :title="t(bookmarkFormMode === 'edit' ? 'home.editBookmark' : bookmarkFormMode === 'import' ? 'home.importHtmlBookmarks' : 'home.addBookmark')"
      size="sm" :dismissible="!bookmarkFormBusy" @update:open="!$event && (bookmarkFormMode = undefined)">
      <form v-if="bookmarkFormMode" class="bookmark-editor" novalidate @submit.prevent="submitBookmarkForm">
        <FileField v-if="bookmarkFormMode === 'import'" v-model="bookmarkFile" :label="t('home.bookmarkFile')" accept=".html,.htm,text/html" :disabled="bookmarkFormBusy" autofocus
          :choose-label="t('common.chooseFile')" :empty-label="t('common.noFile')" :clear-label="t('common.clear')"
          :clear-aria-label="t('common.clearField', { label: t('home.bookmarkFile') })" />
        <template v-else>
          <TextField v-model="bookmarkFormTitle" :label="t('home.bookmarkTitle')" :maxlength="bookmarkTitleLimit" :disabled="bookmarkFormBusy" required autofocus />
          <TextField v-model="bookmarkFormUrl" :label="t('home.bookmarkUrl')" type="url" :maxlength="bookmarkUrlLimit" placeholder="https://…" :disabled="bookmarkFormBusy" required />
        </template>
        <InlineNotice v-if="bookmarkFormError" tone="warning" role="alert">{{ bookmarkFormError }}</InlineNotice>
        <div class="bookmark-form-actions">
          <Button v-if="bookmarkFormMode === 'add'" size="sm" variant="ghost" :disabled="bookmarkFormBusy" @click="showBookmarkForm('import')">{{ t('home.importHtml') }}</Button>
          <Button v-else-if="bookmarkFormMode === 'import'" size="sm" variant="ghost" :disabled="bookmarkFormBusy" @click="showBookmarkForm('add')">{{ t('home.backToAdd') }}</Button>
          <Button size="sm" :disabled="bookmarkFormBusy" @click="bookmarkFormMode = undefined">{{ t('common.cancel') }}</Button>
          <Button type="submit" size="sm" variant="primary" :disabled="bookmarkFormMode === 'import' && !bookmarkFile" :loading="bookmarkFormBusy">
            {{ t(bookmarkFormMode === 'import' ? 'home.importBookmarks' : 'common.save') }}
          </Button>
        </div>
      </form>
    </Dialog>
    <ConfirmDialog v-model:open="deleteDialogOpen" :close-label="t('common.closeDialog')" :cancel-label="t('common.cancel')" :title="t('home.deleteBookmark')" :description="t('home.deleteBookmarkHint')"
      :confirm-label="t('home.deleteBookmark')" :busy="deleteBusy" :error="deleteError" @confirm="deleteBookmark" @closed="restoreBookmarkFocus" />
    <Teleport to="body">
      <div v-if="contextMenu" ref="contextMenuElement" class="bookmark-context-menu zhijian-ui" role="menu" :aria-label="t('home.bookmarkActions')" @keydown="handleBookmarkMenuKeydown"
      :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }">
      <button type="button" role="menuitem" @click="editFromMenu(contextMenu.bookmark)">
        <PencilIcon class="zj-icon" aria-hidden="true" /><span>{{ t('home.editBookmark') }}</span>
      </button>
      <button type="button" role="menuitem" @click="requestBookmarkDelete(contextMenu.bookmark)">
        <TrashIcon class="zj-icon" aria-hidden="true" /><span>{{ t('home.deleteBookmark') }}</span>
      </button>
      </div>
    </Teleport>
    <InlineNotice v-if="bookmarkImportNotice" class="bookmark-import-notice" tone="success" role="status">{{ bookmarkImportNotice }}</InlineNotice>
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
  justify-items: center;
  gap: 9px;
  padding: clamp(32px, 6vh, 64px) 10px clamp(20px, 4vh, 36px);
  text-align: center;
}
.brand-title {
  margin: 0;
  color: var(--zj-display-ink);
  font-size: 64px;
  line-height: 1.08;
  letter-spacing: -.055em;
  text-shadow: var(--zj-display-shadow, 0 1px 0 #ffffff6b, 0 -1px 1px #25292735);
}
.search-caption {
  display: grid;
  justify-items: center;
  gap: 7px;
  min-inline-size: 0;
  margin: 0 0 8px;
  color: var(--zj-display-muted);
  font-size: 11px;
  line-height: 1.5;
  text-shadow: var(--zj-display-shadow, 0 1px 0 #ffffff40);
  overflow-wrap: anywhere;
}
.brand-signature {
  letter-spacing: .18em;
}
.search-form {
  position: relative;
  inline-size: min(100%, 720px);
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

.dashboard-grid {
  display: grid;
  flex: 1;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-auto-rows: minmax(min-content, 1fr);
  gap: 14px;
}
.dashboard-card {
  --zj-panel-padding: 14px;
  display: flex;
  flex-direction: column;
  min-block-size: 146px;
  gap: 10px;
}
.card-heading {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-block-end: 8px;
  border-block-end: 1px solid var(--zj-border);
  box-shadow: 0 1px #ffffff25;
}
.card-copy { min-inline-size: 0; flex: 1; }
.card-copy h2 { margin: 0; font-size: 13px; overflow-wrap: anywhere; }
.section-mark, .item-mark {
  display: grid;
  place-items: center;
  flex: none;
  inline-size: 28px;
  block-size: 28px;
  border-radius: 8px;
  background: var(--zj-control-track);
  box-shadow: var(--zj-inset-shadow);
}
.section-mark { inline-size: 30px; block-size: 30px; border-radius: 7px; }
.section-mark svg, .item-mark svg { inline-size: 15px; block-size: 15px; }
.card-action { flex: none; }
.card-action :deep(svg) { inline-size: 14px; block-size: 14px; }

.item-list { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.dashboard-card:not(.bookmark-card) .item-list { grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); }
.dashboard-card:not(.bookmark-card) .compact-list { grid-template-columns: repeat(auto-fit, minmax(min(100%, clamp(9.625rem, 16cqi, 12rem)), 1fr)); }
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
  font-size: 13px;
}
.item-label, .project-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.item-label { flex: 1; }
.item-meta { color: var(--zj-ui-muted); font-size: 12px; }
.item-arrow { flex: none; inline-size: 13px; block-size: 13px; color: var(--zj-ui-muted); }
.today-task-list { max-block-size: 15rem; overflow: auto; }
.task-item { padding-inline: 10px; gap: 8px; }
.task-item > label { flex: 1; min-inline-size: 0; min-block-size: 42px; padding-block: 6px; }
.task-item.is-completed :deep(.checkbox-field > span:last-child) { text-decoration: line-through; }
.project-name { max-inline-size: 32%; }

.card-content { display: grid; gap: 10px; }
.card-empty { padding: 8px; }
.bookmark-tile {
  display: grid;
  position: relative;
  grid-template-rows: 24px auto;
  justify-items: center;
  align-content: center;
  gap: 4px;
  inline-size: 100%;
  block-size: 100%;
  padding: 3px 4px;
  border: 0;
  border-radius: inherit;
  background: transparent;
  cursor: grab;
  touch-action: pan-y;
}
.bookmark-tile:hover { background: var(--zj-control-track); }
.bookmark-tile:focus-visible { outline-offset: -2px; }
.bookmark-tile > span:last-child {
  max-inline-size: 100%;
  overflow: hidden;
  color: var(--zj-ui-muted);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@container workbench-home (width < 40rem) {
  .dashboard-grid { grid-template-columns: minmax(0, 1fr); grid-auto-rows: auto; }
  .dashboard-card { min-block-size: 0; }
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
  .home-search-field :deep(input) { font-size: 14px; }
  .search-form .search-submit { --home-search-action-size: 44px; inset-inline-end: 8px; }
  .search-submit .zj-icon { inline-size: 18px; block-size: 18px; }
  .dashboard-grid .bookmark-card { min-block-size: 200px; }
}
@media (max-width: 700px) {
  .brand-title { font-size: 46px; }
}
.bookmark-card { min-block-size: 230px; }
.bookmark-card > :not(.bookmark-list) { flex-shrink: 0; }
.bookmark-editor { display: grid; gap: 12px; }
.bookmark-form-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 8px; }
.bookmark-import-notice { margin-block-start: 4px; }
.bookmark-context-menu { position: fixed; z-index: 1000; display: grid; min-inline-size: 9.75rem; gap: 3px; padding: 5px; border: 1px solid var(--zj-border, #8d918e); border-radius: var(--zj-radius); color: var(--zj-ink); background: var(--zj-select-menu); box-shadow: var(--zj-popup-shadow); box-sizing: border-box; font-family: var(--zj-font, Nunito, "Microsoft YaHei", sans-serif); }
.bookmark-context-menu button { display: flex; align-items: center; gap: 8px; min-block-size: 30px; padding: 4px 8px; border: 0; border-radius: 6px; color: inherit; background: transparent; text-align: start; font: inherit; font-size: 12px; cursor: pointer; }
.bookmark-context-menu button:hover, .bookmark-context-menu button:focus-visible { background: var(--zj-menu-hover); }
.bookmark-context-menu button .zj-icon { inline-size: 14px; block-size: 14px; }
@media (prefers-reduced-motion: reduce) { .bookmark-context-menu button { transition: none; } }
@media (prefers-reduced-motion: no-preference) {
  .dashboard-item { transition: background-color var(--zj-motion-fast) ease-out; }
}
</style>
