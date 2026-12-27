<script setup lang="ts">
import { computed, ref } from 'vue'
import type { AccountEntry, Currency } from '../../../contracts/economy'
import { t } from '../../../localization'
import { Dialog, SegmentedControl, SurfacePanel } from '../../../ui'
import { accountTotals, formatMoney } from './money'
import type { BookRanges } from './account-dashboard'

const props = defineProps<{ rows: AccountEntry[]; monthly?: boolean; ranges?: BookRanges }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ detail: [category: string, currency: Currency, date: string] }>()
const currency = ref<Currency>(props.rows[0]?.currency ?? 'coin')
const monthly = computed(() => (props.ranges ? props.ranges[currency.value] === 'all' : props.monthly))
const categories = computed(() => {
    const groups = new Map<string, Map<string, AccountEntry[]>>()
    for (const row of props.rows) {
        if (row.currency !== currency.value) continue
        const periods = groups.get(row.category) ?? new Map<string, AccountEntry[]>()
        const date = row.day.slice(0, monthly.value ? 7 : 10)
        const events = periods.get(date) ?? []
        events.push(row)
        periods.set(date, events)
        groups.set(row.category, periods)
    }
    return Array.from(groups, ([category, periods]) => {
        const totals = accountTotals([...periods.values()].flat())[currency.value]
        const series = [...periods]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([date, rows]) => {
                const { income, expense } = accountTotals(rows)[currency.value]
                return { date, net: income - expense }
            })
        const peak = series.reduce((max, item) => Math.max(max, Math.abs(Number(item.net))), 1)
        return { category, ...totals, series, peak }
    })
})
const money = (n: bigint) => formatMoney(n, currency.value)
</script>

<template>
    <Dialog v-model:open="open" :title="t('fantasy.biz.analysis')" size="lg">
        <div class="analysis">
            <SegmentedControl
                v-model="currency"
                :label="t('fantasy.accounts.currency')"
                :options="[
                    { value: 'coin', label: t('fantasy.market.coin') },
                    { value: 'cny', label: t('fantasy.market.cny') },
                ]"
            />
            <p v-if="!categories.length">{{ t('fantasy.accounts.empty') }}</p>
            <SurfacePanel v-for="c in categories" :key="c.category" class="fantasy-panel">
                <button class="summary" @click="emit('detail', c.category, currency, '')">
                    <span>{{ c.category }} · {{ t('fantasy.biz.detail') }}</span>
                    <span>{{ t('fantasy.accounts.received') }} {{ money(c.income) }}</span>
                    <span>{{ t('fantasy.accounts.expense') }} {{ money(c.expense) }}</span>
                    <span>{{ t('fantasy.accounts.fee') }} {{ money(c.fee) }}</span>
                    <span>{{ t('fantasy.accounts.net') }} {{ money(c.income - c.expense) }}</span>
                </button>
                <div class="trend" role="group" :aria-label="t('fantasy.biz.byCategory')">
                    <button
                        v-for="p in c.series"
                        :key="p.date"
                        :class="{ loss: p.net < 0n }"
                        @click="emit('detail', c.category, currency, p.date)"
                    >
                        <span>{{ money(p.net) }}</span>
                        <i :style="{ height: (Math.abs(Number(p.net)) * 36) / c.peak + 'px' }"></i>
                        <small>{{ monthly ? p.date : p.date.slice(5) }}</small>
                    </button>
                </div>
            </SurfacePanel>
        </div>
    </Dialog>
</template>

<style scoped>
.analysis {
    display: grid;
    gap: 14px;
    grid-template-columns: minmax(0, 1fr);
    font-size: var(--zj-text-control);
    font-variant-numeric: tabular-nums;
}
button {
    border: 0;
    padding: 6px;
    font: inherit;
    background: none;
    border-radius: var(--zj-radius);
    cursor: pointer;
    color: inherit;
}
button:hover {
    background: var(--zj-row-hover);
}
.summary {
    display: flex;
    flex-wrap: wrap;
    width: 100%;
    gap: 10px;
    overflow-wrap: anywhere;
}
.summary span:first-child {
    margin-inline-end: auto;
}
.trend {
    display: flex;
    align-items: end;
    overflow-x: auto;
    padding: 4px;
    gap: 6px;
    border-top: 1px solid var(--zj-border);
}
.trend button {
    display: grid;
    justify-items: center;
    min-width: 80px;
    white-space: nowrap;
    gap: 6px;
    color: var(--zj-status-success-ink);
}
.trend button.loss {
    color: var(--zj-status-danger-ink);
}
.trend i {
    background: currentColor;
    width: 18px;
    border-radius: 4px;
    min-height: 1px;
}
small {
    color: var(--zj-muted);
}
</style>
