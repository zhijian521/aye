<script setup lang="ts">
import { computed, nextTick, useTemplateRef } from 'vue'

import { characterMetricGroups } from '../../../contracts/characters'
import { t } from '../../../localization'
import { Button, IconButton, SelectField, TextField } from '../../../ui'
import { PlusIcon, TrashIcon } from '../../../ui/icons'
import CharacterAssistFields from './CharacterAssistFields.vue'
import CharacterExperience from './CharacterExperience.vue'
import { metricIcon } from './game-icons'
import { experienceFields, metricKey, metricNames, metricPanes, metricSections, setMetric, type MetricInput, type MetricKey } from './metrics'

const props = defineProps<{ pane: string; school: string; metrics: MetricInput[]; editing?: boolean; disabled?: boolean }>()
const emit = defineEmits<{ edit: [field: MetricKey] }>()
const board = useTemplateRef<HTMLElement>('board')
const groups = computed(() => characterMetricGroups.filter(g => metricPanes[g.value] === props.pane))
const attributeTitles = computed(() => [t('fantasy.metrics.resources'), t('fantasy.metrics.reputation'), t('fantasy.metrics.battle'), t('fantasy.metrics.points'), t('fantasy.metrics.potential')])
const sections = computed(() => {
  if (props.editing && props.pane === 'assist') return []
  const recordedOnly = props.pane === 'assist'
  const values = new Map(props.metrics.map(m => [metricKey(m), m.value]))
  return groups.value.flatMap(({ value: group, label }) => metricSections(group, props.school).map((names, i) => ({
    group, wide: group === 'attributes' && i === attributeTitles.value.length - 1, title: group === 'attributes' ? attributeTitles.value[i] : label,
    rows: names.filter(name => !recordedOnly || values.has(metricKey({ group, name })))
      .map(name => ({ group, name, value: values.get(metricKey({ group, name })), icon: metricIcon({ group, name }) })),
  }))).filter(section => !recordedOnly || section.rows.length)
})
const extras = computed(() => props.metrics.map((row, index) => ({ row, index })).filter(({ row }) =>
  metricPanes[row.group] === props.pane && (row.custom || !metricNames(row.group, props.school).includes(row.name))))

function focusField(field: MetricKey) {
  const inputs = board.value?.querySelectorAll<HTMLInputElement>('[data-metric]') ?? []
  const input = Array.from(inputs).find(el => el.dataset.metric === metricKey(field))
  input?.focus()
  input?.select()
}

async function add() {
  props.metrics.push({ group: groups.value[0].value, name: '', value: '', custom: true })
  await nextTick()
  board.value?.querySelector<HTMLInputElement>('.extra-row:last-child input[type=text]')?.focus()
}

defineExpose({ focusField })
</script>

<template>
  <div ref="board" class="metrics" :class="{ 'is-editing': editing }" :data-pane="pane">
    <template v-if="editing && pane === 'assist'">
      <section v-for="{ value, label } in groups" :key="value" class="metric-section">
        <h3>{{ label }}</h3>
        <CharacterAssistFields :group="value" :label="label" :metrics="metrics" :disabled="disabled" />
      </section>
    </template>
    <p v-else-if="!sections.length && !extras.length" class="empty">{{ t('fantasy.roster.noRecords', { section: t('fantasy.roster.assist') }) }}</p>
    <section v-for="section in sections" :key="section.title" class="metric-section" :class="{ wide: section.wide }">
      <h3>{{ section.title }}</h3>
      <p v-if="!section.rows.length" class="empty">{{ t('fantasy.metrics.noSchool') }}</p>
      <div v-else class="metric-rows">
        <component :is="editing ? 'label' : 'button'" v-for="field in section.rows" :key="field.name" class="reading"
          :type="editing ? undefined : 'button'" :aria-haspopup="editing ? undefined : 'dialog'"
          :aria-label="editing ? undefined : t('fantasy.metrics.edit', { name: field.name, value: field.value ?? t('fantasy.metrics.missing') })"
          @click="!editing && emit('edit', field)">
          <img v-if="field.icon" :src="field.icon" alt="" width="25" height="25" />
          <span class="metric-name" :title="field.name">{{ field.name }}</span>
          <input v-if="editing" class="zj-field-control" :class="{ long: String(field.value ?? '').length > 5 }" :data-metric="metricKey(field)" type="text" inputmode="numeric" :aria-label="field.name"
            :disabled="disabled" :value="field.value ?? ''" placeholder="—"
            @input="setMetric(metrics, field, ($event.target as HTMLInputElement).value)" />
          <span v-else class="value" :class="field.value == null ? 'missing' : 'character-value'">{{ field.value ?? '—' }}</span>
        </component>
      </div>
    </section>
    <section v-if="extras.length" class="metric-section extras">
      <h3>{{ t('fantasy.metrics.other') }}</h3>
      <div v-if="editing" class="custom">
        <div v-for="{ row, index } in extras" :key="index" class="extra-row">
          <SelectField v-if="groups.length > 1" v-model="row.group" :options="groups" :label="t('fantasy.metrics.category', { n: index + 1 })" :disabled="disabled" />
          <TextField v-model="row.name" :label="t('fantasy.metrics.name', { n: index + 1 })" maxlength="60" :disabled="disabled" />
          <label class="zj-field"><span class="zj-field-label">{{ t('fantasy.metrics.value', { n: index + 1 }) }}</span>
            <input v-model="row.value" :data-metric="metricKey(row)" class="zj-field-control" inputmode="numeric" :disabled="disabled" />
          </label>
          <IconButton :icon="TrashIcon" :label="t('fantasy.metrics.remove', { n: index + 1 })" :disabled="disabled" @click="metrics.splice(index, 1)" />
        </div>
      </div>
      <div v-else class="metric-rows">
        <button v-for="{ row } in extras" :key="metricKey(row)" type="button" class="reading" aria-haspopup="dialog" @click="emit('edit', row)">
          <img v-if="metricIcon(row)" :src="metricIcon(row)" alt="" width="25" height="25" />
          <span>{{ row.name }}</span><span class="value character-value">{{ row.value }}</span>
        </button>
      </div>
    </section>
    <CharacterExperience v-if="pane === 'attrs'" :metrics="metrics" :editing="editing" :disabled="disabled" @edit="emit('edit', experienceFields[0])" />
    <Button v-if="editing" class="add" size="sm" variant="ghost" :disabled="disabled || metrics.length >= 150" @click="add">
      <template #icon><PlusIcon class="zj-icon" /></template>{{ t('fantasy.metrics.add') }}
    </Button>
  </div>
