<script setup lang="ts">
import { computed } from 'vue'
import { t } from '../../../localization'
import { Button, vTooltip } from '../../../ui'
import { PlusIcon } from '../../../ui/icons'
import CharacterGearPreview from './CharacterGearPreview.vue'
import { cleanAsset, type AssetGroup, type EditableAsset } from './assets'
import CharacterIcon from './CharacterIcon.vue'
import rules from './icon-catalog/character-rules.json' with { type: 'json' }
import { equipmentIcon, gearSlots, petIcon } from './game-icons'

const props = defineProps<{ group: AssetGroup; rows: EditableAsset[]; selected: number; disabled: boolean }>()
const emit = defineEmits<{ add: [slot?: string]; select: [index: number] }>()
const pets = computed(() => props.group === 'pets')
const label = computed(() => t(pets.value ? 'fantasy.roster.pets' : 'fantasy.roster.equipment'))
const orderedSlots = rules.gear.slots.map(({ name }) => gearSlots.find(slot => slot.name === name)!)
const cells = computed(() => {
  const slots = pets.value ? [] : orderedSlots.map(slot => {
    const index = props.rows.findIndex(row => row.slot === slot.id)
    const row = props.rows[index]
    return { index, slot: slot.id, name: row?.name || slot.name, image: equipmentIcon(slot, row) }
  })
  // 未指定部位和同部位的其他装备也必须可选。
  const occupied = new Set(slots.map(cell => cell.index))
  return [...slots, ...props.rows.flatMap((row, index) => occupied.has(index) ? [] : [{
    index, slot: '', name: row.name || `${label.value} ${index + 1}`, image: pets.value ? petIcon(row) : undefined,
  }])]
})
</script>

<template>
  <section class="asset-picker">
    <div class="picker-title">
      <span>{{ t('fantasy.assets.count', { label, n: rows.length }) }}</span>
      <Button size="sm" class="add-asset" :disabled="disabled || rows.length >= 30" @click="emit('add')">
        <template #icon><PlusIcon class="zj-icon" /></template>{{ t(pets ? 'fantasy.assets.addPet' : 'fantasy.assets.addGear') }}
      </Button>
    </div>
    <div class="tiles">
      <CharacterGearPreview v-for="cell in cells" :key="cell.slot || cell.index" v-slot="{ triggerAttrs }"
        :asset="!pets && cell.index >= 0 ? cleanAsset(rows[cell.index]) : undefined">
        <button v-bind="triggerAttrs" type="button" v-tooltip="pets || cell.index < 0 ? cell.name : undefined" :aria-pressed="cell.index === selected"
          :aria-label="cell.index < 0 ? t('fantasy.assets.enter', { slot: cell.name }) : cell.name" :class="{ vacant: cell.index < 0 }"
          :disabled="disabled || (cell.index < 0 && rows.length >= 30)" @click="cell.index < 0 ? emit('add', cell.slot) : emit('select', cell.index)">
          <CharacterIcon :src="cell.image" :fallback="Array.from(cell.name)[0]" width="34" height="34" />
          <span v-if="pets || !cell.slot">{{ cell.name }}</span>
        </button>
      </CharacterGearPreview>
    </div>
  </section>
</template>

<style scoped>
.asset-picker { display: grid; gap: 8px; border-block-end: 1px solid var(--zj-border); box-shadow: var(--zj-rule); padding-block-end: 10px; }
.picker-title { display: flex; justify-content: space-between; align-items: center; gap: 5px; font-size: 13px; }
.tiles { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 5px; max-block-size: 155px; overflow: auto; padding: 3px; }
.tiles button { display: grid; justify-items: center; align-content: center; gap: 4px; min-block-size: 46px; padding: 4px; background: transparent; border: 0; border-radius: var(--zj-radius); font-size: 12px; transition: background-color var(--zj-motion-fast); }
.tiles button:hover { background: var(--zj-menu-hover); }
.tiles button[aria-pressed=true] { background: var(--zj-control-track); box-shadow: var(--zj-inset-shadow); color: var(--zj-focus); }
.tiles button:focus-visible { outline: 2px solid var(--zj-focus); }
.tiles :deep(img) { max-inline-size: 100%; object-fit: contain; border-radius: 5px; }
.tiles .vacant:not(:hover, :focus-visible) :deep(img) { opacity: .55; }
.tiles button > span { max-inline-size: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (prefers-reduced-motion: reduce) { .tiles button { transition: none; } }
</style>
