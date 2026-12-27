<script setup lang="ts">
import { computed, watch } from 'vue'
import { SidebarNav } from '../ui'
import type { WorkspacePage } from './pages'

const props = defineProps<{
    sidebar: WorkspacePage['sidebar']
    selected: string
    floating?: boolean
    open?: boolean
}>()
const emit = defineEmits<{ select: [id: string]; done: [] }>()
const children = ({ id }: { id: string }) => props.sidebar.renderItemChildren?.(id, done)
const actions = ({ id }: { id: string }) => props.sidebar.renderItemActions?.(id, done)
const shortcuts = () => props.sidebar.renderShortcuts?.(done)
const footer = () => props.sidebar.renderFooter?.(done)
const custom = () => props.sidebar.render?.(done)

function done() {
    emit('done')
}

const selection = computed(() => (props.sidebar.itemExpanded?.(props.selected) === undefined ? props.selected : ''))

// 分组使用受控值，避免折叠按钮变成选中页。重复点击当前页也会触发 select。
function toggleGroup(id: string) {
    if (props.sidebar.itemExpanded?.(id) !== undefined) props.sidebar.toggleItem?.(id)
}

function selectPage(id: string) {
    if (props.sidebar.itemExpanded?.(id) === undefined) emit('select', id)
}

watch(
    () => props.open,
    (open, _, cleanup) => {
        if (!open || !props.sidebar.preview) return
        const preview = props.sidebar.preview
        preview(true)
        cleanup(() => preview(false))
    },
    { immediate: true },
)
</script>

<template>
    <component v-if="sidebar.render" :is="custom" />
    <div
        v-else
        class="workspace-sidebar"
        :class="{ 'has-shortcuts': sidebar.renderShortcuts, 'has-footer': sidebar.renderFooter }"
    >
        <component v-if="sidebar.renderShortcuts" :is="shortcuts" />
        <SidebarNav
            :model-value="selection"
            @prepare="sidebar.prepare?.($event)"
            :label="sidebar.label"
            :groups="sidebar.groups"
            :item-expanded="sidebar.itemExpanded"
            @update:model-value="toggleGroup"
            @select="selectPage"
        >
            <template v-if="sidebar.renderItemActions" #item-actions="{ id }">
                <component :is="actions" :id="id" />
            </template>
            <template v-if="sidebar.renderItemChildren" #item-children="{ id }">
                <component :is="children" :id="id" />
            </template>
        </SidebarNav>
        <component v-if="sidebar.renderFooter" :is="footer" />
    </div>
</template>
