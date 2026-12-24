<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'

import type { EconomyStore, StockItem } from '../../../contracts/economy'
import { t } from '../../../localization'
import { Button, Dialog, TextField } from '../../../ui'
import { gearOptions, gearSlots, portraitOptions } from './game-icons'
import type { AssetGroup } from './assets'
import type { AssetImport } from './ocr/asset-panels'

const props = defineProps<{ listStock: EconomyStore['listStock']; group: AssetGroup; slot?: string }>()
const emit = defineEmits<{ close: []; choose: [item: AssetImport] }>()
const stock = shallowRef<StockItem[]>([])
const search = ref('')
const failed = ref(false)
const loading = ref(true)
const matches = computed(() =>
    stock.value.filter(
        (row) => row.quantity > 0 && [row.category, row.name].some((text) => text.includes(search.value.trim())),
    ),
)

async function load() {
    loading.value = true
    failed.value = false
    try {
        stock.value = await props.listStock()
    } catch {
        failed.value = true
    } finally {
        loading.value = false
    }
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
        <div v-else class="stock">
            <TextField v-model="search" :label="t('fantasy.assets.search')" autofocus @keydown.enter.prevent />
            <Button v-for="row in matches" :key="row.id" @click="choose(row.name)"
                >{{ row.category }} · {{ row.name }} × {{ row.quantity }}</Button
            >
            <p v-if="!matches.length" role="status">{{ t('fantasy.assets.stockEmpty') }}</p>
        </div>
    </Dialog>
</template>

<style scoped>
.stock {
    display: grid;
    gap: 8px;
}
</style>
