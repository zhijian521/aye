<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'

import { chatError, type ChatChange, type ChatError, type ChatSummary } from '../../contracts/agent-chat'
import { formatDateTime, t } from '../../localization'
import { Button, ConfirmDialog, Dialog, IconButton, InlineNotice, SearchField, SelectField, TextField, ZhijianIcons } from '../../ui'
import type { ChatSession } from './chat'

const props = defineProps<{ chat: ChatSession; editId: string; locked: boolean }>()
const emit = defineEmits<{ select: [] }>()
const { state } = props.chat
const open = ref(false)
const query = ref('')
const group = ref('')
const archived = ref(false)
const editing = ref<ChatSummary>()
const deleting = ref<ChatSummary>()
const title = ref('')
const groupName = ref('')
const error = ref<ChatError>()
const groupList = useId()
const groups = computed(() => [...new Set(state.chats.map(item => item.group).filter(Boolean))].sort())
const options = computed(() => [{ value: '', label: t('agent.library.all') }, ...groups.value.map(label => ({ value: label, label }))])
const results = computed(() => {
  const term = query.value.trim().toLowerCase()
  return state.chats.filter(item => !!item.archived === archived.value && (!group.value || group.value === item.group)
    && [item.title, item.group, item.profile?.model, item.profile?.baseUrl].some(value => value?.toLowerCase().includes(term)))
})

watch(() => props.editId, () => { open.value = false })
watch(open, () => {
  query.value = group.value = ''
  editing.value = deleting.value = undefined
  archived.value = false
  error.value = undefined
})

function edit(item: ChatSummary) {
  editing.value = item
  title.value = item.title
  groupName.value = item.group ?? ''
}

async function apply(item: ChatSummary, change: ChatChange) {
  if (state.managing) return
  error.value = undefined
  try {
    await props.chat.manage(item, change)
    editing.value = undefined
    if (!groups.value.includes(group.value)) group.value = ''
  } catch (reason) {
    error.value = chatError(reason)
  } finally {
    deleting.value = undefined
  }
}

function select(item: ChatSummary) {
  open.value = false
  emit('select')
  if (item.id !== state.current) void props.chat.select(item.id)
}
</script>

<template>
  <IconButton size="sm" :icon="ZhijianIcons.FolderOpenIcon" :label="state.unread.size
    ? t('agent.library.open') + ' · ' + t('agent.library.unreadCount', { count: state.unread.size })
    : t('agent.library.open')" :title="t('agent.library.open')" :disabled="locked || !editId" @click="open = true" />
  <Dialog v-if="open" v-model:open="open" class="chat-library" :title="t('agent.library.open')" :dismissible="!state.managing"
    :close-label="t('common.closeDialog')">
    <div class="filters">
      <SearchField v-model="query" :label="t('common.search')" :placeholder="t('agent.library.search')" />
      <SelectField v-model="group" :label="t('agent.library.group')" :options="options" />
    </div>
    <div class="tabs">
      <Button size="sm" :aria-pressed="!archived" :variant="archived ? 'ghost' : 'secondary'" @click="archived = false">{{ t('agent.library.recent') }}</Button>
      <Button size="sm" :aria-pressed="archived" :variant="archived ? 'secondary' : 'ghost'" @click="archived = true">{{ t('agent.library.archived') }}</Button>
    </div>
    <InlineNotice v-if="error" tone="warning" role="alert">{{ t(`agent.chat.${error}`) }}</InlineNotice>
    <p v-if="!results.length" role="status">{{ t('agent.library.empty') }}</p>
    <section v-for="item in results" :key="item.id" :aria-label="item.title" class="entry">
      <form v-if="editing?.id === item.id" @submit.prevent="apply(item, { action: 'edit', title, group: groupName })">
        <TextField v-model="title" :label="t('agent.library.title')" maxlength="120" />
        <TextField v-model="groupName" :label="t('agent.library.group')" :list="groupList" maxlength="40" />
        <datalist :id="groupList"><option v-for="name in groups" :key="name" :value="name" /></datalist>
        <div class="buttons">
          <Button size="sm" :disabled="state.managing" @click="editing = undefined">{{ t('common.cancel') }}</Button>
          <Button size="sm" type="submit" variant="primary" :loading="state.managing" :disabled="!title.trim()">{{ t('common.save') }}</Button>
        </div>
      </form>
      <template v-else>
        <button class="open-chat" type="button" :aria-current="item.id === state.current || undefined" :disabled="state.managing" @click="select(item)">
          <span>{{ item.title || t('agent.chat.untitled') }}</span>
          <small>{{ [item.group, item.profile?.model, formatDateTime(new Date(item.updated).toISOString())].filter(Boolean).join(' · ') }}</small>
          <small v-if="state.running.has(item.id)">{{ t('agent.chat.receiving') }}</small>
          <small v-if="state.unread.has(item.id)">{{ t('agent.library.unread') }}</small>
          <small v-if="chat.hasDraft(item.id)">{{ t('agent.library.draft') }}</small>
        </button>
        <div class="buttons" v-if="!state.running.has(item.id)">
          <Button size="sm" variant="ghost" :disabled="state.managing || chat.temporary(item.id)" @click="edit(item)">{{ t('common.edit') }}</Button>
          <Button size="sm" variant="ghost" :disabled="state.managing || chat.temporary(item.id)" @click="apply(item, { action: item.archived ? 'restore' : 'archive' })">
            {{ t(item.archived ? 'common.restore' : 'agent.library.archive') }}
          </Button>
          <Button size="sm" variant="ghost" :disabled="state.managing" :aria-label="t('agent.library.delete')" @click="deleting = item">
            <template #icon><ZhijianIcons.TrashIcon class="zj-icon" /></template>
          </Button>
        </div>
      </template>
    </section>
    <ConfirmDialog v-if="deleting" :open="true" :title="t('agent.library.delete')" :busy="state.managing"
      :description="t('agent.library.deleteHint', { title: deleting.title || t('agent.chat.untitled') })"
      :confirm-label="t('common.confirmDelete')" :cancel-label="t('common.cancel')" :close-label="t('common.closeDialog')"
      @update:open="deleting = undefined" @confirm="apply(deleting, { action: 'delete' })" />
  </Dialog>
</template>

<style scoped>
.chat-library { margin: 0; inset: 0 auto 0 0; block-size: 100dvh; max-block-size: 100dvh; border-radius: 0 14px 14px 0; }
.chat-library :deep(.zj-dialog-frame) { max-block-size: 100dvh; }
.filters { display: grid; align-items: end; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr); gap: 10px; }
.tabs, .entry, .buttons { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; }
.tabs { margin-block: 12px; }
.entry { border-block-start: 1px solid var(--zj-border); padding-block: 10px; justify-content: space-between; }
.open-chat { display: grid; gap: 4px; flex: 1 1 13rem; min-inline-size: 0; text-align: start; background: transparent; color: var(--zj-ink); border: 0; font: inherit; font-size: 14px; padding: 6px; cursor: pointer; overflow-wrap: anywhere; border-radius: var(--zj-radius); }
.open-chat:is(:hover, [aria-current=true]) { background: var(--zj-control-track); }
small, p { color: var(--zj-heading-muted); font-size: 12px; }
form { display: grid; gap: 10px; flex: 1; min-inline-size: 0; }
.buttons { margin-inline-start: auto; }
</style>
