<script setup lang="ts">
import { computed } from 'vue'

import type { CharacterAsset } from '../../../contracts/characters'
import { t } from '../../../localization'
import { StarIcon } from '../../../ui/icons'
import { assetSummary, type AssetGroup } from './assets'
import { petDetails, petPreview } from './asset-readouts'
import { assetIcon, petSkillIcon, portraitName } from './game-icons'
import CharacterGearDetails from './CharacterGearDetails.vue'
import CharacterIcon from './CharacterIcon.vue'

const props = defineProps<{ group: AssetGroup; asset: CharacterAsset; compact?: boolean }>()
const pet = computed(() => {
    if (props.group !== 'pets') return
    const preview = petPreview(petDetails(props.asset.details))
    if (!props.compact) return { ...preview, stats: [], species: '' }
    const fields = new Map(preview.other.filter((row) => row.value).map(({ label, value }) => [label, value]))
    const stats = [
        { label: t('fantasy.roster.shortLevel'), value: props.asset.level ?? fields.get('等级') },
        { label: t('fantasy.assets.joinLevel'), value: fields.get('参战等级') },
        { label: t('fantasy.assets.lifespan'), value: fields.get('寿命') },
        { label: t('fantasy.assets.element'), value: fields.get('五行') },
    ].filter((row) => row.value != null)
    return {
        columns: preview.columns,
        stats,
        species: fields.get('类型') ?? fields.get('种类'),
        other: preview.other.filter(
            ({ label }) => !['等级', '寿命', '五行', '参战等级', '类型', '种类', '经验', '当前经验'].includes(label),
        ),
    }
})
const summary = computed(() => {
    if (!pet.value) return assetSummary(props.asset)
    const { portrait, level, name } = props.asset
    const species = (portrait && portraitName(portrait)) || pet.value.species
    if (props.compact) return species === name ? '' : species
    return [
        species || (portrait && t('fantasy.assets.unknown')),
        level != null && t('fantasy.roster.levelValue', { level }),
    ]
        .filter(Boolean)
        .join(' · ')
})
const image = computed(() => assetIcon(props.group, props.asset))
</script>

<template>
    <div class="history-asset" :class="{ 'fantasy-pet-preview': pet && compact }">
        <div class="asset-head">
            <div class="identity">
                <CharacterIcon :src="image" :fallback="Array.from(asset.name)[0]" width="36" height="36" />
                <div>
                    <span>{{ asset.name }}</span>
                    <small v-if="summary">{{ summary }}</small>
                </div>
            </div>
            <dl v-if="pet?.stats.length" class="pet-status">
                <div v-for="row in pet.stats" :key="row.label">
                    <dt>{{ row.label }}</dt>
                    <dd>{{ row.value }}</dd>
                </div>
            </dl>
        </div>
        <CharacterGearDetails v-if="group === 'equipment' && asset.details" :asset="asset" hide-heading />
        <template v-if="pet">
            <ul v-if="asset.skills?.length" class="skills" :aria-label="t('fantasy.assets.learned')">
                <li v-for="(name, index) in asset.skills" :key="index">
                    <StarIcon v-if="compact && !petSkillIcon(name)" class="skill-fallback" aria-hidden="true" />
                    <CharacterIcon
                        v-else
                        :src="petSkillIcon(name)"
                        fallback=""
                        :width="compact ? 30 : 20"
                        :height="compact ? 30 : 20"
                    />{{ name }}
                </li>
            </ul>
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
.skills {
    margin: 0;
    padding: 0;
    list-style: none;
}
.skills,
.skills > li {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 12px;
}
.skills > li {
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
.pet-columns > div,
.fantasy-pet-preview .asset-head {
    padding: 8px;
    border-radius: var(--zj-radius);
    background: var(--zj-panel-quiet-background);
}
.fantasy-pet-preview {
    font-size: var(--zj-text-control);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
}
.fantasy-pet-preview .asset-head {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-inline: 10px 6px;
    overflow-wrap: anywhere;
}
.fantasy-pet-preview .identity {
    flex: 1 1 140px;
    min-width: 0;
}
.fantasy-pet-preview .identity :deep(img),
.fantasy-pet-preview .identity > :deep(span) {
    display: grid;
    place-items: center;
    flex: none;
    width: 40px;
    height: 40px;
    border-radius: var(--zj-control-radius-inner);
    color: var(--zj-focus);
    background: var(--zj-row-hover);
}
.fantasy-pet-preview .skills {
    gap: 8px 16px;
    padding-inline: 2px;
}
.fantasy-pet-preview .skills > li {
    flex-wrap: nowrap;
    gap: 7px;
    font-size: var(--zj-text-control);
    overflow-wrap: anywhere;
}
.fantasy-pet-preview .skills :deep(img),
.skill-fallback {
    flex: none;
    border-radius: 6px;
}
.skill-fallback {
    width: 30px;
    height: 30px;
    padding: 6px;
    color: var(--zj-focus);
    background: var(--zj-panel-quiet-background);
}
.pet-status {
    display: flex;
    min-width: 0;
    margin: 0;
}
.pet-status > div {
    display: grid;
    width: 4.4rem;
    min-width: min-content;
    gap: 3px;
    justify-items: center;
    padding-inline: 4px;
    border-inline-start: 1px solid var(--zj-border);
}
.pet-status dt {
    white-space: nowrap;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
}
.pet-status dd {
    color: var(--zj-ink);
    font-size: var(--zj-text-section);
    font-variant-numeric: tabular-nums;
    text-align: center;
}
.pet-columns dl {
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