</template>

<style scoped>
.metrics, .metric-section, .custom { display: grid; min-width: 0; gap: 10px; }
.metrics { container: metrics / inline-size; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; gap: 16px; }
.metrics[data-pane="school"], .metrics[data-pane="assist"] { grid-template-columns: minmax(0, 1fr); }
.metric-section.wide, .extras, .add { grid-column: 1 / -1; }
.metric-section.wide .metric-rows { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.metric-section h3 { margin: 0; color: var(--zj-muted); font-size: 13px; font-weight: 400; }
.metric-rows { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 178px), 1fr)); gap: 6px 10px; }
.reading { display: flex; align-items: center; gap: 7px; min-width: 0; min-height: 35px; padding: 5px 8px; border: 0; border-radius: var(--zj-radius); font-size: 13px; color: var(--zj-ink); text-align: start; overflow-wrap: anywhere; }
.reading img { flex: none; border-radius: 5px; }
button.reading { flex-wrap: wrap; row-gap: 2px; }
.metrics[data-pane="attrs"]:not(.is-editing) {
  column-gap: 12px;
  & .metric-section { gap: 8px; }
  & .metric-rows { gap: 4px 12px; }
  & .reading { min-height: 29px; padding-block: 3px; line-height: 1.2; }
}
.metrics:is([data-pane="assist"], [data-pane="school"]):not(.is-editing) .metric-section:not(.extras) {
  & .metric-rows { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  & .reading { flex-wrap: nowrap; min-height: 42px; gap: 6px; }
  & .metric-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  & .value { flex: none; }
}
.metrics[data-pane="school"].is-editing .metric-rows { grid-template-columns: minmax(0, 1fr); gap: 8px; }
.metrics[data-pane="training"] .reading, .metrics[data-pane="school"].is-editing .reading { min-height: 40px; }
.metrics[data-pane="attrs"].is-editing {
  gap: 12px;
  & .metric-section { gap: 6px; }
  & .reading { min-height: 31px; }
}
.value, .reading input { margin-inline-start: auto; text-align: center; font-variant-numeric: tabular-nums; }
.empty, .missing { color: var(--zj-muted); font-size: 13px; }
.empty { margin: 0; }
.is-editing .metric-rows { gap: 4px 10px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr)); }
label.reading { padding: 0 2px; transition: background-color var(--zj-motion-fast); }
label.reading:is(:hover, :focus-within) { background: var(--zj-panel-quiet-background); }
.reading input.zj-field-control { flex: none; inline-size: 60px; min-block-size: 30px; padding: 4px; color: var(--zj-focus); }
@container metrics (max-width: 292px) {
  .metrics:is([data-pane="assist"], [data-pane="school"]):not(.is-editing) .metric-section:not(.extras) .metric-rows { grid-template-columns: minmax(0, 1fr); }
}
@container metrics (max-width: 335px) {
  .reading { font-size: 12px; gap: 4px; }
  .reading input.zj-field-control { inline-size: 51px; }
}
.reading input.zj-field-control.long { inline-size: min(90px, 60%); }
@media (prefers-reduced-motion: reduce) { label.reading { transition: none; } }
.extra-row { display: flex; align-items: end; gap: 8px; }
.extra-row > .zj-field { flex: 1; min-width: 0; }
.add { justify-self: start; }
@container metrics (max-width: 435px) { .extra-row { flex-wrap: wrap; } .extra-row > .zj-field { flex-basis: 110px; } }
</style>
