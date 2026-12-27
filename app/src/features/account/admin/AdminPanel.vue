<script setup lang="ts">
import { activeLocale, t } from '../../../localization'
import { paginationLabels } from '../../../localization/pagination'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import {
    Button,
    Checkbox,
    DateTimeField,
    Dialog,
    EmptyState,
    InlineNotice,
    LoadingState,
    PageHeading,
    Pagination,
    SearchField,
    SegmentedControl,
    SelectField,
    SurfacePanel,
    TextField,
} from '../../../ui'
import { errorMessage } from '../account'
import { datePickerLabels } from '../../../localization/date-picker'
import AdminRecords from './AdminRecords.vue'
import {
    inviteStates,
    logActions,
    type AdminApi,
    type AdminCollection,
    type AdminRecord,
    type Destination,
    type Filters,
    type Permission,
    type UserChange,
} from './admin-api'

const props = defineProps<{
    admin: AdminApi
    view: AdminCollection
    title: string
    description: string
    initial?: Destination
}>()
const emit = defineEmits<{ open: [destination: Destination] }>()
const invitePage = props.view === 'invites'
const collection = ref<AdminCollection>(invitePage && props.initial?.view === 'batches' ? 'batches' : props.view)
const listTitle = computed(() => (collection.value === 'batches' ? t('admin.batches') : props.title))
const searchForm = useTemplateRef<HTMLFormElement>('searchForm')
const inviteResult = useTemplateRef<HTMLElement>('inviteResult')
const logOptions = computed(() => [
    { value: '', label: t('admin.allEvents') },
    ...Object.entries(logActions).map(([value, label]) => ({ value, label: t(label) })),
])
const statusOptions = computed(() => [
    { value: '', label: t('admin.allStatus') },
    ...(props.view === 'users'
        ? [
              { value: 'enabled', label: t('admin.enabled') },
              { value: 'disabled', label: t('admin.disabledStatus') },
              { value: 'today', label: t('admin.today') },
          ]
        : [
              ...Object.entries(inviteStates).map(([value, label]) => ({ value, label: t(label) })),
              { value: 'expiring', label: t('admin.expiry') },
          ]),
])
const searchPlaceholderKeys = {
    sessions: 'admin.findWorkspaces',
    batches: 'admin.findInvites',
    users: 'admin.findUsers',
    invites: 'admin.findInvites',
    workspaces: 'admin.findWorkspaces',
    audit: 'admin.findAudit',
} as const
const searchPlaceholder = computed(() => t(searchPlaceholderKeys[collection.value]))
const query = ref(props.initial?.search ?? '')
const search = ref(query.value)
const status = ref(props.initial?.filters?.status ?? '')
const batchFilter = ref(props.initial?.filters?.batch ?? '')
const exact = ref(props.initial?.filters?.match === 'exact')
const from = ref('')
const to = ref('')
const expanded = ref(!!batchFilter.value)
const invalidDates = computed(() => !!from.value && !!to.value && from.value > to.value)
const appliedFilters = ref<Filters>(props.initial?.filters ?? {})
const permissions = ref<Permission[]>([])
const total = ref<number>()
const pageCount = ref<number>()
let generateOnLoad = props.initial?.generate
const logType = ref('')
const appliedLogType = ref('')
const page = ref(1)
const refresh = ref(0)
const rows = ref<AdminRecord[]>([])
const more = ref(false)
const loading = ref(false)
const saving = ref(false)
const listError = ref('')
const actionError = ref('')
const codes = ref<string[]>([])
const count = ref(1)
const days = ref(7)
const copied = ref(false)
async function copyCodes() {
    actionError.value = ''
    const source = codes.value
    try {
        await navigator.clipboard.writeText(source.join('\n'))
        if (source === codes.value) copied.value = true
    } catch {
        if (source === codes.value) actionError.value = t('admin.copyFailed')
    }
}
const batch = ref('')
const target = ref<AdminRecord>()
const action = ref<UserChange['action'] | 'revoke-session' | 'revoke-invite'>('edit')
const nickname = ref('')
const note = ref('')
const confirming = ref(false)
const creating = ref(false)
const actionKeys = {
    edit: 'admin.userEdit',
    enable: 'admin.userEnable',
    disable: 'admin.userDisable',
    revoke: 'admin.revokeAll',
    'revoke-invite': 'admin.inviteRevoke',
    'revoke-session': 'admin.singleRevoke',
} as const
const actionTitle = computed(() => t(actionKeys[action.value]))

