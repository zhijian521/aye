<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { ProjectBoard, ProjectTask } from './types'
import type { NotesEntry } from '../../contracts/notes'
import type { ShortcutItem } from '../../ui'
import { Button, Checkbox, IconButton, SearchField, SurfacePanel, ZhijianIcons } from '../../ui'

interface Bookmark { id: string; title: string; url: string }
const props = defineProps<{
  destinations: readonly ShortcutItem[]
  displayName?: string
  boardSourceKey: string
  today: string
  searchEngine: () => 'google' | 'bing' | 'duckduckgo'
  notes: readonly NotesEntry[]
  loadBoard: () => Promise<ProjectBoard>
  completeTask: (projectId: string, task: ProjectTask, completed: boolean) => Promise<void>
  openNote: (id: string) => void
  refreshNotes: () => Promise<void>
  openExternal?: (url: string) => Promise<void>
}>()
const emit = defineEmits<{ navigate: [page: string] }>()
const board = ref<ProjectBoard>()
const loading = ref(true)
const query = ref('')
const taskBusy = ref<string>()
const taskError = ref('')
const bookmarkError = ref('')
const bookmarks = ref<Bookmark[]>([])
const addBookmarkOpen = ref(false)
const bookmarkTitle = ref('')
const bookmarkUrl = ref('')
const bookmarkKey = 'aye.workbench.bookmarks'
let boardRequestId = 0
const today = props.today
const todayTaskRows = computed(() => (board.value?.projects ?? []).filter(project => !project.archived)
  .flatMap(project => project.tasks.filter(task => !task.completed && (task.plan?.date === today || (!task.plan?.date && task.dueDate === today)))
    .map(task => ({ projectId: project.id, projectTitle: project.title, task }))))
