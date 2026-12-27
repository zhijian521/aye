<script setup lang="ts">
import { computed } from 'vue'

import { t } from '../../../localization'
import { vTooltip } from '../../../ui'
import ExperienceBar from './ExperienceBar.vue'
import { experienceFields, formatExperience, metricKey, setMetric, type MetricInput } from './metrics'

const props = defineProps<{
    metrics: MetricInput[]
    updates?: ReadonlyMap<string, string>
    editing?: boolean
    disabled?: boolean
    autofocus?: boolean
}>()
const emit = defineEmits<{ edit: [] }>()
const values = computed(() =>
    experienceFields.map((field) => props.metrics.find((row) => metricKey(row) === metricKey(field))?.value),
)
const exact = computed(() => values.value.map((value) => value ?? '—').join(' / '))

const percent = computed(() => {
    const [current, required] = values.value
    if (current == null || current === '' || !Number.isFinite(Number(current)) || !(Number(required) > 0)) return null
    return Math.min(100, Math.max(0, (Number(current) / Number(required)) * 100))
})
</script>

<template>
    <component
        :is="editing ? 'div' : 'button'"
        class="experience"
        :type="editing ? undefined : 'button'"
        :aria-haspopup="editing ? undefined : 'dialog'"
        v-tooltip="editing ? undefined : exact"
        @click="!editing && emit('edit')"
    >
        <span class="heading">
            {{ t('fantasy.metrics.experience') }}
            <span v-if="percent != null" class="percent">{{ Math.floor(percent) }}%</span>
        </span>
        <ExperienceBar :percent="percent" />
        <span class="amounts">
            <template v-for="(field, i) in experienceFields" :key="field.name">
                <span v-if="i" class="separator">/</span>
                <input
                    v-if="editing"
                    class="zj-field-control"
                    :class="{ 'is-updated': updates?.has(metricKey(field)) }"
                    v-tooltip="updates?.get(metricKey(field))"
                    :aria-description="updates?.get(metricKey(field))"
                    type="text"
                    inputmode="numeric"
                    :data-metric="metricKey(field)"
                    :autofocus="autofocus && i === 0"
                    :disabled="disabled"
                    :value="values[i] ?? ''"
                    :aria-label="t(i ? 'fantasy.metrics.requiredExp' : 'fantasy.metrics.currentExp')"
                    :placeholder="t(i ? 'fantasy.metrics.requiredExp' : 'fantasy.metrics.currentExp')"
                    @input="setMetric(metrics, field, ($event.target as HTMLInputElement).value)"
                />
                <span v-else :class="{ 'character-value': values[i] != null }">{{ formatExperience(values[i]) }}</span>
            </template>
        </span>
    </component>
</template>

<style scoped>
.experience {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: max-content minmax(32px, 1fr) max-content;
    align-items: center;
    gap: 8px;
    min-width: 0;
    padding: 3px 2px;
    border: 0;
    color: var(--zj-muted);
    background: transparent;
    font-size: var(--zj-text-control, 13px);
    font-variant-numeric: tabular-nums;
}
button.experience {
    padding: 6px 0;
    border-radius: var(--zj-radius);
    transition: background-color var(--zj-motion-fast);
}
button.experience:hover {
    background: var(--zj-menu-hover);
}
button.experience:focus-visible {
    outline: 2px solid var(--zj-focus);
}
.heading,
.amounts {
    display: flex;
    align-items: center;
    gap: 5px;
    white-space: nowrap;
    font-size: var(--zj-text-caption, 12px);
}
.percent {
    color: var(--zj-focus);
}
.amounts {
    color: var(--zj-focus);
}
.separator {
    color: var(--zj-muted);
}
.amounts input {
    inline-size: 96px;
    min-block-size: 30px;
    text-align: center;
    color: inherit;
    font-size: var(--zj-text-control, 13px);
    padding: 4px;
}
@container metrics (max-width: 360px) {
    div.experience {
        grid-template-columns: auto minmax(0, 1fr);
    }
    div.experience .amounts {
        grid-column: 1 / -1;
    }
    .amounts input {
        flex: 1;
        min-width: 0;
    }
}
@media (prefers-reduced-motion: reduce) {
    button.experience {
        transition: none;
    }
}
</style>
