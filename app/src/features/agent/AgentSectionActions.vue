<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'

import { t } from '../../localization'
import { IconButton, ZhijianIcons } from '../../ui'
import { ContextMenu as SessionContextMenu } from '../../ui'
import type { ChatSession } from './chat'
import './sidebar-actions.css'

const props = defineProps<{
    section: string
    current: boolean
    expanded: boolean
    addLabel?: string
    addDisabled?: boolean
    chat?: ChatSession
}>()
const emit = defineEmits<{ add: []; toggle: [] }>()
const menu = useTemplateRef('menu')
const libraryLocked = computed(
    () => !props.chat?.editorId.value || props.chat.switchingLocked.value || props.chat.state.loading,
)
const moreLabel = computed(() => {
    const label = t('agent.nav.moreSection', { section: props.section })
    const unread = props.chat?.state.unread.size
    return unread ? label + ' · ' + t('agent.library.unreadCount', { count: unread }) : label
})

function openMenu(event: MouseEvent) {
    const chatActions = props.chat
        ? [{ id: 'library', label: t('agent.library.open'), disabled: libraryLocked.value }]
        : []
    void menu.value?.show(event, props.section, [
        ...chatActions,
        {
            id: 'toggle',
            label: t(props.expanded ? 'agent.nav.collapseSection' : 'agent.nav.expandSection', {
                section: props.section,
            }),
        },
    ])
}

function choose(_section: string, action: string) {
    if (action === 'toggle') emit('toggle')
    if (action === 'library' && !libraryLocked.value && props.chat) props.chat.state.libraryOpen = true
}
</script>

<template>
    <div class="agent-sidebar-actions" :data-current="current || undefined">
        <IconButton
            size="sm"
            :icon="ZhijianIcons.MoreHorizontalIcon"
            :label="moreLabel"
            :title="moreLabel"
            aria-haspopup="menu"
            :aria-expanded="menu?.opened ?? false"
            @click="openMenu"
        />
        <IconButton
            v-if="addLabel"
            size="sm"
            :icon="ZhijianIcons.PlusIcon"
            :label="addLabel"
            :title="addLabel"
            :disabled="addDisabled"
            @click="emit('add')"
        />
    </div>
    <SessionContextMenu ref="menu" @choose="choose" />
</template>
