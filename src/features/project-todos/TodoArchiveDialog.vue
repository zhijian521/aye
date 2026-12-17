<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { formatDateKey, formatDateTime, t } from '../../localization'
import { Button, Dialog, EmptyState, IconButton, InlineNotice, LoadingState, SearchField, SelectField, SurfacePanel, ZhijianIcons } from '../../ui'
import type { ProjectTodosSync } from './project-todos-sync'
import type { TodoArchivePage, TodoArchiveStats, TodoArchiveScope } from '../../contracts/project-todos'
import TodoArchiveDetail from './TodoArchiveDetail.vue'
import TodoArchiveOverview from './TodoArchiveOverview.vue'

const props = defineProps<{ sync: ProjectTodosSync; openExternal?: (url: string) => Promise<void> }>()
const open = defineModel<boolean>('open', { required: true })
const scope = ref<TodoArchiveScope>('olderThanMonth')
const query = ref('')
const month = ref('')
const projectId = ref('')
const projectName = ref('')
const page = ref<TodoArchivePage>()
const stats = ref<TodoArchiveStats>()
const loading = ref(false)
const loadingStats = ref(false)
const archiving = ref(false)
const restoring = ref('')
const error = ref('')
const statsError = ref('')
const actionError = ref('')
const feedback = ref('')
const overview = ref(true)
const reader = ref(true)
const modal = ref(false)
const selected = ref(0)
const root = ref<HTMLElement>()
const scroll = ref<HTMLElement>()
const media = window.matchMedia('(min-width: 941px)')
const wide = ref(media.matches)
function resize() {
  wide.value = media.matches
  if (wide.value && modal.value) {
    reader.value = true
    modal.value = false
  }
}
media.addEventListener('change', resize)
let searchTimer: ReturnType<typeof setTimeout> | undefined
let feedbackTimer: ReturnType<typeof setTimeout> | undefined
let listRequest = 0
let statsRequest = 0
let lifetime = 0
const supported = computed(() => props.sync.supportsArchive.value !== false)
const split = computed(() => wide.value && reader.value)
const entry = computed(() => page.value?.items[selected.value])
const pageIndex = computed(() => page.value?.page ?? 0)
const offset = computed(() => pageIndex.value * (page.value?.pageSize ?? 0))
const position = computed(() => offset.value + selected.value + 1)
const hasFilter = computed(() => !!(query.value.trim() || month.value || projectId.value))
const scopeOptions = computed(() => [
  { value: 'olderThanWeek', label: t('todos.archiveOlderWeek') },
  { value: 'olderThanMonth', label: t('todos.archiveOlderMonth') },
  { value: 'all', label: t('todos.archiveAllCompleted') },
])
const totalPages = computed(() => page.value ? Math.ceil(page.value.total / page.value.pageSize) : 0)
const pageLinks = computed(() => {
  const current = pageIndex.value
  const last = totalPages.value - 1
  return [...new Set([0, current - 1, current, current + 1, last])].filter(index => index >= 0 && index <= last)
})
const archiveDisabled = computed(() => {
  const state = props.sync.state.value
  return archiving.value || !!restoring.value || props.sync.writing.value || !supported.value
    || (!props.sync.localArchive.value && (state.kind !== 'ready' || state.local !== undefined))
})

function color(id: string) {
  const index = stats.value?.projects.findIndex(item => item.id === id) ?? -1
  return index >= 0 ? 'var(--project-' + index + ')' : 'var(--zj-control-off)'
}

function focusRow() {
  const button = scroll.value?.querySelectorAll<HTMLButtonElement>('.archive-item-title')[selected.value]
  if (button) {
    button.focus({ preventScroll: true })
    button.scrollIntoView({ block: 'nearest' })
  } else root.value?.querySelector('input')?.focus()
}

async function loadPage(target = 0, index = 0, focus = false) {
  if (!open.value || !supported.value) return
  clearTimeout(searchTimer)
  const current = ++listRequest
  loading.value = true
  error.value = ''
  try {
    const result = await props.sync.listArchived({
      page: target, search: query.value.trim(), month: month.value || undefined, projectId: projectId.value || undefined,
    })
    if (current !== listRequest || !open.value) return
    page.value = result
    selected.value = Math.max(0, Math.min(index < 0 ? result.items.length - 1 : index, result.items.length - 1))
    if (scroll.value) scroll.value.scrollTop = 0
  } catch (cause) {
    if (current === listRequest && open.value) {
      page.value = undefined
      error.value = errorText(cause)
    }
  } finally {
    if (current === listRequest) {
      loading.value = false
      if (focus) await nextTick(() => { if (current === listRequest && open.value) focusRow() })
    }
  }
}

