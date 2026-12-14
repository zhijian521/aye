<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'

import { t } from '../../../localization'
import { Disclosure, IconButton, SelectField, TextareaField, TextField } from '../../../ui'
import { TrashIcon } from '../../../ui/icons'
import { petSkillIcons } from '../game-asset-catalog'
import { skillNames, type AssetGroup, type EditableAsset } from './assets'
import CharacterAssetStats from './CharacterAssetStats.vue'
import CharacterIcon from './CharacterIcon.vue'
import { equipmentIcon, gearOptions, gearSlots, petIcon, petSkillIcon, portraitName, portraitOptions } from './game-icons'

const props = defineProps<{ row: EditableAsset; group: AssetGroup; n: number; disabled: boolean }>()
const emit = defineEmits<{ remove: [] }>()
const pet = computed(() => props.group === 'pets')
const label = computed(() => t(pet.value ? 'fantasy.roster.pets' : 'fantasy.roster.equipment'))
const slot = computed(() => gearSlots.find(s => s.id === props.row.slot))
const icon = computed(() => pet.value ? petIcon(props.row) : slot.value && equipmentIcon(slot.value, props.row))
const parts = computed(() => [{ value: '', label: t('fantasy.assets.noPart') }, ...gearSlots.map(s => ({ value: s.id, label: s.name }))])
const portraits = computed(() => {
  const current = props.row.portrait
  const extra = current && !portraitOptions.some(option => option.value === current)
    ? [{ value: current, label: portraitName(current) ?? t('fantasy.assets.unknown') }] : []
  return [{ value: '', label: t('fantasy.assets.noPortrait') }, ...extra, ...portraitOptions]
})
const skills = computed(() => skillNames(props.row.skillsInput))
const fields = ref<HTMLFieldSetElement>()
const open = ref(false)
const query = ref('')
watch(() => props.row, () => {
  query.value = ''
  open.value = false
})
const options = computed(() => {
  const items = pet.value ? petSkillIcons.map(s => ({ name: s.displayName, image: s.image, level: undefined })) : gearOptions(props.row.slot)
  return items.filter(s => s.name.includes(query.value.trim()))
})

function choose(name: string, level?: number) {
  const row = props.row
  if (pet.value) {
    const current = skills.value
    row.skillsInput = (current.includes(name) ? current.filter(s => s !== name) : [...current, name]).join('、')
  } else {
    row.name = name
    row.level = level ?? null
    open.value = false
    void nextTick(() => fields.value?.querySelector('summary')?.focus({ preventScroll: true }))
  }
}
</script>

<template>
  <fieldset ref="fields" :disabled="disabled" class="asset-row">
    <div class="fields">
      <span class="icon"><CharacterIcon :src="icon" :fallback="Array.from(row.name || slot?.name || label)[0]" width="44" height="44" /></span>
      <TextField v-model="row.name" :label="t('fantasy.assets.name', { label, n })" maxlength="60" required />
      <SelectField v-if="pet" v-model="row.portrait" :label="t('fantasy.assets.portrait', { n })" :options="portraits" truncate />
      <SelectField v-else v-model="row.slot" :label="t('fantasy.assets.part', { n })" :options="parts" @update:model-value="query = ''" />
      <label class="zj-field"><span class="zj-field-label">{{ t('fantasy.assets.level', { label, n }) }}</span><input v-model.number="row.level" class="zj-field-control" type="number" step="1" min="0" max="200" /></label>
      <IconButton :icon="TrashIcon" :label="t('fantasy.assets.remove', { label, n })" @click="emit('remove')" />
    </div>
    <TextField v-if="pet" v-model="row.skillsInput" :label="t('fantasy.assets.skills', { n })" :placeholder="t('fantasy.assets.separator')" maxlength="2500" />
    <div v-if="pet && skills.length" class="selected-skills">
      <button v-for="name in skills" :key="name" type="button" :aria-label="t('fantasy.assets.unlearn', { name })" @click="choose(name)">
        <CharacterIcon :src="petSkillIcon(name)" fallback="" width="22" height="22" />{{ name }} ×
      </button>
    </div>
    <Disclosure v-if="pet || gearOptions(row.slot).length" v-model:open="open" :summary="t(pet ? 'fantasy.assets.pickSkill' : 'fantasy.assets.pickGear')">
      <template v-if="open">
        <TextField v-model="query" @keydown.enter.prevent :label="t('fantasy.assets.search')" />
        <div class="catalog">
          <button v-for="(entry, i) in options" :key="i" type="button" :aria-pressed="pet ? skills.includes(entry.name) : undefined"
            :disabled="pet && skills.length >= 40 && !skills.includes(entry.name)" @click="choose(entry.name, entry.level)">
            <CharacterIcon :src="entry.image" fallback="" width="28" height="28" />{{ entry.name }}
            <small v-if="entry.level != null">{{ t('fantasy.roster.levelValue', { level: entry.level }) }}</small>
          </button>
          <span v-if="!options.length">{{ t('fantasy.assets.noMatch') }}</span>
        </div>
      </template>
    </Disclosure>
    <CharacterAssetStats :row="row" :pet="pet" />
    <TextareaField :placeholder="t(pet ? 'fantasy.assets.petHint' : 'fantasy.assets.gearHint')" v-model="row.details" :label="t('fantasy.assets.details', { label, n })" :rows="2" maxlength="1000" />
  </fieldset>
</template>

<style scoped>
.asset-row { display: grid; min-width: 0; grid-template-columns: minmax(0, 1fr); gap: 10px; padding: 0; margin: 0; border-radius: var(--zj-radius); border: none; }
.fields { display: grid; align-items: end; gap: 8px; grid-template-columns: auto minmax(0, 1.2fr) minmax(0, 1fr) minmax(0, .8fr) auto; }
.icon { display: grid; place-items: center; width: 48px; height: 48px; border-radius: var(--zj-radius); box-shadow: var(--zj-inset-shadow); }
.selected-skills { display: flex; flex-wrap: wrap; gap: 5px; }
.catalog { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 140px), 1fr)); gap: 5px; max-height: 188px; overflow: auto; margin-top: 6px; padding: 3px; }
.catalog button, .selected-skills button { display: flex; align-items: center; gap: 6px; font: inherit; font-size: 13px; color: inherit; text-align: start; background: var(--zj-panel-quiet-background); border: none; padding: 5px; border-radius: var(--zj-radius); }
button:hover, button[aria-pressed=true] { background: var(--zj-menu-hover); }
button[aria-pressed=true] { box-shadow: var(--zj-inset-shadow); }
button:focus-visible { outline: 2px solid var(--zj-focus); }
small { margin-inline-start: auto; color: var(--zj-muted); }
@container draft (max-width: 595px) {
  .fields { grid-template-columns: auto minmax(0, 1fr) 96px; }
  .fields > button { grid-area: 1 / 3; justify-self: end; }
  .fields > :nth-child(3) { grid-column: span 2; }
  .fields > label { grid-column: 3; }
}
</style>