// Keep each invite view's draft, applied filters and page while switching in place.
function currentList() {
    return {
        query: query.value,
        search: search.value,
        page: page.value,
        status: status.value,
        batch: batchFilter.value,
        expanded: expanded.value,
        filters: appliedFilters.value,
    }
}
const savedLists = new Map<AdminCollection, ReturnType<typeof currentList>>()
function switchInvites(next: string, batch?: string) {
    if (!invitePage || saving.value || (next !== 'batches' && next !== 'invites') || next === collection.value) return
    savedLists.set(collection.value, currentList())
    const saved = batch === undefined ? savedLists.get(next) : undefined
    collection.value = next
    query.value = saved?.query ?? ''
    search.value = saved?.search ?? ''
    page.value = saved?.page ?? 1
    status.value = saved?.status ?? ''
    batchFilter.value = batch ?? saved?.batch ?? ''
    expanded.value = saved?.expanded ?? !!batch
    appliedFilters.value = saved?.filters ?? (batch ? { batch } : {})
    rows.value = []
    total.value = pageCount.value = undefined
    more.value = false
    if (batch) void nextTick(() => searchForm.value?.querySelector('input')?.focus({ preventScroll: true }))
}
function openRecord(destination: Destination) {
    if (destination.view === 'invites') switchInvites('invites', destination.filters?.batch)
    else emit('open', destination)
}

watch(
    [collection, page, search, appliedLogType, refresh],
    async (_, __, onCleanup) => {
        let current = true
        onCleanup(() => {
            current = false
        })
        loading.value = true
        listError.value = ''
        try {
            const result = await props.admin.list(
                collection.value,
                page.value,
                search.value,
                appliedLogType.value || undefined,
                appliedFilters.value,
            )
            if (!current) return
            total.value = result.total
            pageCount.value =
                result.pageSize && result.total !== undefined
                    ? Math.max(1, Math.ceil(result.total / result.pageSize))
                    : undefined
            if (pageCount.value && page.value > pageCount.value) {
                page.value = pageCount.value
                return
            }
            rows.value = result.items
            more.value = result.more
            permissions.value = result.permissions ?? ['users', 'sessions', 'invites']
            if (generateOnLoad && permissions.value.includes('invites')) {
                generateOnLoad = false
                await nextTick()
                if (current) startInvite()
            }
        } catch (cause) {
            if (current) listError.value = errorMessage(cause)
        } finally {
            if (current) loading.value = false
        }
    },
    { immediate: true },
)

function find() {
    if (saving.value) return
    if (invalidDates.value) {
        expanded.value = true
        return
    }
    appliedFilters.value = {
        match: exact.value ? 'exact' : undefined,
        status: status.value,
        from: from.value,
        to: to.value,
        batch: batchFilter.value.trim(),
    }
    page.value = 1
    search.value = query.value.trim()
    appliedLogType.value = logType.value
    refresh.value++
}

function resetSearch() {
    if (saving.value) return
    query.value = ''
    logType.value = status.value = batchFilter.value = from.value = to.value = ''
    expanded.value = exact.value = false
    find()
}

function begin(row: AdminRecord, operation: typeof action.value) {
    action.value = operation
    target.value = row
    nickname.value = String(row.nickname ?? '')
    note.value = String(row.note ?? '')
    actionError.value = ''
    confirming.value = true
}

function startInvite() {
    batch.value = actionError.value = ''
    count.value = 1
    days.value = 7
    copied.value = false
    creating.value = true
}

function finishInvite() {
    creating.value = false
    codes.value = []
}

async function generateInvite() {
    if (
        saving.value ||
        codes.value.length ||
        !Number.isInteger(count.value) ||
        count.value < 1 ||
        count.value > 50 ||
        !Number.isInteger(days.value) ||
        days.value < 1 ||
        days.value > 90
    )
        return
    saving.value = true
    actionError.value = ''
    try {
        codes.value = (await props.admin.createInvite(batch.value.trim(), count.value, days.value)).codes
        refresh.value++
        await nextTick()
        inviteResult.value?.focus()
    } catch (cause) {
        actionError.value = errorMessage(cause)
    } finally {
        saving.value = false
    }
}

