<script setup lang="ts">
import { computed, ref } from 'vue'
import type { AccountEntry, StockItem } from '../../../contracts/economy'
import type { CharacterProfile } from '../../../contracts/characters'
import { Button, Dialog, SelectField, SurfacePanel, TextField } from '../../../ui'
import { t } from '../../../localization'
import { numberFormat } from '../earnings/earnings-ledger'
import { accountTotals, formatMoney } from './money'
import { marketKey, type MarketSeries } from './market'
import MarketIcon from './MarketIcon.vue'

const props = defineProps<{
    items: readonly StockItem[]
    trades: AccountEntry[]
    market: Map<string, MarketSeries>
    profiles: CharacterProfile[]
    roles: { value: string; label: string }[]
    marketError: boolean
}>()
const emit = defineEmits<{
    trade: [row: StockItem, direction: AccountEntry['direction']]
    adjust: [row: StockItem]
    inspect: [row: AccountEntry]
}>()
const query = ref('')
const owner = ref('')
const server = ref('')
const history = ref('')
const open = computed({
    get: () => !!history.value,
    set: (value) => {
        if (!value) history.value = ''
    },
})
const servers = computed(() => [
    { value: '', label: t('fantasy.stock.untied') },
    ...[...new Set([...props.market.values()].map(({ item }) => item.server))].map((value) => ({
        value,
        label: value,
    })),
])
const active = computed(() => props.items.find((i) => i.id === history.value))
const trades = computed(() => {
    const map = new Map<string, AccountEntry[]>()
    for (const trade of props.trades)
        if (trade.stock) {
            const rows = map.get(trade.stock.id) ?? []
            rows.push(trade)
            map.set(trade.stock.id, rows)
        }
    return map
})
function ownerLabel(id?: string) {
    return props.roles.find((role) => role.value === (id ?? ''))?.label ?? t('fantasy.accounts.unknown')
}
const activity = computed(() =>
    [
        ...(active.value?.changes ?? []).map((row) => ({
            key: 'c' + row.id,
            day: row.day ?? '',
            delta: row.delta,
            change: row,
            entry: undefined,
        })),
        ...(trades.value.get(history.value) ?? []).map((entry) => ({
            key: 't' + entry.id,
            day: entry.day,
            change: undefined,
            delta: entry.stock!.quantity * (entry.direction === 'expense' ? 1 : -1),
            entry,
        })),
    ].sort((a, b) => b.day.localeCompare(a.day)),
)
const groups = computed(() => {
    const term = query.value.trim().toLocaleLowerCase()
    const cards = props.items
        .filter(
            (row) =>
                (!owner.value || (row.characterId ?? ':none') === owner.value) &&
                (row.name + ' ' + row.category).toLocaleLowerCase().includes(term),
        )
        .map((row) => {
            const region =
                server.value || props.profiles.find((p) => p.draft.id === row.characterId)?.draft.server || ''
            const totals = accountTotals((trades.value.get(row.id) ?? []).filter((e) => !e.voided))
            const quotes = []
            const paid = []
            for (const currency of ['coin', 'cny'] as const) {
                const group = props.market.get(marketKey({ ...row, currency, server: region }))
                if (group?.latest) quotes.push({ ...group.latest, iconId: group.item.iconId })
                if (totals[currency].expense) paid.push(formatMoney(totals[currency].expense, currency))
            }
            return { row, quotes, paid, owner: ownerLabel(row.characterId) }
        })
    const sections = new Map<string, typeof cards>()
    for (const card of cards) {
        const items = sections.get(card.row.category) ?? []
        items.push(card)
        sections.set(card.row.category, items)
    }
    return sections
})
</script>

