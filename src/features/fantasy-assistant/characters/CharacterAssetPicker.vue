<script setup lang="ts">
import { computed, ref } from 'vue'

import type { EconomyStore } from '../../../contracts/economy'
import type { CharacterStore } from '../../../contracts/characters'
import { t } from '../../../localization'
import { Button, vTooltip } from '../../../ui'
import { ArchiveIcon, PlusIcon } from '../../../ui/icons'
import CharacterGearPreview from './CharacterGearPreview.vue'
import CharacterIcon from './CharacterIcon.vue'
import CharacterStockPicker from './CharacterStockPicker.vue'
import { cleanAsset, isBlankAsset, type AssetGroup, type EditableAsset } from './assets'
import { equipmentIcon, gearSlots, petIcon } from './game-icons'
import rules from './icon-catalog/character-rules.json' with { type: 'json' }
import type { AssetImport } from './ocr/asset-panels'

const props = defineProps<{
    group: AssetGroup
    rows: EditableAsset[]
    selected: number
    disabled: boolean
    listStock?: EconomyStore['listStock']
    listWarehouse: CharacterStore['listWarehouse']
}>()
const emit = defineEmits<{ add: [slot?: string]; select: [index: number]; import: [item: AssetImport] }>()
const stockOpen = ref(false)
const pets = computed(() => props.group === 'pets')
const orderedSlots = rules.gear.slots.map(({ name }) => gearSlots.find((slot) => slot.name === name)!)
const slots = computed(() => {
    if (pets.value) return []
    const indexes = new Map(props.rows.map((row, index) => [row.slot, index]))
    return orderedSlots.map((slot) => {
        const index = indexes.get(slot.id) ?? -1
        const row = props.rows[index]
        return { index, slot: slot.id, name: row?.name || slot.name, image: equipmentIcon(slot, row) }
    })
})
const title = computed(() =>
    pets.value
        ? t('fantasy.assets.count', { label: t('fantasy.roster.pets'), n: props.rows.length })
        : t('fantasy.assets.equipSlots', {
              n: props.rows.filter((row) => !isBlankAsset(row)).length,
              total: slots.value.length,
          }),
)
const cells = computed(() => {
    if (!pets.value) return slots.value
    return props.rows.map((row, index) => ({
        index,
        slot: '',
        name: row.name || `${t('fantasy.roster.pets')} ${index + 1}`,
        image: petIcon(row),
    }))
})
</script>

<template>
    <section class="asset-picker" :class="{ pets }">
        <div class="picker-title">
            <span>{{ title }}</span>
            <Button v-if="listStock" size="sm" aria-haspopup="dialog" :disabled="disabled" @click="stockOpen = true">
                <template #icon><ArchiveIcon class="zj-icon" /></template>{{ t('nav.warehouse') }}
            </Button>
        </div>
        <div class="tiles">
            <CharacterGearPreview
                v-for="cell in cells"
                :key="cell.slot || cell.index"
                v-slot="{ triggerAttrs }"
                :asset="!pets && cell.index >= 0 ? cleanAsset(rows[cell.index]) : undefined"
            >
                <button
                    v-bind="triggerAttrs"
                    type="button"
                    v-tooltip="pets || cell.index < 0 ? cell.name : undefined"
                    :aria-pressed="cell.index === selected"
                    :aria-label="cell.index < 0 ? t('fantasy.assets.enter', { slot: cell.name }) : cell.name"
                    :class="{ vacant: cell.index < 0 }"
                    :disabled="disabled"
                    @click="cell.index < 0 ? emit('add', cell.slot) : emit('select', cell.index)"
                >
                    <span class="tile-image"
                        ><CharacterIcon :src="cell.image" :fallback="Array.from(cell.name)[0]" width="46" height="46"
                    /></span>
                    <span v-if="pets" class="caption">{{ cell.name }}</span>
                </button>
            </CharacterGearPreview>
            <button
                v-if="pets"
                class="add-asset"
                type="button"
                :disabled="disabled || rows.length >= 30"
                :aria-label="t('fantasy.assets.addPet')"
                @click="emit('add')"
            >
                <span class="tile-image"><PlusIcon class="zj-icon" /></span
                ><span class="caption">{{ t('fantasy.assets.new') }}</span>
            </button>
        </div>
        <CharacterStockPicker
            v-if="stockOpen && listStock"
            :group="group"
            :list-stock="listStock"
            :list-warehouse="listWarehouse"
            :excluded="rows.map((row) => row.warehouse?.id)"
            :slot="rows[selected]?.slot"
            @close="stockOpen = false"
            @choose="emit('import', $event)"
        />
    </section>
</template>

<style scoped>
.asset-picker {
    display: grid;
    gap: 12px;
    min-width: 0;
    font-size: var(--zj-text-caption, 12px);
}
.asset-picker:not(.pets) {
    border-bottom: 1px solid var(--zj-border);
    padding-bottom: 14px;
}
.picker-title {
    display: flex;
    align-items: center;
    gap: 5px;
    white-space: pre;
}
.picker-title [aria-haspopup='dialog'] {
    margin-inline-start: auto;
}
.picker-title button {
    border-radius: 99px;
}
.tiles {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 9px 5px;
    max-block-size: 165px;
    overflow: auto;
    padding: 3px 0;
}
.asset-picker:not(.pets) .tiles {
    row-gap: 19px;
}
.tiles button {
    display: grid;
    justify-items: center;
    align-content: start;
    min-width: 0;
    padding: 0;
    gap: 12px;
    border: 0;
    background: transparent;
    border-radius: var(--zj-radius);
    color: inherit;
}
.tile-image {
    position: relative;
    display: grid;
    place-items: center;
    width: min(100%, 48px);
    aspect-ratio: 1;
    font-size: 21px;
}
.tile-image :deep(img) {
    width: 100%;
    height: 100%;
    object-fit: contain;
}
.pets .tile-image {
    width: min(100%, 52px);
    border-radius: 35%;
    background: var(--zj-panel-quiet-background);
    box-shadow: var(--zj-rule);
}
.pets .tile-image :deep(img) {
    border-radius: inherit;
}
.tile-image::after {
    content: '';
    position: absolute;
    bottom: -6px;
    width: 22px;
    height: 2px;
    border-radius: 2px;
}
button[aria-pressed='true'] .tile-image::after {
    background: var(--zj-ink);
}
.tiles button:hover {
    background: var(--zj-menu-hover);
}
.tiles button:focus-visible {
    outline: 2px solid var(--zj-focus);
    outline-offset: -2px;
}
.add-asset .tile-image {
    border: 1px dashed var(--zj-border);
    background: transparent;
    box-shadow: none;
}
.add-asset .zj-icon {
    width: 20px;
    height: 20px;
}
.vacant:not(:hover, :focus-visible) {
    opacity: 0.45;
}
.caption {
    font-size: var(--zj-text-fine, 11px);
    max-width: 100%;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
}
</style>
