<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'

import type { EconomyStore, StockItem } from '../../../contracts/economy'
import type { CharacterStore, WarehouseItem } from '../../../contracts/characters'
import HoverFlyout from '../../../ui/HoverFlyout.vue'
import CharacterHistoryAsset from './CharacterHistoryAsset.vue'
import CharacterIcon from './CharacterIcon.vue'
import { t } from '../../../localization'
import { Button, Dialog, TextField } from '../../../ui'
import { assetIcon, gearOptions, gearSlots, portraitOptions, slotLabels } from './game-icons'
import { matchesAsset, type AssetGroup } from './assets'
import type { AssetImport } from './ocr/asset-panels'

const props = defineProps<{
    listStock: EconomyStore['listStock']
    listWarehouse: CharacterStore['listWarehouse']
    excluded: (string | undefined)[]
    group: AssetGroup
    slot?: string
}>()
const emit = defineEmits<{ close: []; choose: [item: AssetImport] }>()
const stock = shallowRef<StockItem[]>([])
const items = shallowRef<WarehouseItem[]>([])
const search = ref('')
const query = computed(() => search.value.trim().toLocaleLowerCase())
const available = computed(() =>
    items.value.filter(
        (item) =>
            item.group === props.group &&
            !props.excluded.includes(item.id) &&
            matchesAsset(item.asset, query.value, item.server),
    ),
)
const failed = ref(false)
const loading = ref(true)
const matches = computed(() =>
    stock.value.filter(
        (row) =>
            row.quantity > 0 && [row.category, row.name].some((text) => text.toLocaleLowerCase().includes(query.value)),
    ),
)

async function load() {
    loading.value = true
    failed.value = false
    try {
        const [ordinary, assets] = await Promise.all([props.listStock(), props.listWarehouse()])
        stock.value = ordinary
        items.value = assets
    } catch {
        failed.value = true
    } finally {
        loading.value = false
    }
}

function take({ id, revision, group, asset }: WarehouseItem) {
    emit('choose', { group, asset, warehouse: { id, revision } })
    emit('close')
}

function choose(name: string) {
    const group = props.group
    if (group === 'pets') {
        const portrait = portraitOptions.find((option) => option.label === name)?.value
        emit('choose', { group, asset: { name, details: '', portrait } })
    } else {
        const slots = gearSlots.filter((slot) => gearOptions(slot.id).some((entry) => entry.name === name))
        const slot = slots.length === 1 ? slots[0].id : props.slot
        const level = gearOptions(slot ?? '').find((entry) => entry.name === name)?.level
        emit('choose', { group, asset: { name, details: '', slot, level } })
    }
    emit('close')
}

onMounted(load)
</script>

<template>
    <Dialog
        :open="true"
        :title="t('nav.warehouse')"
        :description="t('fantasy.assets.stockHint')"
        @update:open="emit('close')"
    >
        <p v-if="loading" role="status">{{ t('fantasy.link.loading') }}</p>
        <p v-else-if="failed" role="alert">
            {{ t('fantasy.link.readError') }} <Button @click="load">{{ t('common.retry') }}</Button>
        </p>
        <div v-else class="stock" :class="{ pets: group === 'pets' }">
            <TextField v-model="search" :label="t('fantasy.assets.search')" autofocus @keydown.enter.prevent />
            <HoverFlyout v-for="item in available" :key="item.id" variant="detail" enabled>
                <template #default="{ triggerAttrs }">
                    <button type="button" class="piece" v-bind="triggerAttrs" @click="take(item)">
                        <CharacterIcon
                            :src="assetIcon(group, item.asset)"
                            :fallback="Array.from(item.asset.name)[0]"
                            width="36"
                            height="36"
                        />
                        {{ item.asset.name }}
                        <small>{{
                            [slotLabels[item.asset.slot ?? ''], item.server].filter(Boolean).join(' · ')
                        }}</small>
                    </button>
                </template>
                <template #content><CharacterHistoryAsset :asset="item.asset" :group="group" compact /></template>
            </HoverFlyout>
            <Button v-for="row in matches" :key="row.id" @click="choose(row.name)"
                >{{ row.category }} · {{ row.name }} × {{ row.quantity }}</Button
            >
            <p v-if="!matches.length && !available.length" role="status">{{ t('fantasy.assets.stockEmpty') }}</p>
        </div>
    </Dialog>
</template>

<style scoped>
.stock {
    display: grid;
    gap: 8px;
}
.pets :deep(.detail-flyout) {
    inline-size: min(31rem, calc(100vw - 16px));
    max-block-size: calc(100dvh - 16px);
}
.piece {
    display: flex;
    align-items: center;
    gap: 10px;
    border: 1px solid var(--zj-border);
    border-radius: var(--zj-radius);
    padding: 6px 10px;
    color: inherit;
    font: inherit;
    background: var(--zj-panel-quiet-background);
    overflow-wrap: anywhere;
}
.piece:hover,
.piece:focus-visible {
    background: var(--zj-row-hover);
}
small {
    margin-inline-start: auto;
    color: var(--zj-muted);
}
</style>
