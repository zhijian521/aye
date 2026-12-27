<script setup lang="ts">
import { computed, ref } from 'vue'
import type { AccountEntry, Currency } from '../../../contracts/economy'
import { t } from '../../../localization'
import { Button, InlineNotice, SegmentedControl, SurfacePanel, vTooltip } from '../../../ui'
import { HistoryIcon } from '../../../ui/icons'
import FantasySummary from '../FantasySummary.vue'
import gold from '../goals/icons/money.svg'
import yuan from './icons/yuan.svg'
import { accountTotals, formatMoney } from './money'
import { accountCategory, type ShortcutDraft } from './account-categories'
import { entryCount, bookMoney, type BookRanges, type HistoryFilter } from './account-dashboard'
import AccountShortcuts from './AccountShortcuts.vue'
import AccountAnalysis from './AccountAnalysis.vue'
import AccountChannels from './AccountChannels.vue'

const props = defineProps<{
    entries: AccountEntry[]
    roles: { value: string; label: string }[]
    busy: boolean
    warning: string
}>()
const ranges = defineModel<BookRanges>('ranges', { required: true })
const emit = defineEmits<{
    record: [draft: ShortcutDraft]
    history: [filter?: HistoryFilter]
    retry: []
    assign: [entry: AccountEntry]
}>()
const analysis = ref(false)
const unavailable = computed(() => !!props.warning || (props.busy && !props.entries.length))
const periods = computed(() => [
    { value: 'month', label: t('fantasy.panorama.month') },
    { value: 'week', label: t('fantasy.accounts.week') },
    { value: 'all', label: t('fantasy.accounts.allTime') },
])
const books = computed(() => {
    const totals = accountTotals(props.entries)
    return (['cny', 'coin'] as const).map((unit) => {
        const { income, expense, fee } = totals[unit]
        const net = income - expense
        return {
            unit,
            label: t(unit === 'coin' ? 'fantasy.market.coin' : 'fantasy.market.cny'),
            icon: unit === 'coin' ? gold : yuan,
            count: props.entries.filter((row) => row.currency === unit).length,
            stats: [
                { label: t('fantasy.accounts.income'), amount: income, tone: 'income', fee },
                { label: t('fantasy.accounts.expense'), amount: expense, tone: 'expense' },
                { label: t('fantasy.accounts.net'), amount: net, tone: net < 0n ? 'expense' : 'income' },
            ].map((stat) => ({
                ...stat,
                detail: [
                    formatMoney(stat.amount, unit),
                    stat.fee ? t('fantasy.accounts.fee') + ' ' + formatMoney(stat.fee, unit) : '',
                ]
                    .filter(Boolean)
                    .join(' · '),
            })),
        }
    })
})
const recent = computed(() => {
    const roles = new Map(props.roles.map((r) => [r.value, r.label]))
    return props.entries.slice(0, 6).map((row) => {
        const owner =
            row.source && !row.characterId && row.note
                ? row.note
                : (roles.get(row.characterId ?? '') ?? t('fantasy.accounts.unknown'))
        const amount = row.amount - row.fee
        const sign = row.direction === 'income' ? '+' : '−'
        return {
            row,
            owner,
            amount: sign + bookMoney(amount, row.currency),
            icon: accountCategory(row.category).icon,
            detail: [
                row.name,
                sign + formatMoney(amount, row.currency),
                row.day,
                owner,
                row.channel,
                row.source ? '' : row.note,
            ]
                .filter(Boolean)
                .join(' · '),
        }
    })
})
function drill(category: string, currency: Currency, date: string) {
    analysis.value = false
    emit('history', { category, currency, date })
}
</script>

