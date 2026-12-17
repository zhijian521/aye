<script setup lang="ts">
import { computed, ref, useId } from 'vue'

import type { CharacterProfile } from '../../../contracts/characters'
import type { GoalGrowthUpdate } from '../../../contracts/goals'
import { t } from '../../../localization'
import { Button, Dialog, TextField } from '../../../ui'
import { metricLimit } from '../characters/metrics'
import { fieldLabel, goalGap } from './goal-options'
import type { GoalEntry } from './progress'

const props = defineProps<{ entry: GoalEntry; characters: CharacterProfile[]; labels: Map<string, string>; working: boolean; error: string }>()
const emit = defineEmits<{ save: [updates: GoalGrowthUpdate[]] }>()
const open = defineModel<boolean>('open', { required: true })
const formId = useId()
// 保存时沿用打开弹窗时的版本。未填项目不参与写入，明确填写的 0 是有效数值。
const revisions = new Map(props.characters.map(p => [p.draft.id, p.revision]))
const groups = props.entry.combo?.groups ?? props.entry.rule?.rows.map(row => ({ id: row.id, rows: [row] })) ?? []
const members = ref(groups.map(({ id, rows }) => ({
  id, name: props.labels.get(id) ?? t('fantasy.goals.unavailable'),
  fields: rows.map(row => ({ ...row, input: '', label: fieldLabel(row.metric, rows),
    min: row.metric ? 0 : 1, max: row.metric ? metricLimit(row.metric) : 200 })),
})))
const first = members.value.flatMap(member => member.fields).find(field => field.state !== 'inactive')
const preview = computed(() => members.value.map(member => ({
  ...member, fields: member.fields.map(field => {
    const raw = field.input.trim()
    const parsed = Number(raw)
    const value = raw ? parsed : field.value
    const invalid = !!raw && (!/^\d+$/.test(raw) || parsed < field.min || parsed > field.max)
    const hint = invalid ? t('fantasy.goals.limitHint', { min: field.min, max: field.max })
      : field.state === 'inactive' ? t(`fantasy.goals.${field.reason}`)
      : value === null ? t('fantasy.goals.unknown') : goalGap(value, field.target)
    return { ...field, autofocus: first === field, next: value, invalid, hint }
  }),
})))
const updates = computed(() => {
  const result: GoalGrowthUpdate[] = []
  for (const { id, fields } of preview.value) {
    const changes: GoalGrowthUpdate['changes'] = []
    for (const field of fields) {
      if (field.invalid) return []
      if (field.state !== 'inactive' && field.next !== null && field.next !== field.value) {
        changes.push({ metric: field.metric, value: field.next })
      }
    }
    const expectedRevision = revisions.get(id)
    if (expectedRevision && changes.length) result.push({ characterId: id, expectedRevision, changes })
  }
  return result
})
</script>

<template>
  <Dialog v-model:open="open" :title="t('fantasy.goals.update')" :description="entry.record.draft.name" size="lg" :dismissible="!working">
    <form :id="formId" @submit.prevent="updates.length && emit('save', updates)">
      <p>{{ t('fantasy.goals.growthHint') }}</p>
      <fieldset v-for="(member, m) in preview" :key="member.id" :disabled="working">
        <legend>{{ member.name }}</legend>
        <div v-for="(field, i) in member.fields" :key="i" class="field">
          <div class="readout">
            <span>{{ field.label }}</span>
            <small>{{ field.value ?? '—' }}<template v-if="!field.invalid && field.next !== field.value"> → {{ field.next }}</template> / {{ field.target }}</small>
          </div>
          <small :id="`${formId}-${m}-${i}`" :class="{ invalid: field.invalid }" :role="field.invalid ? 'alert' : undefined">{{ field.hint }}</small>
          <TextField v-if="field.state !== 'inactive'" v-model="members[m].fields[i].input" :label="t('fantasy.goals.newValue', { name: member.name, field: field.label })"
            :placeholder="t('fantasy.goals.noChange')" inputmode="numeric" maxlength="9" :autofocus="field.autofocus" :aria-invalid="field.invalid" :aria-describedby="`${formId}-${m}-${i}`" />
        </div>
      </fieldset>
    </form>
    <template #footer>
      <div class="actions">
        <span v-if="error" class="invalid" role="alert">{{ error }}</span>
        <Button :disabled="working" @click="open = false">{{ t('common.cancel') }}</Button>
        <Button :form="formId" type="submit" variant="primary" :loading="working" :disabled="!updates.length">{{ t('fantasy.goals.saveGrowth') }}</Button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
form { display: grid; gap: 16px; font-size: var(--zj-text-body, 14px); font-variant-numeric: tabular-nums; container: progress / inline-size; }
p, small { margin: 0; color: var(--zj-muted); font-size: var(--zj-text-control, 13px); }
fieldset { min-width: 0; border: 0; padding: 0; margin: 0; overflow-wrap: anywhere; }
legend { padding: 0 0 7px 3px; }
.field { display: grid; grid-template-columns: minmax(0, 1fr) minmax(76px, .55fr) 108px; gap: 12px; align-items: center; padding: 8px 12px; background: var(--zj-panel-quiet-background); border-radius: var(--zj-radius); }
.field + .field { margin-top: 4px; }
.readout { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.field :deep(.zj-field-label) { position: absolute; clip-path: inset(50%); width: 1px; height: 1px; overflow: hidden; }
.field :deep(input) { text-align: center; }
.actions { display: flex; align-items: center; gap: 10px; justify-content: end; flex-wrap: wrap; }
.invalid { color: var(--zj-status-danger-ink); font-size: var(--zj-text-control, 13px); }
@container progress (max-width: 480px) {
  .field { grid-template-columns: minmax(0, 1fr) minmax(0, .8fr) 84px; gap: 8px; }
  .readout { display: grid; gap: 3px; }
}
</style>