<template>
    <section class="warehouse-inventory" :aria-label="t('fantasy.stock.title')">
        <div class="filters">
            <TextField v-model="query" :label="t('fantasy.stock.filter')" />
            <SelectField
                v-model="owner"
                :label="t('fantasy.accounts.owner')"
                truncate
                :options="[
                    { value: '', label: t('fantasy.stock.all') },
                    ...roles.map((r) => ({ ...r, value: r.value || ':none' })),
                ]"
            />
            <SelectField v-model="server" :label="t('fantasy.stock.server')" :options="servers" truncate />
        </div>
        <small>{{ t('fantasy.biz.stockHint') }}</small>
        <p v-if="!groups.size">{{ t('fantasy.stock.empty') }}</p>
        <section v-for="[category, rows] in groups" :key="category" class="warehouse-group" :aria-label="category">
            <h3>
                {{ category }} <small>{{ t('fantasy.stock.kinds', { n: rows.length }) }}</small>
            </h3>
            <div class="warehouse-cards">
                <SurfacePanel
                    v-for="{ row, owner: name, quotes, paid } in rows"
                    :key="row.id"
                    as="article"
                    class="warehouse-card fantasy-panel"
                >
                    <header>
                        <MarketIcon :name="row.name" :icon-id="quotes[0]?.iconId" />
                        <div>
                            {{ row.name }}<small>{{ name }}</small>
                        </div>
                        <Button size="sm" variant="ghost" @click="history = row.id">{{
                            t('fantasy.stock.history')
                        }}</Button>
                    </header>
                    <span>{{ t('fantasy.stock.quantity', { n: numberFormat.format(row.quantity) }) }}</span>
                    <small v-if="paid.length">{{ t('fantasy.stock.cost') }} · {{ paid.join(' / ') }}</small>
                    <small v-if="!quotes.length">{{
                        t(marketError ? 'fantasy.stock.failed' : 'fantasy.stock.missing')
                    }}</small>
                    <small v-for="q in quotes" :key="q.id"
                        >{{ t('fantasy.stock.value') }} ·
                        {{ formatMoney(BigInt(q.amount) * BigInt(row.quantity), q.currency) }} · {{ q.server }}
                        {{ q.day }}</small
                    >
                    <div class="warehouse-actions">
                        <Button size="sm" @click="emit('trade', row, 'expense')">{{ t('fantasy.stock.buy') }}</Button>
                        <Button size="sm" :disabled="!row.quantity" @click="emit('trade', row, 'income')">{{
                            t('fantasy.stock.sell')
                        }}</Button>
                        <Button size="sm" variant="ghost" @click="emit('adjust', row)">{{
                            t('fantasy.accounts.editStock')
                        }}</Button>
                    </div>
                </SurfacePanel>
            </div>
        </section>
        <Dialog v-model:open="open" :title="t('fantasy.stock.history')" :description="active?.name">
            <p v-if="!activity.length">{{ t('fantasy.stock.none') }}</p>
            <div v-for="{ key, day, delta, entry, change } in activity" :key="key" class="movement">
                <span>{{ day || '—' }}</span><span v-if="delta" :class="{ voided: entry?.voided }"
                    >{{ delta > 0 ? '+' : '' }}{{ delta }}</span
                >
                <template v-if="entry">
                    <span
                        >{{ formatMoney(entry.amount, entry.currency) }}
                        <small v-if="entry.fee"
                            >{{ t('fantasy.accounts.fee') }} {{ formatMoney(entry.fee, entry.currency) }}</small
                        ></span
                    >
                    <small v-if="entry.voided">{{ t('fantasy.stock.voided') }}</small>
                    <Button v-else size="sm" @click="emit('inspect', entry)">{{ t('fantasy.biz.detail') }}</Button>
                </template>
                <span v-else-if="change?.previousOwner !== undefined"
                    >{{ t('fantasy.stock.reassigned') }}
                    <small>{{ ownerLabel(change.previousOwner) }} → {{ ownerLabel(change.characterId) }}</small>
                </span>
                <span v-else>{{ t('fantasy.stock.count') }}</span>
            </div>
        </Dialog>
    </section>
</template>

<style scoped>
.warehouse-inventory,
.warehouse-group,
.warehouse-card {
    display: grid;
    gap: 10px;
    overflow-wrap: anywhere;
    min-width: 0;
}
.filters {
    display: grid;
    grid-template-columns: minmax(0, 19rem) repeat(2, minmax(0, 13rem));
    gap: 12px;
}
h3 {
    margin: 6px 0;
    font-size: var(--zj-text-section);
}
.voided {
    text-decoration: line-through;
}
small {
    display: block;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
}
h3 small {
    display: inline;
}
.warehouse-cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 276px), 1fr));
    gap: 12px;
}
.warehouse-card {
    grid-template-rows: auto auto;
    align-content: start;
    font-variant-numeric: tabular-nums;
}
.warehouse-actions,
header,
.movement {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
}
header > :last-child,
.movement > :last-child {
    margin-inline-start: auto;
}
.movement {
    padding-block: 9px;
    border-bottom: 1px solid var(--zj-border);
}
</style>
