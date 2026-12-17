<script setup lang="ts">
import { formatDateTime, t } from '../../../localization'
import { paginationLabels } from '../../../localization/pagination'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { Button, Dialog, EmptyState, InlineNotice, LoadingState, PageHeading, Pagination, SearchField, SelectField, SurfacePanel, TextField } from '../../../ui'
import { errorMessage } from '../account'
import type { AdminApi, AdminCollection, AdminRecord, UserChange } from './admin-api'

const props = defineProps<{ admin: AdminApi; view: AdminCollection; title: string; description: string }>()
const searchForm = useTemplateRef<HTMLFormElement>('searchForm')
const inviteResult = useTemplateRef<HTMLElement>('inviteResult')
const inviteStates = { available: 'admin.inviteAvailable', used: 'admin.inviteUsed', revoked: 'admin.inviteRevoked', expired: 'admin.inviteExpired' } as const
const logActions = {
  'auth.login': 'admin.loginSuccess',
  'invite.create': 'admin.inviteCreate',
  'invite.redeem': 'admin.inviteRedeem',
  'invite.revoke': 'admin.inviteRevoke',
  'user.edit': 'admin.userEdit',
  'user.enable': 'admin.userEnable',
  'user.disable': 'admin.userDisable',
  'user.revoke': 'admin.userRevoke',
} as const
const logOptions = computed(() => [{ value: '', label: t('admin.allEvents') }, ...Object.entries(logActions).map(([value, label]) => ({ value, label: t(label) }))])
function cell(row: AdminRecord, key: string) {
  if (key === 'action' && typeof row.action === 'string') {
    const action = Object.hasOwn(logActions, row.action) ? logActions[row.action as keyof typeof logActions] : undefined
    return action ? t(action) : row.action
  }
  if (key === 'enabled') return t(row.enabled ? 'admin.enabled' : 'admin.disabledStatus')
  if (key === 'status') {
    const status = String(row.status)
    return t(Object.hasOwn(inviteStates, status) ? inviteStates[status as keyof typeof inviteStates] : 'admin.unknownStatus')
  }
  const value = row[key]
  if ((key === 'created_at' || key === 'expires_at') && typeof value === 'string') return formatDateTime(value)
  return value ?? '—'
}

const columnKeys = {
  users: [['username', 'account.username'], ['nickname', 'admin.nickname'], ['enabled', 'admin.status'], ['note', 'admin.note']],
  invites: [['suffix', 'admin.suffix'], ['batch', 'admin.batch'], ['status', 'admin.status'], ['expires_at', 'admin.expiresAt'], ['redeemed_by', 'admin.redeemedBy']],
  workspaces: [['username', 'admin.owner'], ['created_at', 'admin.createdAt'], ['sessions', 'admin.sessions'], ['client_version', 'admin.clientVersion']],
  audit: [['created_at', 'admin.time'], ['username', 'admin.actor'], ['action', 'admin.event'], ['target', 'admin.targetId']],
} as const
const searchPlaceholderKeys = {
  users: 'admin.findUsers',
  invites: 'admin.findInvites',
  workspaces: 'admin.findWorkspaces',
  audit: 'admin.findAudit',
} as const
const searchPlaceholder = computed(() => t(searchPlaceholderKeys[props.view]))
const query = ref('')
const search = ref('')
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
const batch = ref('')
const target = ref<AdminRecord>()
const action = ref<UserChange['action'] | 'revoke-invite'>('edit')
const nickname = ref('')
const note = ref('')
const confirming = ref(false)
const creating = ref(false)
const actionKeys = { edit: 'admin.userEdit', enable: 'admin.userEnable', disable: 'admin.userDisable', revoke: 'admin.revokeAll', 'revoke-invite': 'admin.inviteRevoke' } as const
const actionTitle = computed(() => t(actionKeys[action.value]))

watch([page, search, appliedLogType, refresh], async (_, __, onCleanup) => {
  let current = true
  onCleanup(() => { current = false })
  loading.value = true
  more.value = false
  listError.value = ''
  rows.value = []
  try {
    const result = await props.admin.list(props.view, page.value, search.value, appliedLogType.value || undefined)
    if (current) { rows.value = result.items; more.value = result.more }
  } catch (cause) { if (current) listError.value = errorMessage(cause) }
  finally { if (current) loading.value = false }
}, { immediate: true })

function find() {
  if (saving.value) return
  page.value = 1
  search.value = query.value.trim()
  appliedLogType.value = logType.value
  refresh.value++
}

function resetSearch() {
  if (saving.value) return
  query.value = ''
  logType.value = ''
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
  creating.value = true
}