<template>
    <div class="dashboard" :aria-busy="busy">
        <FantasySummary class="accounts-summary">
            <section
                class="books"
                :aria-label="
                    t(
                        ranges.coin === 'month' && ranges.cny === 'month'
                            ? 'fantasy.accounts.summary'
                            : 'fantasy.accounts.periodTotals',
                    )
                "
            >
                <section
                    v-for="{ unit, icon, label, count, stats } in books"
                    :key="unit"
                    class="book"
                    :aria-label="label"
                >
                    <header>
                        <img :src="icon" alt="" />
                        <h2>{{ label }}</h2>
                        <small v-if="!unavailable">{{ entryCount(count) }}</small>
                        <SegmentedControl
                            v-model="ranges[unit]"
                            :label="t('fantasy.accounts.currencyPeriod', { currency: label })"
                            :options="periods"
                        />
                    </header>
                    <dl>
                        <div
                            v-for="{ label: caption, amount, tone, detail } in stats"
                            :key="caption"
                            v-tooltip="unavailable ? undefined : detail"
                        >
                            <dt>{{ caption }}</dt>
                            <dd class="amount" :class="amount ? tone : ''">
                                {{ unavailable ? '—' : bookMoney(amount, unit) }}
                            </dd>
                        </div>
                    </dl>
                </section>
            </section>
        </FantasySummary>
        <InlineNotice v-if="warning" role="alert" tone="danger">
            {{ warning }}
            <template #actions
                ><Button size="sm" @click="emit('retry')">{{ t('common.retry') }}</Button></template
            >
        </InlineNotice>
        <AccountShortcuts
            :entries="entries"
            :busy="busy"
            :unavailable="unavailable"
            @record="emit('record', $event)"
            @analysis="analysis = true"
        />
        <div class="activity">
            <AccountChannels
                :entries="entries"
                :busy="busy"
                :unavailable="unavailable"
                @history="emit('history', $event)"
            />
            <SurfacePanel as="section" class="recent fantasy-panel" :aria-label="t('fantasy.accounts.recent')">
                <header>
                    <h2>{{ t('fantasy.accounts.recent') }}</h2>
                    <Button variant="ghost" size="sm" aria-haspopup="dialog" @click="emit('history')">
                        <template #icon><HistoryIcon class="zj-icon" /></template>
                        {{ t('fantasy.accounts.rows') }}
                    </Button>
                </header>
                <div v-if="recent.length && !unavailable" class="records">
                    <component
                        v-for="{ row, owner, amount, icon, detail } in recent"
                        :key="row.id"
                        :is="row.source ? 'div' : 'button'"
                        :type="row.source ? undefined : 'button'"
                        class="record"
                        v-tooltip="detail"
                        :aria-haspopup="row.source ? undefined : 'dialog'"
                        :aria-disabled="!row.source && busy ? true : undefined"
                        @click="!row.source && !busy && emit('assign', row)"
                    >
                        <img :src="icon" alt="" />
                        <span class="name">{{ row.name }}</span>
                        <span class="value" :class="row.direction">{{ amount }}</span>
                        <span class="metadata"
                            ><time :datetime="row.day">{{ row.day.slice(5).replace('-', '/') }}</time>
                            <span>{{ [owner, row.channel].filter(Boolean).join(' · ') }}</span>
                            <small v-if="row.source">{{ t('fantasy.biz.auto') }}</small>
                        </span>
                    </component>
                </div>
                <div v-else class="empty">{{ unavailable ? '—' : t('fantasy.accounts.noData') }}</div>
            </SurfacePanel>
        </div>
        <AccountAnalysis v-if="analysis" v-model:open="analysis" :rows="entries" :ranges="ranges" @detail="drill" />
    </div>
</template>