function errorText(cause: unknown) {
  return cause instanceof Error ? cause.message : t('todos.archiveLoadFailed')
}

async function loadStats() {
  const current = ++statsRequest
  loadingStats.value = true
  statsError.value = ''
  try {
    const result = await props.sync.archiveStats()
    if (current === statsRequest && open.value) stats.value = result
  } catch (cause) {
    if (current === statsRequest && open.value) statsError.value = errorText(cause)
  } finally {
    if (current === statsRequest) loadingStats.value = false
  }
}

async function refresh(afterRestore = false) {
  if (!supported.value) return
  await Promise.all([loadPage(pageIndex.value, afterRestore ? selected.value : 0, afterRestore), loadStats()])
}

function choose(index: number) {
  if (loading.value || restoring.value) return
  actionError.value = ''
  selected.value = index
  if (wide.value) reader.value = true
  else modal.value = true
}

function step(delta: number) {
  if (!page.value || loading.value || restoring.value || !split.value) return
  const index = selected.value + delta
  if (index >= 0 && index < page.value.items.length) {
    selected.value = index
    focusRow()
  } else if (pageIndex.value + delta >= 0 && pageIndex.value + delta < totalPages.value) {
    void loadPage(pageIndex.value + delta, delta < 0 ? -1 : 0, true)
  }
}

function onKey(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing || modal.value) return
  if (!(event.target instanceof HTMLElement) || event.target.closest('input, select, textarea, [contenteditable]')) return
  if (event.key === '/') {
    event.preventDefault()
    root.value?.querySelector('input')?.focus()
  } else if (split.value && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
    event.preventDefault()
    const button = event.target.closest('.archive-item-title')
    if (button && scroll.value) selected.value = Array.from(scroll.value.querySelectorAll('.archive-item-title')).indexOf(button)
    step(event.key === 'ArrowUp' ? -1 : 1)
  }
}

async function archiveCompleted() {
  if (archiveDisabled.value) return
  const current = lifetime
  archiving.value = true
  actionError.value = ''
  feedback.value = ''
  try {
    const result = await props.sync.archiveCompleted(scope.value)
    if (current !== lifetime) return
    if (result.error) actionError.value = result.error
    else {
      feedback.value = result.archived ? t('todos.archiveMoved', { count: result.archived }) : t('todos.archiveNothingToMove')
      if (result.archived) await refresh()
    }
  } finally { if (current === lifetime) archiving.value = false }
}

async function restore(id: string) {
  if (archiveDisabled.value || loading.value) return
  const current = lifetime
  restoring.value = id
  actionError.value = ''
  feedback.value = ''
  try {
    const failure = await props.sync.restoreArchived(id)
    if (current !== lifetime) return
    if (failure) actionError.value = failure
    else {
      modal.value = false
      feedback.value = t('todos.archiveRestored')
      await refresh(true)
    }
  } finally { if (current === lifetime) restoring.value = '' }
}

function clearFilters() {
  query.value = ''
  month.value = ''
  projectId.value = ''
}
function invalidate() {
  lifetime++
  listRequest++
  statsRequest++
  clearTimeout(searchTimer)
  clearTimeout(feedbackTimer)
}
function reset() {
  invalidate()
  clearFilters()
  modal.value = false
  overview.value = true
  reader.value = true
  page.value = undefined
  stats.value = undefined
  feedback.value = ''
  error.value = ''
  statsError.value = ''
  actionError.value = ''
  archiving.value = false
  restoring.value = ''
  loading.value = false
  loadingStats.value = false
  if (open.value) void refresh()
}