function finishInvite() {
  creating.value = false
  codes.value = []
}

async function generateInvite() {
  if (saving.value || codes.value.length) return
  saving.value = true
  actionError.value = ''
  try {
    codes.value = (await props.admin.createInvite(batch.value.trim())).codes
    refresh.value++
    await nextTick()
    inviteResult.value?.focus()
  } catch (cause) { actionError.value = errorMessage(cause) }
  finally { saving.value = false }
}

async function saveChange() {
  if (saving.value || !target.value) return
  saving.value = true
  actionError.value = ''
  try {
    const id = String(target.value.id)
    if (action.value === 'revoke-invite') await props.admin.revokeInvite(id)
    else if (action.value === 'edit') await props.admin.updateUser({ id, action: 'edit', nickname: nickname.value, note: note.value })
    else await props.admin.updateUser({ id, action: action.value })
    confirming.value = false
    refresh.value++
    await nextTick()
    // 刷新列表会卸载原来的行按钮，焦点回到稳定的搜索控件。
    searchForm.value?.querySelector('input')?.focus({ preventScroll: true })
  } catch (cause) { actionError.value = errorMessage(cause) }
  finally { saving.value = false }
}
</script>

<template>
  <div class="admin-page">
    <PageHeading class="admin-heading" :title="title" :description="description">
      <template v-if="view === 'invites'" #actions>
        <Button variant="primary" @click="startInvite">{{ t('admin.generate') }}</Button>
      </template>
    </PageHeading>
    <SurfacePanel variant="quiet" class="admin-body">
      <form ref="searchForm" class="admin-tools" role="search" :aria-label="t('admin.filter', { title })" @submit.prevent="find" @reset.prevent="resetSearch">
        <SearchField v-model="query" class="admin-search" :label="searchPlaceholder" :placeholder="searchPlaceholder" :maxlength="80" />
        <SelectField v-if="view === 'audit'" v-model="logType" class="log-type" :label="t('admin.logType')" :options="logOptions" />
        <div class="actions filter-actions">
          <Button type="submit" variant="primary" :disabled="saving">{{ t('common.search') }}</Button>
          <Button type="reset" :disabled="saving">{{ t('common.reset') }}</Button>
        </div>
      </form>
      <InlineNotice v-if="listError" role="alert" tone="danger">{{ listError }}<template #actions><Button size="sm" @click="refresh++">{{ t('common.retry') }}</Button></template></InlineNotice>
      <LoadingState v-else-if="loading" :label="t('common.loading')" />
      <EmptyState v-else-if="!rows.length" class="admin-empty" role="status" :title="t('admin.empty')" />
      <div v-else class="records" tabindex="0" role="region" :aria-label="t('admin.scrollList', { title })">
        <table :aria-label="t('admin.list', { title })"><thead><tr>
          <th v-for="[key, label] in columnKeys[view]" :key="key" scope="col">{{ t(label) }}</th>
          <th v-if="view === 'users' || view === 'invites'" scope="col">{{ t('admin.actions') }}</th>
        </tr></thead><tbody><tr v-for="row in rows" :key="row.id">
          <td v-for="[key] in columnKeys[view]" :key="key">{{ cell(row, key) }}</td>
          <td v-if="view === 'users'">
            <div v-if="row.role !== 'admin'" class="actions">
              <Button size="sm" @click="begin(row, 'edit')">{{ t('common.edit') }}</Button>
              <Button size="sm" @click="begin(row, row.enabled ? 'disable' : 'enable')">{{ row.enabled ? t('admin.disabled') : t('common.restore') }}</Button>
              <Button size="sm" @click="begin(row, 'revoke')">{{ t('admin.userRevoke') }}</Button>
            </div><span v-else>{{ t('admin.managedServer') }}</span>
          </td>
          <td v-if="view === 'invites'"><Button v-if="row.status === 'available'" size="sm" :disabled="saving" @click="begin(row, 'revoke-invite')">{{ t('admin.revoke') }}</Button><span v-else>—</span></td>
        </tr></tbody></table>
      </div>
      <Pagination v-model="page" class="pager" size="sm" :label="t('admin.pagination', { title })" v-bind="paginationLabels"
        :has-next-page="more" :disabled="loading || saving" />
    </SurfacePanel>
    <Dialog :close-label="t('common.closeDialog')" v-if="view === 'invites'" v-model:open="creating" :title="codes.length ? t('admin.inviteGenerated') : t('admin.generate')"
      :description="codes.length ? t('admin.inviteOnce') : t('admin.inviteExpiry')"
      size="sm" :dismissible="!saving && !codes.length">
      <div v-if="codes.length" class="admin-body">
        <div ref="inviteResult" tabindex="-1" role="group" :aria-label="t('admin.newInviteCode')"><code v-for="code in codes" class="invite-code" :key="code">{{ code }}</code></div>
        <div class="actions dialog-actions"><Button variant="primary" @click="finishInvite">{{ t('admin.acknowledge') }}</Button></div>
      </div>
      <form v-else class="admin-body" @submit.prevent="generateInvite">
        <TextField v-model="batch" required maxlength="80" :label="t('admin.newBatch')" autofocus :disabled="saving" />
        <InlineNotice v-if="actionError" role="alert" tone="danger">{{ actionError }}</InlineNotice>
        <div class="actions dialog-actions">
          <Button :disabled="saving" @click="creating = false">{{ t('common.cancel') }}</Button>
          <Button type="submit" variant="primary" :loading="saving" :disabled="!batch.trim()">{{ t('admin.confirmGenerate') }}</Button>
        </div>
      </form>
    </Dialog>
    <Dialog :close-label="t('common.closeDialog')" v-model:open="confirming" :title="actionTitle" :description="t('admin.operationTarget', { name: String(target?.username ?? target?.suffix ?? '') })" size="sm" :dismissible="!saving">
      <form class="admin-body" @submit.prevent="saveChange">
        <template v-if="action === 'edit'"><TextField v-model="nickname" :label="t('admin.nickname')" required maxlength="80" /><TextField v-model="note" :label="t('admin.adminNote')" maxlength="240" /></template>
        <p v-else>{{ action === 'disable' || action === 'revoke' ? t('admin.revocationWarning') : action === 'enable' ? t('admin.enableNote') : t('admin.inviteRevocationWarning') }}</p>
        <InlineNotice v-if="actionError" role="alert" tone="danger">{{ actionError }}</InlineNotice>
        <div class="actions dialog-actions"><Button autofocus :disabled="saving" @click="confirming = false">{{ t('common.cancel') }}</Button><Button type="submit" variant="primary" :loading="saving">{{ t('admin.confirmAction', { action: actionTitle }) }}</Button></div>
      </form>
    </Dialog>
  </div>
