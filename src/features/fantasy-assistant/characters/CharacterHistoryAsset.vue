<script setup lang="ts">
import { computed } from 'vue'

import type { CharacterAsset } from '../../../contracts/characters'
import { t } from '../../../localization'
import { assetSummary, type AssetGroup } from './assets'
import { petDetails, petPreview } from './asset-readouts'
import { assetIcon, petSkillIcon, portraitName } from './game-icons'
import CharacterGearDetails from './CharacterGearDetails.vue'
import CharacterIcon from './CharacterIcon.vue'

const props = defineProps<{ group: AssetGroup; asset: CharacterAsset }>()
const pet = computed(() => (props.group === 'pets' ? petPreview(petDetails(props.asset.details)) : undefined))
const summary = computed(() =>
    props.group === 'pets'
        ? [
              props.asset.portrait && (portraitName(props.asset.portrait) ?? t('fantasy.assets.unknown')),
              props.asset.level != null && t('fantasy.roster.levelValue', { level: props.asset.level }),
          ]
              .filter(Boolean)
              .join(' · ')
        : assetSummary(props.asset),
)
const image = computed(() => assetIcon(props.group, props.asset))
</script>

<template>
    <div class="history-asset">
        <div class="identity">
            <CharacterIcon :src="image" :fallback="Array.from(asset.name)[0]" width="36" height="36" />
            <div>
                <span>{{ asset.name }}</span>
                <small v-if="summary">{{ summary }}</small>
            </div>
        </div>
        <CharacterGearDetails v-if="group === 'equipment' && asset.details" :asset="asset" hide-heading />
        <template v-if="pet">
            <div v-if="asset.skills?.length" class="skills">
                <span v-for="(name, index) in asset.skills" :key="index">
                    <CharacterIcon :src="petSkillIcon(name)" fallback="" width="20" height="20" />{{ name }}
                </span>
            </div>
            <div v-if="pet.columns.length" class="pet-columns">
                <div v-for="column in pet.columns" :key="column.title">
                    <small>{{ t(column.title) }}</small>
                    <dl>
                        <template v-for="(row, i) in column.rows" :key="i">
                            <dt>{{ row.label }}</dt>
                            <dd>{{ row.value }}</dd>
                        </template>
                    </dl>
                </div>
            </div>
            <p v-for="(row, index) in pet.other" :key="index">{{ row.label ? row.label + '：' : '' }}{{ row.value }}</p>
        </template>
    </div>
</template>

<style scoped>
.history-asset {
    display: grid;
    min-width: 0;
    gap: 10px;
    align-content: start;
}
.identity {
    display: flex;
    align-items: center;
    gap: 9px;
    font-size: var(--zj-text-section);
    color: var(--zj-ink);
}
.identity > div {
    min-width: 0;
}
.identity :deep(img) {
    flex: none;
    object-fit: contain;
    border-radius: var(--zj-control-radius-inner);
}
small {
    display: block;
    font-size: var(--zj-text-caption);
    color: var(--zj-muted);
}
p {
    margin: 0;
    white-space: pre-wrap;
    line-height: 1.65;
}
.skills,
.skills > span {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 12px;
}
.skills > span {
    gap: 5px;
    font-size: var(--zj-text-caption);
}
.skills :deep(img) {
    border-radius: 4px;
}
.skills :deep(span:empty) {
    display: none;
}
.pet-columns {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 128px), 1fr));
    gap: 6px;
}
.pet-columns > div {
    padding: 8px;
    border-radius: var(--zj-radius);
    background: var(--zj-panel-quiet-background);
}
dl {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, auto);
    gap: 6px;
    margin: 6px 0 0;
}
dd {
    margin: 0;
    text-align: end;
}
</style>
