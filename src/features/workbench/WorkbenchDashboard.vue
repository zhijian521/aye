<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, ref, useTemplateRef, watch } from 'vue'

import { bookmarkUrl } from '../../contracts/bookmarks'
import type { Bookmark, BookmarkChange } from '../../contracts/bookmarks'
import type { NotesEntry } from '../../contracts/notes'
import type { ProjectTask } from '../../contracts/project-todos'
import type { ShortcutItem } from '../../ui'
import { Button, Checkbox, EmptyState, InlineNotice, LoadingState, SearchField, SurfacePanel, ZhijianIcons } from '../../ui'
import { ArrowRightIcon, WorkspaceIcon } from '../../ui/icons'
import BookmarkSiteIcon from './BookmarkSiteIcon.vue'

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
  loadBookmarkIcon: (host: string) => Promise<string | undefined>
  retryBookmarks: () => Promise<void>
  session: number
  openExternal?: (url: string) => Promise<void>
}>()
const emit = defineEmits<{ navigate: [page: string]; openTodos: [entry: 'today' | 'capture']; openNote: [id?: string]; openSync: []; openBookmarks: [] }>()
const query = ref('')
const taskError = ref('')
const linkError = ref('')
const bookmarkError = ref('')
const bookmarkSorting = ref(false)
const taskCard = useTemplateRef<HTMLElement>('taskCard')
const todayTasks = computed(() => props.tasks.slice(0, 5))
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

async function reorderBookmark(id: string, beforeId: string | null) {
  if (bookmarkSorting.value) return
  const session = props.session
  bookmarkError.value = ''
  bookmarkSorting.value = true
  try { await props.editBookmark({ type: 'move', id, beforeId }) }
  catch (cause) {
    if (props.session === session) bookmarkError.value = cause instanceof Error ? cause.message : '无法保存书签顺序，请重试。'
  } finally {
    if (props.session === session) bookmarkSorting.value = false
  }
}

async function toggleTask(row: (typeof todayTasks.value)[number], event: MouseEvent) {
  const input = event.target
  if (!(input instanceof HTMLInputElement) || props.tasksBusy) return
  const session = props.session
  const hadFocus = document.activeElement === input
  taskError.value = ''
  const error = await props.completeTask(row.projectId, row.task.id, !row.task.completed)
  if (session !== props.session) return
  if (error) {
    taskError.value = `未保存 · ${error}`
  }
  await nextTick()
  if (hadFocus && document.activeElement === document.body) {
    const next = taskCard.value?.querySelector<HTMLElement>('input') ?? taskCard.value?.parentElement?.querySelector<HTMLElement>('.view-todos')
    next?.focus()
  }
}

watch(() => props.session, () => {
  taskError.value = ''
  bookmarkError.value = ''
  bookmarkSorting.value = false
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
          <template #icon><ZhijianIcons.ExploreIcon class="zj-icon" /></template>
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
            <p v-if="!loadingTasks && !tasksUnavailable && !taskLoadError">{{ tasks.length }} 项待处理</p>
          </div>
          <Button class="card-action view-todos" size="sm" variant="ghost" @click="emit('openTodos', 'today')">
            查看全部 <ZhijianIcons.ArrowRightIcon />
          </Button>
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
        <ul v-else-if="todayTasks.length" class="item-list">
          <li v-for="row in todayTasks" :key="`${row.projectId}:${row.task.id}`" class="dashboard-item task-item">
            <Checkbox :model-value="row.task.completed" :label="row.task.title" size="sm"
              :aria-disabled="tasksBusy || undefined" @click.prevent="toggleTask(row, $event)" />
            <span class="item-meta project-name" :title="row.projectTitle">{{ row.projectTitle }}</span>
          </li>
        </ul>
          <EmptyState v-else class="card-empty" title="今天没有未完成的待办">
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
            <h2 id="notes-title">最近编辑的笔记</h2>
          </div>
          <Button class="card-action" size="sm" variant="ghost" @click="emit('openNote')">
            全部笔记 <ZhijianIcons.ArrowRightIcon />
          </Button>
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
            <p v-if="bookmarks.length">{{ bookmarks.length }} 条书签</p>
          </div>
          <Button size="sm" variant="ghost" @click="emit('openBookmarks')">书签设置</Button>
        </header>
        <InlineNotice v-if="bookmarksError" tone="warning" role="status">
          {{ bookmarksError }}
          <template #actions><Button size="sm" @click="retryBookmarks">重试</Button></template>
        </InlineNotice>
        <InlineNotice v-if="bookmarkError" tone="warning" role="status">{{ bookmarkError }}</InlineNotice>
        <LoadingState v-if="bookmarksLoading" label="正在读取书签…" :rows="1" />
        <BookmarkList v-else-if="bookmarks.length" compact :bookmarks="bookmarks" :disabled="bookmarkSorting" :move="reorderBookmark">
          <template #default="{ bookmark }">
            <button class="bookmark-tile" type="button" data-bookmark-handle :title="bookmark.title" @click="visit(bookmark.url)">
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
  color: #242625;
  font-size: 56px;
  line-height: 1.08;
  letter-spacing: -.055em;
  text-shadow: 0 1px 0 #ffffff6b, 0 -1px 1px #25292735;
}
.search-caption {
  display: grid;
  justify-items: center;
  gap: 7px;
  min-inline-size: 0;
  margin: 0 0 8px;
  color: #303332;
  font-size: 11px;
  line-height: 1.5;
  text-shadow: 0 1px 0 #ffffff40;
  overflow-wrap: anywhere;
}
.brand-signature {
  letter-spacing: .18em;
}
.search-form {
  position: relative;
  inline-size: min(100%, 660px);
}
.search-form .home-search-field {
  block-size: 48px;
  padding-inline: 16px 52px;
  border-radius: 999px;
}
.search-form .search-submit {
  position: absolute;
  inset-block-start: 6px;
  inset-inline-end: 6px;
  inline-size: 36px;
  min-block-size: 36px;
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
  gap: 9px;
  padding-block-end: 10px;
  border-block-end: 1px solid var(--zj-border);
  box-shadow: 0 1px #ffffff25;
}
.card-copy { min-inline-size: 0; flex: 1; }
.card-copy h2 { margin: 0; font-size: 14px; overflow-wrap: anywhere; }
.card-copy p { margin: 2px 0 0; color: var(--zj-ui-muted); font-size: 12px; overflow-wrap: anywhere; }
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
.section-mark { inline-size: 34px; block-size: 34px; }
.section-mark svg, .item-mark svg { inline-size: 16px; block-size: 16px; }
.card-action { flex: none; padding-inline: 6px; }
.card-action svg { flex: none; inline-size: 13px; block-size: 13px; }

.item-list { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.compact-list { grid-template-columns: repeat(auto-fill, minmax(min(100%, clamp(9.625rem, 19cqi, 13rem)), 1fr)); }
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
.task-item { padding-inline: 10px; gap: 8px; }
.task-item > label { flex: 1; min-inline-size: 0; min-block-size: 42px; padding-block: 6px; }
.project-name { max-inline-size: 32%; }

.card-content { display: grid; gap: 10px; }
.card-empty { padding: 8px; }
.bookmark-tile {
  display: grid;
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
@media (max-width: 700px) {
  .brand-title { font-size: 46px; }
}
.bookmark-card { min-block-size: 230px; }
.bookmark-card > :not(.bookmark-list) { flex-shrink: 0; }
@media (prefers-reduced-motion: no-preference) {
  .dashboard-item { transition: background-color var(--zj-motion-fast) ease-out; }
}
</style>