</template>

<style scoped>
.admin-page { display: grid; gap: 16px; min-inline-size: 0; container-type: inline-size; }
.admin-heading { min-block-size: var(--zj-control-height, 34px); }
/* 窄栏统一让说明占第二行，右上角的操作按钮不额外占行。 */
@container (width < 360px) {
  .admin-heading {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-rows: minmax(var(--zj-control-height, 34px), auto) auto;
    gap: 4px 8px;
  }
  .admin-heading :deep(.heading-copy) { display: contents; }
  .admin-heading :deep(.heading-title) { grid-area: 1 / 1; }
  .admin-heading :deep(.heading-actions) { grid-area: 1 / 2; }
  .admin-heading :deep(.heading-description) { grid-area: 2 / 1 / 3 / -1; margin-inline-start: 0; }
}
.admin-body { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; min-inline-size: 0; font-size: var(--zj-text-control, 13px); }
.admin-empty { padding-block: 14px; }
.admin-tools, .actions { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; }
.admin-tools { align-items: center; }
.admin-search { flex: 1 1 8rem; min-inline-size: min(100%, 8rem); max-inline-size: 12rem; }
.admin-tools > :deep(.zj-field:has(.log-type)) { flex: 0 1 8rem; min-inline-size: 0; }
.admin-tools > :deep(.zj-field:has(.log-type) .zj-field-label) {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.filter-actions { margin-inline-start: auto; justify-content: end; }
.records { min-inline-size: 0; overflow: auto; }
.records:focus-visible { outline: 2px solid var(--zj-focus); outline-offset: -2px; }
.records table { inline-size: 100%; border-collapse: collapse; }
.records th, .records td { text-align: start; font-weight: 400; padding: 8px; border-block-end: 1px solid var(--zj-border); }
.records th { white-space: nowrap; color: var(--zj-muted); background: var(--zj-control-track); }
.records td { overflow-wrap: anywhere; }
.records .actions { min-inline-size: 9rem; }
.pager { --zj-pagination-align: end; }
.dialog-actions { justify-content: end; align-items: center; }
.invite-code {
  display: block;
  padding: 10px 12px;
  border: 1px solid var(--zj-border);
  border-radius: var(--zj-radius);
  background: var(--zj-control-track);
  font: 400 14px/1.5 var(--zj-font);
  letter-spacing: .025em;
  overflow-wrap: anywhere;
  user-select: all;
}
.admin-body p { margin: 0; }
</style>
