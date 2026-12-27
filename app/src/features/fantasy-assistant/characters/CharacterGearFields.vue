<script setup lang="ts">
import { computed } from 'vue'

import { t } from '../../../localization'
import { IconButton, SelectField } from '../../../ui'
import { TrashIcon } from '../../../ui/icons'
import type { AssetField, AssetFields } from './asset-fields'
import type { GearSection } from './gear-fields'
import rules from './icon-catalog/character-rules.json' with { type: 'json' }

const props = defineProps<{ sections: GearSection[]; details: AssetFields }>()
const visible = computed(() => props.sections.filter((group) => group.rows.length))

function change(section: GearSection, field: AssetField, patch: Partial<AssetField>) {
    if (section.key === '钟灵石') patch.label = '钟灵石'
    const { fields, append, update } = props.details
    const target = fields.value.includes(field) ? field : append(field.label, section.fixed ? undefined : 'base')
    update(target, patch)
}

function nameOptions(section: GearSection, label: string) {
    return [...new Set([label, ...section.options])].map((value) => ({ label: value, value }))
}
</script>

<template>
    <section v-for="group in visible" :key="group.key" class="property-group" :data-section="group.key">
        <h3>{{ group.title }}</h3>
        <div class="property-list" :class="{ paired: group.fixed }">
            <div
                v-for="(field, index) in group.rows"
                :key="index"
                class="property"
                :class="{ effect: group.effect, fixed: group.fixed, bonus: group.bonus || field.extra != null }"
            >
                <span v-if="group.fixed" class="fixed-label">{{ field.label }}</span>
                <SelectField
                    v-else-if="!group.effect"
                    :model-value="field.label"
                    :options="nameOptions(group, field.label)"
                    :label="t('fantasy.assets.statName', { label: group.title })"
                    truncate
                    @update:model-value="change(group, field, { label: $event })"
                />
                <input
                    class="zj-field-control property-value"
                    :value="field.value"
                    :aria-label="group.effect ? group.title : field.label"
                    :list="group.key === '特技' ? 'gear-actives' : group.key === '特效' ? 'gear-specials' : undefined"
                    @input="change(group, field, { value: ($event.target as HTMLInputElement).value })"
                />
                <span v-if="group.bonus || field.extra != null" class="extra-value"
                    >[<input
                        class="zj-field-control"
                        :value="field.extra"
                        :aria-label="t('fantasy.assets.bonus', { label: field.label })"
                        @input="change(group, field, { extra: ($event.target as HTMLInputElement).value })"
                    />]</span
                >
                <IconButton
                    v-if="!group.fixed && details.fields.value.includes(field)"
                    size="sm"
                    variant="secondary"
                    :icon="TrashIcon"
                    :label="t('fantasy.assets.deleteRow', { label: field.label })"
                    @click="details.update(field, null)"
                />
            </div>
        </div>
    </section>
    <datalist id="gear-actives"><option v-for="item in rules.gear.actives" :key="item" :value="item" /></datalist>
    <datalist id="gear-specials"><option v-for="item in rules.gear.specials" :key="item" :value="item" /></datalist>
</template>

<style scoped>
.property-group {
    display: grid;
    gap: 4px;
    min-width: 0;
}
h3 {
    justify-self: start;
    font-size: var(--zj-text-fine, 11px);
    color: var(--tone, var(--zj-ink));
    padding: 1px 6px;
    margin: 0;
    border-radius: 99px;
    background: color-mix(in srgb, currentColor 13%, transparent);
}
[data-section='gem'],
[data-section='特效'],
[data-section='钟灵石'] {
    --tone: var(--zj-status-warning-ink);
}
[data-section='套装'],
[data-section='trait'] {
    --tone: var(--zj-focus);
}
[data-section='upgrade'],
[data-section='refine'],
[data-section='socket'],
[data-section='melt'],
[data-section='extra'] {
    --tone: var(--zj-status-success-ink);
}
[data-section='特技'] {
    --tone: var(--zj-status-danger-ink);
}
.property-list {
    display: grid;
    gap: 6px 8px;
    min-width: 0;
}
.paired {
    grid-template-columns: repeat(2, minmax(0, 1fr));
}
.property {
    display: grid;
    align-items: center;
    grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) auto;
    gap: 6px;
}
.property.fixed {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr);
}
.property.effect {
    grid-template-columns: minmax(0, 1fr) auto;
}
.property.bonus {
    grid-template-columns: minmax(0, 1.85fr) minmax(0, 1fr) minmax(0, 1.15fr) auto;
}
.fixed-label {
    padding: 7px;
    border-radius: var(--zj-radius);
    background: var(--zj-panel-quiet-background);
}
.extra-value {
    display: flex;
    align-items: center;
    gap: 2px;
}
.property :deep(.zj-field-label) {
    position: absolute;
    clip-path: inset(50%);
    width: 1px;
    height: 1px;
    overflow: hidden;
}
.property :deep(select.zj-field-control) {
    padding-inline: 8px 24px;
    min-height: 31px;
    text-align: start;
    text-align-last: start;
    justify-content: start;
    font-size: var(--zj-text-caption, 12px);
    border-radius: 99px;
}
.property button {
    border-radius: 50%;
}
</style>
