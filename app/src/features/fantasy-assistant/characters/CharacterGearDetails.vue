<script setup lang="ts">
import { computed } from 'vue'
import type { CharacterAsset } from '../../../contracts/characters'
import { t } from '../../../localization'
import { assetSummary } from './assets'
import { gearProperties } from './gear-properties'

const props = defineProps<{ asset: CharacterAsset; preview?: boolean; hideHeading?: boolean }>()
const details = computed(() => gearProperties(props.asset))
const summary = computed(() => assetSummary(props.asset))
</script>

<template>
    <div class="gear-details">
        <div v-if="!hideHeading && (preview || summary)" class="gear-heading">
            <span v-if="preview" class="title">{{ asset.name }}</span>
            <span v-if="summary" class="meta">{{ summary }}</span>
        </div>
        <dl v-if="details.groups.length">
            <div v-for="group in details.groups" :key="group.label" class="group" :class="group.tone">
                <dt>{{ group.label }}</dt>
                <dd>
                    <span v-for="(item, i) in group.items" :key="i" class="item">
                        <span v-if="item.label">{{ item.label }}</span>
                        <span
                            >{{ item.value }}<small v-if="item.extra"> [{{ item.extra }}]</small></span
                        >
                    </span>
                </dd>
            </div>
        </dl>
        <p v-for="(note, i) in details.notes" :key="i">{{ note }}</p>
        <p v-if="!asset.details">{{ t('fantasy.assets.empty') }}</p>
    </div>
</template>

<style scoped>
.gear-details {
    display: grid;
    gap: 9px;
    font-size: var(--zj-text-control, 13px);
    line-height: 1.55;
    overflow-wrap: anywhere;
    color: var(--zj-ink);
}
.gear-heading {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 2px 8px;
}
.title {
    font-size: var(--zj-text-subtitle, 16px);
    color: var(--zj-focus);
}
p,
.meta,
small {
    margin: 0;
    font-size: var(--zj-text-caption, 12px);
    color: var(--zj-muted);
}
dl {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 6px 10px;
    align-items: baseline;
    margin: 0;
}
.group {
    display: contents;
    --tone: var(--zj-ink);
}
.extra,
.effect {
    --tone: var(--zj-status-success-ink);
}
.skill {
    --tone: var(--zj-status-danger-ink);
}
.suit,
.upgrade {
    --tone: var(--zj-status-warning-ink);
}
.status {
    --tone: var(--zj-muted);
    font-size: var(--zj-text-caption, 12px);
}
dt,
dd {
    color: var(--tone);
}
dt {
    font-size: var(--zj-text-caption, 12px);
    justify-self: start;
    padding: 1px 6px;
    border-radius: 5px;
    background: color-mix(in srgb, var(--tone) 12%, transparent);
}
dd {
    display: flex;
    gap: 3px 12px;
    flex-wrap: wrap;
    margin: 0;
    font-variant-numeric: tabular-nums;
}
.item {
    display: inline-flex;
    gap: 5px;
    min-width: 0;
}
.extra .item {
    flex-basis: 100%;
}
</style>
