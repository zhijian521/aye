<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { SearchField } from '../../ui'

const query = defineModel<string>({ required: true })
defineProps<{ label: string; placeholder?: string; maxlength?: number }>()
const bar = useTemplateRef<HTMLDivElement>('bar')
defineExpose({ focus: () => bar.value?.querySelector<HTMLInputElement>('input[type=search]')?.focus() })
</script>

<template>
    <div ref="bar" class="filters">
        <slot name="leading" />
        <SearchField v-model="query" :label="label" :placeholder="placeholder ?? label" :maxlength="maxlength" />
        <slot />
    </div>
</template>

<style scoped>
.filters {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    min-width: 0;
    margin-block: 3px 1px;
}
.search-field {
    width: min(100%, var(--filter-search-width, clamp(155px, 22cqi, 220px)));
    flex-shrink: 0;
}
.filters > :not(.search-field) + .search-field {
    margin-inline-start: auto;
}
.filters :deep(.zj-field) {
    width: var(--filter-select-width, clamp(116px, 15cqi, 150px));
}
.filters :deep(.zj-field-label) {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
}
@container (max-width: 789px) {
    .filters {
        gap: 6px;
    }
    .search-field {
        width: 138px;
    }
    .filters :deep(.zj-field) {
        width: 110px;
    }
}
@container (max-width: 680px) {
    .search-field {
        flex: 1 1 135px;
    }
}
</style>
