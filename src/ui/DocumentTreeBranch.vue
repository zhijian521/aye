<script setup lang="ts">
import { computed } from 'vue'
import { FolderIcon, FolderOpenIcon } from './icons'
import CountBadge from './CountBadge.vue'
import type { DocumentNode } from './types'

const props = withDefaults(defineProps<{
  nodes: readonly DocumentNode[]
  selected: string
  expanded: ReadonlySet<string>
  level?: number
}>(), { level: 0 })

const guideEndIndex = computed(() => {
  if (props.level !== 1) return -1
  const selectedIndex = props.nodes.findIndex((node) => node.id === props.selected)
  return selectedIndex < 0 ? props.nodes.length - 1 : selectedIndex
})
const emit = defineEmits<{ activate: [node: DocumentNode] }>()
</script>

<template>
  <ul class="tree-branch">
    <li v-for="(node, index) in nodes" :key="node.id"
      :class="{ 'guide-line': index < guideEndIndex, 'guide-end': index === guideEndIndex }">
      <button type="button" class="tree-row"
        :aria-current="selected === node.id ? 'true' : undefined"
        :aria-expanded="node.children?.length ? expanded.has(node.id) : undefined"
        @click="emit('activate', node)">
        <FolderOpenIcon v-if="expanded.has(node.id) && node.children?.length" class="zj-icon" aria-hidden="true" />
        <FolderIcon v-else class="zj-icon" aria-hidden="true" />
        <span class="tree-label">{{ node.label }}</span>
        <CountBadge v-if="node.count !== undefined" :count="node.count" />
      </button>
      <Transition v-if="node.children?.length" name="zj-reveal" @before-leave="el => el.setAttribute('inert', '')" @before-enter="el => el.removeAttribute('inert')">
        <div v-if="expanded.has(node.id)" class="zj-reveal">
          <div class="zj-reveal-inner"><DocumentTreeBranch :nodes="node.children" :selected="selected" :expanded="expanded" :level="level + 1" @activate="emit('activate', $event)" /></div>
        </div>
      </Transition>
    </li>
  </ul>
</template>

<style scoped>
.tree-branch { --row-height: 25px; margin: 0; padding: 0; list-style: none; }
.tree-branch .tree-branch { padding-left: 20px; }
.guide-line, .guide-end { --guide-top: -2px; position: relative; }
.tree-branch > li:first-child { --guide-top: 5px; }
.guide-line::before, .guide-end::before {
  content: '';
  position: absolute;
  top: var(--guide-top);
  left: -7px;
  width: 6px;
  border-left: 1px solid #878787;
  pointer-events: none;
}
.guide-line::before { bottom: -2px; }
.guide-end::before {
  height: calc(var(--row-height) / 2 - var(--guide-top));
  border-bottom: 1px solid #878787;
  border-bottom-left-radius: 6px;
}
.tree-branch > li:last-child > .tree-row { margin-bottom: 2.5px; }
.tree-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: var(--row-height);
  margin-block: 2px 4px;
  padding: 1px 3px 1px 9px;
  border: 0;
  border-radius: 6px;
  background: none;
  text-align: left;
  font-size: 12.5px;
  letter-spacing: -.2px;
  transition: background-color var(--zj-motion-fast, 140ms) ease-out, color var(--zj-motion-fast, 140ms) ease-out;
}
.tree-row .zj-icon { color: var(--zj-muted); width: 15px; height: 15px; }
.tree-row:hover, .tree-row[aria-current] { background: #24242419; }
.tree-row[aria-current] .zj-icon { color: var(--zj-ink); }
.tree-label { flex: 1; line-height: 18px; transform: translateY(1px); min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>