async function saveChange() {
    if (saving.value || !target.value) return
    saving.value = true
    actionError.value = ''
    try {
        const id = String(target.value.id)
        if (action.value === 'revoke-invite') await props.admin.revokeInvite(id)
        else if (action.value === 'revoke-session') await props.admin.revokeSession(id, String(target.value.user_id))
        else if (action.value === 'edit')
            await props.admin.updateUser({ id, action: 'edit', nickname: nickname.value, note: note.value })
        else await props.admin.updateUser({ id, action: action.value })
        confirming.value = false
        refresh.value++
        await nextTick()
        // 刷新后原记录可能离开当前列表。
        searchForm.value?.querySelector('input')?.focus({ preventScroll: true })
    } catch (cause) {
        actionError.value = errorMessage(cause)
    } finally {
        saving.value = false
    }
}
</script>

<template>
    <div class="admin-page">
        <PageHeading class="admin-heading" :title="title" :description="description">
            <template v-if="invitePage" #actions>
                <SegmentedControl
                    :model-value="collection"
                    :label="t('admin.inviteView')"
                    :disabled="saving"
                    :options="[
                        { value: 'invites', label: t('admin.codes') },
                        { value: 'batches', label: t('admin.batchSummary') },
                    ]"
                    @update:model-value="switchInvites"
                />
                <Button v-if="permissions.includes('invites')" variant="primary" @click="startInvite">{{
                    t('admin.generate')
                }}</Button>
            </template>
        </PageHeading>
        <SurfacePanel variant="quiet" class="admin-body">
            <form
                ref="searchForm"
                class="admin-tools"
                role="search"
                :aria-label="t('admin.filter', { title: listTitle })"
                @submit.prevent="find"
                @reset.prevent="resetSearch"
            >
                <SearchField
                    v-model="query"
                    class="admin-search"
                    :label="searchPlaceholder"
                    :placeholder="searchPlaceholder"
                    :maxlength="80"
                />
                <Checkbox v-if="view === 'sessions'" v-model="exact" :label="t('admin.exact')" />
                <SelectField
                    v-if="view === 'audit'"
                    v-model="logType"
                    class="log-type"
                    :label="t('admin.logType')"
                    :options="logOptions"
                />
                <SelectField
                    v-if="view === 'users' || collection === 'invites'"
                    v-model="status"
                    class="log-type"
                    :label="t('admin.status')"
                    :options="statusOptions"
                />
                <div class="actions filter-actions">
                    <Button type="submit" variant="primary" :disabled="saving">{{ t('common.search') }}</Button>
                    <Button type="reset" :disabled="saving">{{ t('common.reset') }}</Button>
                    <Button
                        v-if="view === 'users' || view === 'audit' || collection === 'invites'"
                        class="filter-toggle"
                        variant="ghost"
                        :aria-expanded="expanded"
                        @click="expanded = !expanded"
                    >
                        {{ t('admin.filters') }}<span v-if="batchFilter || from || to" class="filter-indicator">•</span>
                    </Button>
                </div>
                <div v-if="expanded" class="more-filters">
                    <TextField
                        v-if="view !== 'audit'"
                        v-model="batchFilter"
                        :label="t('admin.batchExact')"
                        maxlength="80"
                    />
                    <div v-if="view !== 'invites'" class="filter-dates">
                        <DateTimeField
                            v-model="from"
                            :label="t('admin.begin')"
                            :description="view === 'users' ? t('admin.registeredAt') : t('admin.time')"
                            :picker-labels="datePickerLabels"
                            :picker-locale="activeLocale"
                            :picker-label="t('datePicker.choose', { label: t('admin.begin') })"
                        />
                        <DateTimeField
                            v-model="to"
                            :label="t('admin.end')"
                            :error="invalidDates ? t('admin.dateError') : ''"
                            :picker-labels="datePickerLabels"
                            :picker-locale="activeLocale"
                            :picker-label="t('datePicker.choose', { label: t('admin.end') })"
                        />
                    </div>
                </div>
            </form>
            <InlineNotice v-if="listError" role="alert" tone="danger"
                >{{ listError
                }}<template #actions
                    ><Button size="sm" @click="refresh++">{{ t('common.retry') }}</Button></template
                ></InlineNotice
            >
            <LoadingState v-else-if="loading && !rows.length" :label="t('common.loading')" />
            <EmptyState v-else-if="!rows.length" class="admin-empty" role="status" :title="t('admin.empty')" />
            <AdminRecords
                v-else
                :loading="loading"
                :view="collection"
                :title="listTitle"
                :rows="rows"
                :permissions="permissions"
                @change="begin"
                @open="openRecord"
            />
            <div v-if="!listError" class="footer">
                <span v-if="loading && rows.length" role="status">{{ t('common.loading') }}</span>
                <span v-else-if="total !== undefined">{{ t('admin.total', { count: total }) }}</span>
                <Pagination
                    v-model="page"
                    class="pager"
                    size="sm"
                    :label="t('admin.pagination', { title: listTitle })"
                    v-bind="paginationLabels"
                    :page-count="pageCount"
                    :has-next-page="more"
                    :disabled="loading || saving"
                />
            </div>
        </SurfacePanel>
        <Dialog
            :close-label="t('common.closeDialog')"
            v-if="view === 'invites'"
            v-model:open="creating"
            :title="codes.length ? t('admin.inviteGenerated') : t('admin.generate')"
            :description="codes.length ? t('admin.inviteOnce') : t('admin.inviteExpiry')"
            size="sm"
            :dismissible="!saving && !codes.length"
        >
            <div v-if="codes.length" class="admin-body">
                <div ref="inviteResult" tabindex="-1" role="group" :aria-label="t('admin.newInviteCode')">
                    <code v-for="code in codes" class="invite-code" :key="code">{{ code }}</code>
                </div>
                <InlineNotice v-if="actionError" role="alert" tone="danger">{{ actionError }}</InlineNotice>
                <div class="actions dialog-actions">
                    <Button @click="copyCodes">{{ t(copied ? 'admin.copied' : 'admin.copyAll') }}</Button><Button
                        variant="primary"
                        @click="finishInvite"
                        >{{ t('admin.acknowledge') }}</Button
                    >
                </div>
            </div>
            <form v-else class="admin-body" @submit.prevent="generateInvite">
                <TextField
                    v-model="batch"
                    required
                    maxlength="80"
                    :label="t('admin.newBatch')"
                    autofocus
                    :disabled="saving"
                />
                <div class="advanced">
                    <label class="zj-field"
                        ><span class="zj-field-label">{{ t('admin.quantity') }}</span
                        ><input
                            v-model.number="count"
                            class="zj-field-control"
                            type="number"
                            min="1"
                            max="50"
                            step="1"
                            required
                            :disabled="saving"
                    /></label>
                    <label class="zj-field"
                        ><span class="zj-field-label">{{ t('admin.days') }}</span
                        ><input
                            v-model.number="days"
                            class="zj-field-control"
                            type="number"
                            min="1"
                            max="90"
                            step="1"
                            required
                            :disabled="saving"
                    /></label>
                </div>
                <InlineNotice v-if="actionError" role="alert" tone="danger">{{ actionError }}</InlineNotice>
                <div class="actions dialog-actions">
                    <Button :disabled="saving" @click="creating = false">{{ t('common.cancel') }}</Button>
                    <Button type="submit" variant="primary" :loading="saving" :disabled="!batch.trim()">{{
                        t('admin.confirmGenerate')
                    }}</Button>
                </div>
            </form>
        </Dialog>
        <Dialog
            :close-label="t('common.closeDialog')"
            v-model:open="confirming"
            :title="actionTitle"
            :description="
                t('admin.operationTarget', {
                    name: [target?.username ?? target?.suffix, target?.device, target?.created_at]
                        .filter(Boolean)
                        .join(' · '),
                })
            "
            size="sm"
            :dismissible="!saving"
        >
            <form class="admin-body" @submit.prevent="saveChange">
                <template v-if="action === 'edit'"
                    ><TextField v-model="nickname" :label="t('admin.nickname')" required maxlength="80" /><TextField
                        v-model="note"
                        :label="t('admin.adminNote')"
                        maxlength="240"
                /></template>
                <p v-else>
                    {{
                        action === 'revoke-session'
                            ? t('admin.sessionWarning')
                            : action === 'disable' || action === 'revoke'
                              ? t('admin.revocationWarning')
                              : action === 'enable'
                                ? t('admin.enableNote')
                                : t('admin.inviteRevocationWarning')
                    }}
                </p>
                <InlineNotice v-if="actionError" role="alert" tone="danger">{{ actionError }}</InlineNotice>
                <div class="actions dialog-actions">
                    <Button autofocus :disabled="saving" @click="confirming = false">{{
                        t('common.cancel')
                    }}</Button><Button type="submit" variant="primary" :loading="saving">{{
                        t('admin.confirmAction', { action: actionTitle })
                    }}</Button>
                </div>
            </form>
        </Dialog>
    </div>
