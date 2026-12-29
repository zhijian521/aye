<script setup lang="ts">
import { computed, nextTick, useTemplateRef, watch } from 'vue'
import { ContextMenu, ZhijianIcons } from '../../ui'
import type { NoteExcerpt, NotesEntry } from '../../contracts/notes'
import { activeLocale, t } from '../../localization'
import NoteCover from './NoteCover.vue'

const props = defineProps<{
    recent: readonly NotesEntry[]
    excerpts: readonly (NoteExcerpt | undefined)[]
    pinned: readonly string[]
}>()
const emit = defineEmits<{ openNote: [id: string]; togglePin: [id: string] }>()
const menu = useTemplateRef<InstanceType<typeof ContextMenu>>('menu')
const list = useTemplateRef<HTMLUListElement>('list')

function showMenu(event: MouseEvent | KeyboardEvent, id: string) {
    const pinned = props.pinned.includes(id)
    void menu.value?.show(event, id, [
        {
            id: pinned ? 'unpin' : 'pin',
            label: pinned ? t('home.unpinNote') : t('home.pinNote'),
            icon: ZhijianIcons.MapPinIcon,
        },
    ])
}

watch(
    () => props.recent,
    (notes) => {
        const id = menu.value?.openedId
        if (id && !notes.some((note) => note.id === id)) menu.value?.close()
    },
)

async function choose(id: string, action: string) {
    if (!props.recent.some((note) => note.id === id) || props.pinned.includes(id) !== (action === 'unpin')) return
    emit('togglePin', id)
    await nextTick()
    // 取消置顶后可能已不在最近六篇，焦点回到首项。
    const index = Math.max(
        0,
        props.recent.findIndex((note) => note.id === id),
    )
    const button = list.value?.children[index]?.querySelector('button')
    button?.focus({ preventScroll: true })
    button?.scrollIntoView({ block: 'nearest' })
}

const noteDateFormat = computed(() => new Intl.DateTimeFormat(activeLocale.value, { month: 'numeric', day: 'numeric' }))
</script>

<template>
    <ul ref="list" class="item-list recent-list">
        <li v-for="(note, index) in recent" :key="note.id">
            <button
                type="button"
                class="note-action"
                :title="note.title"
                aria-haspopup="menu"
                :aria-expanded="menu?.openedId === note.id"
                @contextmenu="showMenu($event, note.id)"
                @keydown="showMenu($event, note.id)"
                @click="emit('openNote', note.id)"
            >
                <NoteCover :encrypted="excerpts[index]?.encrypted" />
                <span class="note-copy">
                    <span class="note-top"
                        ><span class="item-label">{{ note.title }}</span>
                        <span
                            v-if="pinned.includes(note.id)"
                            class="note-pin"
                            role="img"
                            :aria-label="t('home.pinnedNote')"
                            :title="t('home.pinnedNote')"
                        >
                            <ZhijianIcons.MapPinIcon class="zj-icon" aria-hidden="true" />
                        </span>
                        <span class="item-meta">{{ noteDateFormat.format(note.updatedAt) }}</span></span
                    >
                    <span v-if="excerpts[index]?.encrypted" class="item-meta excerpt">{{ t('notes.encrypted') }}</span>
                    <span v-else-if="excerpts[index]?.text" class="item-meta excerpt">{{ excerpts[index].text }}</span>
                </span>
            </button>
        </li>
    </ul>
    <ContextMenu ref="menu" @choose="choose" />
</template>

<style scoped src="./dashboard-list.css"></style>
<style scoped>
.note-action {
    gap: 8px;
    block-size: 100%;
}
.note-action:hover,
.note-action[aria-expanded='true'] {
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
.note-pin {
    display: flex;
    align-self: center;
    color: var(--zj-control-on);
}
.note-pin .zj-icon {
    inline-size: 14px;
    block-size: 14px;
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
