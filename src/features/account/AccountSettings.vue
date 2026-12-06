<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { Button, Dialog, FileField, InlineNotice, PageHeading, StatusBadge, SurfacePanel, TextField, ZhijianIcons } from '../../ui'
import { errorMessage, type Account } from './account'
import { prepareAvatar } from './avatar'

const { account, defaultAvatar } = defineProps<{ account: Account; defaultAvatar: string }>()
const emit = defineEmits<{ login: []; manage: [] }>()
const { user, sessionNotice } = account
const formId = useId()
const editing = ref(false)
const name = ref('')
const file = ref<File | null>(null)
const avatar = ref<Awaited<ReturnType<typeof prepareAvatar>> | null>()
const converting = ref(false)
const saving = ref(false)
const signingOut = ref(false)
const saved = ref(false)
const fileError = ref('')
const saveError = ref('')
const currentAvatar = computed(() => user.value?.avatar ?? defaultAvatar)
const previewAvatar = computed(() => avatar.value === null ? defaultAvatar : avatar.value?.preview ?? currentAvatar.value)
const canSave = computed(() => !!user.value && !!name.value.trim() && !converting.value && (!file.value || !!avatar.value)
  && (name.value.trim() !== user.value.nickname || avatar.value !== undefined))

watch(user, identity => {
  if (!identity) { editing.value = false; saved.value = false }
})
watch(editing, open => {
  if (open) return
  file.value = null
  avatar.value = undefined
  saveError.value = ''
})
watch(file, async (value, _, invalidate) => {
  let active = true
  invalidate(() => { active = false })
  avatar.value = undefined
  fileError.value = saveError.value = ''
  converting.value = !!value
  if (!value) return
  try {
    const prepared = await prepareAvatar(value)
    if (active) avatar.value = prepared
  } catch (cause) {
    if (active) fileError.value = errorMessage(cause)
  } finally {
    if (active) converting.value = false
  }
}, { flush: 'sync' })

function edit() {
  if (!user.value) return
  name.value = user.value.nickname
  saved.value = false
  editing.value = true
}

function resetAvatar() {
  file.value = null
  avatar.value = user.value?.avatar ? null : undefined
  fileError.value = saveError.value = ''
}

async function save() {
  if (!editing.value || !canSave.value || saving.value) return
  saving.value = true
  saveError.value = ''
  try {
    await account.saveProfile(name.value.trim(), avatar.value === null ? null : avatar.value?.pixels)
    saved.value = true
    editing.value = false
  } catch (cause) { saveError.value = errorMessage(cause) }
  finally { saving.value = false }
}

async function logout() {
  if (signingOut.value) return
  signingOut.value = true
  try { await account.logout() }
  finally { signingOut.value = false }
}
</script>

