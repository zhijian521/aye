<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'

import { chatError } from '../../contracts/agent-chat'
import { t } from '../../localization'
import { ConfirmDialog, IconButton, ZhijianIcons } from '../../ui'
import type { ChatSession } from './chat'
import { ContextMenu as SessionContextMenu } from '../../ui'
import SessionLinks from './SessionLinks.vue'

const { chat, active, previewStatus } = defineProps<{
    chat: ChatSession
    active: boolean
    previewStatus?: 'loading' | 'historyFailed'
}>()
const emit = defineEmits<{ select: [id: string] }>()
const { state } = chat
const menu = useTemplateRef('menu')
const deleting = ref('')
const error = ref<ReturnType<typeof chatError>>()
const items = computed(() =>
    state.chats
        .filter((item) => !item.archived || item.id === state.current)
        .sort((a, b) => Number(!!b.pinned && !b.archived) - Number(!!a.pinned && !a.archived))
        .map((item) => ({
            id: item.id,
            pinned: item.pinned && !item.archived,
            title: item.title || t('agent.chat.untitled'),
            status: state.running.has(item.id)
                ? chat.workbench?.cards
                      .get(state.running.get(item.id)!.requestId)
                      ?.some((card) => card.decide || card.retry)
                    ? t('agent.tool.preview')
                    : t('agent.chat.receiving')
                : state.unread.has(item.id)
                  ? t('agent.library.unread')
                  : undefined,
        })),
)
const displayed = computed(() =>
    !state.current && chat.hasDraft('')
        ? [
              {
                  id: '',
                  title: t(chat.assistant ? 'agent.assistant.fresh' : 'agent.chat.fresh'),
                  status: t('agent.library.draft'),
              },
              ...items.value,
          ]
        : items.value,
)
const deletingItem = computed(() => items.value.find((item) => item.id === deleting.value))
const locked = (id: string) =>
    !chat.editorId.value || chat.switchingLocked.value || state.managing || state.running.has(id)

watch(
    chat.editorId,
    () => {
        menu.value?.close()
        deleting.value = ''
        error.value = undefined
    },
    { flush: 'sync' },
)

function openMenu(event: MouseEvent | KeyboardEvent, id: string) {
    const item = state.chats.find((item) => item.id === id)
    if (!item || locked(id)) return
    void menu.value?.show(event, id, [
        ...(!item.archived
            ? [
                  {
                      id: item.pinned ? 'unpin' : 'pin',
                      label: t(item.pinned ? 'agent.nav.unpin' : 'agent.nav.pin'),
                      disabled: chat.temporary(id),
                  },
              ]
            : []),
        {
            id: item.archived ? 'restore' : 'archive',
            label: t(item.archived ? 'common.restore' : 'agent.library.archive'),
            disabled: chat.temporary(id),
        },
        { id: 'delete', label: t('agent.library.delete') },
    ])
}

async function apply(id: string, action: 'pin' | 'unpin' | 'archive' | 'restore' | 'delete') {
    const item = state.chats.find((item) => item.id === id)
    if (!item || locked(id)) return
    const editor = chat.editorId.value
    error.value = undefined
    try {
        await chat.manage(item, { action })
    } catch (reason) {
        if (editor === chat.editorId.value) error.value = chatError(reason)
    } finally {
        if (editor === chat.editorId.value) deleting.value = ''
    }
}

function choose(id: string, action: string) {
    if (action === 'delete') deleting.value = id
    else if (action === 'pin' || action === 'unpin' || action === 'archive' || action === 'restore')
        void apply(id, action)
}
</script>

<template>
    <SessionLinks
        :label="t(chat.assistant ? 'agent.nav.assistantSessions' : 'agent.chat.history')"
        :items="displayed"
        :selected="active ? state.current : undefined"
        :disabled="chat.switchingLocked.value"
        @select="emit('select', $event)"
        @menu="openMenu"
        :empty="
            previewStatus
                ? t(`agent.chat.${previewStatus}`)
                : state.loading
                  ? undefined
                  : t(chat.assistant ? 'agent.nav.noAssistantSessions' : 'agent.chat.empty')
        "
    >
        <template #item-actions="{ id, title }">
            <div class="agent-sidebar-actions" v-if="id && !locked(id)">
                <IconButton
                    size="sm"
                    :icon="ZhijianIcons.MoreHorizontalIcon"
                    :label="t('agent.nav.moreItem', { title })"
                    :title="t('agent.nav.more')"
                    aria-haspopup="menu"
                    :aria-expanded="menu?.openedId === id"
                    @click="openMenu($event, id)"
                />
            </div>
        </template>
    </SessionLinks>
    <SessionContextMenu ref="menu" @choose="choose" />
    <p v-if="error" role="alert" class="session-error">{{ t(`agent.chat.${error}`) }}</p>
    <ConfirmDialog
        v-if="deletingItem"
        :open="true"
        :busy="state.managing"
        :title="t('agent.library.delete')"
        :description="t('agent.library.deleteHint', { title: deletingItem.title })"
        :confirm-label="t('common.confirmDelete')"
        :cancel-label="t('common.cancel')"
        :close-label="t('common.closeDialog')"
        @update:open="deleting = ''"
        @confirm="apply(deletingItem.id, 'delete')"
    />
</template>

<style scoped>
.session-error {
    margin: 4px 0;
    color: var(--zj-status-danger-ink);
    font-size: var(--zj-text-caption, 12px);
}
</style>
