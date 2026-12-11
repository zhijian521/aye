<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'

import { bookmarkTitleLimit, bookmarkUrl, bookmarkUrlLimit } from '../../contracts/bookmarks'
import type { Bookmark, BookmarkChange } from '../../contracts/bookmarks'
import type { NotesEntry } from '../../contracts/notes'
import type { ProjectTask } from '../../contracts/project-todos'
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
const bookmarkImportNotice = ref('')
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
const noteDateFormat = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' })
const todayFormat = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })
const todayLabel = computed(() => todayFormat.format(props.now))
const greeting = computed(() => {
  const hour = props.now.getHours()
  return hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好'
})
const dailyLines = [
  '记得适当吃一点，才有力气继续减肥。',
  '喝口水，给自己一点喘息。',
  '今天也可以只完成一件重要的小事。',
  '慢慢来，今天也会有小小的进展。',
  '先喝口咖啡，再决定要不要和世界讲道理。',
  '窗外有光的话，记得抬头看看。',
  '不必把今天塞满，留一点空白也很好。',
  '摸鱼之前先喝水，做一条自律的鱼。',
  '出门走一小段，顺便给脑袋透透气。',
  '复杂的事，先从最简单的那一步开始。',
  '今天的烦恼，先交给一杯热茶保管。',
  '如果不知道从哪开始，就先把桌面收一收。',
  '伸个懒腰，给肩膀放两分钟假。',
  '脑袋加载中，建议配一块饼干。',
  '有些答案，散步的时候会自己冒出来。',
  '把想法记下来，脑袋就能少开一个标签页。',
  '天气不归你管，但今天穿什么袜子可以。',
  '做了一半也算做了，不算白忙。',
  '给喜欢的歌留一点时间，不用顺便做别的。',
  '今天的任务里，也可以有一项叫好好吃饭。',
  '有空就看看树，它们从来不催进度。',
  '先做五分钟，五分钟以后再决定。',
  '如果灵感没到，先给它留张空椅子。',
  '再忙也记得眨眨眼，屏幕不会跑。',
  '一杯水见底了，起身去接一杯吧。',
  '路上闻到好闻的味道，可以多站一会儿。',
  '先把难题写下来，它就没那么神秘了。',
  '今天也给自己留一点发呆的时间。',
  '看到好看的云就拍一张，不用等下次。',
  '要是被卡住了，换个地方坐坐也行。',
  '做完一件事就歇一会儿，不用马上找下一件。',
  '待办可以明天再做，热乎的饭记得趁热吃。',
  '忙完抬头看看，天说不定已经换了颜色。',
  '在喜欢的杯子里倒杯水，今天就有件小好事。',
  '晚一点回消息也没关系，先把这口饭吃完。',
  '下班路上绕个小弯，看看平常没注意的街角。',
]
const dailyLine = computed(() => {
  const now = props.now
  const day = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000
  return dailyLines[((day % dailyLines.length) + dailyLines.length) % dailyLines.length]
})