<style scoped>
.dashboard {
    --book-padding: 15px 17px;
    --book-gap: 10px;
    display: grid;
    gap: var(--zj-page-gap);
    min-width: 0;
    font-size: var(--zj-text-control);
    font-variant-numeric: tabular-nums;
}
.dashboard:not(:has([role='alert'])) {
    min-block-size: min(100dvh - 134px, 940px);
    grid-template-rows: auto auto 1fr;
}
.accounts-summary {
    --summary-art: url('./icons/harbor.svg');
}
.accounts-summary::before {
    opacity: 0.17;
}
.books,
.activity {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
}
.book {
    min-width: 0;
    padding-inline-end: clamp(14px, 2cqi, 30px);
}
.book + .book {
    padding-inline: clamp(14px, 2cqi, 30px) 0;
    border-inline-start: 1px solid var(--zj-border);
}
header,
.metadata {
    display: flex;
    align-items: center;
    gap: 8px;
}
header {
    flex-wrap: wrap;
}
header img {
    width: 28px;
    height: 28px;
}
header > :last-child {
    margin-inline-start: auto;
}
h2 {
    margin: 0;
    font-size: var(--zj-text-subtitle);
    font-weight: 400;
}
small,
dt,
.metadata,
.empty {
    font-size: var(--zj-text-caption);
    color: var(--zj-ui-muted);
}
dl {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    margin: 12px 0 0;
    text-align: center;
}
dl > div {
    position: relative;
    padding-inline: 4px;
}
dl > div + div::before {
    content: '';
    position: absolute;
    inset: 20% auto 20% 0;
    border-inline-start: 1px solid var(--zj-border);
}
dd {
    margin: 3px 0 0;
    font-size: clamp(17px, 2cqi, 22px);
    overflow-wrap: anywhere;
}
.income {
    color: var(--zj-status-success-ink);
}
.expense {
    color: var(--zj-status-danger-ink);
}
.activity {
    gap: var(--zj-page-gap);
    min-block-size: 232px;
}
.recent {
    --zj-panel-padding: var(--book-padding);
    display: grid;
    grid-template-rows: auto 1fr;
    gap: var(--book-gap);
}
.records {
    display: grid;
    gap: var(--book-gap);
    grid-template-columns: repeat(2, minmax(0, 1fr));
    grid-template-rows: repeat(3, minmax(52px, 1fr));
}
.record {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    align-content: center;
    gap: 4px 6px;
    border: 1px solid var(--zj-border);
    background: var(--zj-panel-quiet-background);
    border-radius: var(--zj-radius);
    padding: 7px 9px;
    font: inherit;
    color: inherit;
    min-width: 0;
    text-align: start;
}
.record img {
    width: 20px;
    height: 20px;
}
button.record {
    cursor: pointer;
}
button.record:hover,
button.record:focus-visible {
    background: var(--zj-row-hover);
}
.name,
.metadata span {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.value {
    max-inline-size: 12ch;
    overflow-wrap: anywhere;
    text-align: end;
}
.metadata {
    grid-column: 1/-1;
    gap: 6px;
    font-size: var(--zj-text-fine);
}
.metadata small {
    margin-inline-start: auto;
    font-size: inherit;
    white-space: nowrap;
    color: var(--zj-status-success-ink);
}
.empty {
    place-self: center;
}
@container economy (min-width: 1090px) {
    .record {
        padding-inline: 14px;
        gap: 7px 10px;
        font-size: var(--zj-text-body);
    }
    .record img {
        width: 26px;
        height: 26px;
    }
    .metadata {
        font-size: var(--zj-text-caption);
    }
}
@media (max-height: 810px) {
    .dashboard {
        --book-padding: 10px 12px;
        --book-gap: 7px;
    }
    dl {
        margin-top: 5px;
    }
    dd {
        margin-top: 1px;
    }
    .activity {
        min-block-size: 215px;
    }
    .record {
        padding: 4px 7px;
        gap: 2px 5px;
    }
    .records {
        grid-template-rows: repeat(3, minmax(46px, 1fr));
    }
}
@media (max-height: 695px) {
    .dashboard {
        --book-padding: 8px 11px;
        --book-gap: 6px;
    }
    .book header img {
        width: 21px;
        height: 21px;
    }
    .book .segmented-control {
        --zj-control-height-sm: 20px;
        padding: 2px;
    }
    .book :deep(.segment-face) {
        padding: 1px 8px;
    }
    dl {
        margin-top: 2px;
    }
    dl > div {
        display: flex;
        justify-content: center;
        align-items: baseline;
        gap: 5px;
        flex-wrap: wrap;
    }
    dd {
        font-size: var(--zj-text-subtitle);
    }
    .activity {
        min-block-size: 185px;
    }
    .records {
        grid-template-rows: repeat(3, minmax(41px, 1fr));
    }
}
@container economy (max-width:750px) {
    .books,
    .activity {
        grid-template-columns: 1fr;
        gap: var(--book-gap);
    }
    .book,
    .book + .book {
        padding: 0;
        border: none;
    }
}
</style>
