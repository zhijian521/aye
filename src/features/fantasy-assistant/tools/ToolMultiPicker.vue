<script setup lang="ts">
import { Checkbox, Disclosure } from '../../../ui'

const selected = defineModel<string[]>({ required: true })
defineProps<{ label: string; options: readonly string[]; disabled?: boolean }>()

function toggle(option: string, checked: boolean) {
    selected.value = checked ? [...selected.value, option] : selected.value.filter((value) => value !== option)
}
</script>

<template>
    <Disclosure :summary="selected.length ? `${label} · 已选 ${selected.length} 个` : label">
        <fieldset :disabled="disabled" class="multi-picker-options">
            <legend>{{ label }}</legend>
            <Checkbox
                v-for="option in options"
                :key="option"
                :model-value="selected.includes(option)"
                :label="option"
                :disabled="disabled"
                @update:model-value="toggle(option, $event)"
            />
        </fieldset>
    </Disclosure>
</template>

<style scoped>
.multi-picker-options {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 100px), 1fr));
    gap: 8px;
    inline-size: 100%;
    min-inline-size: 0;
    margin: 0;
    border: 1px solid var(--mh-tool-border, var(--zj-border));
    border-radius: var(--mh-tool-radius, var(--zj-radius));
    padding: 8px;
}
.multi-picker-options legend {
    padding-inline: 4px;
    color: var(--mh-tool-muted, var(--zj-muted));
    font-size: var(--zj-text-caption, 12px);
}
</style>
