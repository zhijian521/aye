<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { useHorizontalOverflow } from './horizontal-overflow'

withDefaults(
    defineProps<{
        label: string
        headers: readonly string[]
        rows: readonly { id: string; label: string; cells: readonly string[] }[]
        annotation?: { label: string; event?: string }
        dataLabel?: string
        emptyLabel?: string
    }>(),
    { dataLabel: '查看图表数据', emptyLabel: '暂无图表数据' },
)

const plot = useTemplateRef<HTMLElement>('plot')
const scrollable = useHorizontalOverflow(plot)
</script>

<template>
    <figure class="chart-frame" :aria-label="label">
        <template v-if="rows.length">
            <div class="chart-visual">
                <div v-if="$slots.legend" aria-hidden="true"><slot name="legend" /></div>
                <slot v-if="$slots.interactive" name="interactive" />
                <div
                    v-else
                    ref="plot"
                    class="chart-plot"
                    :tabindex="scrollable ? 0 : -1"
                    :role="scrollable ? 'region' : undefined"
                    :aria-label="scrollable ? label : undefined"
                >
                    <div aria-hidden="true"><slot /></div>
                </div>
            </div>
            <p v-if="annotation?.event" class="chart-annotation">
                <span class="annotation-time">{{ annotation.label }}</span> {{ annotation.event }}
            </p>
            <details class="chart-data">
                <summary>{{ dataLabel }}</summary>
                <table :aria-label="label">
                    <thead>
                        <tr>
                            <th v-for="(header, index) in headers" :key="index" scope="col">{{ header }}</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="row in rows" :key="row.id">
                            <th scope="row">{{ row.label }}</th>
                            <td v-for="(cell, index) in row.cells" :key="index">{{ cell }}</td>
                        </tr>
                    </tbody>
                </table>
            </details>
        </template>
        <p v-else class="chart-empty">{{ emptyLabel }}</p>
    </figure>
</template>

<style scoped>
.chart-frame {
    --_plot-height: var(--zj-chart-height, 126px);
    --_chart-muted: var(--zj-ui-muted, #47554d);
    --_chart-edge: var(--zj-border, #34423929);
    --_chart-issue: var(--zj-chart-issue, #874532);
    display: grid;
    gap: 10px;
    margin: 0;
    min-inline-size: 0;
    color: var(--_chart-muted);
    font-size: var(--zj-text-fine, 11px);
    font-variant-numeric: tabular-nums;
}
.chart-visual {
    display: grid;
    gap: 8px;
    min-inline-size: 0;
}
.chart-plot {
    overflow-x: auto;
    scrollbar-width: var(--zj-scrollbar-width, thin);
    border-radius: 3px;
}
.chart-plot:focus-visible {
    outline: 2px solid var(--zj-focus, #263e35);
    outline-offset: 2px;
}
.chart-frame :deep(.chart-legend) {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    align-items: center;
}
.chart-frame :deep(.chart-legend-item) {
    display: inline-flex;
    align-items: center;
    gap: 5px;
}
.chart-frame :deep(.chart-series) {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(var(--zj-chart-column-size, 28px), 1fr);
}
.chart-frame :deep(.chart-column) {
    display: grid;
    grid-template-rows: var(--_plot-height) auto;
    gap: 4px;
    min-inline-size: 0;
    text-align: center;
}
.chart-frame :deep(.chart-category) {
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding-inline: 2px;
}
.chart-annotation {
    margin: 0;
    display: flex;
    align-items: baseline;
    gap: 6px;
    min-inline-size: 0;
    overflow-wrap: anywhere;
}
.annotation-time {
    flex: none;
    color: var(--zj-ink, #101011);
}
.annotation-time::before {
    content: '';
    display: inline-block;
    inline-size: 6px;
    block-size: 6px;
    border-radius: 50%;
    background: var(--zj-chart-time-event, #ad6152);
    margin-inline-end: 5px;
}
.chart-data {
    border-block-start: 1px solid var(--_chart-edge);
    padding-block-start: 7px;
}
.chart-data summary {
    inline-size: fit-content;
    border-radius: 3px;
    cursor: pointer;
}
.chart-data summary:focus-visible {
    outline: 2px solid var(--zj-focus, #263e35);
    outline-offset: 2px;
}
.chart-data table {
    inline-size: 100%;
    margin-block-start: 6px;
    border-collapse: collapse;
}
.chart-data :is(th, td) {
    padding: 4px 7px;
    border-block-end: 1px solid var(--_chart-edge);
    text-align: start;
    font-weight: 400;
    overflow-wrap: anywhere;
}
.chart-data thead {
    color: var(--zj-ink, #101011);
}
.chart-empty {
    margin: 0;
    padding: 20px 0;
    text-align: center;
}
@media (forced-colors: active) {
    .annotation-time::before {
        background: CanvasText;
        forced-color-adjust: none;
    }
}
</style>
