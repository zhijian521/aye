<script setup lang="ts">
import { computed } from 'vue'

import type { CharacterAsset } from '../../../contracts/characters'
import { vTooltip } from '../../../ui'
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
  <ul class="gear-board" aria-label="装备部位">
    <li v-for="cell in cells" :key="cell.id" :style="{ gridColumn: cell.col, gridRow: cell.row }">
      <button type="button" class="gear-slot" :class="{ empty: !cell.asset }" aria-haspopup="dialog"
        :aria-label="cell.asset ? `查看${cell.name}：${cell.asset.name}` : `录入${cell.name}`"
        v-tooltip="cell.asset ? `${cell.name} · ${cell.asset.name}` : cell.name"
        @click="cell.asset ? emit('inspect', cell.asset) : emit('add', cell.id)">
        <span class="gear-part">{{ cell.name }}</span>
        <img :src="cell.image" alt="" loading="lazy" width="56" height="56" />
        <span class="gear-name">{{ cell.asset?.name ?? '未装备' }}</span>
      </button>
    </li>
    <li class="gear-stage">
      <div class="stage-frame" aria-hidden="true"><span v-for="index in 4" :key="index" /></div>
      <dl class="stage-brief" aria-label="装备摘要">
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
    <span>其他装备</span>
    <button v-for="(asset, index) in other" :key="index" type="button" class="gear-slot" aria-haspopup="dialog" @click="emit('inspect', asset)">{{ asset.name }}</button>
  </div>
</template>

<style scoped>
.gear-board { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; padding: 0; margin: 0; list-style: none; }
.gear-slot { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; justify-items: center; align-items: center; gap: 3px; inline-size: 100%; block-size: 100%; min-inline-size: 0; min-block-size: 89px; padding: 4px; border: 0; border-radius: var(--zj-radius); background: #323d361c; box-shadow: inset 0 1px #323d361c, 0 1px #f0f5f250; color: inherit; font: inherit; font-size: 12px; }
.gear-slot:hover { background: #f0f5f250; }
.gear-slot img { max-inline-size: 100%; object-fit: contain; }
.gear-slot.empty img { opacity: .45; }
.gear-part, .empty .gear-name, .dim, .gear-other > span { color: var(--zj-muted); }
.gear-name { max-inline-size: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gear-stage { position: relative; display: grid; place-items: center; grid-area: 2 / 2 / 4 / 4; padding: 6px; min-inline-size: 0; }
.stage-frame { position: absolute; inset: 0; pointer-events: none; }
.stage-frame span { position: absolute; inline-size: 12px; block-size: 12px; border: 0 solid var(--zj-border); }
.stage-frame span:nth-child(1) { inset: 0 auto auto 0; border-width: 1px 0 0 1px; }
.stage-frame span:nth-child(2) { inset: 0 0 auto auto; border-width: 1px 1px 0 0; }
.stage-frame span:nth-child(3) { inset: auto auto 0 0; border-width: 0 0 1px 1px; }
.stage-frame span:nth-child(4) { inset: auto 0 0 auto; border-width: 0 1px 1px 0; }
.stage-brief { display: grid; gap: 4px; inline-size: 100%; margin: 0; font-size: 12px; }
.brief-group { display: grid; gap: 3px; }
.brief-group + .brief-group { border-block-start: 1px solid var(--zj-border); padding-block-start: 4px; }
.brief-row { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px; align-items: start; }
.brief-row dt { color: var(--zj-muted); }
.brief-row dd { display: flex; flex-wrap: wrap; gap: 2px 4px; margin: 0; overflow-wrap: anywhere; }
.brief-row .brief-tags { display: grid; grid-template-columns: repeat(var(--brief-columns), minmax(0, 1fr)); gap: 2px; }
.brief-tags span { padding: 0 1px; background: #323d361c; border-radius: 4px; text-align: center; }
.gear-other { display: grid; gap: 6px; margin-block-start: 8px; }
.gear-other button { min-block-size: 32px; }
</style>