<template>
  <div>
    <PageHeading title="账号" description="管理工作台的个人资料和登录状态。" />
    <SurfacePanel as="section" variant="quiet" class="identity-card" aria-labelledby="account-card-title">
      <header class="identity-heading">
        <h2 id="account-card-title">登录信息</h2>
        <StatusBadge variant="raised" :tone="user ? 'success' : 'neutral'">{{ user ? '已登录' : '未登录' }}</StatusBadge>
      </header>
      <div class="identity-main">
        <img class="identity-avatar" :src="currentAvatar" alt="" />
        <div class="identity-copy">
          <p class="identity-name">{{ user?.nickname ?? '本地工作台' }}</p>
          <p class="identity-meta">{{ user ? `@${user.username} · ${user.role === 'admin' ? '管理员' : '成员'}` : '无需登录，也能使用本机功能。' }}</p>
        </div>
        <Button v-if="user" class="identity-action" variant="primary" :disabled="signingOut" @click="edit">编辑资料</Button>
        <Button v-else class="identity-action" variant="primary" @click="emit('login')">账号登录</Button>
      </div>
      <footer v-if="user" class="identity-footer">
        <p class="identity-meta">资料保存后会同步更新工作台头像和名称。</p>
        <div class="identity-actions">
          <Button v-if="user.role === 'admin'" size="sm" :disabled="signingOut" @click="emit('manage')">管理</Button>
          <Button size="sm" variant="ghost" :loading="signingOut" @click="logout">退出登录</Button>
        </div>
      </footer>
      <InlineNotice v-if="saved || sessionNotice" role="status" :tone="saved ? 'success' : 'neutral'">
        {{ saved ? '资料已保存。' : sessionNotice }}
      </InlineNotice>
    </SurfacePanel>

    <Dialog v-model:open="editing" class="profile-dialog" title="编辑资料" size="sm"
      description="修改工作台显示的头像和名称。" :dismissible="!saving">
      <template #icon><ZhijianIcons.CharactersIcon class="editor-mark" /></template>
      <form :id="formId" class="profile-form" @submit.prevent="save">
        <div class="avatar-editor">
          <img class="editor-avatar" :src="previewAvatar" alt="头像预览" />
          <div class="avatar-preview-copy">
            <p>头像预览</p>
            <p class="identity-meta" role="status">{{ converting ? '正在处理图片…' : avatar === null ? '保存后使用默认头像。' : avatar ? '保存后应用新头像。' : '选图后自动居中裁切。' }}</p>
          </div>
        </div>
        <FileField v-model="file" label="更换头像" accept="image/jpeg,image/png,image/webp" :disabled="saving"
          description="支持 JPG、PNG、WebP，最大 4 MB。" :error="fileError || undefined" />
        <Button v-if="user?.avatar || file" class="reset-avatar" size="sm" variant="ghost" :disabled="saving || avatar === null" @click="resetAvatar">
          恢复默认头像
        </Button>
        <TextField v-model="name" label="显示名称" description="仅修改显示名称，不影响登录用户名。"
          required maxlength="80" autofocus :disabled="saving" @input="saveError = ''" />
        <InlineNotice v-if="saveError" role="alert" tone="danger">{{ saveError }}</InlineNotice>
      </form>
      <template #footer>
        <div class="identity-actions">
          <Button variant="ghost" :disabled="saving" @click="editing = false">取消</Button>
          <Button :form="formId" type="submit" variant="primary" :loading="saving" :disabled="!canSave">保存资料</Button>
        </div>
      </template>
    </Dialog>
  </div>
</template>

<style scoped>
.identity-card { --zj-panel-padding: clamp(12px, 3vw, 20px); --zj-panel-quiet-background: #ffffff10; display: grid; gap: 14px; margin-block-start: 20px; }
.identity-heading, .identity-main, .identity-footer, .identity-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.identity-heading, .identity-footer { justify-content: space-between; }
.identity-heading h2 { margin: 0; font-size: 16px; font-weight: 400; }
.identity-main, .avatar-editor { background: var(--zj-search-inset, #191a1a0d); box-shadow: inset 0 1px 2px #20252126, inset 0 -1px #ffffff24; }
.identity-main { padding: clamp(10px, 2.5vw, 16px); border-radius: var(--zj-radius, 10px); }
.identity-avatar, .editor-avatar { display: block; flex: none; object-fit: cover; aspect-ratio: 1; border-radius: 50%; background: var(--zj-surface); box-shadow: 0 2px 5px #20252138; }
.identity-avatar { inline-size: 50px; }
.identity-copy { flex: 1 1 9rem; min-inline-size: 0; overflow-wrap: anywhere; }
.identity-name { margin: 0 0 3px; font-size: 17px; line-height: 1.3; }
.identity-meta { margin: 0; color: var(--zj-heading-muted, #3b3d3b); font-size: 12px; line-height: 1.5; }
.identity-action, .identity-actions { margin-inline-start: auto; }
.identity-actions { justify-content: flex-end; gap: 6px; }
.editor-mark { flex: none; inline-size: 26px; block-size: 26px; }
.profile-form { display: grid; gap: 12px; }
.avatar-editor { display: flex; align-items: center; gap: 12px; padding: 12px; border-radius: var(--zj-radius, 10px); }
.editor-avatar { inline-size: 56px; }
.avatar-preview-copy p:first-child { margin: 0 0 3px; font-size: 14px; }
.reset-avatar { justify-self: start; margin-block-start: -6px; }
</style>