</template>

<style scoped>
.admin-page {
    display: grid;
    gap: var(--zj-page-gap);
    min-inline-size: 0;
    container-type: inline-size;
}
/* 窄栏统一让说明占第二行，右上角的操作按钮不额外占行。 */
@container (width < 360px) {
    .admin-heading {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        grid-template-rows: minmax(var(--zj-control-height, 34px), auto) auto;
        gap: 4px 8px;
    }
    .admin-heading :deep(.heading-copy) {
        display: contents;
    }
    .admin-heading :deep(.heading-title) {
        grid-area: 1 / 1;
    }
    .admin-heading :deep(.heading-actions) {
        grid-area: 1 / 2;
    }
    .admin-heading :deep(.heading-description) {
        grid-area: 2 / 1 / 3 / -1;
        margin-inline-start: 0;
    }
}
.admin-body {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
    min-inline-size: 0;
    font-size: var(--zj-text-control, 13px);
}
.admin-empty {
    padding-block: 14px;
}
.admin-tools,
.actions {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 8px;
}
.admin-tools {
    --filter-width: 12rem;
    align-items: center;
}
.admin-search {
    flex: 1 1 8rem;
    min-inline-size: min(100%, 8rem);
    max-inline-size: var(--filter-width);
}
.admin-tools > :deep(.zj-field:has(.log-type)) {
    flex: 0 1 8rem;
    min-inline-size: 0;
}
.admin-tools > :deep(.zj-field:has(.log-type) .zj-field-label) {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
}
.filter-actions {
    margin-inline-start: auto;
    justify-content: end;
}
.filter-toggle {
    position: relative;
}
.filter-indicator {
    position: absolute;
    inset-inline-end: 3px;
}
.more-filters,
.filter-dates {
    display: flex;
    flex-wrap: wrap;
    align-items: start;
    gap: 8px;
}
.more-filters {
    flex-basis: 100%;
}
.more-filters > :first-child:not(.filter-dates),
.filter-dates > * {
    flex: 1 1 9.5rem;
    max-inline-size: var(--filter-width);
}
.filter-dates {
    flex: 1 1 19.5rem;
}
@container (width >= 34rem) {
    .admin-tools:has(.filter-toggle) {
        display: grid;
        grid-template-columns: minmax(8rem, var(--filter-width)) 8rem minmax(max-content, 1fr);
    }
    .more-filters,
    .filter-dates:only-child {
        display: grid;
        grid-column: 1 / -1;
        grid-template-columns: subgrid;
    }
    .filter-dates,
    .filter-dates:only-child > :last-child {
        grid-column: 2 / -1;
    }
}
.advanced {
    display: flex;
    flex-wrap: wrap;
    width: 100%;
    gap: 10px;
}
.advanced > * {
    flex: 1 1 140px;
    min-width: 0;
}
.footer {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    font-size: var(--zj-text-caption);
    color: var(--zj-ui-muted);
}
.pager {
    flex: 1 1 250px;
    margin-inline-start: auto;
    --zj-pagination-align: end;
}
.dialog-actions {
    justify-content: end;
    align-items: center;
}
.invite-code + .invite-code {
    margin-top: 5px;
}
.invite-code {
    display: block;
    padding: 10px 12px;
    border: 1px solid var(--zj-border);
    border-radius: var(--zj-radius);
    background: var(--zj-control-track);
    font: 400 14px/1.5 var(--zj-font);
    letter-spacing: 0.025em;
    overflow-wrap: anywhere;
    user-select: all;
}
.admin-body p {
    margin: 0;
}
</style>
