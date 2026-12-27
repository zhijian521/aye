<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { useHorizontalOverflow } from './horizontal-overflow'
import type { DataTableColumn, DataTableRow } from './types'

defineProps<{
    label: string
    columns: readonly DataTableColumn[]
    rows: readonly DataTableRow[]
    emptyLabel?: string
    scrollLabel?: string
}>()
const viewport = useTemplateRef<HTMLElement>('viewport')
const scrollable = useHorizontalOverflow(viewport)
</script>

<template>
    <div
        ref="viewport"
        class="table-scroll"
        :tabindex="scrollable ? 0 : undefined"
        :role="scrollable ? 'region' : undefined"
        :aria-label="scrollable ? (scrollLabel ?? `${label}，可横向滚动`) : undefined"
    >
        <table :aria-label="label">
            <thead>
                <tr>
                    <th v-for="column in columns" :key="column.key" scope="col" :class="{ numeric: column.numeric }">
                        {{ column.label }}
                    </th>
                </tr>
            </thead>
            <tbody>
                <tr v-for="row in rows" :key="row.id">
                    <component
                        v-for="(column, index) in columns"
                        :key="column.key"
                        :is="index === 0 ? 'th' : 'td'"
                        :scope="index === 0 ? 'row' : undefined"
                        :class="{ numeric: column.numeric }"
                        >{{ row.cells[column.key] ?? '—' }}</component
                    >
                </tr>
                <tr v-if="!rows.length">
                    <td :colspan="columns.length">{{ emptyLabel ?? '暂无数据' }}</td>
                </tr>
            </tbody>
        </table>
    </div>
</template>

<style scoped>
.table-scroll {
    min-inline-size: 0;
    max-inline-size: 100%;
    overflow-x: auto;
}
.table-scroll:focus-visible {
    outline: 2px solid var(--zj-focus, #263e35);
}
table {
    inline-size: 100%;
    border-collapse: collapse;
    font-size: inherit;
}
th,
td {
    font-weight: 400;
    text-align: start;
    padding: 6px 8px;
    border-block-end: 1px solid var(--zj-border, #24262522);
    overflow-wrap: break-word;
}
thead {
    color: var(--zj-ui-muted, #505755);
}
.numeric {
    text-align: end;
    font-variant-numeric: tabular-nums;
}
td.numeric {
    white-space: nowrap;
}
</style>
