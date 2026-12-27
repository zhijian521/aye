<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { CheckIcon, ChevronRightIcon, FileTextIcon, FolderIcon, FolderOpenIcon } from './icons'
import CountBadge from './CountBadge.vue'
import DocumentTreeBranch from './DocumentTreeBranch.vue'
import type { DocumentNode } from './types'

const selected = defineModel<string>({ default: '' })
const expanded = defineModel<readonly string[]>('expanded', { default: () => [] })
const props = withDefaults(
    defineProps<{
        nodes: readonly DocumentNode[]
        query?: string
        explorer?: boolean
        editingId?: string
        editLabel?: string
        confirmLabel?: string
        contextId?: string
        editError?: string
        pending?: boolean
        label?: string
        emptyText?: string
        noMatchesText?: string
        toggleLabel?: (label: string, expanded: boolean) => string
    }>(),
    { label: 'Document folders', emptyText: 'No folders', noMatchesText: 'No matching folders' },
)
const emit = defineEmits<{
    context: [node: DocumentNode, event: MouseEvent | KeyboardEvent]
    rename: [node: DocumentNode]
    remove: [node: DocumentNode]
    commit: [title: string]
    cancel: []
    open: [node: DocumentNode]
}>()
const term = computed(() => props.query?.trim().toLocaleLowerCase() ?? '')

function filterNodes(nodes: readonly DocumentNode[], query: string): DocumentNode[] {
    return nodes.flatMap((node) => {
        if (node.label.toLocaleLowerCase().includes(query)) return [node]
        const children = filterNodes(node.children ?? [], query)
        return children.length ? [{ ...node, children }] : []
    })
}

const visibleNodes = computed(() => (term.value ? filterNodes(props.nodes, term.value) : props.nodes))

function openParents(nodes: readonly DocumentNode[], ids: Set<string>) {
    for (const node of nodes) {
        if (node.children?.length) {
            ids.add(node.id)
            openParents(node.children, ids)
        }
    }
    return ids
}

const visibleExpanded = computed(() => {
    const ids = new Set(expanded.value)
    return term.value ? openParents(visibleNodes.value, ids) : ids
})

function activate(node: DocumentNode) {
    selected.value = node.id
    if (!node.kind && node.children?.length) toggle(node)
}

function toggle(node: DocumentNode) {
    if (term.value) return
    expanded.value = visibleExpanded.value.has(node.id)
        ? expanded.value.filter((id) => id !== node.id)
        : [...expanded.value, node.id]
}
const root = useTemplateRef<HTMLElement>('root')
const name = ref('')
const cursor = ref('')
function folder(node: DocumentNode) {
    return node.kind === 'folder' || (!node.kind && !!node.children)
}
const rows = computed(() => {
    const result: { node: DocumentNode; parents: string[]; contains: boolean }[] = []
    function visit(nodes: readonly DocumentNode[], parents: string[], visible: boolean) {
        let contains = false
        for (const node of nodes) {
            const row = { node, parents, contains: false }
            if (visible) result.push(row)
            const open = visibleExpanded.value.has(node.id)
            const nested = node.children && visit(node.children, [...parents, node.id], visible && open)
            row.contains = !open && !!nested
            if (nested || node.id === selected.value) contains = true
        }
        return contains
    }
    visit(visibleNodes.value, [], true)
    return result
})
const focusId = computed(
    () =>
        [cursor.value, selected.value].find((id) => rows.value.some((row) => row.node.id === id)) ??
        rows.value[0]?.node.id,
)

function focusNode(id: string) {
    const button = Array.from(root.value?.querySelectorAll<HTMLButtonElement>('.tree-row') ?? []).find(
        (row) => row.dataset.id === id,
    )
    button?.focus({ preventScroll: true })
    button?.scrollIntoView({ block: 'nearest' })
}
defineExpose({ focusNode })

