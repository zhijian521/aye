<script setup lang="ts">
import { computed } from 'vue'

import type { CharacterAsset } from '../../../contracts/characters'
import { t } from '../../../localization'
import { assetSummary, type AssetGroup } from './assets'
import { petDetails } from './asset-readouts'
import { equipmentIcon, equipmentSlot, gearSlots, petIcon, portraitName } from './game-icons'
import CharacterGearDetails from './CharacterGearDetails.vue'
import CharacterIcon from './CharacterIcon.vue'

const props = defineProps<{ group: AssetGroup; asset: CharacterAsset }>()
const image = computed(() => {
  if (props.group === 'pets') return petIcon(props.asset)
  const slot = gearSlots.find(s => s.name === equipmentSlot(props.asset))
  return slot && equipmentIcon(slot, props.asset)
})
</script>

<template>
  <div class="history-asset">
    <div class="identity">
      <CharacterIcon :src="image" :fallback="Array.from(asset.name)[0]" width="36" height="36" />
      <div>
        <span>{{ asset.name }}</span>
        <small v-if="group === 'pets' && asset.portrait">{{ portraitName(asset.portrait) ?? t('fantasy.assets.unknown') }}</small>
        <small v-if="assetSummary(asset)">{{ assetSummary(asset) }}</small>
      </div>
    </div>
    <CharacterGearDetails v-if="group === 'equipment' && asset.details" :asset="asset" hide-heading />
    <p v-else-if="group === 'pets' && asset.details">{{ petDetails(asset.details) }}</p>
  </div>
</template>

<style scoped>
.history-asset { display: grid; min-width: 0; gap: 10px; align-content: start; }
.identity { display: flex; align-items: center; gap: 9px; font-size: var(--zj-text-section); color: var(--zj-ink); }
.identity > div { min-width: 0; }
.identity :deep(img) { flex: none; object-fit: contain; border-radius: var(--zj-control-radius-inner); }
small { display: block; font-size: var(--zj-text-caption); color: var(--zj-muted); }
p { margin: 0; white-space: pre-wrap; line-height: 1.65; }
</style>
