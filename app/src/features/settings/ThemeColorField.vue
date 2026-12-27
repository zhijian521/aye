<script setup lang="ts">
import { ref, watch } from 'vue'
import { t } from '../../localization'
import { ZhijianIcons } from '../../ui'
import { foreground, validHex } from './theme-colors'

defineProps<{ label: string; hexLabel: string }>()
const value = defineModel<string>({ required: true })
const hex = ref(value.value)
watch(value, (color) => {
    hex.value = color
})
function enter(text: string) {
    hex.value = text
    const color = text.startsWith('#') ? text : '#' + text
    if (validHex(color)) hex.value = value.value = color.toUpperCase()
}
</script>

<template>
    <div class="color-field">
        <div class="picker">
            <label :title="label" :style="{ backgroundColor: value, color: foreground(value) }">
                <ZhijianIcons.PencilIcon class="zj-icon" aria-hidden="true" />
                <input
                    type="color"
                    :aria-label="label"
                    :value="value"
                    @input="enter(($event.target as HTMLInputElement).value)"
                />
            </label>
            <input
                class="hex"
                type="text"
                :aria-label="hexLabel"
                :value="hex"
                maxlength="7"
                spellcheck="false"
                :aria-invalid="!validHex(hex)"
                @input="enter(($event.target as HTMLInputElement).value)"
                @blur="hex = value"
                @keydown.enter.prevent="hex = value"
            />
            <slot />
        </div>
        <small v-if="!validHex(hex)" role="alert">{{ t('settings.look.badHex') }}</small>
    </div>
</template>

<style scoped>
.color-field {
    min-width: 0;
}
.picker {
    display: flex;
    gap: 8px;
    align-items: center;
    border-radius: var(--zj-radius);
    background: var(--zj-panel-quiet-background);
    border: 1px solid var(--zj-border);
    padding: 4px;
}
label {
    display: grid;
    position: relative;
    place-items: center;
    width: 30px;
    height: 28px;
    border-radius: var(--zj-control-radius-inner);
    border: 1px solid var(--zj-border);
}
label:has(:focus-visible) {
    outline: 2px solid var(--zj-focus);
    outline-offset: 1px;
}
input[type='color'] {
    position: absolute;
    inset: 0;
    cursor: pointer;
    width: 100%;
    height: 100%;
    opacity: 0;
}
.hex {
    flex: 1;
    min-width: 5.5em;
    width: 5.5em;
    padding: 3px 0;
    font-size: var(--zj-text-control);
    font-variant-numeric: tabular-nums;
    background: transparent;
    border: none;
}
[aria-invalid='true'],
small {
    color: var(--zj-status-danger-ink);
}
small {
    font-size: var(--zj-text-caption);
}
</style>