const todayTasks = computed(() => todayTaskRows.value.slice(0, 5))
const recentNotes = computed(() => props.notes.filter(entry => entry.kind === 'document').slice(0, 5))
const noteDateFormat = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' })
const todayLabel = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(new Date(`${today}T12:00:00`))
const greeting = computed(() => {
  const hour = new Date().getHours()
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
// Use the local calendar date as a UTC day number so rotation continues across months and DST changes.
const dayNumber = Date.parse(`${today}T00:00:00Z`) / 86_400_000
const dailyLine = dailyLines[((dayNumber % dailyLines.length) + dailyLines.length) % dailyLines.length]

async function refreshBoard(showLoading = true) {
  const requestId = ++boardRequestId
  if (showLoading) loading.value = true
  try {
    const nextBoard = await props.loadBoard()
    if (requestId === boardRequestId) { board.value = nextBoard; taskError.value = '' }
  } catch {
    if (requestId === boardRequestId) taskError.value = '待办暂时无法加载，请稍后重试。'
  } finally {
    if (requestId === boardRequestId && showLoading) loading.value = false
  }
}
function readBookmarks() {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(bookmarkKey) ?? '[]')
    if (Array.isArray(raw)) bookmarks.value = raw.filter((item): item is Bookmark => !!item && typeof item === 'object'
      && typeof item.id === 'string' && typeof item.title === 'string' && typeof item.url === 'string' && safeUrl(item.url))
  } catch { bookmarks.value = [] }
}
function safeUrl(value: string) {
  try { return ['http:', 'https:'].includes(new URL(value).protocol) } catch { return false }
}
async function visit(url: string) {
  if (!safeUrl(url)) return
  if (props.openExternal) await props.openExternal(url)
  else window.open(url, '_blank', 'noopener,noreferrer')
}
async function searchWeb() {
  const value = query.value.trim()
  if (!value) return
  const direct = /^(https?:\/\/)?[\w-]+(?:\.[\w-]+)+(?:[/:?#].*)?$/i.test(value)
  if (direct) {
    const target = /^https?:\/\//i.test(value) ? value : `https://${value}`
    await visit(target)
    return
  }
  const targets = { google: 'https://www.google.com/search?q=', bing: 'https://www.bing.com/search?q=', duckduckgo: 'https://duckduckgo.com/?q=' }
  await visit(`${targets[props.searchEngine()]}${encodeURIComponent(value)}`)
}
function addBookmark() {
  bookmarkError.value = ''
  const title = bookmarkTitle.value.trim()
  let parsed: URL
  try { parsed = new URL(bookmarkUrl.value.trim()) } catch { bookmarkError.value = '请输入有效的网址。'; return }
  if (!['https:', 'http:'].includes(parsed.protocol)) { bookmarkError.value = '仅支持 HTTP 或 HTTPS 地址。'; return }
  if (!title) { bookmarkError.value = '请填写书签名称。'; return }
  bookmarks.value = [...bookmarks.value, { id: crypto.randomUUID(), title, url: parsed.href }]
  try { localStorage.setItem(bookmarkKey, JSON.stringify(bookmarks.value)) }
  catch { bookmarkError.value = '保存失败，请检查本机存储空间。'; bookmarks.value = bookmarks.value.slice(0, -1); return }
  bookmarkTitle.value = ''; bookmarkUrl.value = ''; addBookmarkOpen.value = false
}
function removeBookmark(id: string) {
  const previous = bookmarks.value
  bookmarks.value = previous.filter(item => item.id !== id)
  try { localStorage.setItem(bookmarkKey, JSON.stringify(bookmarks.value)) }
  catch { bookmarks.value = previous; bookmarkError.value = '保存失败，请检查本机存储空间。' }
}
async function toggleTask(row: (typeof todayTasks.value)[number], checked: boolean) {
  const key = `${row.projectId}:${row.task.id}`
  if (taskBusy.value) return
  taskBusy.value = key; taskError.value = ''
  const previous = board.value
  if (previous) {
    const projects = structuredClone(previous.projects)
    const task = projects.find(project => project.id === row.projectId)?.tasks.find(item => item.id === row.task.id)
    if (task) { task.completed = checked; if (checked) task.completedOn = today; else delete task.completedOn }
    board.value = { ...previous, projects }
  }
  try { await props.completeTask(row.projectId, row.task, checked); await refreshBoard(false) }
  catch { board.value = previous; taskError.value = '状态更新失败，请重试。' }
  finally { taskBusy.value = undefined }
}
watch(() => props.boardSourceKey, () => { void refreshBoard(false) })
onMounted(() => { readBookmarks(); void refreshBoard(); void props.refreshNotes() })
</script>

<template>
  <div class="workbench-dashboard">
    <section class="search-hero" aria-label="Aye 工作台搜索">
      <h1 class="brand-title">Aye</h1>
      <p class="search-caption"><span class="brand-signature">AYE · ZHIJIAN</span><span class="daily-line">{{ todayLabel }} · {{ greeting }}<template v-if="displayName">，{{ displayName }}</template>！ {{ dailyLine }}</span></p>
      <form class="search-form" role="search" @submit.prevent="searchWeb">
        <SearchField v-model="query" label="搜索网页或输入网址" placeholder="搜索网页，或输入网址…" />
        <button class="search-submit" type="submit" aria-label="在浏览器中打开" title="在浏览器中打开">
          <ZhijianIcons.ExploreIcon />
        </button>
      </form>
    </section>

    <div class="dashboard-grid">
      <SurfacePanel as="section" class="dashboard-card" aria-labelledby="todo-title">
        <header class="card-heading">
          <span class="section-mark"><ZhijianIcons.ChecklistIcon /></span>
          <div class="card-copy">
            <h2 id="todo-title">今天待办</h2>
            <p>{{ todayTaskRows.length }} 项待处理</p>
          </div>
          <Button class="card-action" size="sm" variant="ghost" @click="emit('navigate', 'project-todos')">
            查看全部 <ZhijianIcons.ArrowRightIcon />
          </Button>
        </header>
        <p v-if="loading" class="card-empty" role="status">正在读取待办…</p>
        <ul v-else-if="todayTasks.length" class="item-list">
          <li v-for="row in todayTasks" :key="`${row.projectId}:${row.task.id}`" class="dashboard-item task-item">
            <Checkbox :model-value="row.task.completed" :label="row.task.title" size="sm"
              :disabled="!!taskBusy" @update:model-value="toggleTask(row, $event)" />
            <span class="item-meta project-name" :title="row.projectTitle">{{ row.projectTitle }}</span>
          </li>
        </ul>
        <div v-else class="card-empty">
          <span>今天没有未完成的待办</span>
          <Button class="card-action" size="sm" variant="ghost" @click="emit('navigate', 'project-todos')">
            <template #icon><ZhijianIcons.PlusIcon /></template>新增待办
          </Button>
        </div>
        <p v-if="taskError" class="error-line" role="status">{{ taskError }}</p>
      </SurfacePanel>

      <SurfacePanel as="section" class="dashboard-card" aria-labelledby="notes-title">
        <header class="card-heading">
          <span class="section-mark"><ZhijianIcons.NotebookIcon /></span>
          <div class="card-copy">
            <h2 id="notes-title">最近使用笔记</h2>
            <p>继续上次的思路</p>
          </div>
          <Button class="card-action" size="sm" variant="ghost" @click="emit('navigate', 'notes')">
            全部笔记 <ZhijianIcons.ArrowRightIcon />
          </Button>
        </header>
        <ul v-if="recentNotes.length" class="item-list">
          <li v-for="note in recentNotes" :key="note.id" class="dashboard-item">
            <button type="button" class="item-action" :title="note.title" @click="openNote(note.id)">
              <span class="item-mark"><ZhijianIcons.FileTextIcon /></span>
              <span class="item-label">{{ note.title }}</span>
              <span class="item-meta">{{ noteDateFormat.format(note.updatedAt) }}</span>
              <ZhijianIcons.ArrowRightIcon class="item-arrow" />
            </button>
          </li>
        </ul>
        <p v-else class="card-empty">暂无最近笔记</p>
      </SurfacePanel>

      <SurfacePanel as="section" class="dashboard-card" aria-labelledby="bookmark-title">
        <header class="card-heading">
          <span class="section-mark"><ZhijianIcons.LibraryIcon /></span>
          <div class="card-copy">
            <h2 id="bookmark-title">我的书签</h2>
            <p>常用网页，一键打开</p>
          </div>
          <IconButton size="sm" label="添加书签" :icon="ZhijianIcons.PlusIcon" :aria-expanded="addBookmarkOpen"
            @click="addBookmarkOpen = !addBookmarkOpen" />
        </header>
        <form v-if="addBookmarkOpen" class="bookmark-form" @submit.prevent="addBookmark">
          <input v-model="bookmarkTitle" class="zj-field-control" aria-label="书签名称" placeholder="名称">
          <input v-model="bookmarkUrl" class="zj-field-control" aria-label="书签网址" placeholder="https://…" type="url">
          <Button size="sm" variant="secondary" type="submit">保存</Button>
        </form>
        <p v-if="bookmarkError" class="error-line" role="status">{{ bookmarkError }}</p>
        <ul v-if="bookmarks.length" class="item-list compact-list">
          <li v-for="item in bookmarks" :key="item.id" class="dashboard-item bookmark-item">
            <button class="item-action" type="button" :title="item.title" @click="visit(item.url)">
              <span class="item-mark"><ZhijianIcons.ExploreIcon /></span>
              <span class="item-label">{{ item.title }}</span>
            </button>
            <IconButton class="remove-bookmark" size="sm" :label="`删除书签：${item.title}`" :icon="ZhijianIcons.CloseIcon"
              @click="removeBookmark(item.id)" />
          </li>
        </ul>
        <p v-else-if="!addBookmarkOpen" class="card-empty">暂无书签</p>
      </SurfacePanel>

      <SurfacePanel as="section" class="dashboard-card" aria-labelledby="shortcuts-title">
        <header class="card-heading">
          <span class="section-mark"><ZhijianIcons.WorkspaceIcon /></span>
          <div class="card-copy">
            <h2 id="shortcuts-title">快捷入口</h2>
            <p>直达工作台常用模块</p>
          </div>
        </header>
        <ul class="item-list compact-list">
          <li v-for="item in destinations" :key="item.id" class="dashboard-item">
            <button class="item-action" type="button" :title="item.label" @click="emit('navigate', item.id)">
              <span class="item-mark"><component :is="item.icon ?? ZhijianIcons.ArrowRightIcon" /></span>
              <span class="item-label">{{ item.label }}</span>
              <ZhijianIcons.ArrowRightIcon class="item-arrow" />
            </button>
          </li>
        </ul>
      </SurfacePanel>
    </div>
  </div>
</template>

<style scoped>
.workbench-dashboard{--dash-ink:var(--zj-ink,#101011);--dash-muted:var(--zj-muted,#626463);display:flex;flex:1 0 auto;flex-direction:column;gap:22px;min-width:0;color:var(--dash-ink);container:workbench-home / inline-size}
.search-hero{display:grid;justify-items:center;gap:9px;padding:clamp(32px,6vh,64px) 10px clamp(20px,4vh,36px);text-align:center}
.brand-title{margin:0;color:#242625;font-size:56px;font-weight:400;line-height:1.08;letter-spacing:-.055em;text-shadow:0 1px 0 #ffffff6b,0 -1px 1px #25292735}
.search-caption{display:grid;justify-items:center;gap:7px;margin:0 0 8px;color:#303332;font-size:12px;line-height:1.5;text-align:center;text-shadow:0 1px 0 #ffffff40}
.brand-signature{font-size:11px;letter-spacing:.18em}
.daily-line{font-size:11px}
.search-form{position:relative;width:min(100%,660px)}
.search-form :deep(.search-field){height:50px;padding-inline:20px;border:1px solid transparent;border-radius:999px;background-color:var(--zj-search-inset,#191a1a0d);box-shadow:var(--zj-inset-shadow,inset 0 1px 2px #27272726,inset -1px 0 1px #27272722,inset 0 -1px 1px #f5f8f432,-1px 1px 1px #f4f6f436);transition:box-shadow var(--zj-motion-fast,140ms) ease-out,background-color var(--zj-motion-fast,140ms) ease-out}
.search-form :deep(.search-field:hover){background-color:color-mix(in srgb,var(--zj-search-inset,#191a1a0d) 90%,#ffffff 10%)}
.search-form :deep(.search-field:focus-within){background-color:var(--zj-search-focus,#e9f1ed56);box-shadow:inset 0 1px 2px #25292712}
.search-form :deep(.search-field:has(input:focus-visible)){outline:none}
.search-form :deep(input){font-size:14px}
.search-form :deep(.search-field>svg){width:18px;height:18px;color:var(--dash-muted)}
.search-form :deep(.search-field){padding-inline-end:54px}
.search-submit{position:absolute;inset-block-start:50%;inset-inline-end:8px;translate:0 -50%;display:grid;place-items:center;width:36px;height:36px;border:0;border-radius:50%;background:transparent;color:var(--dash-ink);box-shadow:none;cursor:pointer;transition:background-color var(--zj-motion-fast,140ms) ease-out,scale var(--zj-motion-fast,140ms) ease-out}
.search-submit:hover{background:#ffffff54;box-shadow:inset 0 1px #ffffff70,0 1px 2px #25292710}
.search-submit:active{scale:.96}
.search-submit svg{width:18px;height:18px}
.search-submit:focus-visible{outline:2px solid var(--zj-focus,#263e35);outline-offset:2px}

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
.card-copy p { margin: 2px 0 0; color: var(--dash-muted); font-size: 11px; overflow-wrap: anywhere; }
.section-mark, .item-mark {
  display: grid;
  place-items: center;
  flex: none;
  inline-size: 28px;
  block-size: 28px;
  border-radius: 8px;
  background: #2424240d;
  box-shadow: inset 0 1px 2px #24242418, 0 1px #ffffff38;
}
.section-mark { inline-size: 34px; block-size: 34px; }
.section-mark svg, .item-mark svg { inline-size: 16px; block-size: 16px; }
.card-action { flex: none; padding-inline: 6px; font-size: 11px; }
.card-action svg { flex: none; inline-size: 13px; block-size: 13px; }

.item-list { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.compact-list { grid-template-columns: repeat(auto-fill, minmax(min(100%, clamp(9.625rem, 19cqi, 13rem)), 1fr)); }
.dashboard-item {
  display: flex;
  align-items: center;
  min-inline-size: 0;
  min-block-size: 42px;
  border-radius: 8px;
  background: #ffffff20;
  box-shadow: inset 0 1px #ffffff22;
  transition: background-color var(--zj-motion-fast, 140ms) ease-out;
}
.dashboard-item:is(:hover, :focus-within) { background: #ffffff46; }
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
.item-meta { color: var(--dash-muted); font-size: 11px; }
.item-arrow { flex: none; inline-size: 13px; block-size: 13px; color: var(--dash-muted); }
.task-item { padding-inline-end: 8px; gap: 8px; }
.task-item :deep(.checkbox-field) { flex: 1; min-inline-size: 0; min-block-size: 42px; padding: 6px 0 6px 8px; font-size: 13px; }
.task-item :deep(.check-box) { margin-inline: 7.5px; }
.project-name { max-inline-size: 32%; }
.remove-bookmark { flex: none; margin-inline-end: 4px; }

.card-empty {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 8px;
  min-block-size: 42px;
  margin: 0;
  padding: 6px 9px;
  border-radius: 8px;
  background: var(--zj-control-track);
  color: var(--dash-muted);
  font-size: 12px;
}
.error-line { margin: 0; color: var(--zj-status-danger-ink); font-size: 11px; }
.bookmark-form { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.bookmark-form input { flex: 1 1 6rem; min-inline-size: 0; }

@container workbench-home (width < 40rem) {
  .dashboard-grid { grid-template-columns: minmax(0, 1fr); grid-auto-rows: auto; }
  .dashboard-card { min-block-size: 0; }
}
@media (max-width: 700px) {
  .workbench-dashboard { gap: 15px; }
  .search-hero { padding-block: 30px 17px; }
  .brand-title { font-size: 46px; }
  .search-form :deep(.search-field) { height: 46px; padding-inline: 16px 52px; }
  .search-submit { width: 34px; height: 34px; }
  .search-caption { font-size: 11px; }
}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{scroll-behavior:auto!important;transition:none!important;animation:none!important}}
</style>