if (props.sync.workspace) watch(props.sync.workspace.current, () => {
  if (open.value) { invalidate(); modal.value = false; open.value = false }
}, { flush: 'sync' })
watch([open, props.sync.session, props.sync.supportsArchive], ([isOpen, session, available], [wasOpen, previousSession]) => {
  if (session !== previousSession && wasOpen) {
    invalidate()
    modal.value = false
    page.value = undefined
    stats.value = undefined
    open.value = false
    return
  }
  if (!isOpen) props.sync.onlineHistory.value = false
  if (isOpen !== wasOpen || session !== previousSession || available === false) reset()
  else if (isOpen) void refresh()
}, { flush: 'sync' })
watch(props.sync.onlineHistory, () => { if (open.value) reset() })
if (props.sync.workspace) watch(props.sync.workspace.changed, () => {
  if (open.value && !props.sync.onlineHistory.value && !archiving.value && !restoring.value) void refresh()
})
watch(projectId, id => { projectName.value = stats.value?.projects.find(item => item.id === id)?.title ?? '' })
watch(feedback, message => {
  clearTimeout(feedbackTimer)
  if (message) feedbackTimer = setTimeout(() => { feedback.value = '' }, 30000)
})
watch([query, month, projectId], () => {
  if (!open.value) return
  clearTimeout(searchTimer)
  listRequest++
  loading.value = true
  searchTimer = setTimeout(() => void loadPage(0), 300)
})
onUnmounted(() => {
  invalidate()
  media.removeEventListener('change', resize)
})
</script>

