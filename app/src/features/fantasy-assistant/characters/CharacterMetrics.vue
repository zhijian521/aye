<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'

import { characterMetricGroups } from '../../../contracts/characters'
import { t } from '../../../localization'
import { IconButton, SelectField, TextField, vTooltip } from '../../../ui'
import { TrashIcon } from '../../../ui/icons'
import CharacterAssistFields from './CharacterAssistFields.vue'
import CharacterExperience from './CharacterExperience.vue'
import CharacterMetricReading from './CharacterMetricReading.vue'
import { metricIcon } from './game-icons'
import {
    experienceFields,
    metricKey,
    metricNames,
    metricPanes,
    metricSections,
    setMetric,
    type MetricInput,
    type MetricKey,
} from './metrics'

const props = defineProps<{
    pane: string
    school: string
    metrics: MetricInput[]
    updates?: ReadonlyMap<string, string>
    editing?: boolean
    disabled?: boolean
}>()
const emit = defineEmits<{ edit: [field: MetricKey] }>()
const board = useTemplateRef<HTMLElement>('board')
const groups = computed(() => characterMetricGroups.filter((g) => metricPanes[g.value] === props.pane))
const attributeTitles = computed(() => [
    t('fantasy.metrics.resources'),
    t('fantasy.metrics.reputation'),
    t('fantasy.metrics.battle'),
    t('fantasy.metrics.points'),
    t('fantasy.metrics.potential'),
])
const sections = computed(() => {
    if (props.editing && props.pane === 'assist') return []
    const recordedOnly = props.pane === 'assist'
    const values = new Map(props.metrics.map((m) => [metricKey(m), m.value]))
    return groups.value
        .flatMap(({ value: group, label }) =>
            metricSections(group, props.school).map((names, i) => ({
                group,
                wide: group === 'attributes' && i === attributeTitles.value.length - 1,
                title: group === 'attributes' ? attributeTitles.value[i] : label,
                rows: names
                    .filter((name) => !recordedOnly || values.has(metricKey({ group, name })))
                    .map((name) => ({
                        group,
                        name,
                        value: values.get(metricKey({ group, name })),
                        icon: metricIcon({ group, name }),
                        update: props.updates?.get(metricKey({ group, name })),
                    })),
            })),
        )
        .filter((section) => !recordedOnly || section.rows.length)
})
const extras = computed(() =>
    props.metrics
        .map((row, index) => ({ row, index }))
        .filter(
            ({ row }) =>
                metricPanes[row.group] === props.pane &&
                (row.custom || !metricNames(row.group, props.school).includes(row.name)),
        ),
)

function focusField(field: MetricKey) {
    const inputs = board.value?.querySelectorAll<HTMLInputElement>('[data-metric]') ?? []
    const input = Array.from(inputs).find((el) => el.dataset.metric === metricKey(field))
    input?.focus()
    input?.select()
}

defineExpose({ focusField })
</script>

<template>
    <div ref="board" class="metrics" :class="{ 'is-editing': editing }" :data-pane="pane">
        <template v-if="editing && pane === 'assist'">
            <section v-for="{ value, label } in groups" :key="value" class="metric-section">
                <h3>{{ label }}</h3>
                <CharacterAssistFields
                    :group="value"
                    :label="label"
                    :metrics="metrics"
                    :updates="updates"
                    :disabled="disabled"
                />
            </section>
        </template>
        <p v-else-if="!sections.length && !extras.length" class="empty">
            {{ t('fantasy.roster.noRecords', { section: t('fantasy.roster.assist') }) }}
        </p>
        <section
            v-for="section in sections"
            :key="section.title"
            class="metric-section"
            :class="{ wide: section.wide }"
        >
            <h3>{{ section.title }}</h3>
            <p v-if="!section.rows.length" class="empty">{{ t('fantasy.metrics.noSchool') }}</p>
            <div v-else class="metric-rows">
                <template v-for="field in section.rows" :key="field.name">
                    <label v-if="editing" class="metric-field">
                        <img v-if="field.icon" :src="field.icon" alt="" width="25" height="25" />
                        <span :title="field.name">{{ field.name }}</span>
                        <input
                            class="zj-field-control"
                            v-tooltip="field.update"
                            :aria-description="field.update"
                            :class="{ 'is-updated': field.update, long: String(field.value ?? '').length > 5 }"
                            :data-metric="metricKey(field)"
                            type="text"
                            inputmode="numeric"
                            :aria-label="field.name"
                            :disabled="disabled"
                            :value="field.value ?? ''"
                            placeholder="—"
                            @input="setMetric(metrics, field, ($event.target as HTMLInputElement).value)"
                        />
                    </label>
                    <CharacterMetricReading
                        v-else
                        :name="field.name"
                        :value="field.value"
                        :icon="field.icon"
                        :single-line="pane === 'school' || pane === 'assist'"
                        @edit="emit('edit', field)"
                    />
                </template>
            </div>
        </section>
        <section v-if="extras.length" class="metric-section extras">
            <h3>{{ t('fantasy.metrics.other') }}</h3>
            <div v-if="editing" class="custom">
                <div v-for="{ row, index } in extras" :key="index" class="extra-row">
                    <SelectField
                        v-if="groups.length > 1"
                        v-model="row.group"
                        :options="groups"
                        :label="t('fantasy.metrics.category', { n: index + 1 })"
                        :disabled="disabled"
                    />
                    <TextField
                        v-model="row.name"
                        :label="t('fantasy.metrics.name', { n: index + 1 })"
                        maxlength="60"
                        :disabled="disabled"
                    />
                    <label class="zj-field"
                        ><span class="zj-field-label">{{ t('fantasy.metrics.value', { n: index + 1 }) }}</span>
                        <input
                            v-model="row.value"
                            :class="{ 'is-updated': updates?.has(metricKey(row)) }"
                            v-tooltip="updates?.get(metricKey(row))"
                            :aria-description="updates?.get(metricKey(row))"
                            :data-metric="metricKey(row)"
                            class="zj-field-control"
                            inputmode="numeric"
                            :disabled="disabled"
                        />
                    </label>
                    <IconButton
                        :icon="TrashIcon"
                        :label="t('fantasy.metrics.remove', { n: index + 1 })"
                        :disabled="disabled"
                        @click="metrics.splice(index, 1)"
                    />
                </div>
            </div>
            <div v-else class="metric-rows">
                <CharacterMetricReading
                    v-for="{ row } in extras"
                    :key="metricKey(row)"
                    :name="row.name"
                    :value="row.value"
                    :icon="metricIcon(row)"
                    @edit="emit('edit', row)"
                />
            </div>
        </section>
        <CharacterExperience
            v-if="pane === 'attrs'"
            :metrics="metrics"
            :editing="editing"
            :updates="updates"
            :disabled="disabled"
            @edit="emit('edit', experienceFields[0])"
        />
    </div>
