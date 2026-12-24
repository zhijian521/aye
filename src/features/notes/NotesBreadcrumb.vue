<script setup lang="ts">
import { t } from '../../localization'
import { ChevronRightIcon } from '../../ui/icons'

defineProps<{ folders: readonly { id: string; title: string }[] }>()
const emit = defineEmits<{ navigate: [id: string] }>()
</script>

<template>
    <nav class="notes-breadcrumb" :aria-label="t('notes.path')">
        <ol>
            <li>
                <button type="button" @click="emit('navigate', '')">{{ t('notes.root') }}</button>
            </li>
            <li v-for="folder in folders" :key="folder.id">
                <ChevronRightIcon class="zj-icon" aria-hidden="true" />
                <button type="button" @click="emit('navigate', folder.id)">{{ folder.title }}</button>
            </li>
        </ol>
    </nav>
</template>

<style scoped>
.notes-breadcrumb {
    min-inline-size: 0;
}
.notes-breadcrumb ol {
    display: flex;
    gap: 6px;
    overflow-x: auto;
    scrollbar-width: none;
    margin: 0;
    padding: 0;
    list-style: none;
}
.notes-breadcrumb li {
    display: flex;
    align-items: center;
    flex: none;
    gap: 6px;
    min-inline-size: 0;
}
.notes-breadcrumb .zj-icon {
    flex: none;
    inline-size: 11px;
    block-size: 11px;
}
.notes-breadcrumb button {
    min-inline-size: 0;
    border: 0;
    border-radius: 3px;
    padding: 2px 0;
    background: transparent;
    color: inherit;
    text-align: start;
    white-space: nowrap;
    cursor: pointer;
}
.notes-breadcrumb button:focus-visible {
    outline-offset: -1px;
}
.notes-breadcrumb button:hover {
    text-decoration: underline;
}
</style>