async function visit(value: string) {
  linkError.value = ''
  try { await openWebLink(value) }
  catch (cause) { linkError.value = cause instanceof Error ? cause.message : '无法打开浏览器，请重试。' }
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
  if (!url) throw new Error('请输入有效的 HTTP 或 HTTPS 网址。')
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
  bookmarkImportNotice.value = ''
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
      bookmarkImportNotice.value = [`已导入 ${added} 条书签`, duplicates ? `已跳过 ${duplicates} 条重复书签` : '',
        skipped ? `已跳过 ${skipped} 条不支持的书签` : ''].filter(Boolean).join('，') + '。'
    } else {
      const title = bookmarkFormTitle.value.trim()
      const url = bookmarkUrl(bookmarkFormUrl.value)
      if (!title || !url) throw new Error(!title ? '请填写书签名称。' : '请输入有效的 HTTP 或 HTTPS 网址。')
      const change: BookmarkChange = mode === 'add'
        ? { type: 'add', bookmark: { id: crypto.randomUUID(), title, url } }
        : { type: 'edit', id: editingBookmark.value!.id, title, url }
      await props.editBookmark(change)
      if (props.session !== session || bookmarkSessionGeneration !== generation) return
    }
    bookmarkFormMode.value = undefined
  } catch (cause) {
    if (props.session === session && bookmarkSessionGeneration === generation) {
      bookmarkFormError.value = cause instanceof Error ? cause.message : '书签操作失败，请重试。'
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
    if (bookmarkSessionGeneration === generation) deleteError.value = cause instanceof Error ? cause.message : '无法删除书签，请重试。'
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
    if (props.session === session) bookmarkError.value = cause instanceof Error ? cause.message : '无法保存书签顺序，请重试。'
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
    taskError.value = `未保存 · ${error}`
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
  bookmarkImportNotice.value = ''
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
    <section class="search-hero" aria-label="Aye 工作台搜索">
      <h1 class="brand-title">Aye</h1>
      <p class="search-caption">
        <span class="brand-signature">AYE · ZHIJIAN</span>
        <span class="daily-line">{{ todayLabel }} · {{ greeting }}<template v-if="displayName">，{{ displayName }}</template>！ {{ dailyLine }}</span>
      </p>
      <form class="search-form" role="search" @submit.prevent="searchWeb">
        <SearchField v-model="query" class="home-search-field" label="搜索网页或输入网址" placeholder="搜索网页，或输入网址…" />
        <Button class="search-submit" type="submit" variant="ghost" aria-label="在浏览器中打开" title="在浏览器中打开">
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
            <h2 id="todo-title">今天待办</h2>
          </div>
          <IconButton class="card-action view-todos" size="sm" label="查看全部" :icon="ZhijianIcons.ArrowRightIcon"
            @click="emit('openTodos', 'today')" />
        </header>
        <div ref="taskCard" class="card-content">
          <LoadingState v-if="loadingTasks" label="正在读取待办…" :rows="1" />
          <InlineNotice v-else-if="taskLoadError || tasksUnavailable" tone="warning" role="status">
            {{ taskLoadError || '清单等待同步，请在账号设置中处理。' }}
            <template #actions>
              <Button v-if="taskLoadError" size="sm" @click="retryTasks">重新读取</Button>
              <Button v-else size="sm" @click="emit('openSync')">打开同步设置</Button>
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
          <EmptyState v-else class="card-empty" title="今天暂无待办">
            <template #actions>
              <Button size="sm" variant="ghost" aria-haspopup="dialog" @click="emit('openTodos', 'capture')">
                <template #icon><ZhijianIcons.PlusIcon class="zj-icon" /></template>新增待办
              </Button>
            </template>
          </EmptyState>
          <InlineNotice v-if="taskError" tone="warning" role="status">{{ taskError }}</InlineNotice>
        </div>
      </SurfacePanel>

      <SurfacePanel as="section" class="dashboard-card" aria-labelledby="notes-title">
        <header class="card-heading">
          <span class="section-mark"><ZhijianIcons.NotebookIcon /></span>
          <div class="card-copy">
            <h2 id="notes-title">最近笔记</h2>
          </div>
          <IconButton class="card-action" size="sm" label="全部笔记" :icon="ZhijianIcons.ArrowRightIcon"
            @click="emit('openNote')" />
        </header>
        <LoadingState v-if="loadingNotes" label="正在读取笔记…" :rows="1" />
        <InlineNotice v-else-if="notesError" tone="warning" role="status">
          {{ notesError }}
          <template #actions><Button size="sm" @click="retryNotes">重新读取</Button></template>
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
        <EmptyState v-else class="card-empty" title="暂无最近笔记" />
      </SurfacePanel>

      <SurfacePanel as="section" class="dashboard-card bookmark-card" aria-labelledby="bookmark-title">
        <header class="card-heading">
          <span class="section-mark"><ZhijianIcons.LibraryIcon /></span>
          <div class="card-copy">
            <h2 id="bookmark-title">我的书签</h2>
          </div>
          <IconButton class="card-action" size="sm" label="添加书签" :icon="PlusIcon"
            @click="showBookmarkForm('add')" />
        </header>
        <InlineNotice v-if="bookmarkConflicts" tone="warning" role="status">
          {{ bookmarksError }}有 {{ bookmarkConflicts }} 项本机修改未同步。
          <template #actions>
            <Button size="sm" @click="resolveBookmarkConflicts('retry')">重新提交</Button>
            <Button size="sm" @click="resolveBookmarkConflicts('discard')">放弃本机修改</Button>
          </template>
        </InlineNotice>
        <InlineNotice v-else-if="bookmarksError" tone="warning" role="status">
          {{ bookmarksError }}
          <template #actions><Button size="sm" @click="retryBookmarks">重试</Button></template>
        </InlineNotice>
        <InlineNotice v-if="bookmarkError" tone="warning" role="status">{{ bookmarkError }}</InlineNotice>
        <LoadingState v-if="bookmarksLoading" label="正在读取书签…" :rows="1" />
        <BookmarkList v-else-if="bookmarks.length" compact :bookmarks="bookmarks" :disabled="bookmarkSorting" :move="reorderBookmark">
          <template #default="{ bookmark }">
            <button class="bookmark-tile" type="button" :title="bookmark.title" data-bookmark-handle
              :data-bookmark-url="bookmark.url" :aria-description="`按住拖动排序：${bookmark.title}；按 Enter 打开`"
              @click="activateBookmark($event, bookmark.url)"
              @contextmenu="openBookmarkMenu($event, bookmark)" @keydown="handleBookmarkKeydown($event, bookmark)">
              <BookmarkSiteIcon :url="bookmark.url" :load="loadBookmarkIcon" />
              <span>{{ bookmark.title }}</span>
            </button>
          </template>
        </BookmarkList>
        <EmptyState v-else class="card-empty" title="暂无书签" />
      </SurfacePanel>

      <SurfacePanel as="section" class="dashboard-card" aria-labelledby="shortcuts-title">
        <header class="card-heading">
          <span class="section-mark"><WorkspaceIcon /></span>
          <div class="card-copy">
            <h2 id="shortcuts-title">快捷入口</h2>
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

    <Dialog :open="!!bookmarkFormMode" :title="bookmarkFormMode === 'edit' ? '编辑书签' : bookmarkFormMode === 'import' ? '导入 HTML 书签' : '添加书签'"
      size="sm" :dismissible="!bookmarkFormBusy" @update:open="!$event && (bookmarkFormMode = undefined)">
      <form v-if="bookmarkFormMode" class="bookmark-editor" novalidate @submit.prevent="submitBookmarkForm">
        <FileField v-if="bookmarkFormMode === 'import'" v-model="bookmarkFile" label="HTML 书签文件" accept=".html,.htm,text/html" :disabled="bookmarkFormBusy" autofocus />
        <template v-else>
          <TextField v-model="bookmarkFormTitle" label="书签名称" :maxlength="bookmarkTitleLimit" :disabled="bookmarkFormBusy" required autofocus />
          <TextField v-model="bookmarkFormUrl" label="书签网址" type="url" :maxlength="bookmarkUrlLimit" placeholder="https://…" :disabled="bookmarkFormBusy" required />
        </template>
        <InlineNotice v-if="bookmarkFormError" tone="warning" role="alert">{{ bookmarkFormError }}</InlineNotice>
        <div class="bookmark-form-actions">
          <Button v-if="bookmarkFormMode === 'add'" size="sm" variant="ghost" :disabled="bookmarkFormBusy" @click="showBookmarkForm('import')">导入 HTML</Button>
          <Button v-else-if="bookmarkFormMode === 'import'" size="sm" variant="ghost" :disabled="bookmarkFormBusy" @click="showBookmarkForm('add')">返回添加</Button>
          <Button size="sm" :disabled="bookmarkFormBusy" @click="bookmarkFormMode = undefined">取消</Button>
          <Button type="submit" size="sm" variant="primary" :disabled="bookmarkFormMode === 'import' && !bookmarkFile" :loading="bookmarkFormBusy">
            {{ bookmarkFormMode === 'import' ? '导入书签' : '保存' }}
          </Button>
        </div>
      </form>
    </Dialog>
    <ConfirmDialog v-model:open="deleteDialogOpen" title="删除书签" description="删除后会从工作台和已同步设备中移除。"
      confirm-label="删除书签" :busy="deleteBusy" :error="deleteError" @confirm="deleteBookmark" @closed="restoreBookmarkFocus" />
    <Teleport to="body">
      <div v-if="contextMenu" ref="contextMenuElement" class="bookmark-context-menu zhijian-ui" role="menu" aria-label="书签操作" @keydown="handleBookmarkMenuKeydown"
      :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }">
      <button type="button" role="menuitem" @click="editFromMenu(contextMenu.bookmark)">
        <PencilIcon class="zj-icon" aria-hidden="true" /><span>编辑书签</span>
      </button>
      <button type="button" role="menuitem" @click="requestBookmarkDelete(contextMenu.bookmark)">
        <TrashIcon class="zj-icon" aria-hidden="true" /><span>删除书签</span>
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
