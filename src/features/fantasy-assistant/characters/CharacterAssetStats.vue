<script setup lang="ts">
import { t } from '../../../localization'
import { petHealth, petStatGroups } from './asset-readouts'
import type { AssetFields } from './asset-fields'

const props = defineProps<{ details: AssetFields }>()
const groups = petStatGroups.map((group) => ({
    title: group.title,
    fields: 'editorExtra' in group ? [...group.fields, ...group.editorExtra] : group.fields,
}))

function value(label: string) {
    const text = props.details.value(label)
    return label === '气血' ? petHealth(text) : text
}
</script>

<template>
    <div class="asset-stats">
        <section v-for="group in groups" :key="group.title">
            <h3>{{ t(group.title) }}</h3>
            <div class="stats">
                <label v-for="label in group.fields" :key="label">
                    {{ label.replace(/资质$/, '') }}
                    <input
                        class="zj-field-control"
                        :aria-label="label"
                        :value="value(label)"
                        @input="details.set(label, ($event.target as HTMLInputElement).value)"
                    />
                </label>
            </div>
        </section>
    </div>
</template>

<style scoped>
.asset-stats {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px 18px;
}
section:last-child {
    grid-column: 1 / -1;
}
section:last-child .stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
}
h3 {
    font-size: var(--zj-text-caption, 12px);
    font-weight: 400;
    margin: 0 0 8px;
}
.stats {
    display: grid;
    gap: 6px 18px;
}
.stats label {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-inline: 7px;
    border-radius: var(--zj-radius);
}
.stats label:is(:hover, :focus-within) {
    background: var(--zj-menu-hover);
}
.stats input.zj-field-control {
    width: min(58%, 66px);
}
</style>
