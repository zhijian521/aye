<script setup lang="ts">
import { computed, useId, useTemplateRef } from 'vue'
import { activeLocale, t } from '../../../localization'
import { useSortableGridItem } from '../../../shared/sortable-grid'
import { Button, IconButton, SurfacePanel, vTooltip } from '../../../ui'
import { ArrowUpIcon, BookOpenIcon, HistoryIcon, PencilIcon } from '../../../ui/icons'
import { numberFormat, validName } from '../earnings/earnings-ledger'
import { marketAmount, marketLabel, priceChange, type MarketSeries } from './market'
import MarketIcon from './MarketIcon.vue'
import { sparkLinePoints } from './price-chart-path'

const props = defineProps<{
    row: MarketSeries
    list: boolean
    pinned: boolean
    index: number
    showServer: boolean
    canSort: boolean
}>()
const emit = defineEmits<{ history: []; record: []; quick: []; pin: [] }>()
const card = useTemplateRef<InstanceType<typeof SurfacePanel>>('card')
const handle = useTemplateRef<HTMLButtonElement>('handle')
const { isDragging, isDropTarget } = useSortableGridItem({
    id: () => props.row.key,
    index: () => props.index,
    type: 'market',
    accept: 'market',
    element: card,
    handle,
    disabled: () => !props.canSort,
})
const recent = computed(() => props.row.history.slice(0, 14).reverse())
const spark = computed(() =>
    sparkLinePoints(
        recent.value.map((p) => p.amount),
        100,
        34,
    ),
)
const strokeId = useId()
const pinLabel = computed(() => t(props.pinned ? 'fantasy.market.unpin' : 'fantasy.market.pin'))
const category = computed(() =>
    props.showServer ? props.row.item.server + ' · ' + props.row.item.category : props.row.item.category,
)
const stamp = computed(() => {
    const p = props.row.latest
    if (!p) return t('fantasy.market.history')
    return p.day.slice(5).replace('-', '/') + (props.list && p.time ? ' ' + p.time : '')
})
const historyHint = computed(() => {
    const p = props.row.latest
    return p
        ? [p.day, p.time, t('fantasy.market.points', { count: props.row.history.length })].filter(Boolean).join(' · ')
        : ''
})
const amount = computed(() => {
    const p = props.row.latest
    if (!p) return '—'
    if (!props.list && p.currency === 'coin' && activeLocale.value === 'en-US') return numberFormat.format(p.amount)
    return marketAmount(p.amount, p.currency, true)
})
const compare = computed(() => {
    const p = props.row.previous
    return p ? t('fantasy.market.compare', { day: p.day, amount: marketAmount(p.amount, p.currency) }) : ''
})
</script>

<template>
    <SurfacePanel
        ref="card"
        as="article"
        class="market-card"
        :class="{ list, 'fantasy-panel fantasy-card': !list, dragging: isDragging, target: isDropTarget }"
        :data-trend="row.trend"
        :aria-label="row.item.name"
        :variant="list ? 'quiet' : 'raised'"
    >
        <h2>
            <button
                ref="handle"
                type="button"
                class="identity"
                :class="{ sortable: canSort }"
                aria-haspopup="dialog"
                :aria-label="row.item.name"
                v-tooltip="row.item.name + ' · ' + marketLabel(row.item)"
                @click="emit('history')"
            >
                <MarketIcon :name="row.item.name" :icon-id="row.item.iconId" />
                <span
                    >{{ row.item.name }}<small>{{ category }}</small></span
                >
            </button>
        </h2>
        <IconButton
            :icon="ArrowUpIcon"
            :label="pinLabel"
            v-tooltip="pinLabel"
            size="sm"
            class="pin"
            :aria-pressed="pinned"
            @click="emit('pin')"
        />
        <div class="quote">
            <button
                type="button"
                class="amount"
                :class="{ long: amount.length > 8 }"
                aria-haspopup="dialog"
                v-tooltip="row.latest ? marketAmount(row.latest.amount, row.item.currency) : t('fantasy.market.record')"
                @click="emit('record')"
            >
                {{ amount }}
            </button>
            <span class="change" v-tooltip="compare">{{ priceChange(row) }}</span>
            <button
                v-if="row.latest"
                type="button"
                class="spark"
                :aria-label="t('fantasy.market.trend')"
                aria-haspopup="dialog"
                @click="emit('history')"
            >
                <svg
                    v-if="spark"
                    viewBox="0 0 100 34"
                    preserveAspectRatio="none"
                    role="img"
                    :aria-label="
                        t('fantasy.market.spark', {
                            count: recent.length,
                            values: recent.map((p) => marketAmount(p.amount, p.currency)).join('、'),
                        })
                    "
                >
                    <defs>
                        <linearGradient :id="strokeId" x1="0" y1="0" x2="0" y2="1">
                            <stop stop-color="currentColor" stop-opacity=".19" />
                            <stop offset="1" stop-color="currentColor" stop-opacity="0" />
                        </linearGradient>
                    </defs>
                    <polygon :points="'2,34 ' + spark + ' 98,34'" :fill="'url(#' + strokeId + ')'" />
                    <polyline
                        :points="spark"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.7"
                        stroke-linejoin="round"
                        vector-effect="non-scaling-stroke"
                    />
                </svg>
                <span v-else-if="row.latest">—</span>
            </button>
            <span v-else class="spark" aria-hidden="true" />
        </div>
        <footer>
            <button
                class="stamp"
                type="button"
                v-tooltip="historyHint"
                :aria-description="historyHint || undefined"
                :aria-label="t('fantasy.market.history')"
                aria-haspopup="dialog"
                @click="emit('history')"
            >
                <HistoryIcon class="zj-icon" /><span
                    >{{ stamp
                    }}<template v-if="row.latest">
                        · {{ t('fantasy.market.points', { count: row.history.length }) }}</template
                    ></span
                >
            </button>
            <div class="actions">
                <Button
                    v-if="row.latest && row.item.currency === 'coin' && validName(row.item.name)"
                    size="sm"
                    variant="ghost"
                    aria-haspopup="dialog"
                    @click="emit('quick')"
                >
                    <template #icon><BookOpenIcon class="zj-icon" /></template>{{ t('fantasy.market.quick') }}
                </Button>
                <Button size="sm" aria-haspopup="dialog" @click="emit('record')">
                    <template #icon><PencilIcon class="zj-icon" /></template>{{ t('fantasy.market.record') }}
                </Button>
            </div>
        </footer>
    </SurfacePanel>
