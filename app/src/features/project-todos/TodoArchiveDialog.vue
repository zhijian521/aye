<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { formatDateKey, t } from '../../localization'
import { paginationLabels } from '../../localization/pagination'
import {
    Button,
    Dialog,
    EmptyState,
    IconButton,
    InlineNotice,
    LoadingState,
    Pagination,
    SearchField,
    SectionHeader,
    SelectField,
    SurfacePanel,
    ZhijianIcons,
} from '../../ui'
import type { ProjectTodosSync } from './project-todos-sync'
import type { TodoArchivePage, TodoArchiveStats, TodoArchiveScope } from '../../contracts/project-todos'
import TodoArchiveDetail from './TodoArchiveDetail.vue'
import TodoArchiveOverview from './TodoArchiveOverview.vue'

const props = defineProps<{ sync: ProjectTodosSync; openExternal?: (url: string) => Promise<void> }>()
const open = defineModel<boolean>('open', { required: true })
const scope = ref<TodoArchiveScope>('olderThanMonth')
const pendingScope = ref<TodoArchiveScope>(scope.value)
let pendingRevision: number | undefined
const query = ref('')
const month = ref('')
const projectId = ref('')
const projectName = ref('')
const page = ref<TodoArchivePage & { revision?: number }>()
const stats = ref<TodoArchiveStats>()
const loading = ref(false)
const loadingStats = ref(false)
const archiving = ref(false)
const restoring = ref('')
const error = ref('')
const statsError = ref('')
const actionError = ref('')
const feedback = ref('')
const confirming = ref(false)
const detailId = ref('')
const root = ref<HTMLElement>()
const scroll = ref<HTMLElement>()
const media = window.matchMedia('(min-width: 941px)')
const wide = ref(media.matches)
function resize() {
    wide.value = media.matches
}
media.addEventListener('change', resize)
let searchTimer: ReturnType<typeof setTimeout> | undefined
let feedbackTimer: ReturnType<typeof setTimeout> | undefined
let listRequest = 0
let statsRequest = 0
let lifetime = 0
const entry = computed(() => page.value?.items.find((item) => item.id === detailId.value))
const split = computed(() => wide.value && !!entry.value)
const pageIndex = computed(() => page.value?.page ?? 0)
const offset = computed(() => pageIndex.value * (page.value?.pageSize ?? 0))
const hasFilter = computed(() => !!(query.value.trim() || month.value || projectId.value))
const scopeOptions = computed(() => [
    { value: 'olderThanWeek', label: t('todos.archiveOlderWeek') },
    { value: 'olderThanMonth', label: t('todos.archiveOlderMonth') },
    { value: 'all', label: t('todos.archiveAllCompleted') },
])
const totalPages = computed(() => (page.value ? Math.ceil(page.value.total / page.value.pageSize) : 0))
const archiveDisabled = computed(() => {
    const state = props.sync.state.value
    return (
        archiving.value ||
        !!restoring.value ||
        props.sync.writing.value ||
        (props.sync.localArchive.value && page.value?.revision === undefined) ||
        (!props.sync.localArchive.value && (state.kind !== 'ready' || state.local !== undefined))
    )
})

function color(id: string) {
    const index = stats.value?.projects.findIndex((item) => item.id === id) ?? -1
    return index >= 0 ? 'var(--project-' + index + ')' : 'var(--zj-control-off)'
}

function focusRow(index: number) {
    const button = scroll.value?.querySelectorAll<HTMLButtonElement>('.archive-item-title')[index]
    if (button) {
        button.focus({ preventScroll: true })
        button.scrollIntoView({ block: 'nearest' })
    } else root.value?.querySelector('input')?.focus()
}

function closeDetail() {
    const index = page.value?.items.findIndex((item) => item.id === detailId.value) ?? -1
    detailId.value = ''
    if (index >= 0)
        void nextTick(() => {
            if (open.value) focusRow(index)
        })
}

