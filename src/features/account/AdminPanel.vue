<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { Button, Dialog, EmptyState, InlineNotice, LoadingState, PageHeading, Pagination, SearchField, SelectField, SurfacePanel, TextField } from '../../ui'
import { errorMessage, type Account, type AdminRecord, type Collection, type UserChange } from './account'

const props = defineProps<{ account: Account; view: Collection; title: string; description: string }>()
const searchForm = useTemplateRef<HTMLFormElement>('searchForm')
const inviteResult = useTemplateRef<HTMLElement>('inviteResult')
const inviteStates: Record<string, string> = { available: '可用', used: '已使用', revoked: '已撤销', expired: '已过期' }
const logActions: Record<string, string> = {
  'auth.login': '登录成功',
  'invite.create': '创建注册码',
  'invite.redeem': '使用注册码',
  'invite.revoke': '撤销注册码',
  'user.edit': '编辑用户',
  'user.enable': '恢复用户',
  'user.disable': '停用用户',
  'user.revoke': '撤销会话',
}
const logOptions = [{ value: '', label: '全部类型' }, ...Object.entries(logActions).map(([value, label]) => ({ value, label }))]
function cell(row: AdminRecord, key: string) {
  if (key === 'action' && typeof row.action === 'string') return logActions[row.action] ?? row.action
  if (key === 'enabled') return row.enabled ? '启用' : '停用'
  if (key === 'status') return inviteStates[String(row.status)] ?? '未知状态'
  return row[key] ?? '—'
}

const columns = {
  users: [['username', '用户名'], ['nickname', '昵称'], ['enabled', '状态'], ['note', '备注']],
  invites: [['suffix', '尾号'], ['batch', '批次'], ['status', '状态'], ['expires_at', '有效至'], ['redeemed_by', '使用者']],
  workspaces: [['username', '所有者'], ['created_at', '创建时间'], ['sessions', '有效会话'], ['client_version', '客户端版本']],
  audit: [['created_at', '时间'], ['username', '操作者'], ['action', '操作类型'], ['target', '目标 ID']],
}
const searchPlaceholders = {
  users: '搜索用户名、昵称或批次',
  invites: '搜索注册码批次',
  workspaces: '搜索所有者用户名',
  audit: '搜索操作者用户名',
}
const searchPlaceholder = computed(() => searchPlaceholders[props.view])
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
const labels = { edit: '编辑用户', enable: '恢复用户', disable: '停用用户', revoke: '撤销全部会话', 'revoke-invite': '撤销注册码' }
const actionTitle = computed(() => labels[action.value])

