<script setup lang="ts">
import { computed, nextTick, useTemplateRef } from 'vue'

import { characterMetricGroups } from '../../../contracts/characters'
import { t } from '../../../localization'
import { Button, IconButton, SelectField, TextField } from '../../../ui'
import { PlusIcon, TrashIcon } from '../../../ui/icons'
import { metricIcon } from './game-icons'
import { metricKey, metricNames, metricPanes, metricSections, setMetric, type MetricInput, type MetricKey } from './metrics'

const props = defineProps<{ pane: string; school: string; metrics: MetricInput[]; editing?: boolean; disabled?: boolean }>()
const emit = defineEmits<{ edit: [field: MetricKey] }>()
const board = useTemplateRef<HTMLElement>('board')
const groups = computed(() => characterMetricGroups.filter(g => metricPanes[g.value] === props.pane))
const attributeTitles = computed(() => [t('fantasy.metrics.resources'), t('fantasy.metrics.reputation'), t('fantasy.metrics.battle'), t('fantasy.metrics.points'), t('fantasy.metrics.potential')])
const sections = computed(() => {
  const values = new Map(props.metrics.map(m => [metricKey(m), m.value]))
  return groups.value.flatMap(({ value: group, label }) => metricSections(group, props.school).map((names, i) => ({
    group, title: group === 'attributes' ? attributeTitles.value[i] : label,
    rows: names.map(name => ({ group, name, value: values.get(metricKey({ group, name })), icon: metricIcon({ group, name }) })),
  })))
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
    <section v-for="section in sections" :key="section.title" class="metric-section">
      <h3>{{ section.title }}</h3>
      <p v-if="!section.rows.length" class="empty">{{ t('fantasy.metrics.noSchool') }}</p>
      <div v-else class="metric-rows">
        <component :is="editing ? 'label' : 'button'" v-for="field in section.rows" :key="field.name" class="reading"
          :type="editing ? undefined : 'button'" :aria-haspopup="editing ? undefined : 'dialog'"
          :aria-label="editing ? undefined : t('fantasy.metrics.edit', { name: field.name, value: field.value ?? t('fantasy.metrics.missing') })"
          @click="!editing && emit('edit', field)">
          <img v-if="field.icon" :src="field.icon" alt="" width="25" height="25" />
          <span>{{ field.name }}</span>
          <input v-if="editing" class="zj-field-control" :data-metric="metricKey(field)" type="text" inputmode="numeric" :aria-label="field.name"
            :disabled="disabled" :value="field.value ?? ''" placeholder="—"
            @input="setMetric(metrics, field, ($event.target as HTMLInputElement).value)" />
          <span v-else class="value" :class="{ missing: field.value == null }">{{ field.value ?? '—' }}</span>
        </component>
      </div>
    </section>
    <section v-if="extras.length" class="metric-section">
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
          <span>{{ row.name }}</span><span class="value">{{ row.value }}</span>
        </button>
      </div>
    </section>
    <Button v-if="editing" class="add" size="sm" variant="ghost" :disabled="disabled || metrics.length >= 150" @click="add">
      <template #icon><PlusIcon class="zj-icon" /></template>{{ t('fantasy.metrics.add') }}
    </Button>
  </div>
</template>

<style scoped>
.metrics, .metric-section, .custom { display: grid; min-width: 0; gap: 10px; }
.metrics { container: metrics / inline-size; gap: 16px; }
.metric-section h3 { display: flex; align-items: center; gap: 12px; margin: 0; color: var(--zj-muted); font-size: 13px; font-weight: 400; }
.metric-section h3::after { content: ''; flex: 1; border-block-end: 1px solid var(--zj-border); box-shadow: var(--zj-rule); }
.metric-rows { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 152px), 1fr)); gap: 6px 10px; }
.reading { display: flex; align-items: center; gap: 7px; min-width: 0; min-height: 37px; padding: 5px 10px; border: 0; border-radius: var(--zj-radius); font-size: 13px; color: var(--zj-ink); background: var(--mh-tool-highlight); text-align: start; overflow-wrap: anywhere; }
.reading img { flex: none; border-radius: 5px; }
button.reading:hover { background: var(--zj-menu-hover); }
button.reading:focus-visible { outline: 2px solid var(--zj-focus); }
.value, .reading input { margin-inline-start: auto; text-align: end; font-variant-numeric: tabular-nums; }
.empty, .missing { color: var(--zj-muted); font-size: 13px; }
.empty { margin: 0; }
@container metrics (min-width: 800px) {
  .metrics:not(.is-editing)[data-pane="attrs"] .metric-rows { grid-template-columns: repeat(6, minmax(0, 1fr)); }
  .metrics:not(.is-editing)[data-pane="training"] .metric-rows { grid-template-columns: repeat(5, minmax(0, 1fr)); }
}
@container metrics (min-width: 650px) {
  .metrics:not(.is-editing)[data-pane="school"] .metric-rows { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
.is-editing .metric-rows { grid-template-columns: repeat(auto-fill, minmax(min(100%, 205px), 1fr)); }
label.reading { background: transparent; padding: 0; }
.reading input { width: 92px; min-width: 0; }
.extra-row { display: flex; align-items: end; gap: 8px; }
.extra-row > .zj-field { flex: 1; min-width: 0; }
.add { justify-self: start; }
@container metrics (max-width: 435px) { .extra-row { flex-wrap: wrap; } .extra-row > .zj-field { flex-basis: 110px; } }
</style>
