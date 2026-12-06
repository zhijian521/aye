<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Button, FileField, InlineNotice, PageHeading, ProfileHeader, SurfacePanel, TextField } from '../../ui'
import { errorMessage, type Account } from './account'
import { prepareAvatar } from './avatar'

const props = defineProps<{ account: Account; defaultAvatar: string }>()
const emit = defineEmits<{ login: []; manage: [] }>()
const { user, sessionNotice } = props.account
const name = ref('')
const file = ref<File | null>(null)
const pixels = ref<string | null>()
const preview = ref<string>()
const converting = ref(false)
const busy = ref(false)
const notice = ref('')
const error = ref('')
const displayedAvatar = computed(() => preview.value ?? (pixels.value === null ? undefined : user.value?.avatar) ?? props.defaultAvatar)
const changed = computed(() => !!name.value.trim() && (name.value.trim() !== user.value?.nickname || pixels.value !== undefined))
watch(user, identity => {
  name.value = identity?.nickname ?? ''
  file.value = null
  pixels.value = preview.value = undefined
}, { immediate: true })
watch(file, async (value, _, invalidate) => {
  let active = true
  invalidate(() => { active = false })
  pixels.value = preview.value = undefined
  error.value = notice.value = ''
  converting.value = !!value
  if (!value) return
  try {
    const result = await prepareAvatar(value)
    if (active) { pixels.value = result.pixels; preview.value = result.preview }
  } catch (cause) { if (active) error.value = errorMessage(cause) }
  finally { if (active) converting.value = false }
}, { flush: 'sync' })

function resetAvatar() {
  file.value = null
  pixels.value = user.value?.avatar ? null : undefined
  preview.value = undefined
  notice.value = error.value = ''
}
async function save() {
  if (!changed.value || converting.value || busy.value || (file.value && !pixels.value)) return
  busy.value = true
  error.value = notice.value = ''
  try { await props.account.saveProfile(name.value.trim(), pixels.value); notice.value = '资料已保存。' }
  catch (cause) { error.value = errorMessage(cause) }
  finally { busy.value = false }
}
async function logout() {
  busy.value = true
  await props.account.logout()
  busy.value = false
  notice.value = error.value = ''
}
</script>

<template>
  <div>
    <PageHeading title="账号" description="管理工作台显示的个人信息。" />
    <SurfacePanel as="section" variant="quiet" class="identity-card" aria-labelledby="account-card-title">
      <h2 id="account-card-title">登录信息</h2>
      <ProfileHeader :name="user?.nickname ?? '尚未登录'" :avatar="displayedAvatar" :description="user ? `${user.username} · ${user.role === 'admin' ? '管理员' : '成员'}` : '离线也可以使用本地工作台'" />
      <template v-if="user">
        <form class="profile-form" @submit.prevent="save">
          <TextField v-model="name" label="显示名称" description="修改昵称不会改变登录用户名。" required maxlength="80" :disabled="busy" @input="notice = ''" />
          <FileField v-model="file" label="更换头像" description="JPG、PNG 或 WebP，最多 4 MB；自动居中裁切。" accept="image/jpeg,image/png,image/webp" :disabled="busy" />
          <div class="profile-actions">
            <Button type="submit" variant="primary" :loading="busy" :disabled="!changed || converting || (!!file && !pixels)">保存资料</Button>
            <Button :disabled="busy || (!user.avatar && !file) || pixels === null" @click="resetAvatar">恢复默认头像</Button>
          </div>
          <InlineNotice v-if="error" role="alert" tone="danger">{{ error }}</InlineNotice>
          <InlineNotice v-else-if="notice" role="status">{{ notice }}</InlineNotice>
        </form>
        <div class="profile-actions account-controls">
          <Button v-if="user.role === 'admin'" :disabled="busy" @click="emit('manage')">管理</Button>
          <Button variant="ghost" :disabled="busy" @click="logout">退出登录</Button>
        </div>
      </template>
      <template v-else>
        <InlineNotice v-if="sessionNotice" role="status">{{ sessionNotice }}</InlineNotice>
        <div><Button @click="emit('login')">账号登录</Button></div>
      </template>
    </SurfacePanel>
  </div>
</template>

<style scoped>
.identity-card { --zj-panel-padding: 18px; display: grid; gap: 16px; margin-block-start: 28px; max-inline-size: 34rem; }
.identity-card h2 { margin: 0; font-size: 16px; font-weight: 400; }
.identity-card :deep(.profile-copy) { overflow-wrap: anywhere; }
.profile-form { display: grid; gap: 12px; }
.profile-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.account-controls { border-block-start: 1px solid var(--zj-border); padding-block-start: 12px; }
</style>
