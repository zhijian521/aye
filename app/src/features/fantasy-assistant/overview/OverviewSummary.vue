<script setup lang="ts">
import { computed } from 'vue'
import { t } from '../../../localization'
import { vTooltip } from '../../../ui'
import FantasySummary from '../FantasySummary.vue'
import { POINTS_PER_HOUR } from '../earnings/earnings-ledger'
import { clockLabel } from '../earnings/ledger-report'
import { formatMoney } from '../economy/money'
import goldIcon from '../goals/icons/money.svg'
import yuanIcon from '../economy/icons/yuan.svg'
import timeIcon from '../economy/icons/daily.svg'
import cardIcon from '../goals/icons/experience.svg'
import { overviewCoins, type OverviewAccounts, type OverviewLedger } from './overview'

const points = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
const props = defineProps<{ ledger?: OverviewLedger; accounts?: OverviewAccounts }>()
const currencies = computed(() => {
    const { ledger, accounts } = props
    return (['coin', 'cny'] as const).map((currency) => {
        const sums = accounts?.[currency]
        const coin = currency === 'coin'
        const label = t(coin ? 'fantasy.panorama.coinNet' : 'fantasy.panorama.yuanNet')
        const icon = coin ? goldIcon : yuanIcon
        if (!sums || (coin && !ledger)) return { currency, label, icon }
        const income = sums.income + (coin && ledger ? ledger.income : 0n)
        const expense = sums.expense + (coin && ledger ? ledger.expense + ledger.cost : 0n)
        const net = income - expense
        const format = (n: bigint) => (coin ? overviewCoins(n) : formatMoney(n, currency))
        const detail = [
            label + ' ' + formatMoney(net, currency),
            t('fantasy.desk.income') + ' ' + formatMoney(income, currency),
            t('fantasy.desk.expense') + ' ' + formatMoney(expense, currency),
            coin
                ? t('fantasy.panorama.costIncluded')
                : t('fantasy.accounts.fee') + ' ' + formatMoney(sums.fee, currency),
        ].join(' · ')
        return {
            currency,
            label,
            icon,
            detail,
            net: format(net),
            income: format(income),
            expense: format(expense),
            loss: net < 0n,
        }
    })
})
</script>

<template>
    <FantasySummary class="overview-summary">
        <div class="summary-stats">
            <div
                v-for="stat in currencies"
                :key="stat.currency"
                class="stat money"
                v-tooltip="stat.detail"
                tabindex="0"
                :aria-label="stat.detail"
            >
                <img :src="stat.icon" alt="" />
                <span>{{ stat.label }}</span>
                <span class="amount" :class="{ loss: stat.loss }">{{ stat.net ?? '—' }}</span>
                <small v-if="stat.net" class="flows">
                    <span class="gain">+{{ stat.income }}</span>
                    <span class="loss">−{{ stat.expense }}</span>
                </small>
                <small v-else>—</small>
            </div>
            <div class="stat">
                <img :src="timeIcon" alt="" />
                <span>{{ t('fantasy.ledger.duration') }}</span>
                <span class="amount">{{ ledger ? clockLabel(ledger.trend.totals.seconds) : '—' }}</span>
                <small>{{ ledger ? t('fantasy.panorama.days', { n: ledger.playDays }) : '—' }}</small>
            </div>
            <div class="stat" v-tooltip="ledger ? formatMoney(ledger.cost, 'coin') : undefined">
                <img :src="cardIcon" alt="" />
                <span>{{ t('fantasy.ledger.cost') }}</span>
                <span class="amount">{{
                    ledger
                        ? t('fantasy.panorama.points', {
                              n: points.format((ledger.billedSeconds * POINTS_PER_HOUR) / 3600),
                          })
                        : '—'
                }}</span>
                <small>{{ ledger ? overviewCoins(ledger.cost) : '—' }}</small>
            </div>
        </div>
    </FantasySummary>
</template>

<style scoped>
.overview-summary {
    --summary-art: url('./highlands.svg');
    --summary-width: 100%;
}
.panorama.overview-summary::before {
    left: auto;
    height: 100%;
    aspect-ratio: 4;
    max-width: 58%;
    mask-image: linear-gradient(to right, transparent, #0001 26%, #0003 45%, #0009 76%, #000d);
}
@container overview (min-width:731px) {
    .overview-summary .summary-stats {
        grid-template-columns: 1.3fr 1.3fr 1fr 1fr;
        padding-inline-end: clamp(0px, 32cqi - 235px, 200px);
    }
}
.overview-summary .stat .amount,
.flows span,
.stat small:not(.flows) {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
@media (max-height: 695px) {
    .overview-summary .stat,
    .overview-summary .stat > * {
        line-height: 1.22;
    }
}
.stat .flows {
    display: flex;
    flex-wrap: nowrap;
    gap: 0 8px;
    min-width: 0;
    padding-right: 5px;
    font-variant-numeric: tabular-nums;
}
.gain {
    color: var(--gain);
}
.loss {
    color: var(--loss);
}
.money:focus-visible {
    outline-offset: 2px;
    border-radius: var(--zj-radius);
}
@container overview (min-width:731px) and (max-width:1050px) {
    .overview-summary .stat.money .flows {
        grid-column: 1/-1;
    }
    .overview-summary .stat.money:has(.flows) img {
        grid-row: span 2;
    }
}
</style>
