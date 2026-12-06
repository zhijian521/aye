<script setup lang="ts">
import { ref, watch } from 'vue'
import { Button, Dialog, InlineNotice, SegmentedControl, TextField, ZhijianIcons } from '../../ui'
import { type Account, errorMessage } from './account'
import AdminPanel from './AdminPanel.vue'

const props = defineProps<{ account: Account; available: boolean }>()
const account = props.account
const { user, sessionNotice, serviceOrigin } = account
const open = defineModel<boolean>('open', { required: true })
const managing = defineModel<boolean>('managing', { required: true })
const mode = ref('login')
const name = ref('')
const password = ref('')
const invite = ref('')
const busy = ref(false)
const error = ref('')
const info = ref('')
const modes = [{ value: 'login', label: '登录' }, { value: 'register', label: '注册码注册' }]

watch(open, visible => {
  if (visible) return
  password.value = invite.value = error.value = info.value = ''
  mode.value = 'login'
})
watch(mode, () => { password.value = invite.value = error.value = '' })
watch(serviceOrigin, () => {
  name.value = password.value = invite.value = error.value = info.value = ''
  mode.value = 'login'
})
watch(user, value => {
  if (!value && managing.value) { managing.value = false; open.value = true }
})

async function submit() {
  if (busy.value) return
  busy.value = true
  error.value = info.value = sessionNotice.value = ''
  try {
    if (mode.value === 'register') {
      await account.register(name.value, password.value, invite.value)
      mode.value = 'login'
      info.value = '注册成功，请使用刚创建的账号登录。'
    } else {
      await account.login(name.value, password.value)
      open.value = false
    }
  } catch (cause) { error.value = errorMessage(cause) }
  finally { busy.value = false }
}
</script>

<template>
  <Dialog class="account-dialog" v-model:open="open" size="sm" title="工作台账号" description="登录以使用在线服务，本地工作台无需登录。" :dismissible="!busy">
    <template #icon><ZhijianIcons.CharactersIcon class="identity-mark" aria-hidden="true" /></template>
    <InlineNotice v-if="!available">尚未连接账号服务。请在「设置 → 通用 → 服务连接」配置地址，或继续离线使用。</InlineNotice>
    <form v-else class="account-form" @submit.prevent="submit">
      <p v-if="serviceOrigin" class="account-target">当前服务：{{ serviceOrigin }}</p>
      <SegmentedControl class="account-modes" v-model="mode" label="账号操作" :options="modes" :disabled="busy" />
      <InlineNotice v-if="info || sessionNotice" role="status">{{ info || sessionNotice }}</InlineNotice>
      <TextField v-model="name" label="用户名" autocomplete="username" required minlength="3" maxlength="48" placeholder="输入用户名" :description="mode === 'register' ? '3–48 位，支持字母、数字、点、下划线和连字符。' : undefined" :disabled="busy" />
      <TextField v-model="password" type="password" label="密码" placeholder="输入密码" :autocomplete="mode === 'login' ? 'current-password' : 'new-password'" required minlength="12" maxlength="128" :description="mode === 'register' ? '至少 12 位字符。' : undefined" :disabled="busy" />
      <TextField v-if="mode === 'register'" v-model="invite" label="注册码" placeholder="输入管理员提供的注册码" autocomplete="off" required minlength="43" maxlength="43" :disabled="busy" />
      <InlineNotice v-if="error" role="alert" tone="danger">{{ error }}</InlineNotice>
      <Button class="account-submit" type="submit" variant="primary" :loading="busy">{{ mode === 'login' ? '登录工作台' : '创建账号' }}</Button>
    </form>
  </Dialog>
  <AdminPanel v-if="managing && user?.role === 'admin'" v-model:open="managing" :account="account" />
</template>

<style scoped>
.account-dialog :deep(.zj-dialog-header) { padding: 18px 18px 14px; }
.account-dialog :deep(.zj-dialog-body) { padding: 16px 18px 18px; }
.identity-mark { flex: none; inline-size: 26px; block-size: 26px; }
.account-form { display: grid; gap: 14px; }
.account-target { margin: 0; overflow-wrap: anywhere; color: var(--zj-muted); font-size: 12px; }
.account-modes :deep(.segment-option) { flex: 1 1 0; }
.account-submit { margin-block-start: 4px; }
</style>