watch(
    () => props.editingId,
    async (id) => {
        if (!id) return
        name.value = rows.value.find((row) => row.node.id === id)?.node.label ?? ''
        await nextTick()
        const input = root.value?.querySelector('input')
        input?.focus()
        input?.select()
    },
    { immediate: true },
)
function enter(node: DocumentNode, recursive = false) {
    if (props.editingId) return
    if (!folder(node)) {
        selected.value = node.id
        emit('open', node)
    } else if (recursive && !term.value) {
        const ids = new Set(expanded.value)
        const remove = ids.has(node.id)
        function walk(item: DocumentNode) {
            if (!folder(item)) return
            if (remove) ids.delete(item.id)
            else ids.add(item.id)
            item.children?.forEach(walk)
        }
        walk(node)
        expanded.value = [...ids]
    } else toggle(node)
}
function keyboard(event: KeyboardEvent, index: number) {
    if (props.editingId) return
    const { node, parents } = rows.value[index]
    const key = event.key
    if (key === 'ContextMenu' || (event.shiftKey && key === 'F10')) emit('context', node, event)
    else if (key === 'F2') emit('rename', node)
    else if (key === 'Delete') emit('remove', node)
    else if (key === 'ArrowRight') {
        if (folder(node) && !visibleExpanded.value.has(node.id)) toggle(node)
        else if (node.children?.length) focusNode(node.children[0].id)
    } else if (key === 'ArrowLeft') {
        if (folder(node) && visibleExpanded.value.has(node.id)) toggle(node)
        else if (parents.length) focusNode(parents[parents.length - 1])
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) {
        const at = key === 'Home' ? 0 : key === 'End' ? rows.value.length - 1 : index + (key === 'ArrowUp' ? -1 : 1)
        if (rows.value[at]) focusNode(rows.value[at].node.id)
    } else return
    event.preventDefault()
    event.stopPropagation()
}
</script>

<template>
    <section ref="root" class="document-tree" :aria-label="label">
        <ul v-if="explorer && visibleNodes.length" class="explorer">
            <li
                v-for="({ node, parents, contains }, index) in rows"
                :key="node.id"
                :style="{ '--indent': Math.min(parents.length, 12) }"
                :class="{ 'is-current': selected === node.id, 'has-menu': contextId === node.id }"
                @contextmenu.stop="editingId || emit('context', node, $event)"
            >
                <div v-if="editingId === node.id" class="tree-edit">
                    <input
                        v-model="name"
                        :aria-label="editLabel"
                        :aria-invalid="!!editError"
                        :readonly="pending"
                        maxlength="80"
                        @keydown.enter.stop.prevent="!$event.isComposing && !pending && emit('commit', name)"
                        @keydown.esc.stop.prevent="!$event.isComposing && !pending && emit('cancel')"
                    />
                    <button
                        v-if="confirmLabel"
                        type="button"
                        :aria-label="confirmLabel"
                        :disabled="pending"
                        @click="emit('commit', name)"
                    >
                        <CheckIcon class="zj-icon" aria-hidden="true" />
                    </button>
                    <small v-if="editError" role="alert">{{ editError }}</small>
                </div>
                <template v-else>
                    <button
                        v-if="folder(node)"
                        type="button"
                        class="tree-arrow"
                        tabindex="-1"
                        :aria-label="toggleLabel?.(node.label, visibleExpanded.has(node.id)) ?? node.label"
                        :aria-expanded="visibleExpanded.has(node.id)"
                        @click="enter(node, $event.altKey)"
                        @keydown="keyboard($event, index)"
                    >
                        <ChevronRightIcon class="zj-icon" aria-hidden="true" />
                    </button>
                    <button
                        type="button"
                        class="tree-row"
                        :data-id="node.id"
                        :tabindex="focusId === node.id ? 0 : -1"
                        :aria-expanded="folder(node) ? visibleExpanded.has(node.id) : undefined"
                        :aria-current="selected === node.id ? 'true' : undefined"
                        :title="node.label"
                        @focus="cursor = node.id"
                        @click="enter(node, $event.altKey)"
                        @keydown="keyboard($event, index)"
                    >
                        <component
                            :is="
                                node.icon ??
                                (folder(node)
                                    ? visibleExpanded.has(node.id)
                                        ? FolderOpenIcon
                                        : FolderIcon
                                    : FileTextIcon)
                            "
                            class="zj-icon"
                            aria-hidden="true"
                        />
                        <span class="tree-label"
                            >{{ node.label }}<small v-if="node.description">{{ node.description }}</small></span
                        >
                        <CountBadge v-if="node.count !== undefined" :count="node.count" />
                        <span v-if="contains" class="tree-dot" aria-hidden="true" />
                    </button>
                    <div v-if="$slots.actions && !editingId" class="tree-actions">
                        <slot name="actions" :node="node" />
                    </div>
                </template>
            </li>
        </ul>
        <DocumentTreeBranch
            v-else-if="visibleNodes.length"
            :nodes="visibleNodes"
            :selected="selected"
            :expanded="visibleExpanded"
            :filtering="!!term"
            :toggle-label="toggleLabel"
            @activate="activate"
            @toggle="toggle"
        />
        <p v-else class="empty-tree" role="status">{{ term ? noMatchesText : emptyText }}</p>
    </section>
