<script setup lang="ts">
import PlanPanel from './PlanPanel.vue'
import { defineAsyncComponent, useTemplateRef, watch } from 'vue'
import type { HabitPlan } from '../../../contracts/habits'
import { t } from '../../../localization'
import { Button, ZhijianIcons as I } from '../../../ui'
import type { PlanLibrary } from './habit-plan'
import { usePlanNote } from './plan-note'
const MarkdownDocument = defineAsyncComponent(() => import('../../../shared/markdown/MarkdownDocument.vue'))
const props = defineProps<{
    plan: HabitPlan
    date?: string
    planId: string
    library: PlanLibrary
    openExternal?: (url: string) => Promise<void>
}>()
const emit = defineEmits<{ edit: []; failed: [] }>()
const { note, content, loading } = usePlanNote(
    () => props.library,
    () => props.plan.noteId,
)
async function visit(url: string) {
    try {
        await props.openExternal?.(url)
    } catch {
        emit('failed')
    }
}
const reader = useTemplateRef<HTMLElement>('reader')
function position() {
    const el = reader.value
    if (!el) return
    const key = props.date && props.plan.sections[new Date(props.date).getUTCDay()]
    const index = key ? content.value?.sections.findIndex((section) => section.key === key) : undefined
    const heading = index !== undefined && index >= 0 ? el.querySelectorAll('h1,h2,h3,h4,h5,h6')[index] : undefined
    el.scrollTop = heading
        ? el.scrollTop + heading.getBoundingClientRect().top - el.getBoundingClientRect().top - 12
        : 0
}
watch([() => props.date, () => props.planId], position, { flush: 'post' })
</script>
<template>
    <PlanPanel class="reading" :label="t('habits.note')" :tooltip="note?.title" :icon="I.NotebookIcon">
        <template #actions>
            <Button v-if="note" size="sm" variant="ghost" @click="library.open(note.id, planId)"
                >{{ t('habits.original') }}<I.ArrowUpRightIcon class="zj-icon"
            /></Button>
        </template>
        <div ref="reader" class="reader" tabindex="0" role="region" :aria-label="t('habits.note')">
            <MarkdownDocument
                v-if="content?.body"
                :source="content.body"
                :handle-links="!!openExternal"
                @open-link="visit"
                @vue:mounted="position"
                @rendered="position"
            />
            <div v-else-if="!loading" class="no-note">
                <I.BookOpenIcon class="zj-icon" />
                <p v-if="plan.noteId">{{ t(content ? 'habits.noteEmpty' : 'habits.noteMissing') }}</p>
                <Button size="sm" @click="emit('edit')">{{ t('habits.link') }}</Button>
            </div>
        </div>
    </PlanPanel>
</template>
<style scoped>
.reader {
    --md-padding: 0;
    overflow-wrap: anywhere;
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
    padding: 12px 10px 0 0;
    margin-right: -10px;
    outline-offset: 1px;
}
.no-note {
    display: grid;
    justify-items: center;
    place-content: center;
    gap: 14px;
    min-block-size: 100%;
    color: var(--zj-muted);
}
.no-note .zj-icon {
    --zj-icon-size: 36px;
}
p {
    color: var(--zj-muted);
    font-size: var(--zj-text-control);
    margin: 0;
}
</style>