watch([page, search, appliedLogType, refresh], async (_, __, onCleanup) => {
  let current = true
  onCleanup(() => { current = false })
  loading.value = true
  more.value = false
  listError.value = ''
  rows.value = []
  try {
    const result = await props.account.list(props.view, page.value, search.value, appliedLogType.value || undefined)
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
    codes.value = (await props.account.createInvite(batch.value.trim())).codes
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
    if (action.value === 'revoke-invite') await props.account.revokeInvite(id)
    else if (action.value === 'edit') await props.account.updateUser({ id, action: 'edit', nickname: nickname.value, note: note.value })
    else await props.account.updateUser({ id, action: action.value })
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
        <Button variant="primary" @click="startInvite">生成注册码</Button>
      </template>
    </PageHeading>
    <SurfacePanel variant="quiet" class="admin-body">
      <form ref="searchForm" class="admin-tools" role="search" :aria-label="`筛选${title}`" @submit.prevent="find" @reset.prevent="resetSearch">
        <SearchField v-model="query" class="admin-search" :label="searchPlaceholder" :placeholder="searchPlaceholder" :maxlength="80" />
        <SelectField v-if="view === 'audit'" v-model="logType" class="log-type" label="日志类型" :options="logOptions" />
        <div class="actions filter-actions">
          <Button type="submit" variant="primary" :disabled="saving">搜索</Button>
          <Button type="reset" :disabled="saving">重置</Button>
        </div>
      </form>
      <InlineNotice v-if="listError" role="alert" tone="danger">{{ listError }}<template #actions><Button size="sm" @click="refresh++">重试</Button></template></InlineNotice>
      <LoadingState v-else-if="loading" label="正在读取…" />
      <EmptyState v-else-if="!rows.length" class="admin-empty" role="status" title="没有匹配的记录" />
      <div v-else class="records" tabindex="0" role="region" :aria-label="`${title}列表，可横向滚动`">
        <table :aria-label="`${title}列表`"><thead><tr>
          <th v-for="[key, label] in columns[view]" :key="key" scope="col">{{ label }}</th>
          <th v-if="view === 'users' || view === 'invites'" scope="col">操作</th>
        </tr></thead><tbody><tr v-for="row in rows" :key="row.id">
          <td v-for="[key] in columns[view]" :key="key">{{ cell(row, key) }}</td>
          <td v-if="view === 'users'">
            <div v-if="row.role !== 'admin'" class="actions">
              <Button size="sm" @click="begin(row, 'edit')">编辑</Button>
              <Button size="sm" @click="begin(row, row.enabled ? 'disable' : 'enable')">{{ row.enabled ? '停用' : '恢复' }}</Button>
              <Button size="sm" @click="begin(row, 'revoke')">撤销会话</Button>
            </div><span v-else>仅服务器维护</span>
          </td>
          <td v-if="view === 'invites'"><Button v-if="row.status === 'available'" size="sm" :disabled="saving" @click="begin(row, 'revoke-invite')">撤销</Button><span v-else>—</span></td>
        </tr></tbody></table>
      </div>
      <Pagination v-model="page" class="pager" size="sm" :label="`${title}分页`" :has-next-page="more" :disabled="loading || saving" />
    </SurfacePanel>
    <Dialog v-if="view === 'invites'" v-model:open="creating" :title="codes.length ? '注册码已生成' : '生成注册码'"
      :description="codes.length ? '完整注册码仅显示这一次，请复制并妥善保存。' : '每次生成一个，有效期 7 天。'"
      size="sm" :dismissible="!saving && !codes.length">
      <div v-if="codes.length" class="admin-body">
        <div ref="inviteResult" tabindex="-1" role="group" aria-label="新生成的注册码"><code v-for="code in codes" class="invite-code" :key="code">{{ code }}</code></div>
        <div class="actions dialog-actions"><Button variant="primary" @click="finishInvite">已保存</Button></div>
      </div>
      <form v-else class="admin-body" @submit.prevent="generateInvite">
        <TextField v-model="batch" required maxlength="80" label="新注册码批次" autofocus :disabled="saving" />
        <InlineNotice v-if="actionError" role="alert" tone="danger">{{ actionError }}</InlineNotice>
        <div class="actions dialog-actions">
          <Button :disabled="saving" @click="creating = false">取消</Button>
          <Button type="submit" variant="primary" :loading="saving" :disabled="!batch.trim()">确认生成</Button>
        </div>
      </form>
    </Dialog>
    <Dialog v-model:open="confirming" :title="actionTitle" :description="`操作对象：${target?.username ?? target?.suffix ?? ''}`" size="sm" :dismissible="!saving">
      <form class="admin-body" @submit.prevent="saveChange">
        <template v-if="action === 'edit'"><TextField v-model="nickname" label="昵称" required maxlength="80" /><TextField v-model="note" label="管理员备注" maxlength="240" /></template>
        <p v-else>{{ action === 'disable' || action === 'revoke' ? '此用户现有的登录会话将立即失效。' : action === 'enable' ? '此用户将可重新登录。' : '撤销后，这个注册码不能再用于注册。' }}</p>
        <InlineNotice v-if="actionError" role="alert" tone="danger">{{ actionError }}</InlineNotice>
        <div class="actions dialog-actions"><Button autofocus :disabled="saving" @click="confirming = false">取消</Button><Button type="submit" variant="primary" :loading="saving">确认{{ actionTitle }}</Button></div>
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
.admin-body { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; min-inline-size: 0; font-size: 13px; }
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
