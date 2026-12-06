<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Button, Dialog, InlineNotice, SelectField, TextField } from '../../ui'
import { errorMessage, type Account, type AdminRecord, type Collection, type UserChange } from './account'

const props = defineProps<{ account: Account }>()
const open = defineModel<boolean>('open', { required: true })
const views = [
  { value: 'users', label: '用户' }, { value: 'invites', label: '注册码' },
  { value: 'workspaces', label: '工作台' }, { value: 'audit', label: '审计记录' },
]
const inviteStates: Record<string, string> = { available: '可用', used: '已使用', revoked: '已撤销', expired: '已过期' }
function cell(row: AdminRecord, key: string) {
  if (key === 'enabled') return row.enabled ? '启用' : '停用'
  if (key === 'status') return inviteStates[String(row.status)] ?? '未知状态'
  return row[key] ?? '—'
}

const columns = {
  users: [['username', '用户名'], ['nickname', '昵称'], ['enabled', '状态'], ['note', '备注']],
  invites: [['suffix', '尾号'], ['batch', '批次'], ['status', '状态'], ['expires_at', '有效至'], ['redeemed_by', '使用者']],
  workspaces: [['username', '所有者'], ['created_at', '创建时间'], ['sessions', '有效会话'], ['client_version', '客户端版本']],
  audit: [['created_at', '时间'], ['username', '操作者'], ['action', '操作'], ['target', '目标 ID']],
}
const view = ref<Collection>('users')
const query = ref('')
const search = ref('')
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
const labels = { edit: '编辑用户', enable: '恢复用户', disable: '停用用户', revoke: '撤销全部会话', 'revoke-invite': '撤销注册码' }
const title = computed(() => labels[action.value])

watch(view, () => {
  query.value = search.value = actionError.value = ''
  page.value = 1
  codes.value = []
})
watch([view, page, search, refresh], async (_, __, onCleanup) => {
  let current = true
  onCleanup(() => { current = false })
  loading.value = true
  more.value = false
  listError.value = ''
  rows.value = []
  try {
    const result = await props.account.list(view.value, page.value, search.value)
    if (current) { rows.value = result.items; more.value = result.more }
  } catch (cause) { if (current) listError.value = errorMessage(cause) }
  finally { if (current) loading.value = false }
}, { immediate: true })

function find() {
  page.value = 1
  search.value = query.value.trim()
  refresh.value++
}

function begin(row: AdminRecord, operation: typeof action.value) {
  action.value = operation
  target.value = row
  nickname.value = String(row.nickname ?? '')
  note.value = String(row.note ?? '')
  actionError.value = ''
  confirming.value = true
}

async function save(create: boolean) {
  if (saving.value) return
  saving.value = true
  actionError.value = ''
  try {
    if (create) {
      codes.value = (await props.account.createInvite(batch.value)).codes
      batch.value = ''
    } else if (target.value) {
      const id = String(target.value.id)
      if (action.value === 'revoke-invite') await props.account.revokeInvite(id)
      else if (action.value === 'edit') await props.account.updateUser({ id, action: 'edit', nickname: nickname.value, note: note.value })
      else await props.account.updateUser({ id, action: action.value })
      confirming.value = false
    }
    refresh.value++
  } catch (cause) { actionError.value = errorMessage(cause) }
  finally { saving.value = false }
}
</script>

<template>
  <Dialog v-model:open="open" title="管理中心" description="维护账号与注册码。工作台列表仅展示元数据，不读取个人内容。" size="lg" :dismissible="!saving">
    <div class="admin-body">
      <form class="admin-tools" @submit.prevent="find">
        <SelectField v-model="view" label="管理范围" :options="views" :disabled="saving" />
        <TextField v-model="query" :label="view === 'invites' ? '搜索批次' : view === 'users' ? '搜索用户或批次' : '搜索用户名'" maxlength="80" />
        <Button type="submit" :disabled="saving">查询</Button>
      </form>
      <template v-if="view === 'invites'">
        <form class="admin-tools" @submit.prevent="save(true)">
          <TextField v-model="batch" required maxlength="80" label="新注册码批次" description="每次生成一个，有效期 7 天。" :disabled="saving || !!codes.length" />
          <Button type="submit" :loading="saving" :disabled="!!codes.length">生成注册码</Button>
        </form>
        <InlineNotice v-if="codes.length" role="status">
          请立即保存，完整注册码仅显示这一次。<code v-for="code in codes" :key="code">{{ code }}</code>
          <template #actions><Button size="sm" @click="codes = []">已保存</Button></template>
        </InlineNotice>
      </template>
      <InlineNotice v-if="actionError && !confirming" role="alert" tone="danger">{{ actionError }}</InlineNotice>
      <InlineNotice v-if="listError" role="alert" tone="danger">{{ listError }}<template #actions><Button size="sm" @click="refresh++">重试</Button></template></InlineNotice>
      <p v-else-if="loading || !rows.length" role="status">{{ loading ? '正在读取…' : '没有匹配的记录' }}</p>
      <div v-else class="records" tabindex="0" role="region" aria-label="管理列表，可横向滚动">
        <table><thead><tr>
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
      <div class="actions pager"><Button size="sm" :disabled="loading || saving || page === 1" @click="page--">上一页</Button><span>第 {{ page }} 页</span><Button size="sm" :disabled="loading || saving || !more" @click="page++">下一页</Button></div>
    </div>
    <Dialog v-model:open="confirming" :title="title" :description="`操作对象：${target?.username ?? target?.suffix ?? ''}`" size="sm" :dismissible="!saving">
      <form class="admin-body" @submit.prevent="save(false)">
        <template v-if="action === 'edit'"><TextField v-model="nickname" label="昵称" required maxlength="80" /><TextField v-model="note" label="管理员备注" maxlength="240" /></template>
        <p v-else>{{ action === 'disable' || action === 'revoke' ? '此用户现有的登录会话将立即失效。' : action === 'enable' ? '此用户将可重新登录。' : '撤销后，这个注册码不能再用于注册。' }}</p>
        <InlineNotice v-if="actionError" role="alert" tone="danger">{{ actionError }}</InlineNotice>
        <div class="actions"><Button autofocus :disabled="saving" @click="confirming = false">取消</Button><Button type="submit" variant="primary" :loading="saving">确认{{ title }}</Button></div>
      </form>
    </Dialog>
  </Dialog>
</template>

<style scoped>
.admin-body { display: grid; gap: 14px; min-inline-size: 0; font-size: 13px; }
.admin-tools, .actions { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; }
.admin-tools > :deep(.zj-field) { flex: 1 1 10rem; min-inline-size: 0; }
.records { overflow: auto; }
.records table { width: 100%; border-collapse: collapse; }
.records th, .records td { text-align: start; font-weight: 400; padding: 7px 8px; border-block-end: 1px solid var(--zj-border); }
.pager { justify-content: end; align-items: center; }
.admin-body code { display: block; margin-block-start: 6px; overflow-wrap: anywhere; user-select: all; }
.admin-body p { margin: 0; }
</style>
