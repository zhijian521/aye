<script setup lang="ts">
import { computed } from 'vue'
import type { CharacterDraft } from '../../../contracts/characters'
import type { AccountEntry } from '../../../contracts/economy'
import { t } from '../../../localization'
import HoverFlyout from '../../../ui/HoverFlyout.vue'
import type { AssetGroup } from '../characters/assets'
import CharacterHistoryAsset from '../characters/CharacterHistoryAsset.vue'
import { assetIcon } from '../characters/game-icons'
import { accountCategory, type Shortcut } from '../economy/account-categories'
import { marketIcon } from '../economy/market-icons'
import { overviewCoins } from './overview'
import { formatMoney } from '../economy/money'

const props = defineProps<{ entries: AccountEntry[]; roster: CharacterDraft[] }>()
defineEmits<{ open: [] }>()

function action(category: Shortcut['key'], entry: AccountEntry) {
    const sale = entry.direction === 'income'
    if (category === 'gear' || category === 'pet' || category === 'coinTrade')
        return t(sale ? 'fantasy.panorama.sold' : 'fantasy.panorama.bought')
    if (category === 'training' && !sale) return t('fantasy.panorama.invested')
    return t(sale ? 'fantasy.accounts.income' : 'fantasy.accounts.expense')
}

const cards = computed(() =>
    props.entries.map((entry) => {
        const category = accountCategory(entry.category)
        const group: AssetGroup | undefined =
            category.key === 'gear' ? 'equipment' : category.key === 'pet' ? 'pets' : undefined
        const owner = props.roster.find((row) => row.id === entry.characterId)
        // 仓库卖出优先使用成交快照。普通流水只能预览唯一的同名档案。
        const candidates = entry.characterId ? (owner ? [owner] : []) : props.roster
        const matches = group
            ? candidates.flatMap((row) => row[group] ?? []).filter((asset) => asset.name.trim() === entry.name.trim())
            : []
        const asset = entry.warehouse?.asset ?? (matches.length === 1 ? matches[0] : undefined)
        const image =
            (group && asset ? assetIcon(group, asset) : undefined) ?? marketIcon(entry.name)?.image ?? category.icon
        const amount =
            entry.currency === 'coin'
                ? overviewCoins(entry.amount - entry.fee)
                : formatMoney(entry.amount - entry.fee, entry.currency)
        return {
            entry,
            group,
            asset,
            image,
            fallback: category.icon,
            action: action(category.key, entry),
            amount,
            owner: owner?.name,
        }
    }),
)
function fallbackIcon(event: Event, fallback: string) {
    const img = event.currentTarget as HTMLImageElement
    if (img.getAttribute('src') !== fallback) img.src = fallback
}
</script>

<template>
    <div class="transactions">
        <HoverFlyout
            v-for="{ entry, group, asset, image, owner, fallback, action, amount } in cards"
            :key="entry.id"
            variant="detail"
            :enabled="true"
        >
            <template #default="{ triggerAttrs }">
                <button type="button" v-bind="triggerAttrs" @click="$emit('open')">
                    <span class="art"><img :src="image" alt="" @error="fallbackIcon($event, fallback)" /></span>
                    <span class="name">{{ entry.name }}</span>
                    <time :datetime="entry.day">{{ entry.day.slice(5).replace('-', '/') }}</time>
                    <span class="flow">
                        <small>{{ action }}</small>
                        <span :class="entry.direction">{{ entry.direction === 'income' ? '+' : '−' }}{{ amount }}</span>
                    </span>
                </button>
            </template>
            <template #content>
                <CharacterHistoryAsset v-if="asset && group" :asset="asset" :group="group" compact />
                <span v-else>{{ entry.name }}</span>
                <div class="details">
                    <span>{{ [entry.day, entry.category, owner, entry.channel].filter(Boolean).join(' · ') }}</span>
                    <span>{{ action }} · {{ formatMoney(entry.amount - entry.fee, entry.currency) }}</span>
                    <span v-if="entry.note">{{ entry.note }}</span>
                </div>
            </template>
        </HoverFlyout>
    </div>
</template>

<style scoped>
.transactions {
    display: grid;
    flex: 1 1 0;
    min-height: 0;
    overflow: auto;
    gap: 7px;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    grid-auto-rows: minmax(56px, calc((100% - 14px) / 3));
    align-content: start;
}
button {
    display: grid;
    align-items: center;
    grid-template-columns: auto minmax(0, 1fr) auto;
    min-width: 0;
    gap: 3px 10px;
    align-content: center;
    padding: 8px 10px;
    border: 1px solid var(--zj-border);
    border-radius: var(--zj-radius);
    background: var(--zj-panel-quiet-background);
    color: inherit;
    text-align: start;
    font: inherit;
    font-size: var(--zj-text-control);
    cursor: pointer;
    outline-offset: -2px;
}
button:hover,
button:focus-visible {
    background: var(--zj-row-hover);
}
.art {
    grid-row: span 2;
    display: grid;
    place-items: center;
    width: clamp(36px, 4.6vh, 46px);
    aspect-ratio: 1;
    background: var(--zj-control-track);
    border-radius: var(--zj-radius);
}
img {
    width: 88%;
    aspect-ratio: 1;
    object-fit: contain;
    border-radius: var(--zj-control-radius-inner);
}
.name,
.flow > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.flow {
    grid-column: 2/-1;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--zj-text-body);
}
small,
time {
    color: var(--zj-muted);
    font-size: var(--zj-text-fine);
    white-space: nowrap;
}
.income {
    color: var(--gain);
}
.expense {
    color: var(--loss);
}
.details {
    display: grid;
    gap: 4px;
    margin-top: 8px;
    font-size: var(--zj-text-caption);
    color: var(--zj-muted);
    overflow-wrap: anywhere;
}
@container overview (max-width:810px) {
    button {
        padding-inline: 6px;
        column-gap: 5px;
    }
    .art {
        width: 32px;
    }
}
@media (max-height: 740px) {
    button {
        padding: 5px 7px;
        gap: 1px 6px;
    }
    .transactions {
        gap: 5px;
        grid-auto-rows: minmax(48px, calc((100% - 10px) / 3));
    }
}
</style>
