<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'

import { t } from '../../../localization'
import { paginationLabels } from '../../../localization/pagination'
import { Dialog, Pagination } from '../../../ui'
import type { HarvestRow } from './ledger-report'

const props = defineProps<{ parts: readonly HarvestRow[] }>()
const emit = defineEmits<{ close: [] }>()
const list = useTemplateRef('list')
const page = ref(1)
const size = 8
const pages = computed(() => Math.ceil(props.parts.length / size))
const entries = computed(() => props.parts.slice((page.value - 1) * size, page.value * size).map((part) => part.entry))
watch(page, () => list.value?.scrollTo({ top: 0 }))
</script>

<template>
    <Dialog
        :open="true"
        :title="t('fantasy.ledger.detail')"
        :close-label="t('common.closeDialog')"
        @update:open="emit('close')"
    >
        <slot name="summary" />
        <div ref="list" :class="{ paged: pages > 1 }">
            <slot :entries="entries" />
        </div>
        <template v-if="pages > 1" #footer>
            <Pagination
                v-model="page"
                :label="t('fantasy.ledger.detail')"
                :page-count="pages"
                size="sm"
                v-bind="paginationLabels"
            />
        </template>
    </Dialog>
</template>

<style scoped>
.paged {
    block-size: min(60dvh, 34rem);
    overflow: auto;
    padding-inline: 3px;
}
.zj-pagination {
    --zj-pagination-align: center;
}
</style>