type ListPosition = 'top' | 'keep' | number
async function loadPage(target = 0, position: ListPosition = 'top') {
    if (!open.value) return
    clearTimeout(searchTimer)
    const current = ++listRequest
    loading.value = position !== 'keep' || !page.value
    error.value = ''
    try {
        const result = await props.sync.listArchived({
            page: target,
            search: query.value.trim(),
            month: month.value || undefined,
            projectId: projectId.value || undefined,
        })
        if (current !== listRequest || !open.value) return
        page.value = result
        if (typeof position !== 'number') {
            if (!entry.value) detailId.value = ''
            if (position === 'top' && scroll.value) scroll.value.scrollTop = 0
        } else {
            const last = result.items.length - 1
            const index = position < 0 ? last : Math.min(position, last)
            if (detailId.value) detailId.value = result.items[index]?.id ?? ''
            await nextTick()
            if (current === listRequest && open.value && !confirming.value) focusRow(index)
        }
    } catch (cause) {
        if (current === listRequest && open.value) {
            detailId.value = ''
            page.value = undefined
            error.value = errorText(cause)
        }
    } finally {
        if (current === listRequest) loading.value = false
    }
}

function errorText(cause: unknown) {
    return cause instanceof Error ? cause.message : t('todos.archiveLoadFailed')
}

