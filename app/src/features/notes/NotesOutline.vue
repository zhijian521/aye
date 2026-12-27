<script setup lang="ts">
import { computed } from 'vue'
import { t } from '../../localization'
import { markdownHeadings } from '../../shared/markdown/render'

const props = defineProps<{ source?: string; locked: boolean }>()
const emit = defineEmits<{ jump: [line: number, index: number] }>()
const headings = computed(() => (props.source ? markdownHeadings(props.source) : []))
</script>

<template>
    <nav class="outline" :aria-label="t('notes.outline')">
        <p v-if="!headings.length" role="status">
            {{ t(locked ? 'notes.unlockOutline' : source === undefined ? 'notes.chooseNote' : 'notes.noHeadings') }}
        </p>
        <button
            v-for="(heading, index) in headings"
            :key="heading.line"
            type="button"
            :title="heading.label"
            :style="{ paddingInlineStart: (heading.level - 1) * 12 + 6 + 'px' }"
            @click="emit('jump', heading.line, index)"
        >
            <small>H{{ heading.level }}</small
            ><span>{{ heading.label || t('notes.untitled') }}</span>
        </button>
    </nav>
</template>

<style scoped>
.outline {
    min-block-size: 0;
    overflow: auto;
    padding: 8px;
}
.outline button {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 7px;
    border: 0;
    text-align: start;
    font-size: var(--zj-text-control);
    border-radius: 6px;
    background: transparent;
}
.outline button:hover {
    background: var(--zj-row-hover);
}
.outline span {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
}
.outline small,
.outline p {
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
}
.outline p {
    margin: 12px 8px;
}
</style>