</template>

<style scoped>
.market-card {
    --art-size: 32px;
    container: quote / inline-size;
    --trend: var(--zj-muted);
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 8px;
    align-items: center;
    font-variant-numeric: tabular-nums;
}
.market-card[data-trend='up'] {
    --trend: var(--zj-status-danger-ink);
}
.market-card[data-trend='down'] {
    --trend: var(--zj-status-success-ink);
}
.market-card.dragging {
    box-shadow: var(--zj-drag-shadow);
}
.market-card.target {
    outline: 2px solid var(--zj-focus);
}
.market-card h2 {
    margin: 0;
    min-width: 0;
    font-size: var(--zj-text-section);
    font-weight: 400;
}
button:not(.zj-button) {
    display: flex;
    align-items: center;
    gap: 8px;
    color: inherit;
    font: inherit;
    border: 0;
    padding: 0;
    border-radius: var(--zj-radius);
    text-align: start;
    background: none;
    cursor: pointer;
    min-width: 0;
}
button:not(.zj-button):hover {
    color: var(--zj-control-on);
}
button.identity {
    width: 100%;
}
button.sortable {
    cursor: grab;
    user-select: none;
    touch-action: none;
}
.identity span,
.identity small {
    display: block;
    text-overflow: ellipsis;
    white-space: nowrap;
    overflow: hidden;
}
.identity small {
    margin-top: 1px;
    font-size: var(--zj-text-caption);
    color: var(--zj-muted);
}
.pin {
    align-self: start;
    margin: -3px -4px 0 0;
    color: var(--zj-muted);
}
.pin[aria-pressed='true'] {
    background: var(--zj-status-warning-surface);
    color: var(--zj-status-warning-ink);
}
.quote,
footer,
.actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px;
}
.quote,
footer {
    grid-column: 1 / -1;
}
button.amount {
    font-size: clamp(17px, 9cqi, 20px);
    line-height: 1.35;
    overflow-wrap: anywhere;
}
button.amount.long {
    font-size: var(--zj-text-body);
}
.change {
    font-size: var(--zj-text-caption);
    padding: 2px 4px;
    border-radius: 6px;
    color: var(--trend);
    background: color-mix(in srgb, var(--trend) 9%, transparent);
    justify-self: start;
    overflow-wrap: anywhere;
}
button.spark {
    flex: 1 1 26px;
    margin-inline-start: auto;
    min-height: 26px;
    justify-content: center;
    color: var(--trend);
    max-width: 38%;
}
.spark svg {
    inline-size: 100%;
    height: 24px;
    overflow: visible;
}
footer {
    justify-content: space-between;
    border-top: 1px solid var(--zj-border);
    padding-top: 5px;
    gap: 4px;
}
button.stamp {
    font-size: var(--zj-text-fine);
    gap: 4px;
    color: var(--zj-muted);
    min-height: 28px;
}
.stamp span {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.actions {
    gap: 2px;
    justify-content: end;
}
.market-card:not(.list) footer {
    flex-wrap: nowrap;
    align-self: end;
}
.market-card:not(.list) .actions {
    flex: none;
}
.actions .zj-button {
    padding-inline: 6px;
    gap: 4px;
}
.actions .zj-icon,
.stamp svg {
    inline-size: 13px;
    height: 13px;
}
@container quote (max-width: 224px) {
    .actions .zj-icon,
    :root[lang='en-US'] .stamp svg {
        display: none;
    }
    .actions .zj-button {
        padding-inline: 5px;
    }
}
.market-card.list {
    grid-template-columns: var(--columns);
    gap: 8px;
    border: 0;
    border-top: 1px solid var(--zj-border);
    border-radius: 0;
    padding: 9px 12px;
    background: none;
}
.list .quote,
.list footer {
    display: contents;
}
.list .pin {
    grid-area: 1 / 7;
    margin: 0;
    align-self: center;
}
.list button.spark {
    max-width: 100%;
    margin: 0;
}
.list .stamp span {
    white-space: normal;
    overflow-wrap: anywhere;
}
.list button.amount {
    font-size: var(--zj-text-body);
}
.list h2 {
    font-size: var(--zj-text-body);
}
.market-card.list:hover {
    background: var(--zj-row-hover);
}
.market-card.list:last-child {
    border-end-start-radius: var(--zj-panel-radius);
    border-end-end-radius: var(--zj-panel-radius);
}
@container market (max-width: 789px) {
    .list .spark {
        display: none;
    }
    .list .pin {
        grid-column: 6;
    }
    .actions .zj-icon,
    .stamp svg {
        display: none;
    }
}
</style>
