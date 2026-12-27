<script setup lang="ts">
import { computed } from 'vue'
import type { NoteExcerpt, NotesEntry } from '../../contracts/notes'
import { activeLocale, t } from '../../localization'
import NoteCover from './NoteCover.vue'

defineProps<{ recent: readonly NotesEntry[]; excerpts: readonly (NoteExcerpt | undefined)[] }>()
const emit = defineEmits<{ openNote: [id: string] }>()
const noteDateFormat = computed(() => new Intl.DateTimeFormat(activeLocale.value, { month: 'numeric', day: 'numeric' }))
</script>

<template>
    <ul class="item-list recent-list">
        <li v-for="(note, index) in recent" :key="note.id">
            <button type="button" class="note-action" :title="note.title" @click="emit('openNote', note.id)">
                <NoteCover :encrypted="excerpts[index]?.encrypted" />
                <span class="note-copy">
                    <span class="note-top"
                        ><span class="item-label">{{ note.title }}</span>
                        <span class="item-meta">{{ noteDateFormat.format(note.updatedAt) }}</span></span
                    >
                    <span v-if="excerpts[index]?.encrypted" class="item-meta excerpt">{{ t('notes.encrypted') }}</span>
                    <span v-else-if="excerpts[index]?.text" class="item-meta excerpt">{{ excerpts[index].text }}</span>
                </span>
            </button>
        </li>
    </ul>
</template>

<style scoped src="./dashboard-list.css"></style>
<style scoped>
.note-action {
    gap: 8px;
    block-size: 100%;
}
.note-action:hover {
    background: var(--zj-row-hover);
}
.note-copy {
    flex: 1;
    min-inline-size: 0;
}
.note-top {
    display: flex;
    align-items: baseline;
    gap: 8px;
}
.excerpt {
    display: block;
    margin-block-start: 5px;
}
@media (height < 740px) {
    .note-action {
        padding-block: 1px;
        line-height: 1.12;
    }
    .excerpt {
        margin-block-start: 2px;
    }
}
</style>
