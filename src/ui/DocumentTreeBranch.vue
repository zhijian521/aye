<script setup lang="ts">
import { computed } from 'vue'
import { ChevronRightIcon, FileTextIcon } from './icons'
import { FolderIcon, FolderOpenIcon } from './icons'
import CountBadge from './CountBadge.vue'
import type { DocumentNode } from './types'

const props = withDefaults(
    defineProps<{
        nodes: readonly DocumentNode[]
        selected: string
        expanded: ReadonlySet<string>
        filtering: boolean
        level?: number
        toggleLabel?: (label: string, expanded: boolean) => string
    }>(),
    { level: 0 },
)

const guideEndIndex = computed(() => {
    if (props.level !== 1) return -1
    const selectedIndex = props.nodes.findIndex((node) => node.id === props.selected)
    return selectedIndex < 0 ? props.nodes.length - 1 : selectedIndex
})
const emit = defineEmits<{ activate: [node: DocumentNode]; toggle: [node: DocumentNode] }>()
</script>

<template>
    <ul class="tree-branch" :class="{ 'is-indented': level > 0 && level <= 3 }">
        <li
            v-for="(node, index) in nodes"
            :key="node.id"
            :class="{ 'guide-line': index < guideEndIndex, 'guide-end': index === guideEndIndex }"
        >
            <div class="tree-item" :class="{ 'has-kind': node.kind }">
                <button
                    v-if="node.kind === 'folder' && node.children?.length && !filtering"
                    type="button"
                    class="expand-folder"
                    :aria-label="
                        toggleLabel?.(node.label, expanded.has(node.id)) ??
                        `${expanded.has(node.id) ? '收起' : '展开'} ${node.label}`
                    "
                    :aria-expanded="expanded.has(node.id)"
                    @click="emit('toggle', node)"
                >
                    <ChevronRightIcon class="zj-icon" aria-hidden="true" />
                </button>
                <button
                    type="button"
                    class="tree-row"
                    :title="node.label"
                    :aria-current="selected === node.id ? 'true' : undefined"
                    :aria-expanded="!node.kind && node.children?.length ? expanded.has(node.id) : undefined"
                    @click="emit('activate', node)"
                >
                    <FileTextIcon v-if="node.kind === 'document'" class="zj-icon" aria-hidden="true" />
                    <FolderOpenIcon
                        v-else-if="expanded.has(node.id) && node.children?.length"
                        class="zj-icon"
                        aria-hidden="true"
                    />
                    <FolderIcon v-else class="zj-icon" aria-hidden="true" />
                    <span class="tree-label">{{ node.label }}</span>
                    <CountBadge v-if="node.count !== undefined" :count="node.count" />
                </button>
            </div>
            <Transition
                v-if="node.children?.length"
                name="zj-reveal"
                @before-leave="(el) => el.setAttribute('inert', '')"
                @before-enter="(el) => el.removeAttribute('inert')"
            >
                <div v-if="expanded.has(node.id)" class="zj-reveal">
                    <div class="zj-reveal-inner">
                        <DocumentTreeBranch
                            :nodes="node.children"
                            :selected="selected"
                            :expanded="expanded"
                            :filtering="filtering"
                            :level="level + 1"
                            :toggle-label="toggleLabel"
                            @activate="emit('activate', $event)"
                            @toggle="emit('toggle', $event)"
                        />
                    </div>
                </div>
            </Transition>
        </li>
    </ul>
</template>

<style scoped>
.tree-branch {
    --row-height: 28px;
    margin: 0;
    padding: 0;
    list-style: none;
}
.tree-branch.is-indented {
    padding-inline-start: 20px;
}
.guide-line,
.guide-end {
    --guide-top: -2px;
    position: relative;
}
.tree-branch > li:first-child {
    --guide-top: 5px;
}
.guide-line::before,
.guide-end::before {
    content: '';
    position: absolute;
    top: var(--guide-top);
    left: -7px;
    width: 6px;
    border-left: 1px solid #878787;
    pointer-events: none;
}
.guide-line::before {
    bottom: -2px;
}
.guide-end::before {
    height: calc(var(--row-height) / 2 - var(--guide-top));
    border-bottom: 1px solid #878787;
    border-bottom-left-radius: 6px;
}
.tree-branch > li:last-child > .tree-item > .tree-row {
    margin-bottom: 2.5px;
}
.tree-item {
    display: flex;
    align-items: center;
    min-inline-size: 0;
}
.has-kind:not(:has(.expand-folder)) {
    padding-inline-start: 24px;
}
.expand-folder {
    display: grid;
    place-items: center;
    flex: 0 0 28px;
    min-block-size: 28px;
    padding: 0;
    border: 0;
    border-radius: 5px;
    background: none;
}
.expand-folder:hover {
    background: var(--zj-control-track);
}
.expand-folder[aria-expanded='true'] svg {
    rotate: 90deg;
}
.tree-row {
    display: flex;
    align-items: center;
    gap: 8px;
    inline-size: 100%;
    min-inline-size: 0;
    min-block-size: var(--row-height);
    margin-block: 2px 4px;
    padding: 1px 3px 1px 9px;
    border: 0;
    border-radius: 6px;
    background: none;
    text-align: start;
    font-size: var(--zj-text-control, 13px);
    transition:
        background-color var(--zj-motion-fast, 140ms) ease-out,
        color var(--zj-motion-fast, 140ms) ease-out;
}
.tree-row .zj-icon {
    color: var(--zj-muted);
    inline-size: 15px;
    block-size: 15px;
}
.tree-row:hover,
.tree-row[aria-current] {
    background: var(--zj-row-hover, #24242419);
}
.tree-row[aria-current] .zj-icon {
    color: var(--zj-ink);
}
.tree-label {
    flex: 1;
    line-height: 18px;
    transform: translateY(1px);
    min-inline-size: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
</style>
