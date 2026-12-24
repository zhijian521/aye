<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'

import { t } from '../../localization'
import { IconButton, SegmentedControl, ZhijianIcons } from '../../ui'
import type { ChatSession } from './chat'
import { AssistantIcon, ConversationIcon } from './workspace-icons'

const props = defineProps<{
    chat: ChatSession
    title: string
    mode: string
    active: boolean
    choosingDisabled?: boolean
}>()
const emit = defineEmits<{ select: [id: string]; open: [search: boolean]; addProject: [] }>()

function open(search: boolean) {
    const { chat } = props
    if ((props.active && !chat.editorId.value) || chat.switchingLocked.value) return
    emit('open', search)
}

function shortcut(event: KeyboardEvent) {
    if (
        !props.active ||
        !event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        event.isComposing ||
        event.defaultPrevented ||
        document.querySelector('dialog:modal')
    )
        return
    const search = event.key.toLowerCase() === 'k' && !event.shiftKey
    if (!search && !(event.key.toLowerCase() === 'o' && event.shiftKey)) return
    event.preventDefault()
    if (!event.repeat) open(search)
}
onMounted(() => window.addEventListener('keydown', shortcut))
onBeforeUnmount(() => window.removeEventListener('keydown', shortcut))
</script>

<template>
    <header class="agent-shortcuts">
        <h2>{{ title }}</h2>
        <IconButton
            :icon="ZhijianIcons.SearchIcon"
            :disabled="(active && !chat.editorId.value) || chat.switchingLocked.value"
            :label="t('agent.controls.search')"
            :title="t('agent.controls.search') + ' · Ctrl + K'"
            aria-keyshortcuts="Control+K"
            @click="open(true)"
        />
        <IconButton
            v-if="mode === 'agent-development'"
            :icon="ZhijianIcons.PlusIcon"
            :disabled="choosingDisabled"
            :label="t('agent.nav.addProject')"
            :title="t('agent.nav.addProject')"
            @click="emit('addProject')"
        />
        <IconButton
            v-else
            :icon="ZhijianIcons.PencilIcon"
            :disabled="(active && !chat.editorId.value) || chat.switchingLocked.value"
            :label="t(chat.assistant ? 'agent.assistant.fresh' : 'agent.chat.fresh')"
            :title="t(chat.assistant ? 'agent.assistant.fresh' : 'agent.chat.fresh') + ' · Ctrl + Shift + O'"
            aria-keyshortcuts="Control+Shift+O"
            @click="open(false)"
        />
    </header>
    <SegmentedControl
        class="agent-modes"
        :model-value="mode"
        :label="t('agent.controls.mode')"
        :options="[
            { value: 'agent-chat', icon: ConversationIcon, label: t('agent.chat.title') },
            { value: 'agent-assistant', icon: AssistantIcon, label: t('agent.controls.assistant') },
            { value: 'agent-development', icon: ZhijianIcons.CodeIcon, label: t('agent.controls.develop') },
        ]"
        @update:model-value="(id) => emit('select', id)"
    />
</template>

<style scoped>
.agent-shortcuts {
    display: flex;
    align-items: center;
    gap: var(--zj-space-xs);
    margin-block-end: var(--zj-space-sm);
    padding-inline-start: var(--zj-space-sm);
}
.agent-modes {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    margin-block-end: var(--zj-space-md);
}
.agent-modes :deep(.segment-face) {
    gap: 4px;
    padding-inline: 1px;
    white-space: nowrap;
}
.agent-modes :deep(.segment-face .zj-icon) {
    inline-size: 14px;
    block-size: 14px;
    flex: none;
}
@media (width < 1280px) {
    .agent-modes :deep(.segment-face) {
        gap: 2px;
    }
    .agent-modes :deep(.segment-face .zj-icon) {
        inline-size: 12px;
        block-size: 12px;
    }
    .agent-modes:lang(en) :deep(.segment-face .zj-icon) {
        display: none;
    }
}
.agent-shortcuts h2 {
    flex: 1;
    min-inline-size: 0;
    margin: 0;
    font-weight: 400;
    font-size: var(--zj-text-body);
}
.agent-shortcuts .icon-button {
    color: var(--zj-muted);
}
.agent-shortcuts .icon-button:hover {
    color: var(--zj-sidebar-icon-detail);
}
@media (width < 1280px) {
    .agent-shortcuts {
        gap: 0;
        --zj-control-height: 28px;
    }
    .agent-shortcuts h2 {
        font-size: var(--zj-text-control);
    }
}
</style>
