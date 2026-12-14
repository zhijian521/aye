<script setup lang="ts">
import { computed, ref, useId } from 'vue'

import type { CharacterProfile } from '../../../contracts/characters'
import type { ComboGoalItem, GoalDraft } from '../../../contracts/goals'
import { t } from '../../../localization'
import { Button, Checkbox, Dialog, IconButton, SelectField, TextField } from '../../../ui'
import { PlusIcon, TrashIcon } from '../../../ui/icons'
import { metricLimit } from '../characters/metrics'
import { goalModes, metricChoices, targetNumber } from './goal-options'
import { parseHundredths } from './progress'

const props = defineProps<{ characters: CharacterProfile[]; labels: Map<string, string>; working: boolean; error: string }>()
const emit = defineEmits<{ save: [draft: GoalDraft] }>()
const open = defineModel<boolean>('open', { required: true })
const formId = useId()
const id = crypto.randomUUID()
const name = ref('')
const mode = ref('manual')
const target = ref('')
const unit = ref('')
const currency = ref('万')
const members = ref<string[]>([])
const metricKey = ref('')
const invalid = ref('')
const modes = computed(goalModes)
const manual = computed(() => ['manual', 'money', 'gear'].includes(mode.value))
const roster = computed(() => props.characters.filter(p => !p.draft.archived))
const rosterOptions = computed(() => roster.value.map(({ draft }) => ({ value: draft.id, label: props.labels.get(draft.id) ?? draft.name })))
const selected = computed(() => roster.value.filter(p => members.value.includes(p.draft.id)))
const options = computed(() => metricChoices(selected.value))
const metric = computed(() => mode.value === 'metric' ? options.value.find(o => o.value === metricKey.value)?.metric : null)
const current = computed(() => {
  if (manual.value || selected.value.length !== 1 || metric.value === undefined) return ''
  const draft = selected.value[0].draft
  const field = metric.value
  const value = field ? draft.metrics.find(row => row.group === field.group && row.name === field.name)?.value : draft.level
  const limit = field ? metricLimit(field) : 200
  return t('fantasy.goals.current', { value: value ?? t('fantasy.goals.unknown') })
    + (limit === 999_999_999 ? '' : t('fantasy.goals.cap', { limit }))
})
const newItem = (index: number) => ({ characterId: rosterOptions.value[index]?.value ?? rosterOptions.value[0]?.value ?? '',
  metricKey: rosterOptions.value[index] ? ':level' : '', target: '' })
const combo = ref([newItem(0), newItem(1)])
const comboOptions = computed(() => new Map(roster.value.filter(p => combo.value.some(item => item.characterId === p.draft.id)).map(profile => [profile.draft.id, [
  { value: ':level', metric: null, label: t('fantasy.goals.rank') }, ...metricChoices([profile]),
]])))

function itemOptions(index: number) {
  const item = combo.value[index]
  const used = new Set(combo.value.filter(row => row !== item && row.characterId === item.characterId).map(row => row.metricKey))
  return comboOptions.value.get(item.characterId)?.map(option => ({ ...option, disabled: used.has(option.value) })) ?? []
}

function changeMember(index: number) {
  const row = combo.value[index]
  if (!itemOptions(index).some(option => option.value === row.metricKey && !option.disabled)) row.metricKey = ''
}

function toggle(id: string, checked: boolean) {
  members.value = checked ? [...members.value, id] : members.value.filter(value => value !== id)
  if (!options.value.some(o => o.value === metricKey.value)) metricKey.value = ''
}

function save() {
  const identity = { id, name: name.value.trim(), memberIds: members.value.slice() }
  invalid.value = ''
  if (!identity.name) {
    invalid.value = t('fantasy.goals.missingName')
    return
  }
  if (manual.value) {
    const category = mode.value === 'money' || mode.value === 'gear' ? mode.value : undefined
    const targetHundredths = parseHundredths(target.value)
    const measure = category === 'gear' ? '件' : category === 'money' ? currency.value : unit.value.trim()
    if (targetHundredths === null || targetHundredths < 0 || !measure) {
      invalid.value = t('fantasy.goals.badManual')
      return
    }
    emit('save', { ...identity, kind: 'manual', category, unit: measure, targetHundredths })
  } else if (mode.value === 'combo') {
    const items: ComboGoalItem[] = []
    const keys = new Set<string>()
    for (const row of combo.value) {
      const field = comboOptions.value.get(row.characterId)?.find(o => o.value === row.metricKey)?.metric
      const value = field === undefined ? undefined : targetNumber(row.target, field)
      const key = JSON.stringify([row.characterId, row.metricKey])
      if (field === undefined || value === undefined || keys.has(key)) {
        invalid.value = t('fantasy.goals.badCombo')
        return
      }
      keys.add(key)
      items.push({ characterId: row.characterId, metric: field, target: value })
    }
    emit('save', { ...identity, kind: 'combo', memberIds: [...new Set(items.map(item => item.characterId))], items })
  } else {
    const field = metric.value
    const value = field === undefined ? undefined : targetNumber(target.value, field)
    if (!members.value.length || field === undefined || value === undefined) {
      invalid.value = t('fantasy.goals.badTarget')
      return
    }
    emit('save', { ...identity, kind: 'character', metric: field, target: value })
  }
}
</script>