</template>

<style scoped>
.metrics,
.metric-section,
.custom {
    display: grid;
    min-width: 0;
    gap: 10px;
}
.metrics {
    container: metrics / inline-size;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
    gap: 16px;
}
.metrics[data-pane='school'],
.metrics[data-pane='assist'] {
    grid-template-columns: minmax(0, 1fr);
}
.metric-section.wide,
.extras {
    grid-column: 1 / -1;
}
.metric-section.wide .metric-rows {
    grid-template-columns: repeat(2, minmax(0, 1fr));
}
.metric-section h3 {
    margin: 0;
    color: var(--zj-muted);
    font-size: var(--zj-text-control, 13px);
    font-weight: 400;
}
.metric-rows {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 178px), 1fr));
    gap: 6px 10px;
}
.metric-field {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
    min-height: 35px;
    padding: 0 2px;
    border-radius: var(--zj-radius);
    font-size: var(--zj-text-control, 13px);
    color: var(--zj-ink);
    overflow-wrap: anywhere;
    transition: background-color var(--zj-motion-fast);
}
.metric-field img {
    flex: none;
    border-radius: 5px;
}
.metrics[data-pane='attrs']:not(.is-editing) {
    --_reading-height: 29px;
    --_reading-padding-block: 3px;
    --_reading-line-height: 1.2;
    column-gap: 12px;
    & .metric-section {
        gap: 8px;
    }
    & .metric-rows {
        gap: 4px 12px;
    }
}
.metrics:is([data-pane='assist'], [data-pane='school']):not(.is-editing) .metric-section:not(.extras) {
    --_reading-height: 42px;
    --_reading-gap: 6px;
    & .metric-rows {
        grid-template-columns: repeat(2, minmax(0, 1fr));
    }
}
.metrics[data-pane='school'].is-editing .metric-rows {
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
}
.metrics[data-pane='training'] {
    --_reading-height: 40px;
}
.metrics:is([data-pane='training'], [data-pane='school']).is-editing .metric-field {
    min-height: 40px;
}
.metrics[data-pane='attrs'].is-editing {
    gap: 12px;
    & .metric-section {
        gap: 6px;
    }
    & .metric-field {
        min-height: 31px;
    }
}
.empty {
    margin: 0;
    color: var(--zj-muted);
    font-size: var(--zj-text-control, 13px);
}
.is-editing .metric-rows {
    gap: 4px 10px;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr));
}
.metric-field:is(:hover, :focus-within) {
    background: var(--zj-panel-quiet-background);
}
.metric-field:has(.is-updated) {
    background: var(--zj-status-success-surface);
    color: var(--zj-status-success-ink);
    padding-inline-start: 7px;
}
.metric-field input.zj-field-control {
    flex: none;
    inline-size: 60px;
    min-block-size: 30px;
    margin-inline-start: auto;
    padding: 4px;
    color: var(--zj-focus);
    text-align: center;
    font-variant-numeric: tabular-nums;
}
@container metrics (max-width: 292px) {
    .metrics:is([data-pane='assist'], [data-pane='school']):not(.is-editing) .metric-section:not(.extras) .metric-rows {
        grid-template-columns: minmax(0, 1fr);
    }
}
@container metrics (max-width: 335px) {
    .metric-rows {
        --_reading-font-size: var(--zj-text-caption, 12px);
        --_reading-gap: 4px;
    }
    .metric-field {
        font-size: var(--zj-text-caption, 12px);
        gap: 4px;
    }
    .metric-field input.zj-field-control {
        inline-size: 51px;
    }
}
.metric-field input.zj-field-control.long {
    inline-size: min(90px, 60%);
}
@media (prefers-reduced-motion: reduce) {
    .metric-field {
        transition: none;
    }
}
.extra-row {
    display: flex;
    align-items: end;
    gap: 8px;
}
.extra-row > .zj-field {
    flex: 1;
    min-width: 0;
}
@container metrics (max-width: 435px) {
    .extra-row {
        flex-wrap: wrap;
    }
    .extra-row > .zj-field {
        flex-basis: 110px;
    }
}
</style>
