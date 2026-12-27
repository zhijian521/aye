<script setup lang="ts">
import { computed, nextTick, useTemplateRef } from 'vue'

import { t } from '../../../localization'
import { Button, IconButton, SelectField, vTooltip } from '../../../ui'
import { PlusIcon, TrashIcon } from '../../../ui/icons'
import { metricIcon } from './game-icons'
import { metricKey, metricNames, type Group, type MetricInput } from './metrics'

const props = defineProps<{
    group: Group
    label: string
    metrics: MetricInput[]
    updates?: ReadonlyMap<string, string>
    disabled?: boolean
}>()
const list = useTemplateRef<HTMLElement>('list')
const names = computed(() => metricNames(props.group, ''))
const rows = computed(() =>
    props.metrics.filter((row) => row.group === props.group && !row.custom && names.value.includes(row.name)),
)
const available = computed(() =>
    names.value.filter((name) => !props.metrics.some((row) => row.group === props.group && row.name === name)),
)

function options(current: string) {
    return names.value
        .filter((name) => name === current || available.value.includes(name))
        .map((name) => ({ label: name, value: name }))
}

async function add() {
    const name = available.value[0]
    if (!name) return
    props.metrics.push({ group: props.group, name, value: '' })
    await nextTick()
    list.value?.querySelector<HTMLSelectElement>('.skill:last-of-type select')?.focus()
}

async function remove(row: MetricInput) {
    const index = rows.value.indexOf(row)
    props.metrics.splice(props.metrics.indexOf(row), 1)
    await nextTick()
    const next = list.value?.querySelectorAll('select')[index] ?? list.value?.querySelector('.add-skill')
    if (next instanceof HTMLElement) next.focus()
}
</script>

<template>
    <div ref="list" class="skills">
        <div v-for="(row, i) in rows" :key="i" class="skill">
            <img v-if="metricIcon(row)" :src="metricIcon(row)" width="28" height="28" alt="" />
            <SelectField
                v-model="row.name"
                :label="t('fantasy.metrics.skillName', { label, n: i + 1 })"
                :options="options(row.name)"
                :disabled="disabled"
                truncate
            />
            <input
                v-model="row.value"
                class="zj-field-control"
                :class="{ 'is-updated': updates?.has(metricKey(row)) }"
                v-tooltip="updates?.get(metricKey(row))"
                :aria-description="updates?.get(metricKey(row))"
                :aria-label="row.name"
                :data-metric="metricKey(row)"
                inputmode="numeric"
                :disabled="disabled"
                placeholder="—"
            />
            <IconButton
                size="sm"
                :icon="TrashIcon"
                :label="t('fantasy.metrics.removeSkill', { name: row.name })"
                :disabled="disabled"
                @click="remove(row)"
            />
        </div>
        <Button
            class="add-skill"
            size="sm"
            :aria-label="t('fantasy.metrics.addSkill', { label })"
            :disabled="disabled || !available.length || metrics.length >= 150"
            @click="add"
        >
            <template #icon><PlusIcon class="zj-icon" /></template>{{ t('fantasy.assets.new') }}
        </Button>
    </div>
</template>

<style scoped>
.skills {
    display: grid;
    gap: 9px;
}
.skill {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
}
.skill:has(.is-updated) {
    background: var(--zj-status-success-surface);
    border-radius: var(--zj-radius);
    color: var(--zj-status-success-ink);
}
.skill:has(.is-updated) :deep(select.zj-field-control) {
    color: inherit;
    background-color: transparent;
    box-shadow: none;
}
.skill:has(.is-updated) :deep(select:focus-visible) {
    outline: 2px solid var(--zj-focus);
}
.skill img {
    border-radius: 6px;
}
.skill :deep(.zj-field) {
    flex: 1;
    min-width: 0;
}
.skill :deep(.zj-field-label) {
    position: absolute;
    clip-path: inset(50%);
    width: 1px;
    height: 1px;
    overflow: hidden;
}
.skill :deep(select.zj-field-control) {
    justify-content: start;
    text-align-last: start;
    padding-inline: 10px 25px;
    min-height: 31px;
}
.skill input {
    width: 56px;
    min-height: 31px;
    padding: 4px;
    text-align: center;
    color: var(--zj-focus);
}
.skills button {
    border-radius: 99px;
    justify-self: start;
}
</style>
