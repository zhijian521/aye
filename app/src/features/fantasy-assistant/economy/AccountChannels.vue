<script setup lang="ts">
import { computed, ref } from 'vue'
import type { AccountEntry, Currency } from '../../../contracts/economy'
import { t } from '../../../localization'
import { SegmentedControl, SurfacePanel, vTooltip } from '../../../ui'
import { formatMoney } from './money'
import { bookMoney, channelTotals, type HistoryFilter } from './account-dashboard'

const props = defineProps<{ entries: AccountEntry[]; busy: boolean; unavailable: boolean }>()
defineEmits<{ history: [filter: HistoryFilter] }>()
const selected = ref<Currency>()
const currency = computed<Currency>({
    get: () =>
        selected.value ??
        (props.entries.length && !props.entries.some((row) => row.currency === 'cny') ? 'coin' : 'cny'),
    set: (value) => (selected.value = value),
})
const options = computed(() => [
    { value: 'cny', label: t('fantasy.market.cny') },
    { value: 'coin', label: t('fantasy.market.coin') },
])
const series = computed(() => {
    const totals = channelTotals(props.entries, currency.value).map(({ channel, totals }) => ({
        channel,
        ...totals[currency.value],
    }))
    const peak = totals.reduce((max, row) => Math.max(max, Number(row.income), Number(row.expense)), 1)
    return totals
        .sort((a, b) => Number(b.income + b.expense - a.income - a.expense))
        .map(({ channel, income, expense }) => {
            const label = channel || t('fantasy.accounts.noChannel')
            const detail = t('fantasy.accounts.channelDetails', {
                channel: label,
                income: formatMoney(income, currency.value),
                expense: formatMoney(expense, currency.value),
            })
            const bars = [income, expense].flatMap((value, index) =>
                value
                    ? [
                          {
                              outgoing: index === 1,
                              label: bookMoney(value, currency.value),
                              height: 'max(2px, ' + (100 * Number(value)) / peak + '%)',
                          },
                      ]
                    : [],
            )
            return { channel, label, detail, bars }
        })
})
</script>

<template>
    <SurfacePanel as="section" class="channels fantasy-panel" :aria-label="t('fantasy.accounts.channels')">
        <header>
            <h2>{{ t('fantasy.accounts.channels') }}</h2>
            <span class="key">{{ t('fantasy.accounts.income') }}</span>
            <span class="key outgoing">{{ t('fantasy.accounts.expense') }}</span>
            <SegmentedControl v-model="currency" :label="t('fantasy.accounts.chartCurrency')" :options="options" />
        </header>
        <div v-if="series.length && !unavailable" class="chart">
            <button
                type="button"
                v-for="{ channel, label, detail, bars } in series"
                :key="channel"
                :aria-label="detail"
                v-tooltip="detail"
                aria-haspopup="dialog"
                :aria-disabled="busy"
                @click="!busy && $emit('history', { channel, currency })"
            >
                <span class="pair" aria-hidden="true">
                    <span
                        v-for="bar in bars"
                        :key="Number(bar.outgoing)"
                        class="bar"
                        :class="{ outgoing: bar.outgoing }"
                        :style="{ height: bar.height }"
                    >
                        <span class="caption">{{ bar.label }}</span>
                    </span>
                </span>
                <span class="label">{{ label }}</span>
            </button>
        </div>
        <span v-else class="empty">{{ unavailable ? '—' : t('fantasy.accounts.noData') }}</span>
    </SurfacePanel>
</template>

<style scoped>
.channels {
    --zj-panel-padding: var(--book-padding);
    --tone: var(--zj-status-success-ink);
    display: grid;
    grid-template-rows: auto 1fr;
    gap: var(--book-gap);
    min-height: 184px;
}
.outgoing {
    --tone: var(--zj-status-danger-ink);
}
header {
    display: flex;
    gap: 5px 12px;
    align-items: center;
    flex-wrap: wrap;
}
h2 {
    margin: 0;
    font-weight: 400;
    font-size: var(--zj-text-subtitle);
}
.segmented-control {
    margin-inline-start: auto;
}
.key,
.empty {
    color: var(--zj-ui-muted);
    font-size: var(--zj-text-caption);
}
.key {
    display: inline-flex;
    gap: 5px;
    align-items: center;
}
.key::before {
    content: '';
    width: 9px;
    height: 9px;
    background: color-mix(in srgb, var(--tone) 78%, transparent);
    border-radius: 3px;
}
.chart {
    display: flex;
    overflow: auto hidden;
    min-width: 0;
    min-height: 120px;
}
button {
    display: grid;
    grid-template-rows: minmax(0, 1fr) auto;
    --lane: clamp(62px, 6.6cqi, 92px);
    flex: 1 0 calc(2 * var(--lane));
    min-width: 0;
    cursor: pointer;
    font: inherit;
    color: inherit;
    background: transparent;
    padding: 24px 0 2px;
    border: 0;
    border-radius: var(--zj-radius);
    outline-offset: -2px;
}
button:hover,
button:focus-visible {
    background: var(--zj-row-hover);
}
.label,
.caption {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.label {
    padding: 8px 6px 0;
    font-size: var(--zj-text-caption);
}
.pair {
    display: flex;
    align-items: flex-end;
    justify-content: center;
    --bar-width: clamp(20px, 2cqi, 32px);
    gap: calc(var(--lane) - var(--bar-width));
    background: linear-gradient(to bottom, var(--zj-border) 1px, transparent 1px) 0 0 / 100% 25%;
    border-bottom: 1px solid var(--zj-border);
}
.bar {
    position: relative;
    width: var(--bar-width);
    border-radius: 6px 6px 0 0;
    background: linear-gradient(
        to bottom,
        color-mix(in srgb, var(--tone) 80%, transparent),
        color-mix(in srgb, var(--tone) 38%, transparent)
    );
    color: var(--tone);
}
.caption {
    position: absolute;
    bottom: 100%;
    left: 50%;
    transform: translateX(-50%);
    padding-block-end: 4px;
    width: calc(var(--lane) - 3px);
    font-size: var(--zj-text-fine);
}
.empty {
    place-self: center;
}
@media (forced-colors: active) {
    .bar,
    .key::before {
        background: CanvasText;
    }
    .outgoing.bar,
    .outgoing.key::before {
        background: Highlight;
    }
}
</style>