async function loadStats() {
    const current = ++statsRequest
    loadingStats.value = !stats.value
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

async function refresh(position: ListPosition = 'top') {
    await Promise.all([loadPage(pageIndex.value, position), loadStats()])
}

function changePage(number: number) {
    detailId.value = ''
    void loadPage(number - 1)
}

function choose(index: number) {
    const item = page.value?.items[index]
    if (!item || loading.value || restoring.value) return
    actionError.value = ''
    focusRow(index)
    detailId.value = detailId.value === item.id ? '' : item.id
}

function onKey(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return
    if (!(event.target instanceof HTMLElement) || event.target.closest('input, select, textarea, [contenteditable]'))
        return
    if (event.key === 'Escape' && split.value) {
        event.preventDefault()
        closeDetail()
        return
    }
    if (event.key === '/') {
        event.preventDefault()
        root.value?.querySelector('input')?.focus()
        return
    }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    const button = event.target.closest('.archive-item-title')
    if (!button || !scroll.value || !page.value || loading.value || restoring.value) return
    event.preventDefault()
    const delta = event.key === 'ArrowUp' ? -1 : 1
    const index = Array.from(scroll.value.querySelectorAll('.archive-item-title')).indexOf(button) + delta
    const item = page.value.items[index]
    if (item) {
        if (split.value) detailId.value = item.id
        focusRow(index)
    } else if (pageIndex.value + delta >= 0 && pageIndex.value + delta < totalPages.value) {
        void loadPage(pageIndex.value + delta, delta < 0 ? -1 : 0)
    }
}

function openConfirmation() {
    pendingScope.value = scope.value
    pendingRevision = page.value?.revision
    confirming.value = true
}

async function archiveCompleted() {
    if (archiveDisabled.value) return
    const current = lifetime
    scope.value = pendingScope.value
    confirming.value = false
    archiving.value = true
    actionError.value = ''
    feedback.value = ''
    try {
        const result = await props.sync.archiveCompleted(scope.value, pendingRevision)
        if (current !== lifetime) return
        if (result.error) {
            actionError.value = result.error
            if (props.sync.localArchive.value) await refresh('keep')
        } else {
            feedback.value = result.archived
                ? t('todos.archiveMoved', { count: result.archived })
                : t('todos.archiveNothingToMove')
            if (result.archived) await refresh()
        }
    } finally {
        if (current === lifetime) archiving.value = false
    }
}

async function restore(id: string) {
    if (archiveDisabled.value || loading.value) return
    const current = lifetime
    restoring.value = id
    actionError.value = ''
    feedback.value = ''
    try {
        const failure = await props.sync.restoreArchived(id, page.value?.revision)
        if (current !== lifetime) return
        const index = Math.max(0, page.value?.items.findIndex((item) => item.id === id) ?? 0)
        if (failure) {
            actionError.value = failure
            if (props.sync.localArchive.value) {
                await refresh('keep')
                if (current === lifetime && !entry.value) focusRow(index)
            }
        } else {
            detailId.value = ''
            feedback.value = t('todos.archiveRestored')
            await refresh(index)
        }
    } finally {
        if (current === lifetime) restoring.value = ''
    }
}

function clearFilters() {
    query.value = ''
    month.value = ''
    projectId.value = ''
}
function invalidate() {
    confirming.value = false
    detailId.value = ''
    lifetime++
    listRequest++
    statsRequest++
    clearTimeout(searchTimer)
    clearTimeout(feedbackTimer)
}
function reset() {
    invalidate()
    clearFilters()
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

if (props.sync.workspace)
    watch(
        props.sync.workspace.current,
        () => {
            if (open.value) {
                invalidate()
                open.value = false
            }
        },
        { flush: 'sync' },
    )
watch(
    [open, props.sync.session],
    ([isOpen, session], [wasOpen, previousSession]) => {
        if (session !== previousSession && wasOpen) {
            invalidate()
            page.value = undefined
            stats.value = undefined
            open.value = false
            return
        }
        if (!isOpen) props.sync.onlineHistory.value = false
        reset()
    },
    { flush: 'sync' },
)
watch(props.sync.onlineHistory, () => {
    if (open.value) reset()
})
if (props.sync.workspace)
    watch(props.sync.workspace.changed, (_, __, cleanup) => {
        if (!open.value || props.sync.onlineHistory.value || archiving.value || restoring.value) return
        // 等当前搜索或翻页结束，避免后台更新取消用户的定位和筛选。
        if (!loading.value) return void refresh('keep')
        const current = lifetime
        cleanup(
            watch(
                loading,
                () => {
                    if (current === lifetime && open.value) void refresh('keep')
                },
                { once: true },
            ),
        )
    })
watch(projectId, (id) => {
    projectName.value = stats.value?.projects.find((item) => item.id === id)?.title ?? ''
})
watch(feedback, (message) => {
    clearTimeout(feedbackTimer)
    if (message)
        feedbackTimer = setTimeout(() => {
            feedback.value = ''
        }, 30000)
})
watch([query, month, projectId], () => {
    if (!open.value) return
    detailId.value = ''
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
    <Dialog
        v-model:open="open"
        class="archive-dialog"
        chrome="floating-close"
        size="viewport"
        :close-label="t('common.closeDialog')"
        :title="t('todos.archiveTitle')"
        @keydown="onKey"
    >
        <div ref="root" class="todo-archive">
            <section class="archive-overview" :aria-label="t('todos.archiveStats')">
                <header class="archive-actions">
                    <h2><ZhijianIcons.ArchiveIcon />{{ t('todos.archiveTitle') }}</h2>
                    <div class="archive-controls" :title="t('todos.archiveAllScope')">
                        <SelectField
                            v-if="wide"
                            v-model="scope"
                            :label="t('todos.archiveRange')"
                            :options="scopeOptions"
                            :disabled="archiveDisabled"
                            truncate
                        />
                        <Button
                            variant="primary"
                            :loading="archiving"
                            :disabled="archiveDisabled"
                            @click="openConfirmation"
                        >
                            {{ t(wide ? 'todos.archiveNow' : 'todos.archiveAction') }}
                        </Button>
                    </div>
                </header>
                <div
                    v-if="sync.workspace?.historyIncomplete.value || sync.workspace?.current.value?.settings.recentOnly"
                    class="history-source"
                >
                    <span>{{ t(sync.onlineHistory.value ? 'todos.readOnline' : 'todos.downloadedOnly') }}</span>
                    <Button
                        v-if="sync.canBrowseOnline.value"
                        size="sm"
                        variant="ghost"
                        :disabled="archiving || !!restoring"
                        @click="sync.onlineHistory.value = !sync.onlineHistory.value"
                        >{{ t(sync.onlineHistory.value ? 'todos.browseLocal' : 'todos.browseOnline') }}</Button
                    >
                </div>
                <InlineNotice v-if="statsError" role="alert" tone="warning">
                    {{ statsError }}
                    <template #actions
                        ><Button size="sm" @click="loadStats">{{ t('common.reload') }}</Button></template
                    >
                </InlineNotice>
                <TodoArchiveOverview
                    v-else-if="open"
                    v-model:month="month"
                    v-model:project="projectId"
                    :stats="stats"
                    :loading="loadingStats"
                />
            </section>

            <InlineNotice v-if="actionError && (wide || !entry)" role="alert" tone="warning">{{
                actionError
            }}</InlineNotice>
            <p v-if="feedback" class="feedback" role="status">{{ feedback }}</p>
            <div class="history-content" :class="{ split }">
                <SurfacePanel
                    as="section"
                    class="archive-history"
                    :aria-label="t('todos.archiveHistory')"
                    :aria-busy="loading"
                >
                    <SectionHeader class="history-heading" as="h3" :title="t('todos.archiveHistory')">
                        <template v-if="month || projectId" #badge>
                            <span v-if="month">{{ month }}</span>
                            <span v-if="projectId" class="filter-project" :title="projectName">{{ projectName }}</span>
                        </template>
                        <template #actions>
                            <SearchField
                                v-model="query"
                                class="archive-search-field"
                                :label="t('todos.archiveSearch')"
                                :placeholder="t('todos.archiveSearchPlaceholder')"
                                :maxlength="100"
                            />
                            <Button v-if="hasFilter" size="sm" variant="ghost" @click="clearFilters">{{
                                t('todos.archiveClearFilters')
                            }}</Button>
                        </template>
                    </SectionHeader>
                    <div ref="scroll" class="archive-scroll">
                        <InlineNotice v-if="error" role="alert" tone="warning">
                            {{ error }}
                            <template #actions
                                ><Button size="sm" @click="loadPage(pageIndex)">{{
                                    t('common.reload')
                                }}</Button></template
                            >
                        </InlineNotice>
                        <LoadingState v-else-if="loading && !page" :label="t('todos.archiveLoading')" />
                        <EmptyState
                            v-else-if="page && !page.items.length"
                            :title="hasFilter ? t('todos.archiveNoMatches') : t('todos.archiveEmpty')"
                        />
                        <table v-else-if="page" class="archive-table" :aria-label="t('todos.archiveHistory')">
                            <thead>
                                <tr>
                                    <th scope="col">{{ t('todos.archiveTaskColumn') }}</th>
                                    <th scope="col">{{ t('todos.archiveProjectColumn') }}</th>
                                    <th scope="col">{{ t('todos.archiveCompletedColumn') }}</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr
                                    v-for="(item, i) in page.items"
                                    :key="item.id"
                                    :class="{ current: entry?.id === item.id }"
                                    @click="choose(i)"
                                >
                                    <th scope="row">
                                        <button
                                            class="archive-item-title"
                                            type="button"
                                            :aria-expanded="entry?.id === item.id"
                                            :title="item.title"
                                            :aria-disabled="loading"
                                        >
                                            <span>{{ item.title }}</span>
                                        </button>
                                    </th>
                                    <td>
                                        <span class="project" :title="item.projectTitle"
                                            ><i :style="{ background: color(item.projectId) }" /><span>{{
                                                item.projectTitle
                                            }}</span></span
                                        >
                                    </td>
                                    <td>
                                        <span class="completed"
                                            >{{
                                                item.completedOn
                                                    ? formatDateKey(item.completedOn)
                                                    : t('todos.archiveCompletionDateUnknown')
                                            }}
                                            <ZhijianIcons.ChevronRightIcon class="zj-icon" aria-hidden="true" />
                                        </span>
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                    <footer v-if="page && page.total" class="archive-pagination">
                        <span>{{
                            t(hasFilter || !stats ? 'todos.archivePageRange' : 'todos.archiveRangeOnly', {
                                from: offset + 1,
                                to: offset + page.items.length,
                                total: page.total,
                            })
                        }}</span>
                        <Pagination
                            v-if="totalPages > 1"
                            :model-value="pageIndex + 1"
                            :page-count="totalPages"
                            :disabled="loading || !!restoring"
                            :label="t('todos.archiveHistory')"
                            v-bind="paginationLabels"
                            size="sm"
                            @update:model-value="changePage"
                        />
                    </footer>
                </SurfacePanel>

                <SurfacePanel
                    v-if="split && entry"
                    class="reader"
                    role="complementary"
                    :aria-label="t('todos.archiveDetail')"
                >
                    <TodoArchiveDetail
                        :entry="entry"
                        :read="sync.readArchived"
                        :open-external="openExternal"
                        :color="color(entry.projectId)"
                    >
                        <IconButton
                            size="sm"
                            :label="t('todos.archiveHideDetail')"
                            :icon="ZhijianIcons.CloseIcon"
                            @click="closeDetail"
                        />
                    </TodoArchiveDetail>
                    <footer>
                        <span>{{ t('todos.archiveRestoreHint') }}</span>
                        <Button
                            size="sm"
                            variant="outline"
                            :disabled="archiveDisabled || loading"
                            :loading="restoring === entry.id"
                            @click="restore(entry.id)"
                        >
                            <template #icon><ZhijianIcons.HistoryIcon class="zj-icon" /></template>
                            {{ t('todos.archiveRestore') }}
                        </Button>
                    </footer>
                </SurfacePanel>
            </div>
        </div>
    </Dialog>
    <Dialog
        v-model:open="confirming"
        size="sm"
        :title="t('todos.archiveAction')"
        :close-label="t('common.closeDialog')"
    >
        <SelectField
            v-model="pendingScope"
            :label="t('todos.archiveRange')"
            :options="scopeOptions"
            :description="t('todos.archiveAllScope')"
        />
        <p class="auto-hint">{{ t('todos.archiveShortHint') }}</p>
        <template #footer>
            <div class="dialog-actions">
                <Button @click="confirming = false">{{ t('common.cancel') }}</Button>
                <Button variant="primary" :disabled="archiveDisabled" @click="archiveCompleted">{{
                    t('todos.archiveConfirm')
                }}</Button>
            </div>
        </template>
    </Dialog>
    <Dialog
        class="archive-detail-dialog"
        :open="!wide && !!entry && !confirming"
        :title="t('todos.archiveDetail')"
        :close-label="t('common.closeDialog')"
        @update:open="closeDetail"
    >
        <InlineNotice v-if="actionError" role="alert" tone="warning">{{ actionError }}</InlineNotice>
        <TodoArchiveDetail
            v-if="!wide && entry"
            :entry="entry"
            :read="sync.readArchived"
            :open-external="openExternal"
            :color="color(entry.projectId)"
        />
        <template #footer>
            <div v-if="entry" class="dialog-actions">
                <span>{{ t('todos.archiveRestoreHint') }}</span>
                <Button :disabled="archiveDisabled || loading" :loading="!!restoring" @click="restore(entry.id)">{{
                    t('todos.archiveRestore')
                }}</Button>
            </div>
        </template>
    </Dialog>
</template>

<style scoped>
.archive-dialog.zj-dialog {
    max-inline-size: 78rem;
    --_dialog-close-inset: 18px;
    --zj-dialog-surface: var(--zj-main-surface);
}
.archive-dialog.zj-dialog.is-floating-close :deep(.zj-dialog-frame) {
    max-block-size: min(56rem, 100dvh - 50px);
}
.archive-dialog.zj-dialog.is-floating-close :deep(.zj-dialog-body) {
    padding: 0 clamp(12px, 1.5vw, 20px) 16px;
}
.archive-dialog,
.archive-detail-dialog {
    --project-0: var(--zj-focus);
    --project-1: #92b54c;
    --project-2: #79b7ad;
    --project-3: #e7a774;
    --project-4: #a49ccc;
    --project-5: #6a98bb;
    --project-6: #ca7685;
    --project-7: #ceae57;
}
.todo-archive {
    --gap: clamp(10px, 1.1vw, 15px);
    display: flex;
    flex-direction: column;
    gap: var(--gap);
    inline-size: 100%;
    min-inline-size: 0;
    font-variant-numeric: tabular-nums;
}
.archive-overview {
    flex: none;
}
.history-source {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    font-size: var(--zj-text-control, 13px);
    color: var(--zj-ui-muted);
}
.archive-actions,
.archive-controls,
h2,
footer,
.project,
.completed {
    display: flex;
    align-items: center;
    gap: 9px;
}
.archive-actions {
    min-block-size: 68px;
    padding-inline-end: 48px;
}
h2 {
    margin: 0;
    font-size: var(--zj-text-heading);
    white-space: nowrap;
}
h2 svg {
    width: 23px;
    height: 23px;
    color: var(--zj-focus);
}
.archive-controls {
    margin-inline-start: auto;
}
.archive-controls :deep(.zj-field) {
    inline-size: 13rem;
}
.archive-controls:lang(en) :deep(.zj-field) {
    inline-size: 17rem;
}
.archive-controls :deep(.zj-field-label) {
    position: absolute;
    clip-path: inset(50%);
    width: 1px;
    height: 1px;
    overflow: hidden;
}
.auto-hint,
footer,
.feedback {
    font-size: var(--zj-text-caption);
    color: var(--zj-ui-muted);
}
.auto-hint {
    margin: 12px 0 0;
}
.dialog-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    justify-content: end;
}
.dialog-actions span {
    margin-inline-end: auto;
    font-size: var(--zj-text-caption);
    color: var(--zj-ui-muted);
}
.feedback {
    margin: 0 5px;
}
.history-content {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    min-block-size: 205px;
    flex: 1;
    gap: var(--gap);
}
.history-content.split {
    grid-template-columns: minmax(0, 1fr) clamp(310px, 33%, 380px);
}
.archive-history,
.reader {
    --zj-panel-padding: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
}
.history-heading {
    --zj-section-heading-size: var(--zj-text-section);
    font-size: var(--zj-text-caption);
    padding: 12px 16px;
    border-bottom: 1px solid var(--zj-border);
}
.filter-project {
    max-inline-size: 8rem;
    white-space: nowrap;
    text-overflow: ellipsis;
    overflow: hidden;
}
.archive-search-field {
    width: 232px;
    max-width: 100%;
}
.reader .archive-detail {
    padding: 14px 18px;
}
.split th:nth-child(3) {
    width: 146px;
}
.archive-scroll {
    flex: 1;
    min-block-size: 0;
    overflow: auto;
    overscroll-behavior: contain;
    scroll-padding-top: 36px;
}
.archive-table {
    width: 100%;
    table-layout: fixed;
    border-spacing: 0;
    font-size: var(--zj-text-control);
}
th,
td {
    padding: 0 8px;
    height: 45px;
    text-align: start;
    border-bottom: 1px solid var(--zj-border);
    overflow-wrap: anywhere;
}
thead th {
    position: sticky;
    top: 0;
    z-index: 1;
    background: color-mix(in srgb, var(--zj-ink) 5%, var(--zj-surface));
    color: var(--zj-ui-muted);
    font-size: var(--zj-text-caption);
    height: 34px;
}
th:first-child {
    padding-inline-start: 17px;
}
th:nth-child(2) {
    width: 22%;
}
th:nth-child(3) {
    width: 20%;
}
td:last-child {
    padding-inline-end: 17px;
}
tbody tr {
    cursor: pointer;
}
tbody tr:hover {
    background: var(--zj-row-hover);
}
tr.current,
tr.current:hover {
    background: color-mix(in srgb, var(--zj-focus) 11%, transparent);
}
tr.current th {
    box-shadow: inset 3px 0 var(--zj-focus);
}
.archive-item-title {
    display: block;
    width: 100%;
    min-height: 36px;
    font-size: var(--zj-text-body);
    color: inherit;
    background: transparent;
    border: 0;
    padding: 0;
    text-align: start;
}
.archive-item-title span,
.project span {
    display: block;
    white-space: nowrap;
    text-overflow: ellipsis;
    overflow: hidden;
}
.project,
.completed {
    color: var(--zj-ui-muted);
}
.completed {
    justify-content: space-between;
}
.completed svg {
    flex: none;
    inline-size: 15px;
}
.project i {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 3px;
}
footer {
    min-height: 48px;
    flex: none;
    justify-content: space-between;
    padding: 6px 15px;
    border-top: 1px solid var(--zj-border);
}
.archive-pagination nav {
    flex: 1;
    --zj-pagination-align: end;
}
.reader footer {
    flex-wrap: wrap;
}
.reader footer button {
    margin-inline-start: auto;
}
@media (max-width: 1050px) {
    .archive-item-title {
        font-size: var(--zj-text-control);
    }
    .archive-table {
        font-size: var(--zj-text-caption);
    }
    footer {
        padding-inline: 10px;
    }
}
@media (max-height: 780px) {
    .archive-actions {
        min-height: 58px;
    }
    .archive-dialog.zj-dialog {
        --_dialog-close-inset: 13px;
    }
    .history-heading {
        padding: 8px 12px;
    }
    th,
    td {
        height: 41px;
    }
    footer {
        min-height: 42px;
    }
    .reader .archive-detail {
        padding: 10px 15px;
    }
}
@media (max-width: 940px) {
    th:nth-child(3) {
        width: 138px;
    }
    .history-heading {
        gap: 5px;
    }
    .filter-project {
        max-inline-size: 6rem;
    }
}
@media (max-width: 665px) {
    .archive-actions {
        flex-wrap: wrap;
        padding-block: 10px;
    }
    .archive-search-field {
        width: 175px;
    }
    .archive-pagination {
        flex-wrap: wrap;
    }
    .archive-pagination nav {
        flex-basis: 100%;
    }
}
</style>
