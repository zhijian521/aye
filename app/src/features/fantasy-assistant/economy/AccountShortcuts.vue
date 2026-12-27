<script setup lang="ts">
import { computed, useId } from 'vue'
import type { AccountEntry, Currency } from '../../../contracts/economy'
import { t } from '../../../localization'
import { SurfacePanel, vTooltip } from '../../../ui'
import { ArrowDownLeftIcon, ArrowUpRightIcon, ChartColumnIcon, ChevronRightIcon } from '../../../ui/icons'
import { quickActions, shortcutKey, type ShortcutDraft } from './account-categories'
import { entryCount, bookMoney } from './account-dashboard'
import { accountTotals, formatMoney } from './money'

const props = defineProps<{ entries: AccountEntry[]; busy: boolean; unavailable: boolean }>()
defineEmits<{ record: [draft: ShortcutDraft]; analysis: [] }>()
const id = useId()
const cards = computed(() => {
    const grouped = new Map<string, AccountEntry[]>()
    for (const row of props.entries) {
        if (row.source) continue
        const key = shortcutKey(row)
        const group = grouped.get(key) ?? []
        group.push(row)
        grouped.set(key, group)
    }
    return quickActions.map(({ key, draft, icon }) => {
        const totals = accountTotals(grouped.get(key) ?? [])
        const amounts = (['coin', 'cny'] as const).map((unit: Currency) => {
            const { income, expense } = totals[unit]
            const net = income - expense
            const amount = net < 0n ? -net : net
            const sign = key !== 'other' || !net ? '' : net < 0n ? '−' : '+'
            return {
                unit,
                amount,
                flow: net < 0n ? 'expense' : 'income',
                value: sign + bookMoney(amount, unit),
                exact: sign + formatMoney(amount, unit),
            }
        })
        return { key, draft, icon, label: t(`fantasy.accounts.${key}`), amounts }
    })
})
</script>

<template>
    <SurfacePanel as="section" class="shortcuts fantasy-panel" :aria-labelledby="id">
        <h2 :id="id">{{ t('fantasy.accounts.shortcuts') }}</h2>
        <div class="shortcut-grid">
            <button
                v-for="{ key, draft, icon, label, amounts } in cards"
                :key="key"
                type="button"
                class="shortcut"
                aria-haspopup="dialog"
                :aria-label="label"
                :aria-describedby="id + key"
                :aria-disabled="busy || unavailable"
                @click="!busy && !unavailable && $emit('record', draft)"
            >
                <span class="heading">
                    <img :src="icon" alt="" />
                    {{ label }}
                    <component
                        v-if="key !== 'other'"
                        :is="draft.direction === 'income' ? ArrowDownLeftIcon : ArrowUpRightIcon"
                        class="direction"
                        :class="draft.direction"
                        aria-hidden="true"
                    />
                </span>
                <span :id="id + key" class="balances">
                    <span
                        v-for="{ unit, amount, flow, value, exact } in amounts"
                        :key="unit"
                        :class="amount && !unavailable ? flow : ''"
                        v-tooltip="unavailable || exact === value ? undefined : exact"
                        >{{ unavailable ? '—' : value }}</span
                    >
                </span>
            </button>
            <button
                type="button"
                class="shortcut analysis"
                aria-haspopup="dialog"
                :aria-label="t('fantasy.biz.analysis')"
                :aria-disabled="busy || unavailable"
                @click="!busy && !unavailable && $emit('analysis')"
            >
                <span class="heading"
                    ><ChartColumnIcon class="chart-icon" aria-hidden="true" />{{ t('fantasy.biz.analysis') }}</span
                >
                <span class="balances"
                    >{{ unavailable ? '—' : entryCount(entries.length) }} <ChevronRightIcon aria-hidden="true"
                /></span>
            </button>
        </div>
    </SurfacePanel>
</template>

<style scoped>
.shortcuts {
    --zj-panel-padding: var(--book-padding);
}
h2 {
    margin: 0 0 var(--book-gap);
    font-size: var(--zj-text-subtitle);
    font-weight: 400;
}
.shortcut-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--book-gap);
}
.shortcut {
    align-content: space-between;
    display: grid;
    gap: 10px;
    padding: 11px 13px;
    min-width: 0;
    color: inherit;
    text-align: start;
    font: inherit;
    background: var(--zj-panel-quiet-background);
    border: 1px solid var(--zj-border);
    border-radius: var(--zj-radius);
    cursor: pointer;
    transition:
        background-color var(--zj-motion-fast),
        border-color var(--zj-motion-fast);
}
.shortcut:hover,
.shortcut:focus-visible {
    background: var(--zj-row-hover);
    border-color: color-mix(in srgb, var(--zj-focus) 45%, transparent);
}
.shortcut:active {
    box-shadow: var(--zj-inset-shadow);
}
.shortcut[aria-disabled='true'] {
    cursor: default;
}
.heading,
.balances {
    display: flex;
    align-items: center;
    gap: 7px;
    flex-wrap: wrap;
    overflow-wrap: anywhere;
    min-width: 0;
}
.heading {
    font-size: var(--zj-text-body);
}
.heading img,
.chart-icon {
    width: 28px;
    height: 28px;
}
.direction,
.balances svg {
    margin-inline-start: auto;
    width: 16px;
    height: 16px;
}
.balances {
    justify-content: space-between;
    color: var(--zj-ui-muted);
    row-gap: 2px;
}
.income {
    color: var(--zj-status-success-ink);
}
.expense {
    color: var(--zj-status-danger-ink);
}
.analysis {
    border-style: dashed;
    background: transparent;
}
.chart-icon {
    color: var(--zj-focus);
}
@container economy (min-width: 1090px) {
    .shortcut-grid {
        grid-template-columns: repeat(6, minmax(0, 1fr));
    }
}
@container economy (max-width: 750px) {
    .shortcut-grid {
        grid-template-columns: repeat(3, minmax(0, 1fr));
    }
}
@media (min-height: 870px) {
    @container economy (min-width: 1090px) {
        .shortcut {
            gap: 16px;
            padding: 16px 14px;
        }
        .heading img,
        .chart-icon {
            width: 32px;
            height: 32px;
        }
    }
}
@media (max-height: 810px) {
    .shortcut {
        gap: 5px;
        padding: 7px 10px;
    }
    .heading img,
    .chart-icon {
        width: 24px;
        height: 24px;
    }
}
@media (max-height: 695px) {
    .shortcut {
        gap: 3px;
        padding: 5px 9px;
    }
    .heading img,
    .chart-icon {
        width: 22px;
        height: 22px;
    }
}
@media (prefers-reduced-motion: reduce) {
    .shortcut {
        transition: none;
    }
}
</style>
