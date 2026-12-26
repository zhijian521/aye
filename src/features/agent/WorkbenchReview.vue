<script setup lang="ts">
import { computed } from 'vue'
import { t, activeLocale } from '../../localization'
import { datePickerLabels } from '../../localization/date-picker'
import { Button, DateTimeField, SelectField, TextField, SurfacePanel } from '../../ui'
import type { Review } from '../../contracts/workbench-tools'
const { card } = defineProps<{ card: Review }>()
const chosen = computed(() => card.items.filter((item) => item.included))
const duplicate = computed(() => card.duplicate(chosen.value))
const ready = computed(
    () => !duplicate.value && chosen.value.length > 0 && chosen.value.every((item) => item.title.trim()),
)
</script>

<template>
    <SurfacePanel class="tool-review" variant="raised" :aria-label="t('agent.tool.review')">
        <div v-for="row in card.items" :key="row.operation" class="tool-item">
            <template v-if="card.decide">
                <label
                    ><input v-if="card.items.length > 1" type="checkbox" v-model="row.included" />
                    {{ t(row.kind === 'external' ? 'agent.tool.externalPreview' : `agent.tool.${row.kind}`) }}</label
                >
                <template v-if="row.included">
                    <TextField
                        v-if="row.kind === 'create' || row.kind === 'note'"
                        v-model="row.title"
                        :label="t('agent.tool.title')"
                        maxlength="80"
                    />
                    <span v-else-if="!card.projects.length">{{ row.title }}</span>
                    <span v-else
                        >{{ row.title }} · {{ card.projects.find((p) => p.value === row.projectId)?.label }}</span
                    >
                    <div class="tool-fields" v-if="row.kind === 'create' || row.kind === 'reschedule'">
                        <SelectField
                            v-if="row.kind === 'create'"
                            v-model="row.projectId"
                            :options="card.projects"
                            :label="t('todos.projectField')"
                            truncate
                        />
                        <DateTimeField
                            v-model="row.date"
                            :label="t('todos.taskDate')"
                            :picker-locale="activeLocale"
                            :picker-labels="datePickerLabels"
                            :picker-label="t('datePicker.choose', { label: t('todos.taskDate') })"
                            min="0001-01-01"
                            max="9999-12-31"
                        />
                    </div>
                    <span v-if="row.detail" class="tool-detail" dir="auto">{{ row.date }} {{ row.detail }}</span>
                    <span v-if="row.remindersEnabled === false">{{ t('agent.tool.remindersOff') }}</span>
                    <pre v-if="row.markdown">{{ row.markdown }}</pre>
                </template>
            </template>
            <div v-else class="tool-result" role="status">
                <span
                    >{{ t(`agent.tool.${row.kind}`) }} · {{ row.title }} {{ row.date }}
                    {{ row.kind === 'bookmark' ? '' : row.detail }}</span
                >
                <span>{{ t(`agent.tool.${row.status}`) }}</span>
                <Button
                    v-if="['saved', 'pending', 'synced', 'syncFailed', 'syncConflict', 'rejected'].includes(row.status)"
                    variant="ghost"
                    size="sm"
                    @click="card.open(row)"
                    >{{ t('agent.tool.open') }}</Button
                >
            </div>
        </div>
        <div v-if="card.retry" class="tool-actions">
            <Button variant="ghost" size="sm" @click="card.retry(false)">{{ t('common.cancel') }}</Button>
            <Button variant="primary" size="sm" @click="card.retry(true)">{{ t('agent.tool.retry') }}</Button>
        </div>
        <div v-if="card.decide" class="tool-actions">
            <span v-if="duplicate" role="alert">{{ t('agent.tool.duplicate') }}</span>
            <Button variant="ghost" size="sm" @click="card.decide(false)">{{ t('common.cancel') }}</Button>
            <Button variant="primary" size="sm" :disabled="!ready" @click="card.decide(true)">{{
                t('common.confirm')
            }}</Button>
        </div>
    </SurfacePanel>
</template>

<style scoped>
.tool-review,
.tool-item {
    display: grid;
    gap: var(--zj-space-sm);
    min-inline-size: 0;
}
.tool-review {
    max-inline-size: 560px;
    padding: var(--zj-space-md);
    margin-block: var(--zj-space-md);
    font-size: var(--zj-text-control);
}
.tool-actions {
    position: sticky;
    bottom: 0;
    padding-inline: var(--zj-space-sm);
    padding-block: var(--zj-space-sm);
    background: var(--zj-panel-quiet-background);
    border-radius: var(--zj-radius-md);
    backdrop-filter: blur(16px);
}
.tool-fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(190px, 100%), 1fr));
    gap: var(--zj-space-sm);
}
.tool-result,
.tool-actions {
    display: flex;
    align-items: center;
    gap: var(--zj-space-sm);
    flex-wrap: wrap;
    justify-content: end;
}
.tool-result span:first-child {
    margin-inline-end: auto;
    overflow-wrap: anywhere;
}
.tool-result span + span {
    color: var(--zj-muted);
}
.tool-item > span {
    overflow-wrap: anywhere;
}
.tool-detail {
    color: var(--zj-muted);
    unicode-bidi: isolate;
}
.tool-item pre {
    white-space: pre-wrap;
    overflow: auto;
    max-block-size: 200px;
    margin: 0;
    font: inherit;
    overflow-wrap: anywhere;
}
</style>
