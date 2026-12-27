<script setup lang="ts">
import { computed } from 'vue'

import type { CharacterAsset } from '../../../contracts/characters'
import { t } from '../../../localization'
import { EmptyState, StatusBadge, vTooltip } from '../../../ui'
import { PackagePlusIcon } from '../../../ui/icons'
import CharacterIcon from './CharacterIcon.vue'
import CharacterGearPreview from './CharacterGearPreview.vue'
import { gearBrief } from './asset-readouts'
import { equipmentIcon, equipmentSlot, gearSlots } from './game-icons'

const props = defineProps<{ equipment: CharacterAsset[] }>()
const emit = defineEmits<{ inspect: [asset: CharacterAsset]; add: [slot: string] }>()
const bySlot = computed(() => new Map(props.equipment.map((asset) => [equipmentSlot(asset), asset])))
const cells = computed(() =>
    gearSlots.map((slot) => {
        const asset = bySlot.value.get(slot.name)
        return { ...slot, asset, image: equipmentIcon(slot, asset) }
    }),
)
const brief = computed(() => gearBrief(props.equipment))
const effectTones = ['warning', 'success', 'pending'] as const
</script>

<template>
    <ul class="gear-board" :aria-label="t('fantasy.assets.slots')">
        <li v-for="cell in cells" :key="cell.id" :style="{ gridColumn: cell.col, gridRow: cell.row }">
            <CharacterGearPreview v-slot="{ triggerAttrs }" :asset="cell.asset">
                <button
                    v-bind="triggerAttrs"
                    type="button"
                    class="gear-slot"
                    :class="{ empty: !cell.asset }"
                    aria-haspopup="dialog"
                    :aria-label="
                        cell.asset
                            ? t('fantasy.assets.edit', { label: cell.name, name: cell.asset.name })
                            : t('fantasy.assets.enter', { slot: cell.name })
                    "
                    v-tooltip="cell.asset ? undefined : cell.name"
                    @click="cell.asset ? emit('inspect', cell.asset) : emit('add', cell.id)"
                >
                    <span class="gear-part">{{ cell.name }}</span>
                    <span class="gear-icon"
                        ><CharacterIcon :src="cell.image" :fallback="cell.name.slice(-1)" width="46" height="46"
                    /></span>
                    <span class="gear-name">{{ cell.asset?.name ?? t('fantasy.assets.vacant') }}</span>
                </button>
            </CharacterGearPreview>
        </li>
        <li class="gear-stage">
            <EmptyState v-if="!equipment.length" :title="t('fantasy.assets.emptySlots')">
                <template #icon><PackagePlusIcon class="zj-icon" /></template>
            </EmptyState>
            <div v-else class="stage-brief" role="group" :aria-label="t('fantasy.assets.brief')">
                <dl class="gear-effects">
                    <div v-for="(row, index) in brief.effects" :key="row.label">
                        <dt>
                            <StatusBadge
                                class="effect-label"
                                :tone="row.items.length ? effectTones[index] : 'neutral'"
                                >{{ row.label }}</StatusBadge
                            >
                        </dt>
                        <dd v-if="row.items.length">
                            <span v-for="item in row.items" :key="item.name" :class="{ dim: item.dim }">
                                {{ item.name }}<span v-if="item.value" class="suit-count">{{ item.value }}</span>
                            </span>
                        </dd>
                        <dd v-else class="dim">—</dd>
                    </div>
                </dl>
                <dl class="gear-levels">
                    <div
                        v-for="row in brief.levels"
                        :key="row.label"
                        :style="{ gridColumn: 'span ' + row.items.length }"
                    >
                        <dt>{{ row.label }}</dt>
                        <dd>
                            <span v-for="item in row.items" :key="item.name" class="gear-level">
                                <span>{{ item.name }}</span><span :class="{ dim: item.dim }">{{ item.value }}</span>
                            </span>
                        </dd>
                    </div>
                </dl>
            </div>
        </li>
    </ul>
</template>

<style scoped>
.gear-board {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;
    padding: 0;
    margin: 0;
    list-style: none;
}
.gear-slot {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
    justify-items: center;
    align-items: center;
    gap: 3px;
    inline-size: 100%;
    block-size: 100%;
    min-inline-size: 0;
    min-block-size: 96px;
    padding: 7px;
    border: 0;
    border-radius: var(--zj-radius);
    background: var(--mh-tool-highlight);
    box-shadow: var(--zj-inset-shadow);
    color: inherit;
    font: inherit;
    font-size: var(--zj-text-caption, 12px);
}
.gear-slot:is(:hover, :focus-visible) .gear-part {
    color: var(--zj-focus);
}
.gear-slot:focus-visible {
    outline: 2px solid var(--zj-focus);
}
.gear-icon {
    display: grid;
    place-items: center;
    font-size: 20px;
    min-block-size: 46px;
}
.gear-slot :deep(img) {
    max-inline-size: 100%;
    object-fit: contain;
}
.gear-slot.empty:not(:hover, :focus-visible) .gear-icon {
    opacity: 0.45;
}
.gear-part,
.empty .gear-name,
.dim {
    color: var(--zj-muted);
}
.gear-name {
    max-inline-size: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.gear-stage {
    grid-area: 2 / 2 / 4 / 4;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-items: center;
    min-inline-size: 0;
}
.stage-brief {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
    font-size: var(--zj-text-caption, 12px);
    font-variant-numeric: tabular-nums;
}
.stage-brief dl,
.stage-brief dd {
    margin: 0;
}
.gear-effects {
    display: grid;
    gap: 5px;
    padding-inline: 5px;
}
.gear-effects > div {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 8px;
}
.gear-effects dt {
    display: flex;
    align-items: flex-start;
}
.gear-effects .effect-label {
    padding: 0 5px;
    min-block-size: 1.62em;
    border-radius: 5px;
    background: color-mix(in srgb, currentColor 10%, transparent);
}
.gear-effects dd {
    display: flex;
    flex-wrap: wrap;
    gap: 0 8px;
    line-height: 1.5;
    overflow-wrap: anywhere;
}
.suit-count {
    margin-inline-start: 2px;
    white-space: nowrap;
}
/* 上排六件装备，下排四件灵饰和两枚玉魄，共用六列对齐。 */
.gear-levels {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    row-gap: 6px;
    padding-block: 5px 6px;
    border-radius: var(--zj-radius);
    background: color-mix(in srgb, var(--zj-ink) 4%, transparent);
    font-size: var(--zj-text-fine, 11px);
    line-height: 1.25;
}
.gear-levels dt {
    display: flex;
    align-items: center;
    gap: 5px;
    margin: 0 5px 3px;
}
.gear-levels dt::before,
.gear-levels dt::after {
    content: '';
    flex: 1;
    block-size: 1px;
    background: var(--zj-border);
}
.gear-levels dd {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
}
.gear-level {
    display: grid;
    align-content: start;
    text-align: center;
    color: var(--zj-muted);
    overflow-wrap: anywhere;
}
.gear-level span:last-child {
    font-size: var(--zj-text-control, 13px);
}
.gear-level span:last-child:not(.dim) {
    color: var(--zj-focus);
}
</style>
