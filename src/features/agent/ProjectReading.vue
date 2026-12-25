<script setup lang="ts">
import { computed } from 'vue'
import type { ProjectWork } from '../../contracts/agent-projects'
import { t } from '../../localization'
import { Button } from '../../ui'

const { item, current } = defineProps<{ item: ProjectWork; current: boolean }>()
const emit = defineEmits<{ retry: []; pick: []; directory: [] }>()
const events = computed(() => item.activity ?? [])
const last = computed(() => events.value.at(-1))
const references = computed(() =>
    events.value
        .filter((event) => !event.failure && ['read', 'automatic', 'attached', 'overview'].includes(event.tool))
        .flatMap((event) => event.references),
)
const failed = computed(() => {
    const preview = events.value.find((event) => event.failure && ['automatic', 'overview'].includes(event.tool))
    return preview?.failure ?? events.value.filter((event) => event.tool === 'read').at(-1)?.failure
})
const finished = computed(() => ['completed', 'failed'].includes(item.status))
const reason = computed(() => {
    if (failed.value) return t(`agent.work.error.${failed.value}`)
    if (!finished.value || item.failure || references.value.length || item.paths.length) return ''
    if (item.access === 'selected') return t('agent.overview.restricted')
    if (events.value.some((event) => ['find', 'search', 'changes'].includes(event.tool)))
        return t('agent.overview.listed')
    if (events.value.some((event) => event.tool === 'overview' || event.tool === 'automatic'))
        return t('agent.overview.noMatch')
    if (item.autoRead || item.overview || item.access === 'read' || (!events.value.length && item.access === 'develop'))
        return t('agent.overview.notCalled')
    return ''
})
const retry = computed(
    () =>
        current &&
        finished.value &&
        (reason.value || ['noCandidates', 'fileUnavailable', 'boundary', 'budget'].includes(item.failure ?? '')),
)
</script>

<template>
    <div v-if="last || reason || retry" class="reading">
        <div v-if="last" class="reading-row">
            <span role="status">{{ t(`agent.scope.tool.${last.tool}`) }}</span>
            <span v-if="references.length">{{ t('agent.overview.count', { count: references.length }) }}</span>
        </div>
        <p v-if="references.length">{{ references.join(' · ') }}</p>
        <p v-if="reason && (!failed || failed !== item.failure)">{{ reason }}</p>
        <div class="reading-row" v-if="retry">
            <Button size="sm" variant="outline" @click="emit('retry')">{{ t('agent.overview.retry') }}</Button>
            <Button size="sm" variant="ghost" @click="emit('pick')">{{ t('agent.overview.pick') }}</Button>
            <Button size="sm" variant="ghost" @click="emit('directory')">{{ t('agent.overview.directory') }}</Button>
        </div>
    </div>
</template>

<style scoped>
.reading {
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
    overflow-wrap: anywhere;
}
.reading p {
    margin: 4px 0;
}
.reading-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--zj-space-sm);
}
</style>
