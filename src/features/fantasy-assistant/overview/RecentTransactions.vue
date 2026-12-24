<script setup lang="ts">
import { computed } from 'vue'
import type { CharacterDraft } from '../../../contracts/characters'
import type { AccountEntry } from '../../../contracts/economy'
import HoverFlyout from '../../../ui/HoverFlyout.vue'
import type { AssetGroup } from '../characters/assets'
import CharacterHistoryAsset from '../characters/CharacterHistoryAsset.vue'
import { assetIcon } from '../characters/game-icons'
import { accountCategory } from '../economy/account-categories'
import { formatMoney } from '../economy/money'

const props = defineProps<{ entries: AccountEntry[]; roster: CharacterDraft[] }>()
defineEmits<{ open: [] }>()

const cards = computed(() =>
    props.entries.map((entry) => {
        const category = accountCategory(entry.category)
        const group: AssetGroup | undefined =
            category.key === 'gear' ? 'equipment' : category.key === 'pet' ? 'pets' : undefined
        const owner = props.roster.find((row) => row.id === entry.characterId)
        // 流水没有资产 ID。只展示唯一的同名档案，指定了角色时绝不借用其他角色的属性。
        const candidates = entry.characterId ? (owner ? [owner] : []) : props.roster
        const matches = group
            ? candidates.flatMap((row) => row[group] ?? []).filter((asset) => asset.name.trim() === entry.name.trim())
            : []
        const asset = matches.length === 1 ? matches[0] : undefined
        const image = group && asset ? assetIcon(group, asset) : undefined
        return { entry, group, asset, image: image || category.icon, owner: owner?.name }
    }),
)
</script>

<template>
    <div class="transactions">
        <HoverFlyout
            v-for="{ entry, group, asset, image, owner } in cards"
            :key="entry.id"
            variant="detail"
            :enabled="!!asset"
        >
            <template #default="{ triggerAttrs }">
                <button type="button" v-bind="triggerAttrs" @click="$emit('open')">
                    <img :src="image" alt="" />
                    <span class="name">{{ entry.name }}</span>
                    <span :class="entry.direction"
                        >{{ entry.direction === 'income' ? '+' : '−'
                        }}{{ formatMoney(entry.amount - entry.fee, entry.currency) }}</span
                    >
                    <small
                        ><span
                            >{{ entry.category }}<template v-if="owner"> · {{ owner }}</template></span
                        >
                        <time :datetime="entry.day">{{ entry.day.slice(5).replace('-', '/') }}</time></small
                    >
                </button>
            </template>
            <template #content><CharacterHistoryAsset v-if="asset && group" :asset="asset" :group="group" /></template>
        </HoverFlyout>
    </div>
</template>

<style scoped>
.transactions {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 9px;
    margin-top: 10px;
}
button {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 2px 10px;
    border: 1px solid var(--zj-border);
    border-radius: var(--zj-radius);
    background: var(--zj-panel-quiet-background);
    padding: 10px 12px;
    color: inherit;
    font: inherit;
    text-align: start;
    cursor: pointer;
}
button:hover,
button:focus-visible {
    background: var(--zj-row-hover);
}
img {
    grid-row: span 2;
    width: 36px;
    height: 36px;
    object-fit: contain;
}
.name,
small span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.income,
.expense {
    font-size: var(--zj-text-section);
    overflow-wrap: anywhere;
    color: var(--gain);
}
.expense {
    color: var(--loss);
}
small {
    display: flex;
    grid-column: 1 / -1;
    justify-content: space-between;
    gap: 6px;
    margin-top: 5px;
    font-size: var(--zj-text-caption);
    color: var(--zj-muted);
}
@media (max-height: 700px) {
    .transactions {
        margin-top: 4px;
    }
    button {
        padding: 5px 8px;
        gap: 0 6px;
    }
    small {
        margin-top: 2px;
    }
}
@container overview (max-width: 800px) {
    .transactions {
        grid-template-columns: repeat(2, minmax(0, 1fr));
    }
}
</style>