</template>

<style scoped>
.document-tree {
    border: 1px solid var(--zj-border);
    border-top-color: var(--zj-border, #2426251c);
    border-radius: var(--zj-radius);
    padding: 6px 6px 0;
}
.empty-tree {
    margin: 5px 4px 11px;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption, 12px);
}
.explorer {
    padding: 0;
    margin: 0;
    list-style: none;
    container-type: inline-size;
}
.explorer li {
    --step: clamp(6px, calc((100cqi - 128px) / 12), 15px);
    --offset: min(calc(var(--indent) * 15px), calc(var(--indent) * var(--step) + 32px), max(0px, 100cqi - 130px));
    display: flex;
    align-items: center;
    position: relative;
    min-inline-size: 0;
    padding-inline-start: var(--offset);
    margin-block: 1px;
    border-radius: 6px;
}
.explorer li::before {
    content: '';
    position: absolute;
    inset: 0 auto 0 0;
    width: var(--offset);
    background: repeating-linear-gradient(to right, transparent 0 8px, var(--zj-border) 8px 9px, transparent 9px 15px);
    pointer-events: none;
}
.explorer li.has-menu {
    outline: 1px solid var(--zj-focus);
    outline-offset: -1px;
}
.explorer li:hover {
    background: var(--zj-row-hover);
}
.explorer li.is-current {
    background: color-mix(in srgb, var(--zj-accent) 68%, transparent);
}
.explorer button {
    display: flex;
    align-items: center;
    min-block-size: 32px;
    padding: 0;
    background: transparent;
    border: 0;
    min-inline-size: 0;
    border-radius: 5px;
    color: inherit;
    outline-offset: -2px;
}
.explorer .tree-row {
    flex: 1;
    gap: 6px;
    padding-inline-end: 6px;
    font-size: var(--zj-text-control, 13px);
    text-align: start;
}
.explorer .tree-row:first-child {
    padding-inline-start: 20px;
}
.explorer .zj-icon {
    flex: none;
    inline-size: 16px;
    block-size: 16px;
    color: var(--zj-muted);
}
.tree-arrow {
    flex: 0 0 20px;
    justify-content: center;
}
.tree-arrow[aria-expanded='true'] svg {
    rotate: 90deg;
}
.tree-label,
.tree-label small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.tree-label small {
    display: block;
    font-size: var(--zj-text-caption);
    color: var(--zj-muted);
}
.tree-dot {
    flex: none;
    margin-inline-start: auto;
    inline-size: 6px;
    block-size: 6px;
    background: var(--zj-focus);
    border-radius: 50%;
}
.tree-actions {
    display: none;
    align-items: center;
}
li:is(:hover, :focus-within) .tree-actions {
    display: flex;
}
@media (hover: none) {
    .tree-actions {
        display: flex;
    }
}
.tree-edit {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 3px;
    flex: 1;
    min-inline-size: 0;
    padding: 3px;
}
.tree-edit input {
    width: 100%;
    padding: 4px 7px;
    border: 1px solid var(--zj-focus);
    border-radius: 5px;
    background: var(--zj-select-menu, Canvas);
    color: inherit;
}
.tree-edit button {
    justify-content: center;
    inline-size: 23px;
}
.tree-edit small {
    grid-column: 1 / -1;
    color: var(--zj-status-danger-ink);
}
</style>
