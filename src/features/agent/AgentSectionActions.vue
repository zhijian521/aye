<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue'

import { t } from '../../localization'
import { IconButton, ZhijianIcons } from '../../ui'
import ChatLibrary from './ChatLibrary.vue'
import SessionContextMenu from './SessionContextMenu.vue'
import type { ChatSession } from './chat'
import './sidebar-actions.css'

const props = defineProps<{ section: string; expanded: boolean; addLabel?: string; addDisabled?: boolean; chat?: ChatSession }>()
const emit = defineEmits<{ add: []; toggle: []; selectChat: [] }>()
const menu = useTemplateRef('menu')
const showLibrary = ref(false)
const libraryLocked = computed(() => !props.chat?.editorId.value || props.chat.switchingLocked.value || props.chat.state.loading)
const moreLabel = computed(() => {
  const label = t('agent.nav.moreSection', { section: props.section })
  const unread = props.chat?.state.unread.size
  return unread ? label + ' · ' + t('agent.library.unreadCount', { count: unread }) : label
})

function openMenu(event: MouseEvent) {
  const chatActions = props.chat ? [{ id: 'library', label: t('agent.library.open'), disabled: libraryLocked.value }] : []
  void menu.value?.show(event, props.section, [...chatActions, {
    id: 'toggle', label: t(props.expanded ? 'agent.nav.collapseSection' : 'agent.nav.expandSection', { section: props.section }),
  }])
}

function choose(_section: string, action: string) {
  if (action === 'toggle') emit('toggle')
  if (action === 'library' && !libraryLocked.value) showLibrary.value = true
}
</script>

<template>
  <div class="agent-sidebar-actions">
    <IconButton v-if="addLabel" size="sm" :icon="ZhijianIcons.PlusIcon" :label="addLabel" :title="addLabel"
      :disabled="addDisabled" @click="emit('add')" />
    <IconButton size="sm" :icon="ZhijianIcons.MoreHorizontalIcon" :label="moreLabel" :title="moreLabel"
      aria-haspopup="menu" :aria-expanded="menu?.opened ?? false" @click="openMenu" />
  </div>
  <SessionContextMenu ref="menu" @choose="choose" />
  <ChatLibrary v-if="chat" v-model:open="showLibrary" :chat="chat" :edit-id="chat.editorId.value" @select="emit('selectChat')" />
</template>
