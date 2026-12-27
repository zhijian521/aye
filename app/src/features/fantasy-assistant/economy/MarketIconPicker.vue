<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue'
import { t } from '../../../localization'
import { paginationLabels } from '../../../localization/pagination'
import { Button, Pagination, SearchField, vTooltip } from '../../../ui'
import { findMarketIcons, marketIcon } from './market-icons'
import MarketIcon from './MarketIcon.vue'

const props = defineProps<{ name: string }>()
const iconId = defineModel<string>({ required: true })
const emit = defineEmits<{ picked: [] }>()
const tools = useTemplateRef<HTMLElement>('tools')
onMounted(() => nextTick(() => tools.value?.querySelector('input')?.focus()))
const query = ref('')
const page = ref(1)
const pageSize = 24
const selected = computed(() => marketIcon(props.name, iconId.value))
const results = computed(() => findMarketIcons(query.value))
const pages = computed(() => Math.ceil(results.value.length / pageSize))
const visible = computed(() => results.value.slice((page.value - 1) * pageSize, page.value * pageSize))
watch(query, () => {
    page.value = 1
})
function choose(id: string) {
    iconId.value = id
    emit('picked')
}
</script>

<template>
    <div class="picker">
        <div ref="tools" class="picker-tools">
            <SearchField
                v-model="query"
                :placeholder="t('fantasy.market.iconHint')"
                :label="t('fantasy.market.iconSearch')"
                @keydown.enter.prevent
            />
            <Button :aria-pressed="!iconId" @click="choose('')">{{ t('fantasy.market.autoIcon') }}</Button>
            <Button :aria-pressed="iconId === 'default'" @click="choose('default')">{{
                t('fantasy.market.fallback')
            }}</Button>
        </div>
        <div v-if="visible.length" class="choices">
            <Button
                v-for="icon in visible"
                :key="icon.id"
                variant="ghost"
                :aria-pressed="icon.id === selected?.id"
                v-tooltip="icon.name + ' · ' + icon.category"
                @click="choose(icon.id)"
            >
                <MarketIcon :name="icon.name" :icon-id="icon.id" />
                <span>{{ icon.name }}</span>
            </Button>
        </div>
        <p v-else role="status">{{ t('fantasy.market.noIcon') }}</p>
        <Pagination
            v-if="pages > 1"
            v-model="page"
            size="sm"
            :label="t('fantasy.market.pickIcon')"
            :page-count="pages"
            v-bind="paginationLabels"
        />
    </div>
</template>

<style scoped>
.picker {
    display: grid;
    grid-column: 1 / -1;
    gap: 12px;
    align-content: start;
    min-height: min(408px, 50dvh);
}
.picker-tools {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
}
.picker-tools .search-field {
    flex: 1 1 190px;
    min-inline-size: 0;
}
.choices {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 89px), 1fr));
    gap: 5px;
}
.choices .zj-button {
    flex-direction: column;
    min-width: 0;
    white-space: normal;
    overflow-wrap: anywhere;
    padding: 6px;
    font-size: var(--zj-text-caption);
}
.picker [aria-pressed='true'] {
    background: var(--zj-row-hover);
    box-shadow: inset 0 0 0 1px var(--zj-focus);
}
</style>