<template>
  <Dialog v-model:open="open" class="archive-dialog" chrome="floating-close" size="viewport"
    :close-label="t('common.closeDialog')" :title="t('todos.archiveTitle')" @keydown="onKey">
    <div ref="root" class="todo-archive">
      <section class="archive-overview" :aria-label="t('todos.archiveStats')">
        <header class="archive-actions">
          <h2><ZhijianIcons.ArchiveIcon />{{ t('todos.archiveTitle') }}</h2>
          <span class="auto-hint" :title="t('todos.archiveAutomaticHint')">{{ t('todos.archiveShortHint') }}</span>
          <div v-if="supported" class="archive-controls" :title="t('todos.archiveAllScope')">
            <SelectField v-model="scope" :label="t('todos.archiveRange')" :options="scopeOptions" :disabled="archiveDisabled" truncate />
            <Button variant="primary" :loading="archiving" :disabled="archiveDisabled" @click="archiveCompleted">
              <template #icon><ZhijianIcons.DownloadIcon class="zj-icon" /></template>
              {{ t('todos.archiveNow') }}
            </Button>
          </div>
        </header>
        <div v-if="sync.workspace?.historyIncomplete.value || sync.workspace?.current.value?.settings.recentOnly" class="history-source">
          <span>{{ t(sync.onlineHistory.value ? 'todos.readOnline' : 'todos.downloadedOnly') }}</span>
          <Button v-if="sync.canBrowseOnline.value" size="sm" variant="ghost" :disabled="archiving || !!restoring"
            @click="sync.onlineHistory.value = !sync.onlineHistory.value">{{ t(sync.onlineHistory.value ? 'todos.browseLocal' : 'todos.browseOnline') }}</Button>
        </div>
        <InlineNotice v-if="!supported" role="alert" tone="warning">{{ t('todos.archiveUpgrade') }}</InlineNotice>
        <InlineNotice v-else-if="statsError" role="alert" tone="warning">
          {{ statsError }}
          <template #actions><Button size="sm" @click="loadStats">{{ t('common.reload') }}</Button></template>
        </InlineNotice>
        <TodoArchiveOverview v-else-if="open" v-show="overview" v-model:month="month" v-model:project="projectId"
          :stats="stats" :loading="loadingStats" />
      </section>

      <InlineNotice v-if="actionError && !modal" role="alert" tone="warning">{{ actionError }}</InlineNotice>
      <p v-if="feedback" class="feedback" role="status">{{ feedback }}</p>
      <SurfacePanel v-if="supported" as="section" variant="quiet" class="archive-history" :aria-label="t('todos.archiveHistory')" :aria-busy="loading">
        <header class="history-heading">
          <h3><ZhijianIcons.ListIcon />{{ t('todos.archiveHistory') }}</h3>
          <span v-if="page" class="count" :aria-label="t('todos.archiveResultCount', { count: page.total })">{{ page.total }}</span>
          <div v-if="hasFilter" class="filters">
            <Button v-if="month" size="sm" @click="month = ''">{{ month }} <ZhijianIcons.CloseIcon /></Button>
            <Button v-if="projectId" size="sm" @click="projectId = ''"><span>{{ projectName }}</span><ZhijianIcons.CloseIcon /></Button>
            <IconButton :label="t('todos.archiveClearFilters')" :title="t('todos.archiveClearFilters')" size="sm" :icon="ZhijianIcons.CircleCloseIcon" @click="clearFilters" />
          </div>
          <SearchField v-model="query" class="archive-search-field" :label="t('todos.archiveSearch')" :placeholder="t('todos.archiveSearchPlaceholder')" :maxlength="100" />
          <Button v-if="wide" variant="outline" :aria-expanded="reader" @click="reader = !reader">
            <template #icon><ZhijianIcons.SidebarToggleIcon class="zj-icon" /></template>
            {{ t(reader ? 'todos.archiveHideDetail' : 'todos.archiveShowDetail') }}
          </Button>
          <IconButton v-if="!statsError" variant="outline" :icon="ZhijianIcons.ChevronDownIcon" :aria-expanded="overview"
            :label="t(overview ? 'todos.archiveHideStats' : 'todos.archiveShowStats')" :title="t(overview ? 'todos.archiveHideStats' : 'todos.archiveShowStats')"
            :class="{ collapse: overview }" @click="overview = !overview" />
        </header>
        <div class="history-content" :class="{ split }">
          <div class="records">
            <div ref="scroll" class="archive-scroll">
              <InlineNotice v-if="error" role="alert" tone="warning">
                {{ error }}
                <template #actions><Button size="sm" @click="loadPage(pageIndex)">{{ t('common.reload') }}</Button></template>
              </InlineNotice>
              <LoadingState v-else-if="loading && !page" :label="t('todos.archiveLoading')" />
              <EmptyState v-else-if="page && !page.items.length" :title="hasFilter ? t('todos.archiveNoMatches') : t('todos.archiveEmpty')" />
              <table v-else-if="page" class="archive-table" :aria-label="t('todos.archiveHistory')">
                <thead>
                  <tr>
                    <th scope="col">{{ t('todos.archiveTaskColumn') }}</th>
                    <th scope="col">{{ t('todos.archiveProjectColumn') }}</th>
                    <th scope="col">{{ t('todos.archiveCompletedColumn') }}</th>
                    <th v-if="!split && wide" scope="col">{{ t('todos.archiveStoredColumn') }}</th>
                    <th v-if="!split" scope="col">{{ t('todos.archiveOperationColumn') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(item, i) in page.items" :key="item.id" :class="{ current: split && selected === i }" @click="choose(i)">
                    <th scope="row">
                      <button class="archive-item-title" type="button" :aria-pressed="split ? selected === i : undefined" :title="item.title" :aria-disabled="loading">
                        <ZhijianIcons.CircleCheckIcon /><span>{{ item.title }}</span>
                      </button>
                    </th>
                    <td><span class="project" :title="item.projectTitle"><i :style="{ background: color(item.projectId) }" /><span>{{ item.projectTitle }}</span></span></td>
                    <td>{{ item.completedOn ? formatDateKey(item.completedOn) : t('todos.archiveCompletionDateUnknown') }}</td>
                    <td v-if="!split && wide">{{ formatDateTime(item.archivedAt) }}</td>
                    <td v-if="!split" @click.stop>
                      <Button variant="ghost" size="sm" :loading="restoring === item.id" :disabled="archiveDisabled || loading" @click="restore(item.id)">
                        {{ t('todos.archiveRestore') }}
                      </Button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <footer v-if="page && page.total" class="archive-pagination">
              <span>{{ t('todos.archivePageRange', { from: offset + 1, to: offset + page.items.length, total: page.total }) }}</span>
              <IconButton size="sm" :label="t('todos.archivePrevious')" :icon="ZhijianIcons.ChevronLeftIcon" :disabled="loading || !pageIndex" @click="loadPage(pageIndex - 1)" />
              <span class="page-index">{{ t('todos.archivePage', { current: pageIndex + 1, total: totalPages }) }}</span>
              <div class="page-links">
                <template v-for="(index, i) in pageLinks" :key="index">
                  <span v-if="i && index - pageLinks[i - 1]! > 1">…</span>
                  <Button size="sm" :variant="index === pageIndex ? 'primary' : 'ghost'" :aria-current="index === pageIndex ? 'page' : undefined"
                    :disabled="loading" @click="index !== pageIndex && loadPage(index)">{{ index + 1 }}</Button>
                </template>
              </div>
              <IconButton size="sm" :label="t('todos.archiveNext')" :icon="ZhijianIcons.ChevronRightIcon" :disabled="loading || pageIndex + 1 >= totalPages" @click="loadPage(pageIndex + 1)" />
            </footer>
          </div>

          <aside v-if="split && entry && page" :aria-label="t('todos.archiveDetail')">
            <TodoArchiveDetail :entry="entry" :read="sync.readArchived" :open-external="openExternal" />
            <footer>
              <IconButton size="sm" :label="t('todos.archivePreviousTask')" :icon="ZhijianIcons.ChevronLeftIcon" :disabled="loading || position <= 1" @click="step(-1)" />
              <span>{{ position }} / {{ page.total }}</span>
              <IconButton size="sm" :label="t('todos.archiveNextTask')" :icon="ZhijianIcons.ChevronRightIcon" :disabled="loading || position >= page.total" @click="step(1)" />
              <Button size="sm" variant="outline" :disabled="archiveDisabled || loading" :loading="restoring === entry.id" @click="restore(entry.id)">
                <template #icon><ZhijianIcons.HistoryIcon class="zj-icon" /></template>
                {{ t('todos.archiveRestore') }}
              </Button>
            </footer>
          </aside>
        </div>
      </SurfacePanel>
    </div>
  </Dialog>
  <Dialog v-model:open="modal" :title="t('todos.archiveDetail')" :close-label="t('common.closeDialog')">
    <InlineNotice v-if="actionError" role="alert" tone="warning">{{ actionError }}</InlineNotice>
    <TodoArchiveDetail v-if="modal && entry" :entry="entry" :read="sync.readArchived" :open-external="openExternal" />
    <template #footer>
      <Button v-if="entry" :disabled="archiveDisabled || loading" :loading="!!restoring" @click="restore(entry.id)">{{ t('todos.archiveRestore') }}</Button>
    </template>
  </Dialog>
</template>

<style scoped>
.archive-dialog.zj-dialog {
  max-inline-size: 78rem;
  border-radius: 20px;
  --_dialog-close-inset: 18px;
  --zj-dialog-surface: var(--zj-select-menu);
}
.archive-dialog :deep(.zj-dialog-frame) { max-block-size: min(56rem, 100dvh - 50px); }
.archive-dialog :deep(.zj-dialog-body) { padding: 0 clamp(12px, 1.5vw, 20px) 16px; }
.todo-archive {
  --gap: clamp(10px, 1.1vw, 15px);
  --archive-face: color-mix(in srgb, var(--zj-dialog-surface) 92%, var(--zj-ink));
  --zj-panel-quiet-background: var(--archive-face);
  --zj-panel-radius: 16px;
  /* Stable category order across the legend, detail and statistics. */
  --project-0: light-dark(#307757, #70d5b4);
  --project-1: #92b54c;
  --project-2: #79b7ad;
  --project-3: #e7a774;
  --project-4: #a49ccc;
  --project-5: #6a98bb;
  --project-6: #ca7685;
  --project-7: #ceae57;
  display: flex;
  flex-direction: column;
  gap: var(--gap);
  inline-size: 100%;
  min-inline-size: 0;
  font-variant-numeric: tabular-nums;
}
.archive-overview { flex: none; }
.history-source { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; font-size: var(--zj-text-control, 13px); color: var(--zj-ui-muted); }
.archive-actions, .archive-controls, .history-heading, h2, h3, .filters, footer, .page-links, .project, .archive-item-title {
  display: flex;
  align-items: center;
  gap: 9px;
}
.archive-actions { min-block-size: 68px; padding-inline-end: 48px; }
h2, h3 { margin: 0; font-weight: 400; white-space: nowrap; }
h2 { font-size: calc(var(--zj-text-heading, 18px) + 2px); }
h2 svg, h3 svg { box-sizing: content-box; border-radius: 9px; padding: 7px; }
h2 svg { background: var(--zj-button-primary-surface); color: var(--zj-button-primary-ink); --zj-icon-detail: currentColor; }
h3 { font-size: var(--zj-text-section, 15px); }
h3 svg { background: var(--zj-control-track); }
.archive-controls { margin-inline-start: auto; }
.archive-controls :deep(.zj-field) { inline-size: 13rem; }
.archive-controls:lang(en) :deep(.zj-field) { inline-size: 17rem; }
.archive-controls :deep(.zj-field-label) { position: absolute; clip-path: inset(50%); width: 1px; height: 1px; overflow: hidden; }
.archive-controls :deep(select) { font-size: var(--zj-text-control, 13px); }
.auto-hint, footer, .count, .feedback { font-size: var(--zj-text-caption, 12px); color: var(--zj-ui-muted); }
.feedback { margin: 0 5px; }
.archive-history {
  --zj-panel-padding: 0;
  flex: 1;
  min-block-size: 185px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.history-heading { padding: 11px 16px; flex-wrap: wrap; border-bottom: 1px solid var(--zj-border); }
.count { background: var(--zj-control-track); padding: 2px 9px; border-radius: 7px; }
.filters { gap: 4px; }
.filters span { max-inline-size: 8rem; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.archive-search-field { flex: 0 0 232px; margin-inline-start: auto; }
.collapse :deep(svg) { transform: rotate(180deg); }
.history-content, .records, aside { display: flex; flex: 1; min-block-size: 0; min-inline-size: 0; }
.records, aside { flex-direction: column; }
aside { flex: 0 0 max(35%, 308px); border-inline-start: 1px solid var(--zj-border); background: color-mix(in srgb, var(--project-0) 3%, transparent); }
aside .archive-detail { padding: 16px 20px; }
.archive-scroll { flex: 1; min-block-size: 0; overflow: auto; overscroll-behavior: contain; scroll-padding-top: 36px; }
.archive-table { width: 100%; table-layout: fixed; border-spacing: 0; font-size: var(--zj-text-control, 13px); }
th, td { padding: 0 8px; height: 47px; text-align: start; font-weight: 400; border-bottom: 1px solid var(--zj-border); overflow-wrap: anywhere; }
thead th { position: sticky; top: 0; z-index: 1; background: color-mix(in srgb, var(--zj-ink) 5%, var(--archive-face)); color: var(--zj-ui-muted); font-size: var(--zj-text-caption, 12px); height: 34px; }
th:first-child { padding-inline-start: 17px; }
th:nth-child(2) { width: 18%; }
th:nth-child(3) { width: 16%; }
th:nth-child(4) { width: 23%; }
th:nth-child(5) { width: 105px; }
.split th:nth-child(2) { width: 24%; }
.split th:nth-child(3) { width: 23%; }
.history-content:not(.split) tr > :last-child { text-align: center; }
tbody tr { cursor: pointer; }
tbody tr:hover { background: var(--zj-control-track); }
tr.current, tr.current:hover { background: color-mix(in srgb, var(--project-0) 12%, transparent); }
tr.current th { box-shadow: inset 3px 0 var(--zj-focus); }
.archive-item-title { width: 100%; min-height: 38px; font: inherit; font-size: var(--zj-text-body, 14px); color: inherit; background: transparent; border: 0; padding: 0; cursor: pointer; text-align: start; }
.archive-item-title svg { flex: none; color: var(--zj-focus); font-size: 17px; }
.archive-item-title span, .project span { white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.project i { flex: none; width: 8px; height: 8px; border-radius: 3px; }
footer { min-height: 48px; flex: none; padding: 6px 15px; gap: 5px; border-top: 1px solid var(--zj-border); }
footer > span:first-child { margin-inline-end: auto; }
aside footer > :last-child { margin-inline-start: auto; }
.page-links { gap: 3px; }
.page-index { display: none; }
@media (max-width: 1050px) {
  .page-links, .auto-hint { display: none; }
  .page-index { display: inline; }
  .archive-item-title { font-size: var(--zj-text-control, 13px); gap: 6px; }
  .archive-table { font-size: var(--zj-text-caption, 12px); }
  footer { padding-inline: 10px; }
}
@media (max-height: 780px) {
  .archive-actions { min-height: 58px; }
  .archive-dialog.zj-dialog { --_dialog-close-inset: 13px; }
  .history-heading { padding: 8px 12px; }
  th, td { height: 42px; }
  footer { min-height: 42px; }
  aside .archive-detail { padding: 12px 15px; }
}
@media (max-width: 940px) {
  .history-heading { gap: 5px; }
  .history-heading:has(.filters) h3 svg, .history-heading:has(.filters) .count { display: none; }
  .filters span { max-inline-size: 4rem; }
  th:nth-child(2) { width: 20%; }
  th:nth-child(3) { width: 21%; }
  th:nth-child(4) { width: 98px; }
  .archive-controls:lang(en) :deep(.zj-field) { inline-size: 12rem; }
  h2 { font-size: var(--zj-text-heading, 18px); }
}
@media (max-width: 665px) {
  .archive-actions { flex-wrap: wrap; padding-block: 10px; }
  .archive-controls { flex-wrap: wrap; }
  .archive-search-field { flex-basis: 175px; }
}
</style>