<template>
  <Dialog v-model:open="open" :title="t('fantasy.goals.create')" size="lg" :dismissible="!working">
    <form :id="formId" @submit.prevent="save">
      <fieldset :disabled="working">
        <TextField v-model="name" :label="t('fantasy.goals.name')" maxlength="60" autofocus required />
        <SelectField v-model="mode" :label="t('fantasy.goals.source')" :options="modes" @update:model-value="invalid = ''" />
        <div v-if="mode === 'combo'" class="wide" role="group" :aria-label="t('fantasy.goals.items')">
          <span v-if="!roster.length">{{ t('fantasy.goals.noRoles') }}</span>
          <div v-for="(item, i) in combo" :key="i" class="item">
            <SelectField v-model="item.characterId" :label="t('fantasy.goals.roleN', { n: i + 1 })" :options="rosterOptions" required truncate @update:model-value="changeMember(i)" />
            <SelectField v-model="item.metricKey" :label="t('fantasy.goals.metricN', { n: i + 1 })" :options="itemOptions(i)" :placeholder="t('fantasy.goals.choose')" required truncate />
            <TextField v-model="item.target" :label="t('fantasy.goals.targetN', { n: i + 1 })" inputmode="numeric" maxlength="9" required />
            <IconButton :icon="TrashIcon" :disabled="combo.length <= 2" :label="t('fantasy.goals.removeN', { n: i + 1 })" @click="combo.splice(i, 1)" />
          </div>
          <Button :disabled="!roster.length || combo.length >= 150" @click="combo.push(newItem(combo.length)); changeMember(combo.length - 1)"><template #icon><PlusIcon class="zj-icon" /></template>{{ t('fantasy.goals.addItem') }}</Button>
        </div>
        <template v-else>
          <div class="wide" role="group" :aria-label="t('fantasy.goals.members')">
            <span class="zj-field-label">{{ t(manual ? 'fantasy.goals.optional' : 'fantasy.goals.participants') }}</span>
            <div class="members">
              <span v-if="!roster.length">{{ t('fantasy.goals.noRoles') }}</span>
              <Checkbox v-for="role in rosterOptions" :key="role.value" :model-value="members.includes(role.value)" :label="role.label" @update:model-value="toggle(role.value, $event)" />
            </div>
          </div>
          <TextField v-if="mode === 'manual'" v-model="unit" :label="t('fantasy.goals.unit')" maxlength="60" required />
          <SelectField v-else-if="mode === 'money'" v-model="currency" :label="t('fantasy.goals.unit')" :options="[{ label: '万', value: '万' }, { label: '元', value: '元' }]" />
          <TextField v-else-if="mode === 'gear'" model-value="件" :label="t('fantasy.goals.unit')" readonly />
          <SelectField v-else-if="mode === 'metric'" v-model="metricKey" :label="t('fantasy.goals.field')" :options="options" :placeholder="t('fantasy.goals.choose')" :disabled="!members.length" truncate required />
          <TextField v-model="target" :label="t('fantasy.goals.target')" :inputmode="manual ? 'decimal' : 'numeric'" maxlength="13" required />
          <span v-if="current" class="current">{{ current }}</span>
        </template>
      </fieldset>
    </form>
    <template #footer>
      <div class="actions">
        <span v-if="invalid || error" role="alert">{{ invalid || error }}</span>
        <Button :disabled="working" @click="open = false">{{ t('common.cancel') }}</Button>
        <Button type="submit" :form="formId" variant="primary" :loading="working">{{ t('fantasy.goals.save') }}</Button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
form { container: editor / inline-size; }
fieldset { display: grid; gap: 14px; grid-template-columns: repeat(2, minmax(0, 1fr)); border: 0; margin: 0; padding: 0; min-width: 0; }
.wide, .current { grid-column: 1 / -1; }
.members { display: grid; gap: 10px; padding: 12px; margin-top: 6px; grid-template-columns: repeat(auto-fill, minmax(min(100%, 190px), 1fr)); max-height: 145px; overflow: auto; background: var(--zj-panel-quiet-background); border-radius: var(--zj-radius); }
.current, .members { font-size: 13px; color: var(--zj-muted); }
.item { display: grid; align-items: end; grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr) minmax(0, .65fr) auto; gap: 8px; margin-bottom: 12px; }
.actions { display: flex; align-items: center; gap: 10px; justify-content: end; }
[role=alert] { flex: 1; font-size: 13px; color: var(--zj-status-danger-ink); }
@container editor (max-width: 500px) {
  fieldset { grid-template-columns: minmax(0, 1fr); }
  .item { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
}
</style>
