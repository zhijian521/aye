<script setup lang="ts">
import { computed } from 'vue'

import type { CharacterAsset } from '../../../contracts/characters'
import { t } from '../../../localization'
import CharacterIcon from './CharacterIcon.vue'
import { vTooltip } from '../../../ui'
import CharacterGearPreview from './CharacterGearPreview.vue'
import { gearBrief } from './asset-readouts'
import { equipmentIcon, equipmentSlot, gearSlots } from './game-icons'

const props = defineProps<{ equipment: CharacterAsset[] }>()
const emit = defineEmits<{ inspect: [asset: CharacterAsset]; add: [slot: string] }>()
const bySlot = computed(() => new Map(props.equipment.map(asset => [equipmentSlot(asset), asset])))
const cells = computed(() => gearSlots.map(slot => {
  const asset = bySlot.value.get(slot.name)
  return { ...slot, asset, image: equipmentIcon(slot, asset) }
}))
const brief = computed(() => gearBrief(props.equipment))
const other = computed(() => {
  const shown = new Set(cells.value.map(({ asset }) => asset))
  return props.equipment.filter(asset => !shown.has(asset))
})
</script>

<template>
  <ul class="gear-board" :aria-label="t('fantasy.assets.slots')">
    <li v-for="cell in cells" :key="cell.id" :style="{ gridColumn: cell.col, gridRow: cell.row }">
      <CharacterGearPreview v-slot="{ triggerAttrs }" :asset="cell.asset">
        <button v-bind="triggerAttrs" type="button" class="gear-slot" :class="{ empty: !cell.asset }" aria-haspopup="dialog"
          :aria-label="cell.asset ? t('fantasy.assets.edit', { label: cell.name, name: cell.asset.name }) : t('fantasy.assets.enter', { slot: cell.name })"
          v-tooltip="cell.asset ? undefined : cell.name"
          @click="cell.asset ? emit('inspect', cell.asset) : emit('add', cell.id)">
          <span class="gear-part">{{ cell.name }}</span>
          <span class="gear-icon"><CharacterIcon :src="cell.image" :fallback="cell.name.slice(-1)" width="46" height="46" /></span>
          <span class="gear-name">{{ cell.asset?.name ?? t('fantasy.assets.vacant') }}</span>
        </button>
      </CharacterGearPreview>
    </li>
    <li class="gear-stage">
      <div class="stage-frame" aria-hidden="true"><span v-for="index in 4" :key="index" /></div>
      <dl class="stage-brief" :aria-label="t('fantasy.assets.brief')">
        <div v-for="(group, index) in brief" :key="index" class="brief-group">
          <div v-for="row in group" :key="row.label" class="brief-row">
            <dt>{{ row.label }}</dt>
            <dd v-if="row.items.length" :class="{ 'brief-tags': row.columns }" :style="{ '--brief-columns': row.columns }">
              <span v-for="item in row.items" :key="item.name" :class="{ dim: item.dim }">{{ item.name }}{{ item.value }}</span>
            </dd>
            <dd v-else class="dim">—</dd>
          </div>
        </div>
      </dl>
    </li>
  </ul>
  <div v-if="other.length" class="gear-other">
    <span>{{ t('fantasy.assets.other') }}</span>
    <CharacterGearPreview v-for="(asset, index) in other" :key="index" v-slot="{ triggerAttrs }" :asset="asset">
      <button v-bind="triggerAttrs" type="button" class="gear-slot" aria-haspopup="dialog"
        :aria-label="t('fantasy.assets.edit', { label: t('fantasy.roster.equipment'), name: asset.name })"
        @click="emit('inspect', asset)">{{ asset.name }}</button>
    </CharacterGearPreview>
  </div>
</template>

<style scoped>
.gear-board { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; padding: 0; margin: 0; list-style: none; }
.gear-slot { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; justify-items: center; align-items: center; gap: 3px; inline-size: 100%; block-size: 100%; min-inline-size: 0; min-block-size: 96px; padding: 7px; border: 0; border-radius: var(--zj-radius); background: var(--mh-tool-highlight); box-shadow: var(--zj-inset-shadow); color: inherit; font: inherit; font-size: var(--zj-text-caption, 12px); }
.gear-slot:is(:hover, :focus-visible) .gear-part { color: var(--zj-focus); }
.gear-slot:focus-visible { outline: 2px solid var(--zj-focus); }
.gear-icon { display: grid; place-items: center; font-size: 20px; min-block-size: 46px; }
.gear-slot :deep(img) { max-inline-size: 100%; object-fit: contain; }
.gear-slot.empty:not(:hover, :focus-visible) .gear-icon { opacity: .45; }
.gear-part, .empty .gear-name, .dim, .gear-other > span { color: var(--zj-muted); }
.gear-name { max-inline-size: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gear-stage { position: relative; display: grid; place-items: center; grid-area: 2 / 2 / 4 / 4; padding: 6px; min-inline-size: 0; }
.stage-frame { position: absolute; inset: 0; pointer-events: none; }
.stage-frame span { position: absolute; inline-size: 12px; block-size: 12px; border: 0 solid var(--zj-border); }
.stage-frame span:nth-child(1) { inset: 0 auto auto 0; border-width: 1px 0 0 1px; }
.stage-frame span:nth-child(2) { inset: 0 0 auto auto; border-width: 1px 1px 0 0; }
.stage-frame span:nth-child(3) { inset: auto auto 0 0; border-width: 0 0 1px 1px; }
.stage-frame span:nth-child(4) { inset: auto 0 0 auto; border-width: 0 1px 1px 0; }
.stage-brief { display: grid; gap: 4px; inline-size: 100%; margin: 0; font-size: var(--zj-text-caption, 12px); }
.brief-group { display: grid; gap: 3px; }
.brief-group + .brief-group { border-block-start: 1px solid var(--zj-border); padding-block-start: 4px; }
.brief-row { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px; align-items: start; }
.brief-row dt { color: var(--zj-muted); }
.brief-row dd { display: flex; flex-wrap: wrap; gap: 2px 4px; margin: 0; overflow-wrap: anywhere; }
.brief-row .brief-tags { display: grid; grid-template-columns: repeat(var(--brief-columns), minmax(0, 1fr)); gap: 2px; }
.brief-tags span { padding: 0 1px; background: var(--mh-tool-highlight); border-radius: 4px; text-align: center; }
.gear-other { display: grid; gap: 6px; margin-block-start: 8px; }
.gear-other button { min-block-size: 32px; }
</style>
